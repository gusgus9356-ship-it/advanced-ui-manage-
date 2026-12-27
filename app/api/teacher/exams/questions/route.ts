import { NextResponse } from "next/server";
import { normalizeObjectiveAnswer, normalizeQtype } from "@/lib/server/grading";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { regradeExam } from "@/lib/server/regrade";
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
  let query = await db
    .from("exam_questions")
    .select("id,number,label,kind,answer,qtype,points,rubric")
    .eq("exam_id", examId)
    .order("number", { ascending: true });
  if (query.error && query.error.message.includes("rubric")) {
    query = (await db
      .from("exam_questions")
      .select("id,number,label,kind,answer,qtype,points")
      .eq("exam_id", examId)
      .order("number", { ascending: true })) as typeof query;
  }
  if (query.error) return jsonError(`문항 조회 실패: ${query.error.message}`, 500);
  return NextResponse.json({
    ok: true,
    exam: {
      id: Number(exam.id),
      title: String(exam.title),
      school: String(exam.school || ""),
      isOpen: Boolean(exam.is_open),
    },
    questions: (query.data ?? []).map((q) => ({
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
  const { data: oldRows, error: oldError } = await db
    .from("exam_questions")
    .select("id,label,kind,answer,qtype,points")
    .eq("exam_id", examId);
  if (oldError || !oldRows || oldRows.length === 0) {
    return jsonError("회차 문항을 찾을 수 없습니다.", 404);
  }
  const oldById = new Map(oldRows.map((q) => [Number(q.id), q]));

  for (const raw of edits) {
    const edit = (raw ?? {}) as Record<string, unknown>;
    const id = Number(edit.id);
    const old = oldById.get(id);
    if (!old) return jsonError(`문항 ${id}은 이 회차에 없어요.`, 400);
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
    if (Object.keys(update).length === 0) continue;
    const { error } = await db.from("exam_questions").update(update).eq("id", id).eq("exam_id", examId);
    if (error) return jsonError(`정답표 수정 실패: ${error.message}`, 500);
  }

  try {
    const result = await regradeExam(
      db,
      examId,
      oldRows.map((q) => ({
        id: Number(q.id),
        label: String(q.label),
        kind: String(q.kind),
        answer: String(q.answer ?? ""),
        qtype: String(q.qtype || "기타"),
        points: Number(q.points),
      })),
    );
    return NextResponse.json({ ok: true, regraded: result.submissionCount, maxScore: result.maxScore });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "재채점하지 못했습니다.", 500);
  }
}
