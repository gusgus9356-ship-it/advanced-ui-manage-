import { NextResponse } from "next/server";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 서답형 채점 확인 반영.
 * body: { submissionId, decisions: { [submissionAnswerId]: boolean | number } }
 * boolean은 만점/0점, number는 부분점수다. 점수를 다시 계산해
 * submissions와 연결된 assessments에 반영한다.
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 채점 확인을 저장할 수 없습니다.");
  const body = await readJson(request);
  const submissionId = Number(body.submissionId);
  const decisions = (body.decisions ?? {}) as Record<string, unknown>;
  if (!submissionId || Object.keys(decisions).length === 0) {
    return jsonError("submissionId와 decisions가 필요합니다.");
  }

  const db = getServiceClient();
  const { data: submission } = await db
    .from("submissions")
    .select("id,assessment_id")
    .eq("id", submissionId)
    .maybeSingle();
  if (!submission) return jsonError("제출을 찾을 수 없습니다.", 404);

  const { data: answers, error: ansError } = await db
    .from("submission_answers")
    .select("id,question_id,earned,needs_review")
    .eq("submission_id", submissionId);
  if (ansError || !answers) return jsonError(`답안 조회 실패: ${ansError?.message ?? ""}`, 500);

  const { data: questions, error: qError } = await db
    .from("exam_questions")
    .select("id,points")
    .in("id", answers.map((a) => a.question_id));
  if (qError || !questions) return jsonError(`문항 조회 실패: ${qError?.message ?? ""}`, 500);
  const pointsById = new Map(questions.map((q) => [Number(q.id), Number(q.points)]));

  // 전체 결정을 먼저 검증한다. 하나라도 틀리면 아무것도 적용하지 않는다.
  interface Planned {
    answerId: number;
    earned: number;
    review: boolean;
    changed: boolean;
  }
  const planned: Planned[] = [];
  for (const a of answers) {
    let earned = Number(a.earned);
    let review = Boolean(a.needs_review);
    let changed = false;
    if (String(a.id) in decisions) {
      const decision = decisions[String(a.id)];
      const points = pointsById.get(Number(a.question_id)) ?? 0;
      if (typeof decision === "number") {
        if (!Number.isFinite(decision) || decision < 0 || decision > points) {
          return jsonError(`부분점수는 0점부터 ${points}점 사이로 입력하세요.`);
        }
        earned = Math.round(decision * 100) / 100;
      } else if (typeof decision === "boolean") {
        earned = decision ? points : 0;
      } else {
        return jsonError("채점 결정은 true/false 또는 부분점수 숫자여야 해요.");
      }
      review = false;
      changed = true;
    }
    planned.push({ answerId: Number(a.id), earned, review, changed });
  }
  const pointsByAnswerId = new Map(
    answers.map((a) => [Number(a.id), pointsById.get(Number(a.question_id)) ?? 0]),
  );
  for (const item of planned) {
    if (!item.changed) continue;
    const points = pointsByAnswerId.get(item.answerId) ?? 0;
    const { error } = await db
      .from("submission_answers")
      .update({
        is_correct: points > 0 && item.earned >= points,
        earned: item.earned,
        needs_review: false,
      })
      .eq("id", item.answerId);
    if (error) return jsonError(`채점 반영 실패: ${error.message}`, 500);
  }
  const score = Math.round(planned.reduce((sum, item) => sum + item.earned, 0) * 100) / 100;
  const needsReview = planned.some((item) => item.review);
  const { error: subError } = await db
    .from("submissions")
    .update({ score, needs_review: needsReview })
    .eq("id", submissionId);
  if (subError) return jsonError(`점수 반영 실패: ${subError.message}`, 500);
  if (submission.assessment_id) {
    const { error: assessmentError } = await db
      .from("assessments")
      .update({ score })
      .eq("id", submission.assessment_id);
    if (assessmentError) return jsonError(`기록 점수 반영 실패: ${assessmentError.message}`, 500);
  }
  return NextResponse.json({ ok: true, score, needsReview });
}
