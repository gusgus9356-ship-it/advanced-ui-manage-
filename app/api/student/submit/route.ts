import { NextResponse } from "next/server";
import { studentSessionId } from "@/lib/server/auth";
import { isTrainingRecord } from "@/lib/server/analytics";
import { gradeSubmission, normalizeTextAnswer } from "@/lib/server/grading";
import { jsonError, readJson } from "@/lib/server/http";
import {
  buildEngramSequence,
  engramUnit,
  questionsInSection,
  schoolMatches,
  sectionClosedReason,
  sectionState,
  selectSections,
  sequentialAccess,
  type ExamSectionRow,
} from "@/lib/server/sections";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";
import { notifyTelegramSubmission } from "@/lib/server/telegram";

export const dynamic = "force-dynamic";

/**
 * 답안 제출: 서버에서 채점해 submissions/submission_answers/
 * assessments/wrong_answers에 저장한다 (Streamlit submit_and_record와 동일).
 * body: { examId, sectionId?, answers: { [questionId]: string } }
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
  const [{ data: exam }, { data: student }] = await Promise.all([
    db.from("exams").select("id,title,school,is_open").eq("id", examId).maybeSingle(),
    db.from("students").select("id,school,notes").eq("id", studentId).maybeSingle(),
  ]);
  if (!exam) return jsonError("회차를 찾을 수 없습니다.", 404);
  if (!student) return jsonError("학생 정보를 찾을 수 없습니다.", 404);
  if (!schoolMatches(String(exam.school || ""), String(student.school || ""))) {
    return jsonError("이 회차는 다른 학교 학생 대상이에요.", 403);
  }
  if (!exam.is_open) return jsonError("마감된 회차입니다.", 409);

  const { sections } = await selectSections(db, [examId]).catch(() => ({
    sections: [],
    available: false,
  }));
  const requestedSectionId = Number(body.sectionId ?? 0) || null;
  const section = sections.length
    ? sections.find((item) => item.id === requestedSectionId)
    : undefined;
  if (sections.length > 0 && !section) {
    return jsonError("DAY 섹션을 선택해서 제출해주세요.", 400);
  }
  if (section) {
    const state = sectionState(
      engramUnit(String(exam.title)) !== null ? { ...section, deadlineAt: null } : section,
      Boolean(exam.is_open),
    );
    if (state !== "open") return jsonError(sectionClosedReason(state, section.name), 409);
    if (engramUnit(String(exam.title)) !== null) {
      const [{ data: allExams }, { sections: allSections }, { data: mySubmissions }] = await Promise.all([
        db.from("exams").select("id,title,is_open"),
        selectSections(db).catch(() => ({ sections: [] as ExamSectionRow[], available: false })),
        db.from("submissions").select("section_id").eq("student_id", studentId),
      ]);
      const sectionsByExam = new Map<number, ExamSectionRow[]>();
      for (const item of allSections) {
        sectionsByExam.set(item.examId, [...(sectionsByExam.get(item.examId) ?? []), item]);
      }
      const steps = buildEngramSequence(
        (allExams ?? []).map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: Boolean(e.is_open) })),
        sectionsByExam,
      );
      const submitted = new Set(
        (mySubmissions ?? []).map((row) => Number(row.section_id)).filter(Boolean),
      );
      const access = sequentialAccess(steps, submitted).get(section.id);
      if (access?.locked) {
        return jsonError(`${access.previousLabel || "이전 DAY"}를 먼저 제출해주세요.`, 409);
      }
    }
  }

  // 본인 기존 제출이 있으면 재제출로 처리한다. 섹션 회차는 같은 DAY 제출만 갱신한다.
  let existingQuery = db
    .from("submissions")
    .select("id,assessment_id,section_id")
    .eq("exam_id", examId)
    .eq("student_id", studentId)
    .order("submitted_at", { ascending: false });
  if (section) existingQuery = existingQuery.eq("section_id", section.id);
  let existingResult = await existingQuery;
  if (existingResult.error && existingResult.error.message.includes("section_id")) {
    existingResult = (await db
      .from("submissions")
      .select("id,assessment_id")
      .eq("exam_id", examId)
      .eq("student_id", studentId)
      .order("submitted_at", { ascending: false })) as typeof existingResult;
  }
  const existingRows = (existingResult.data ?? []).filter((row) =>
    section
      ? Number((row as { section_id?: number | null }).section_id) === section.id
      : !(row as { section_id?: number | null }).section_id,
  );
  const existing = existingRows[0] ?? null;

  const { data: allQuestions, error: qError } = await db
    .from("exam_questions")
    .select("id,number,label,kind,answer,qtype,points")
    .eq("exam_id", examId)
    .order("number", { ascending: true });
  if (qError || !allQuestions || allQuestions.length === 0) {
    return jsonError("문항을 불러오지 못했습니다.", 500);
  }
  const questions = section
    ? questionsInSection(
        allQuestions.map((q) => ({ ...q, number: Number(q.number) })),
        section,
      )
    : allQuestions;
  if (questions.length === 0) return jsonError("섹션 문항을 불러오지 못했습니다.", 500);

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

  if (existing) {
    // 선생님이 서답 채점을 확정했으면 수정 불가:
    // 자동 채점 불일치는 needs_review=true이므로, 불일치인데 false면 확정된 것이다.
    const { data: prevAnswers } = await db
      .from("submission_answers")
      .select("question_id,answer,needs_review")
      .eq("submission_id", existing.id);
    const prevByQuestion = new Map((prevAnswers ?? []).map((a) => [Number(a.question_id), a]));
    const teacherConfirmed = questions.some((q) => {
      if (String(q.kind) === "객관식") return false;
      const a = prevByQuestion.get(Number(q.id));
      if (!a || a.needs_review) return false;
      return normalizeTextAnswer(String(a.answer ?? "")) !== normalizeTextAnswer(String(q.answer ?? ""));
    });
    if (teacherConfirmed) {
      return jsonError("선생님이 서술형 채점을 확정해서 답을 수정할 수 없어요.", 409);
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const assessmentKind = isTrainingRecord({ title: String(exam.title), school: String(exam.school || "") })
    ? "유형훈련"
    : "내신";
  let assessmentId: number;
  let submission: { id: number; submitted_at: string | null };
  if (existing) {
    // 재제출: 기존 제출/기록을 갱신하고 답안·오답·분석을 새로 계산한다.
    assessmentId = Number(existing.assessment_id);
    await db.from("submission_answers").delete().eq("submission_id", existing.id);
    if (assessmentId) await db.from("wrong_answers").delete().eq("assessment_id", assessmentId);
    await db.from("wrong_analyses").delete().eq("submission_id", existing.id);
    if (assessmentId) {
      await db
        .from("assessments")
        .update({ score: graded.score, max_score: graded.maxScore, taken_at: today, kind: assessmentKind })
        .eq("id", assessmentId);
    }
    const { data: updated, error: uError } = await db
      .from("submissions")
      .update({
        score: graded.score,
        max_score: graded.maxScore,
        needs_review: graded.needsReview,
        submitted_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .eq("student_id", studentId)
      .select("id,submitted_at")
      .single();
    if (uError || !updated) return jsonError(`재제출 저장 실패: ${uError?.message ?? ""}`, 500);
    submission = updated;
  } else {
    const { data: assessment, error: aError } = await db
      .from("assessments")
      .insert({
        student_id: studentId,
        title: section ? `${String(exam.title)} ${section.name}` : String(exam.title),
        kind: assessmentKind,
        score: graded.score,
        max_score: graded.maxScore,
        taken_at: today,
      })
      .select("id")
      .single();
    if (aError || !assessment) return jsonError(`기록 저장 실패: ${aError?.message ?? ""}`, 500);
    assessmentId = Number(assessment.id);
    const submissionRow: Record<string, unknown> = {
      exam_id: examId,
      student_id: studentId,
      score: graded.score,
      max_score: graded.maxScore,
      needs_review: graded.needsReview,
      assessment_id: assessmentId,
    };
    if (section) submissionRow.section_id = section.id;
    const { data: inserted, error: sError } = await db
      .from("submissions")
      .insert(submissionRow)
      .select("id,submitted_at")
      .single();
    if (sError || !inserted) return jsonError(`제출 저장 실패: ${sError?.message ?? ""}`, 500);
    submission = inserted;
  }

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
        assessment_id: assessmentId,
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
  // 파이프라인 테스트 학생 제출은 실제 알림을 보내지 않는다.
  const isPipelineTest = String(student.notes || "") === "pipeline-test";
  const telegram = isPipelineTest
    ? { ok: false }
    : await notifyTelegramSubmission({
    db,
    studentId,
    examTitle: section ? `${String(exam.title)} ${section.name}` : String(exam.title),
    score: graded.score,
    maxScore: graded.maxScore,
    needsReview: graded.needsReview,
    submittedAt: submission.submitted_at ? String(submission.submitted_at) : null,
    isResubmit: Boolean(existing),
  });

  return NextResponse.json({
    ok: true,
    submissionId: submission.id,
    score: graded.score,
    maxScore: graded.maxScore,
    needsReview: graded.needsReview,
    isResubmit: Boolean(existing),
    sectionId: section?.id ?? null,
    sectionName: section?.name ?? "",
    telegramNotified: telegram.ok,
    details: graded.details.map((d) => ({
      label: d.label,
      kind: String(questionById.get(d.question_id)?.kind ?? ""),
      qtype: String(questionById.get(d.question_id)?.qtype || "기타"),
      myAnswer: d.answer,
      isCorrect: d.is_correct,
      earned: d.earned,
      needsReview: d.needs_review,
    })),
  });
}
