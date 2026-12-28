import { jsonError, requireTeacher } from "@/lib/server/http";
import { selectAllRows } from "@/lib/server/paginate";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 데이터 내보내기 (선생님 전용).
 * GET ?format=json : 학생·회차·문항·제출 전체 백업
 * GET ?format=csv&dataset=students|exams|submissions : 표 형태
 *
 * - 전체 조회는 페이지네이션으로 읽어 1000행 제한에 잘리지 않는다.
 * - 핵심 테이블 조회가 실패하면 빈 백업을 성공처럼 돌려주지 않고 500으로 실패한다.
 * - 선택 컬럼/테이블(rubric·metadata·분석 등)이 아직 없으면 그 부분만 비우고
 *   warnings에 남긴다.
 * - 로그인 아이디는 백업에 포함하지 않는다(아이디만으로 로그인하는 구조라 자격증명이다).
 */

type Row = Record<string, unknown>;

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: Row[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  return [
    headers.join(","),
    ...rows.map((row) => headers.map((h) => csvCell(row[h])).join(",")),
  ].join("\n");
}

interface TableSpec {
  table: string;
  columns: string;
  /** 스키마 버전에 따라 없을 수 있는 컬럼. 없으면 빼고 다시 읽는다. */
  optionalColumns?: string[];
  /** 테이블 자체가 없을 수 있으면 true. 그때만 빈 배열 + warning으로 넘어간다. */
  optionalTable?: boolean;
  /** id 컬럼이 없는 테이블용 정렬 기준. */
  orderColumns?: string[];
}

async function selectForExport(spec: TableSpec, warnings: string[]): Promise<Row[]> {
  const db = getServiceClient();
  let columns = spec.columns.split(",").map((c) => c.trim()).filter(Boolean);
  for (;;) {
    try {
      return await selectAllRows(db, spec.table, columns.join(","), {
        order: spec.orderColumns?.map((column) => ({ column, ascending: true })),
        tiebreakColumn: spec.orderColumns ? null : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const missing = (spec.optionalColumns ?? []).find(
        (column) => columns.includes(column) && message.includes(column),
      );
      if (missing) {
        warnings.push(`${spec.table}.${missing} 컬럼이 없어 백업에서 제외했습니다.`);
        columns = columns.filter((column) => column !== missing);
        continue;
      }
      if (spec.optionalTable && message.includes(spec.table)) {
        warnings.push(`${spec.table} 테이블이 없어 백업에서 제외했습니다.`);
        return [];
      }
      throw err;
    }
  }
}

export async function GET(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 내보낼 데이터가 없습니다.");
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
  const dataset = url.searchParams.get("dataset") ?? "submissions";
  const stamp = new Date().toISOString().slice(0, 10);
  const warnings: string[] = [];

  let students: Row[];
  let exams: Row[];
  let questions: Row[];
  let submissions: Row[];
  let answers: Row[];
  let assessments: Row[];
  let wrongs: Row[];
  let sections: Row[];
  let weaknessAnalyses: Row[];
  let wrongAnalyses: Row[];
  let syncedFiles: Row[];
  try {
    [
      students,
      exams,
      questions,
      submissions,
      answers,
      assessments,
      wrongs,
      sections,
      weaknessAnalyses,
      wrongAnalyses,
      syncedFiles,
    ] = await Promise.all([
      selectForExport(
        { table: "students", columns: "id,name,school,grade,class_name,notes,created_at" },
        warnings,
      ),
      selectForExport(
        {
          table: "exams",
          columns:
            "id,title,school,is_open,source_file,source_hash,deadline_at,deleted_at,created_at",
          optionalColumns: ["source_hash", "deadline_at", "deleted_at"],
        },
        warnings,
      ),
      selectForExport(
        {
          table: "exam_questions",
          columns:
            "id,exam_id,number,label,kind,answer,qtype,points,difficulty,source,body,rubric,metadata",
          optionalColumns: ["difficulty", "source", "body", "rubric", "metadata"],
        },
        warnings,
      ),
      selectForExport(
        {
          table: "submissions",
          columns:
            "id,exam_id,student_id,section_id,assessment_id,score,max_score,needs_review,submit_count,submitted_at",
          optionalColumns: ["section_id", "submit_count"],
        },
        warnings,
      ),
      selectForExport(
        {
          table: "submission_answers",
          columns: "id,submission_id,question_id,answer,is_correct,earned,needs_review",
        },
        warnings,
      ),
      selectForExport(
        { table: "assessments", columns: "id,student_id,title,kind,score,max_score,taken_at" },
        warnings,
      ),
      selectForExport(
        {
          table: "wrong_answers",
          columns: "id,student_id,assessment_id,qtype,topic,count,note,created_at",
        },
        warnings,
      ),
      selectForExport(
        {
          table: "exam_sections",
          columns: "id,exam_id,name,start_number,end_number,is_open,deadline_at,sort_order,created_at",
          optionalTable: true,
        },
        warnings,
      ),
      selectForExport(
        {
          table: "student_weakness_analyses",
          columns:
            "id,student_id,exam_id,section_id,scope_key,data_hash,content,parent_summary,published,source,model,created_at",
          optionalTable: true,
        },
        warnings,
      ),
      selectForExport(
        {
          table: "wrong_analyses",
          columns: "id,student_id,submission_id,content,created_at",
          optionalColumns: ["submission_id"],
          optionalTable: true,
        },
        warnings,
      ),
      selectForExport(
        {
          table: "synced_files",
          columns: "file_name,file_hash,exam_id,created_at",
          optionalColumns: ["created_at"],
          optionalTable: true,
          orderColumns: ["file_name", "file_hash"],
        },
        warnings,
      ),
    ]);
  } catch (err) {
    // 조회 실패를 빈 백업으로 위장하지 않는다.
    return jsonError(
      `내보내기 실패: ${err instanceof Error ? err.message : "조회 중 오류가 발생했습니다."}`,
      500,
    );
  }

  if (format === "json") {
    const payload = {
      exportedAt: new Date().toISOString(),
      note: "학생·학부모 로그인 아이디는 포함하지 않았습니다.",
      warnings,
      students,
      exams,
      examQuestions: questions,
      submissions,
      examSections: sections,
      submissionAnswers: answers,
      assessments,
      wrongAnswers: wrongs,
      studentWeaknessAnalyses: weaknessAnalyses,
      wrongAnalyses,
      syncedFiles,
    };
    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="student-manager-backup-${stamp}.json"`,
      },
    });
  }

  const studentName = new Map(students.map((s) => [Number(s.id), String(s.name)]));
  const examTitle = new Map(exams.map((e) => [Number(e.id), String(e.title)]));
  const sectionName = new Map(sections.map((e) => [Number(e.id), String(e.name)]));
  let rows: Row[];
  if (dataset === "students") {
    rows = students.map((s) => ({
      id: s.id, 이름: s.name, 학교: s.school, 학년: s.grade, 반: s.class_name,
    }));
  } else if (dataset === "exams") {
    rows = exams.map((e) => ({
      id: e.id, 제목: e.title, 학교: e.school, 열림: e.is_open, 등록일: e.created_at,
    }));
  } else {
    rows = submissions.map((s) => ({
      id: s.id,
      학생: studentName.get(Number(s.student_id)) ?? s.student_id,
      회차: examTitle.get(Number(s.exam_id)) ?? s.exam_id,
      섹션: s.section_id ? sectionName.get(Number(s.section_id)) ?? s.section_id : "",
      점수: s.score,
      만점: s.max_score,
      서답확인대기: s.needs_review,
      제출시각: s.submitted_at,
    }));
  }
  // 엑셀에서 한글이 깨지지 않게 BOM을 붙인다.
  return new Response(`﻿${toCsv(rows)}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="student-manager-${dataset}-${stamp}.csv"`,
    },
  });
}
