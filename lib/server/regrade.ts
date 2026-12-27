import type { SupabaseClient } from "@supabase/supabase-js";
import { gradeSubmission, normalizeTextAnswer, type GradableQuestion } from "./grading";
import { questionsInSection, selectSections } from "./sections";

interface Row {
  [key: string]: unknown;
}

/**
 * 정답표 수정 후 회차의 모든 제출을 재채점한다.
 * - 객관식(복수 정답 포함): 새 정답표로 다시 채점
 * - 서답형: 모범답안과 일치하면 만점, 불일치면 확인 대기.
 *   단, 선생님이 부분점수를 확정했던 답안(이전 정답표 기준 불일치인데
 *   needs_review=false)은 확정 점수를 유지한다.
 * - submissions / assessments / wrong_answers를 함께 갱신하고,
 *   기존 오답 분석은 낡은 내용이 되므로 지운다.
 */
export async function regradeExam(
  db: SupabaseClient,
  examId: number,
  oldQuestions?: GradableQuestion[],
): Promise<{ submissionCount: number; maxScore: number }> {
  const { data: questionRows, error: qError } = await db
    .from("exam_questions")
    .select("id,number,label,kind,answer,qtype,points")
    .eq("exam_id", examId)
    .order("number", { ascending: true });
  if (qError || !questionRows) throw new Error(`문항 조회 실패: ${qError?.message ?? ""}`);
  const questions: (GradableQuestion & { number: number })[] = questionRows.map((q) => ({
    id: Number(q.id),
    number: Number(q.number),
    label: String(q.label),
    kind: String(q.kind),
    answer: String(q.answer ?? ""),
    qtype: String(q.qtype || "기타"),
    points: Number(q.points),
  }));
  const maxScore = Math.round(questions.reduce((a, q) => a + q.points, 0) * 100) / 100;
  const oldById = new Map((oldQuestions ?? []).map((q) => [q.id, q]));
  const questionById = new Map(questions.map((q) => [q.id, q]));

  const { data: exam } = await db.from("exams").select("title").eq("id", examId).maybeSingle();
  const examTitle = String(exam?.title ?? "");

  let submissionsQuery = await db
    .from("submissions")
    .select("id,student_id,assessment_id,section_id")
    .eq("exam_id", examId);
  if (submissionsQuery.error && submissionsQuery.error.message.includes("section_id")) {
    submissionsQuery = (await db
      .from("submissions")
      .select("id,student_id,assessment_id")
      .eq("exam_id", examId)) as typeof submissionsQuery;
  }
  const { data: submissions, error: sError } = submissionsQuery;
  if (sError) throw new Error(`제출 조회 실패: ${sError.message}`);
  const { sections } = await selectSections(db, [examId]).catch(() => ({
    sections: [],
    available: false,
  }));
  const sectionById = new Map(sections.map((section) => [section.id, section]));

  for (const sub of submissions ?? []) {
    const { data: prevAnswers } = await db
      .from("submission_answers")
      .select("id,question_id,answer,is_correct,earned,needs_review")
      .eq("submission_id", sub.id);
    const prevByQuestion = new Map((prevAnswers ?? []).map((a) => [Number(a.question_id), a]));
    const answers: Record<number, string> = {};
    for (const a of prevAnswers ?? []) answers[Number(a.question_id)] = String(a.answer ?? "");

    // 섹션 제출은 그 DAY 범위만 재채점한다. 다른 DAY 답안을 만들지 않는다.
    const sectionId = (sub as { section_id?: number | null }).section_id;
    const section = sectionId ? sectionById.get(Number(sectionId)) : undefined;
    const targetQuestions = section ? questionsInSection(questions, section) : questions;
    const graded = gradeSubmission(targetQuestions, answers);
    let score = 0;
    let needsReview = false;
    for (const detail of graded.details) {
      const q = questionById.get(detail.question_id);
      const prev = prevByQuestion.get(detail.question_id);
      if (q && q.kind !== "객관식" && prev && !prev.needs_review && !detail.is_correct) {
        // 선생님 확정 여부: 이전 정답표 기준으로도 불일치였는데 확인 대기가 아니었다면 확정된 것
        const old = oldById.get(q.id);
        const wasMismatch = old
          ? normalizeTextAnswer(String(prev.answer ?? "")) !== normalizeTextAnswer(old.answer)
          : Number(prev.earned) > 0 && Number(prev.earned) < q.points;
        if (wasMismatch) {
          detail.earned = Math.min(q.points, Number(prev.earned) || 0);
          detail.is_correct = q.points > 0 && detail.earned >= q.points;
          detail.needs_review = false;
        }
      }
      score += detail.earned;
      needsReview = needsReview || detail.needs_review;
      if (prev) {
        await db
          .from("submission_answers")
          .update({
            is_correct: detail.is_correct,
            earned: detail.earned,
            needs_review: detail.needs_review,
          })
          .eq("id", prev.id);
      } else {
        await db.from("submission_answers").insert({
          submission_id: sub.id,
          question_id: detail.question_id,
          answer: detail.answer,
          is_correct: detail.is_correct,
          earned: detail.earned,
          needs_review: detail.needs_review,
        });
      }
    }
    // 문항이 삭제된 경우 남은 답안 행 정리
    const validIds = new Set(targetQuestions.map((q) => q.id));
    const stale = (prevAnswers ?? []).filter((a) => !validIds.has(Number(a.question_id)));
    if (stale.length > 0) {
      await db.from("submission_answers").delete().in("id", stale.map((a) => a.id));
    }

    score = Math.round(score * 100) / 100;
    await db
      .from("submissions")
      .update({ score, max_score: graded.maxScore, needs_review: needsReview })
      .eq("id", sub.id);
    const assessmentId = Number(sub.assessment_id) || null;
    if (assessmentId) {
      await db.from("assessments").update({ score, max_score: graded.maxScore }).eq("id", assessmentId);
      await db.from("wrong_answers").delete().eq("assessment_id", assessmentId);
      const wrongRows = graded.details
        .filter((d) => !d.is_correct)
        .map((d) => ({
          student_id: Number(sub.student_id),
          assessment_id: assessmentId,
          qtype: String(questionById.get(d.question_id)?.qtype || "기타"),
          topic: examTitle,
          count: 1,
          note: `${d.label}번 오답${d.needs_review ? " (서답 확인 대기)" : ""}`,
        }));
      if (wrongRows.length > 0) await db.from("wrong_answers").insert(wrongRows);
    }
    await db.from("wrong_analyses").delete().eq("submission_id", sub.id);
  }

  return { submissionCount: (submissions ?? []).length, maxScore };
}

/** 회차와 연결된 제출·기록을 모두 지운다 (영구 삭제용). */
export async function deleteExamCascade(db: SupabaseClient, examId: number): Promise<void> {
  const { data: submissions } = await db
    .from("submissions")
    .select("id,assessment_id")
    .eq("exam_id", examId);
  const submissionIds = (submissions ?? []).map((s) => Number(s.id));
  const assessmentIds = (submissions ?? [])
    .map((s) => Number(s.assessment_id))
    .filter((id) => id > 0);
  if (submissionIds.length > 0) {
    await db.from("submission_answers").delete().in("submission_id", submissionIds);
    await db.from("wrong_analyses").delete().in("submission_id", submissionIds);
  }
  if (assessmentIds.length > 0) {
    await db.from("wrong_answers").delete().in("assessment_id", assessmentIds);
  }
  await db.from("submissions").delete().eq("exam_id", examId);
  if (assessmentIds.length > 0) {
    await db.from("assessments").delete().in("id", assessmentIds);
  }
  await db.from("synced_files").delete().eq("exam_id", examId);
  // exam_sections는 FK cascade로 지워지지만, 테이블이 없을 수도 있어 오류를 무시한다.
  await db.from("exam_sections").delete().eq("exam_id", examId);
  await db.from("exam_questions").delete().eq("exam_id", examId);
  const { error } = await db.from("exams").delete().eq("id", examId);
  if (error) throw new Error(`회차 삭제 실패: ${error.message}`);
}

export type { Row };
