import { jsonError, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 데이터 내보내기 (선생님 전용).
 * GET ?format=json : 학생·회차·문항·제출 전체 백업 (비밀번호/코드 해시는 제외)
 * GET ?format=csv&dataset=students|exams|submissions : 표 형태
 */

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  return [
    headers.join(","),
    ...rows.map((row) => headers.map((h) => csvCell(row[h])).join(",")),
  ].join("\n");
}

async function selectSafe(
  table: string,
  columns: string,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await getServiceClient().from(table).select(columns);
  if (error) return [];
  return (data ?? []) as unknown as Record<string, unknown>[];
}

export async function GET(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 내보낼 데이터가 없습니다.");
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
  const dataset = url.searchParams.get("dataset") ?? "submissions";
  const stamp = new Date().toISOString().slice(0, 10);

  const [students, exams, questions, submissions, answers, assessments, wrongs, sections] =
    await Promise.all([
      selectSafe("students", "id,name,school,grade,class_name,login_id,notes,created_at"),
      selectSafe("exams", "id,title,school,is_open,source_file,created_at"),
      selectSafe("exam_questions", "id,exam_id,number,label,kind,answer,qtype,points"),
      selectSafe("submissions", "id,exam_id,student_id,score,max_score,needs_review,submitted_at"),
      selectSafe("submission_answers", "id,submission_id,question_id,answer,is_correct,earned,needs_review"),
      selectSafe("assessments", "id,student_id,title,kind,score,max_score,taken_at"),
      selectSafe("wrong_answers", "id,student_id,assessment_id,qtype,topic,count,note,created_at"),
      selectSafe("exam_sections", "id,exam_id,name,start_number,end_number,is_open,deadline_at,sort_order,created_at"),
    ]);
  // schema_v9 전에는 section_id가 없어도 백업이 되게 따로 조회한다.
  const sectioned = await selectSafe(
    "submissions",
    "id,exam_id,student_id,section_id,score,max_score,needs_review,submitted_at",
  );
  const submissionRows = sectioned.length > 0 ? sectioned : submissions;

  if (format === "json") {
    const payload = {
      exportedAt: new Date().toISOString(),
      note: "비밀번호·학부모 코드 해시는 보안상 제외했습니다.",
      students,
      exams,
      examQuestions: questions,
      submissions: submissionRows,
      examSections: sections,
      submissionAnswers: answers,
      assessments,
      wrongAnswers: wrongs,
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
  let rows: Record<string, unknown>[];
  if (dataset === "students") {
    rows = students.map((s) => ({
      id: s.id, 이름: s.name, 학교: s.school, 학년: s.grade, 반: s.class_name, 로그인아이디: s.login_id,
    }));
  } else if (dataset === "exams") {
    rows = exams.map((e) => ({
      id: e.id, 제목: e.title, 학교: e.school, 열림: e.is_open, 등록일: e.created_at,
    }));
  } else {
    rows = submissionRows.map((s) => ({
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
