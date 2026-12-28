import { NextResponse } from "next/server";
import { normalizeObjectiveAnswer, normalizeQtype } from "@/lib/server/grading";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { regradeExam } from "@/lib/server/regrade";
import { selectAllRows } from "@/lib/server/paginate";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 정답표 조회·수정 (선생님 전용, 정답 포함).
 * GET ?examId= : 문항 목록
 * PATCH { examId, questions: [{ id, answer, points, qtype }] } : 수정 후 전체 재채점
 */
export async function GET(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 정답표를 불러올 수 없습니다.");
  const examId = Number(new URL(request.url).searchParams.get("examId"));
  if (!examId) return jsonError("examId가 필요합니다.");
  const db = getServiceClient();
  const { data: exam } = await db.from("exams").select("id,title,school,is_open").eq("id", examId).maybeSingle();
  if (!exam) return jsonError("회차를 찾을 수 없습니다.", 404);
  let questionRows: Record<string, unknown>[];
  try {
    questionRows = await selectAllRows(
      db,
      "exam_questions",
      "id,number,label,kind,answer,qtype,points,rubric",
      {
        order: [{ column: "number", ascending: true }],
        apply: (query) => query.eq("exam_id", examId),
      },
    );
  } catch (err) {
    if (!(err instanceof Error) || !err.message.includes("rubric")) {
      return jsonError(err instanceof Error ? err.message : "문항 조회 실패", 500);
    }
    questionRows = await selectAllRows(
      db,
      "exam_questions",
      "id,number,label,kind,answer,qtype,points",
      {
        order: [{ column: "number", ascending: true }],
        apply: (query) => query.eq("exam_id", examId),
      },
    ).catch(() => []);
    if (questionRows.length === 0) return jsonError("문항 조회 실패", 500);
  }
  return NextResponse.json({
    ok: true,
    exam: {
      id: Number(exam.id),
      title: String(exam.title),
      school: String(exam.school || ""),
      isOpen: Boolean(exam.is_open),
    },
    questions: questionRows.map((q) => ({
      id: Number(q.id),
      number: Number(q.number),
      label: String(q.label),
      kind: String(q.kind),
      answer: String(q.answer ?? ""),
      qtype: String(q.qtype || "기타"),
      points: Number(q.points),
      rubric: String((q as { rubric?: string }).rubric || ""),
    })),
  });
}

export async function PATCH(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 정답표를 수정할 수 없습니다.");
  const body = await readJson(request);
  const examId = Number(body.examId);
  const edits = Array.isArray(body.questions) ? body.questions : [];
  if (!examId || edits.length === 0) return jsonError("examId와 questions가 필요합니다.");

  const db = getServiceClient();
  let oldRows: Record<string, unknown>[];
  try {
    oldRows = await selectAllRows(db, "exam_questions", "id,label,kind,answer,qtype,points", {
      apply: (query) => query.eq("exam_id", examId),
    });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "문항 조회 실패", 500);
  }
  if (oldRows.length === 0) {
    return jsonError("회차 문항을 찾을 수 없습니다.", 404);
  }
  const oldById = new Map(oldRows.map((q) => [Number(q.id), q]));

  // 1단계: 전체 수정을 먼저 검증한다. 하나라도 틀리면 아무것도 적용하지 않는다.
  const planned: { id: number; update: Record<string, unknown> }[] = [];
  const seen = new Set<number>();
  for (const raw of edits) {
    const edit = (raw ?? {}) as Record<string, unknown>;
    const id = Number(edit.id);
    const old = oldById.get(id);
    if (!old) return jsonError(`문항 ${id}은 이 회차에 없어요.`, 400);
    if (seen.has(id)) return jsonError(`${old.label}번 문항 수정이 중복됐어요.`, 400);
    seen.add(id);
    const update: Record<string, unknown> = {};
    if ("answer" in edit) {
      const answer = String(edit.answer ?? "").trim();
      if (String(old.kind) === "객관식") {
        const normalized = normalizeObjectiveAnswer(answer);
        if (!normalized) return jsonError(`${old.label}번 객관식 정답을 1~5 중에서 입력하세요.`);
        update.answer = normalized;
      } else {
        update.answer = answer;
      }
    }
    if ("points" in edit) {
      const points = Number(edit.points);
      if (!Number.isFinite(points) || points < 0 || points > 100) {
        return jsonError(`${old.label}번 배점은 0~100 사이로 입력하세요.`);
      }
      update.points = Math.round(points * 100) / 100;
    }
    if ("qtype" in edit) update.qtype = normalizeQtype(String(edit.qtype ?? ""));
    if (Object.keys(update).length > 0) planned.push({ id, update });
  }
  if (planned.length === 0) return jsonError("변경할 내용이 없습니다.");

  const oldGradable = oldRows.map((q) => ({
    id: Number(q.id),
    label: String(q.label),
    kind: String(q.kind),
    answer: String(q.answer ?? ""),
    qtype: String(q.qtype || "기타"),
    points: Number(q.points),
  }));

  // 2단계: 적용. 중간에 실패하면 이미 바꾼 문항을 원래 값으로 되돌린다.
  const applied: number[] = [];
  const rollbackQuestions = async (): Promise<string> => {
    const failures: string[] = [];
    for (const id of applied) {
      const old = oldById.get(id);
      if (!old) continue;
      const { error } = await db
        .from("exam_questions")
        .update({ answer: old.answer, points: old.points, qtype: old.qtype })
        .eq("id", id)
        .eq("exam_id", examId);
      if (error) failures.push(`${old.label}번 복구 실패: ${error.message}`);
    }
    return failures.join(" / ");
  };

  for (const { id, update } of planned) {
    const { error } = await db.from("exam_questions").update(update).eq("id", id).eq("exam_id", examId);
    if (error) {
      const rollbackNote = await rollbackQuestions();
      return jsonError(
        `정답표 수정 실패: ${error.message}${rollbackNote ? ` (${rollbackNote})` : " (적용된 수정은 되돌렸습니다.)"}`,
        500,
      );
    }
    applied.push(id);
  }

  try {
    const result = await regradeExam(db, examId, oldGradable);
    return NextResponse.json({ ok: true, regraded: result.submissionCount, maxScore: result.maxScore });
  } catch (err) {
    // 재채점이 실패하면 정답표만 바뀐 상태로 두지 않고 원래 정답표로 되돌린 뒤
    // 원래 기준으로 다시 재채점해 점수를 맞춘다.
    const message = err instanceof Error ? err.message : "재채점하지 못했습니다.";
    const rollbackNote = await rollbackQuestions();
    let regradeNote = "";
    if (!rollbackNote) {
      try {
        await regradeExam(db, examId, oldGradable);
        regradeNote = "정답표와 점수는 수정 전 상태로 되돌렸습니다.";
      } catch (rollbackErr) {
        regradeNote = `복구 재채점도 실패했습니다: ${rollbackErr instanceof Error ? rollbackErr.message : "알 수 없는 오류"}`;
      }
    }
    return jsonError(
      `재채점 실패: ${message} ${rollbackNote || regradeNote}`.trim(),
      500,
    );
  }
}
