import type { SupabaseClient } from "@supabase/supabase-js";
import { gradeSubmission, normalizeTextAnswer, type GradableQuestion } from "./grading";
import { selectAllRows } from "./paginate";
import { questionsInSection, selectSections } from "./sections";

interface Row {
  [key: string]: unknown;
}

function mustOk(error: { message: string } | null, label: string): void {
  if (error) throw new Error(`${label} 실패: ${error.message}`);
}

/**
 * 정답표 수정 후 회차의 모든 제출을 재채점한다.
 * - 객관식(복수 정답 포함): 새 정답표로 다시 채점
 * - 서답형: 모범답안과 일치하면 만점, 불일치면 확인 대기.
 *   단, 선생님이 부분점수를 확정했던 답안(이전 정답표 기준 불일치인데
 *   needs_review=false)은 확정 점수를 유지한다.
 * - submissions / assessments / wrong_answers를 함께 갱신하고,
 *   기존 오답 분석은 낡은 내용이 되므로 지운다.
 * - 모든 제출의 재채점 결과를 먼저 계산(검증)한 뒤 적용한다.
 *   적용 중 오류는 삼키지 않고 던져 호출 쪽이 실패로 알 수 있게 한다.
 *   (DB 트랜잭션이 없어 중간 실패 시 일부만 적용될 수 있다. 다시 실행하면 수렴한다.)
 */
export async function regradeExam(
  db: SupabaseClient,
  examId: number,
  oldQuestions?: GradableQuestion[],
): Promise<{ submissionCount: number; maxScore: number }> {
  const questionRows = await selectAllRows(
    db,
    "exam_questions",
    "id,number,label,kind,answer,qtype,points",
    {
      order: [{ column: "number", ascending: true }],
      apply: (query) => query.eq("exam_id", examId),
    },
  );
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

  const { data: exam, error: examError } = await db
    .from("exams")
    .select("title")
    .eq("id", examId)
    .maybeSingle();
  mustOk(examError, "회차 조회");
  const examTitle = String(exam?.title ?? "");

  let submissions: Row[];
  try {
    submissions = (await selectAllRows(
      db,
      "submissions",
      "id,student_id,assessment_id,section_id",
      { apply: (query) => query.eq("exam_id", examId) },
    )) as Row[];
  } catch (err) {
    if (!(err instanceof Error) || !err.message.includes("section_id")) throw err;
    submissions = (await selectAllRows(db, "submissions", "id,student_id,assessment_id", {
      apply: (query) => query.eq("exam_id", examId),
    })) as Row[];
  }
  const { sections } = await selectSections(db, [examId]).catch(() => ({
    sections: [],
    available: false,
  }));
  const sectionById = new Map(sections.map((section) => [section.id, section]));

  // 1단계: 전부 읽고 계산만 한다. 여기서 실패하면 아무것도 바뀌지 않는다.
  interface Plan {
    submission: Row;
    details: ReturnType<typeof gradeSubmission>["details"];
    gradedMaxScore: number;
    prevByQuestion: Map<number, Row>;
    staleAnswerIds: number[];
    score: number;
    needsReview: boolean;
  }
  const plans: Plan[] = [];
  for (const sub of submissions) {
    const prevAnswers = (await selectAllRows(
      db,
      "submission_answers",
      "id,question_id,answer,is_correct,earned,needs_review",
      { apply: (query) => query.eq("submission_id", sub.id) },
    )) as Row[];
    const prevByQuestion = new Map(prevAnswers.map((a) => [Number(a.question_id), a]));
    const answers: Record<number, string> = {};
    for (const a of prevAnswers) answers[Number(a.question_id)] = String(a.answer ?? "");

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
    }
    const validIds = new Set(targetQuestions.map((q) => q.id));
    plans.push({
      submission: sub,
      details: graded.details,
      gradedMaxScore: graded.maxScore,
      prevByQuestion,
      staleAnswerIds: prevAnswers
        .filter((a) => !validIds.has(Number(a.question_id)))
        .map((a) => Number(a.id)),
      score: Math.round(score * 100) / 100,
      needsReview,
    });
  }

  // 2단계: 적용. 오류는 전부 던진다.
  for (const plan of plans) {
    const sub = plan.submission;
    for (const detail of plan.details) {
      const prev = plan.prevByQuestion.get(detail.question_id);
      if (prev) {
        const { error } = await db
          .from("submission_answers")
          .update({
            is_correct: detail.is_correct,
            earned: detail.earned,
            needs_review: detail.needs_review,
          })
          .eq("id", prev.id);
        mustOk(error, "답안 재채점 저장");
      } else {
        const { error } = await db.from("submission_answers").insert({
          submission_id: sub.id,
          question_id: detail.question_id,
          answer: detail.answer,
          is_correct: detail.is_correct,
          earned: detail.earned,
          needs_review: detail.needs_review,
        });
        mustOk(error, "답안 재채점 저장");
      }
    }
    // 문항이 삭제된 경우 남은 답안 행 정리
    if (plan.staleAnswerIds.length > 0) {
      const { error } = await db
        .from("submission_answers")
        .delete()
        .in("id", plan.staleAnswerIds);
      mustOk(error, "삭제된 문항 답안 정리");
    }

    const { error: subError } = await db
      .from("submissions")
      .update({ score: plan.score, max_score: plan.gradedMaxScore, needs_review: plan.needsReview })
      .eq("id", sub.id);
    mustOk(subError, "제출 점수 갱신");
    const assessmentId = Number(sub.assessment_id) || null;
    if (assessmentId) {
      const { error: assessmentError } = await db
        .from("assessments")
        .update({ score: plan.score, max_score: plan.gradedMaxScore })
        .eq("id", assessmentId);
      mustOk(assessmentError, "기록 점수 갱신");
      const { error: wrongDeleteError } = await db
        .from("wrong_answers")
        .delete()
        .eq("assessment_id", assessmentId);
      mustOk(wrongDeleteError, "오답 기록 갱신");
      const wrongRows = plan.details
        .filter((d) => !d.is_correct)
        .map((d) => ({
          student_id: Number(sub.student_id),
          assessment_id: assessmentId,
          qtype: String(questionById.get(d.question_id)?.qtype || "기타"),
          topic: examTitle,
          count: 1,
          note: `${d.label}번 오답${d.needs_review ? " (서답 확인 대기)" : ""}`,
        }));
      if (wrongRows.length > 0) {
        const { error: wrongInsertError } = await db.from("wrong_answers").insert(wrongRows);
        mustOk(wrongInsertError, "오답 기록 저장");
      }
    }
    const { error: analysisError } = await db
      .from("wrong_analyses")
      .delete()
      .eq("submission_id", sub.id);
    mustOk(analysisError, "오답 분석 정리");
  }

  return { submissionCount: submissions.length, maxScore };
}

/** 회차와 연결된 제출·기록을 모두 지운다 (영구 삭제용). */
export async function deleteExamCascade(db: SupabaseClient, examId: number): Promise<void> {
  const submissions = await selectAllRows(db, "submissions", "id,assessment_id", {
    apply: (query) => query.eq("exam_id", examId),
  });
  const submissionIds = submissions.map((s) => Number(s.id));
  const assessmentIds = submissions
    .map((s) => Number(s.assessment_id))
    .filter((id) => id > 0);
  if (submissionIds.length > 0) {
    mustOk(
      (await db.from("submission_answers").delete().in("submission_id", submissionIds)).error,
      "답안 삭제",
    );
    mustOk(
      (await db.from("wrong_analyses").delete().in("submission_id", submissionIds)).error,
      "오답 분석 삭제",
    );
  }
  if (assessmentIds.length > 0) {
    mustOk(
      (await db.from("wrong_answers").delete().in("assessment_id", assessmentIds)).error,
      "오답 기록 삭제",
    );
  }
  mustOk((await db.from("submissions").delete().eq("exam_id", examId)).error, "제출 삭제");
  if (assessmentIds.length > 0) {
    mustOk(
      (await db.from("assessments").delete().in("id", assessmentIds)).error,
      "기록 삭제",
    );
  }
  // synced_files/exam_sections는 스키마 버전에 따라 없을 수 있어 오류를 무시한다.
  await db.from("synced_files").delete().eq("exam_id", examId);
  await db.from("exam_sections").delete().eq("exam_id", examId);
  mustOk((await db.from("exam_questions").delete().eq("exam_id", examId)).error, "문항 삭제");
  const { error } = await db.from("exams").delete().eq("id", examId);
  if (error) throw new Error(`회차 삭제 실패: ${error.message}`);
}

export type { Row };
