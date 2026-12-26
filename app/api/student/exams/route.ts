import { NextResponse } from "next/server";
import { studentSessionId } from "@/lib/server/auth";
import { normalizeTextAnswer, objectiveAnswerCount } from "@/lib/server/grading";
import { jsonError } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생 회차 목록: 열린 회차 + 본인이 제출한 회차(닫힌 것 포함).
 * - 본인 제출 답안/채점 결과만 내려보낸다.
 * - 정답은 회차 마감 후에도 학생에게 공개하지 않는다. 틀린 문항 표시만 제공한다.
 * - 문항 본문(body)은 절대 내려보내지 않는다.
 */
export async function GET() {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 회차를 불러올 수 없습니다.");
  const studentId = await studentSessionId();
  if (!studentId) return jsonError("학생 로그인이 필요합니다.", 401);

  const db = getServiceClient();
  const { data: student } = await db.from("students").select("id,school").eq("id", studentId).maybeSingle();
  if (!student) return jsonError("학생 정보를 찾을 수 없습니다.", 404);

  // deadline_at(schema_v6.sql)이 아직 없으면 마감일 없이 조회한다
  let examsQuery = await db
    .from("exams")
    .select("id,title,school,is_open,deadline_at")
    .order("created_at", { ascending: false });
  if (examsQuery.error && examsQuery.error.message.includes("deadline_at")) {
    examsQuery = await db
      .from("exams")
      .select("id,title,school,is_open")
      .order("created_at", { ascending: false }) as typeof examsQuery;
  }
  const { data: exams, error } = examsQuery;
  const [{ data: submissions }] = await Promise.all([
    db
      .from("submissions")
      .select("id,exam_id,score,max_score,needs_review,submitted_at")
      .eq("student_id", studentId)
      .order("submitted_at", { ascending: false }),
  ]);
  if (error) return jsonError(`회차 조회 실패: ${error.message}`, 500);

  // 같은 회차 제출이 여러 개면 최신 것만 기준으로 삼는다
  const submissionByExam = new Map<number, Record<string, unknown>>();
  for (const sub of submissions ?? []) {
    const examId = Number(sub.exam_id);
    if (!submissionByExam.has(examId)) submissionByExam.set(examId, sub as Record<string, unknown>);
  }

  const visible = (exams ?? []).filter(
    (e) =>
      (e.is_open || submissionByExam.has(Number(e.id))) &&
      (!e.school || !student.school || String(e.school) === String(student.school) || submissionByExam.has(Number(e.id))),
  );
  const examIds = visible.map((e) => e.id);
  const submissionIds = Array.from(submissionByExam.values()).map((s) => Number(s.id));
  const [{ data: questions }, { data: myAnswers }] = await Promise.all([
    examIds.length
      ? db
          .from("exam_questions")
          .select("id,exam_id,number,label,kind,qtype,points,answer")
          .in("exam_id", examIds)
          .order("number", { ascending: true })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    submissionIds.length
      ? db
          .from("submission_answers")
          .select("submission_id,question_id,answer,is_correct,earned,needs_review")
          .in("submission_id", submissionIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const answersBySubmission = new Map<number, Record<string, unknown>[]>();
  for (const a of myAnswers ?? []) {
    const key = Number(a.submission_id);
    answersBySubmission.set(key, [...(answersBySubmission.get(key) ?? []), a as Record<string, unknown>]);
  }

  return NextResponse.json({
    ok: true,
    exams: visible.map((e) => {
      const examQuestions = (questions ?? []).filter((q) => Number(q.exam_id) === Number(e.id));
      const sub = submissionByExam.get(Number(e.id));
      const subAnswers = sub ? answersBySubmission.get(Number(sub.id)) ?? [] : [];
      const answerByQuestion = new Map(subAnswers.map((a) => [Number(a.question_id), a]));
      // 서답 채점 확정 판단: 자동 채점에서 불일치면 needs_review=true가 되므로,
      // 불일치인데 needs_review=false인 서답형이 있으면 선생님이 확인을 마친 것이다.
      const teacherConfirmed = examQuestions.some((q) => {
        if (String(q.kind) === "객관식") return false;
        const a = answerByQuestion.get(Number(q.id));
        if (!a || a.needs_review) return false;
        return normalizeTextAnswer(String(a.answer ?? "")) !== normalizeTextAnswer(String(q.answer ?? ""));
      });
      const editable = Boolean(sub) && Boolean(e.is_open) && !teacherConfirmed;
      return {
        id: Number(e.id),
        title: String(e.title),
        school: String(e.school || ""),
        isOpen: Boolean(e.is_open),
        deadlineAt: (e as { deadline_at?: string | null }).deadline_at
          ? String((e as { deadline_at?: string | null }).deadline_at)
          : null,
        alreadySubmitted: Boolean(sub),
        questions: examQuestions.map((q) => ({
          id: Number(q.id),
          number: Number(q.number),
          label: String(q.label),
          kind: String(q.kind),
          qtype: String(q.qtype || "기타"),
          points: Number(q.points),
          // 정답 값은 내려보내지 않고, 복수 선택 문항에서 골라야 하는 개수만 알린다.
          answerCount: String(q.kind) === "객관식" ? objectiveAnswerCount(String(q.answer ?? "")) : 0,
        })),
        submission: sub
          ? {
              score: Number(sub.score),
              maxScore: Number(sub.max_score),
              needsReview: Boolean(sub.needs_review),
              submittedAt: String(sub.submitted_at ?? ""),
              editable,
              editBlockedReason: editable
                ? ""
                : !e.is_open
                  ? "마감된 회차라 답을 수정할 수 없어요."
                  : "선생님이 서술형 채점을 확정해서 답을 수정할 수 없어요.",
              answers: Object.fromEntries(
                subAnswers.map((a) => [String(a.question_id), String(a.answer ?? "")]),
              ),
              details: examQuestions.map((q) => {
                const a = answerByQuestion.get(Number(q.id));
                return {
                  questionId: Number(q.id),
                  label: String(q.label),
                  kind: String(q.kind),
                  qtype: String(q.qtype || "기타"),
                  myAnswer: String(a?.answer ?? ""),
                  isCorrect: Boolean(a?.is_correct),
                  earned: Number(a?.earned ?? 0),
                  points: Number(q.points),
                  needsReview: Boolean(a?.needs_review),
                };
              }),
            }
          : null,
      };
    }),
  });
}
