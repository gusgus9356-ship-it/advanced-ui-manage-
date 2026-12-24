import { NextResponse } from "next/server";
import { studentSessionId } from "@/lib/server/auth";
import { gradeSubmission } from "@/lib/server/grading";
import { jsonError, readJson } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";
import { notifyTelegramSubmission } from "@/lib/server/telegram";

export const dynamic = "force-dynamic";

/**
 * 답안 제출: 서버에서 채점해 submissions/submission_answers/
 * assessments/wrong_answers에 저장한다 (Streamlit submit_and_record와 동일).
 * body: { examId, answers: { [questionId]: string } }
 */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 제출을 저장할 수 없습니다.");
  const studentId = await studentSessionId();
  if (!studentId) return jsonError("학생 로그인이 필요합니다.", 401);
  const body = await readJson(request);
  const examId = Number(body.examId);
  const rawAnswers = (body.answers ?? {}) as Record<string, unknown>;
  if (!examId) return jsonError("examId가 필요합니다.");

  const db = getServiceClient();
  const { data: exam } = await db.from("exams").select("id,title,is_open").eq("id", examId).maybeSingle();
  if (!exam) return jsonError("회차를 찾을 수 없습니다.", 404);
  if (!exam.is_open) return jsonError("마감된 회차입니다.", 409);

  const { data: existing } = await db
    .from("submissions")
    .select("id")
    .eq("exam_id", examId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (existing) return jsonError("이미 제출한 회차입니다.", 409);

  const { data: questions, error: qError } = await db
    .from("exam_questions")
    .select("id,label,kind,answer,qtype,points")
    .eq("exam_id", examId)
    .order("number", { ascending: true });
  if (qError || !questions || questions.length === 0) {
    return jsonError("문항을 불러오지 못했습니다.", 500);
  }

  const answers: Record<number, string> = {};
  for (const [key, value] of Object.entries(rawAnswers)) {
    answers[Number(key)] = String(value ?? "");
  }
  const graded = gradeSubmission(
    questions.map((q) => ({
      id: Number(q.id),
      label: String(q.label),
      kind: String(q.kind),
      answer: String(q.answer ?? ""),
      qtype: String(q.qtype || "기타"),
      points: Number(q.points),
    })),
    answers,
  );

  const today = new Date().toISOString().slice(0, 10);
  const { data: assessment, error: aError } = await db
    .from("assessments")
    .insert({
      student_id: studentId,
      title: String(exam.title),
      kind: "시험",
      score: graded.score,
      max_score: graded.maxScore,
      taken_at: today,
    })
    .select("id")
    .single();
  if (aError || !assessment) return jsonError(`기록 저장 실패: ${aError?.message ?? ""}`, 500);

  const { data: submission, error: sError } = await db
    .from("submissions")
    .insert({
      exam_id: examId,
      student_id: studentId,
      score: graded.score,
      max_score: graded.maxScore,
      needs_review: graded.needsReview,
      assessment_id: assessment.id,
    })
    .select("id,submitted_at")
    .single();
  if (sError || !submission) return jsonError(`제출 저장 실패: ${sError?.message ?? ""}`, 500);

  const { error: ansError } = await db.from("submission_answers").insert(
    graded.details.map((d) => ({
      submission_id: submission.id,
      question_id: d.question_id,
      answer: d.answer,
      is_correct: d.is_correct,
      earned: d.earned,
      needs_review: d.needs_review,
    })),
  );
  if (ansError) return jsonError(`답안 저장 실패: ${ansError.message}`, 500);

  const questionById = new Map(questions.map((q) => [Number(q.id), q]));
  const wrongRows = graded.details
    .filter((d) => !d.is_correct)
    .map((d) => {
      const q = questionById.get(d.question_id);
      return {
        student_id: studentId,
        assessment_id: assessment.id,
        qtype: String(q?.qtype || "기타"),
        topic: String(exam.title),
        count: 1,
        note: `${d.label}번 오답${d.needs_review ? " (서답 확인 대기)" : ""}`,
      };
    });
  if (wrongRows.length > 0) {
    const { error: wError } = await db.from("wrong_answers").insert(wrongRows);
    if (wError) return jsonError(`오답 저장 실패: ${wError.message}`, 500);
  }

  // 알림 실패가 제출 실패로 이어지지 않게 내부에서 모두 흡수한다.
  await notifyTelegramSubmission({
    db,
    studentId,
    examTitle: String(exam.title),
    score: graded.score,
    maxScore: graded.maxScore,
    needsReview: graded.needsReview,
    submittedAt: submission.submitted_at ? String(submission.submitted_at) : null,
  });

  return NextResponse.json({
    ok: true,
    submissionId: submission.id,
    score: graded.score,
    maxScore: graded.maxScore,
    needsReview: graded.needsReview,
    details: graded.details.map((d) => ({
      label: d.label,
      isCorrect: d.is_correct,
      earned: d.earned,
      needsReview: d.needs_review,
    })),
  });
}
