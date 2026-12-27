import { NextResponse } from "next/server";
import { studentSessionId } from "@/lib/server/auth";
import { normalizeTextAnswer, objectiveAnswerCount } from "@/lib/server/grading";
import { jsonError } from "@/lib/server/http";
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
  let submissionsQuery = await db
    .from("submissions")
    .select("id,exam_id,score,max_score,needs_review,submitted_at,section_id")
    .eq("student_id", studentId)
    .order("submitted_at", { ascending: false });
  if (submissionsQuery.error && submissionsQuery.error.message.includes("section_id")) {
    submissionsQuery = (await db
      .from("submissions")
      .select("id,exam_id,score,max_score,needs_review,submitted_at")
      .eq("student_id", studentId)
      .order("submitted_at", { ascending: false })) as typeof submissionsQuery;
  }
  const submissions = submissionsQuery.data;
  if (error) return jsonError(`회차 조회 실패: ${error.message}`, 500);

  const { sections: allSections } = await selectSections(db).catch(() => ({
    sections: [] as ExamSectionRow[],
    available: false,
  }));
  const sectionsByExam = new Map<number, ExamSectionRow[]>();
  for (const section of allSections) {
    sectionsByExam.set(section.examId, [...(sectionsByExam.get(section.examId) ?? []), section]);
  }

  // 섹션 없는 회차 제출과 섹션 제출을 따로 기준으로 삼는다.
  const submissionByExam = new Map<number, Record<string, unknown>>();
  const submissionBySection = new Map<number, Record<string, unknown>>();
  const submittedExamIds = new Set<number>();
  for (const sub of submissions ?? []) {
    const examId = Number(sub.exam_id);
    submittedExamIds.add(examId);
    const sectionId = (sub as { section_id?: number | null }).section_id;
    if (sectionId) {
      if (!submissionBySection.has(Number(sectionId))) {
        submissionBySection.set(Number(sectionId), sub as Record<string, unknown>);
      }
    } else if (!submissionByExam.has(examId)) {
      submissionByExam.set(examId, sub as Record<string, unknown>);
    }
  }

  const engramSteps = buildEngramSequence(
    (exams ?? []).map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: Boolean(e.is_open) })),
    sectionsByExam,
  );
  const accessBySection = sequentialAccess(engramSteps, new Set(submissionBySection.keys()));

  const visible = (exams ?? []).filter((e) => {
    const examSections = sectionsByExam.get(Number(e.id)) ?? [];
    const hasOpenSection = examSections.some(
      (section) =>
        sectionState(
          engramUnit(String(e.title)) !== null ? { ...section, deadlineAt: null } : section,
          Boolean(e.is_open),
        ) === "open",
    );
    const visibleState =
      examSections.length > 0
        ? Boolean(e.is_open) || submittedExamIds.has(Number(e.id))
        : Boolean(e.is_open) || submissionByExam.has(Number(e.id));
    return (
      visibleState &&
      (schoolMatches(String(e.school || ""), String(student.school || "")) ||
        submittedExamIds.has(Number(e.id))) &&
      (examSections.length === 0 || hasOpenSection || submittedExamIds.has(Number(e.id)) || Boolean(e.is_open))
    );
  }).sort((a, b) => {
    const unitA = engramUnit(String(a.title));
    const unitB = engramUnit(String(b.title));
    if (unitA !== null && unitB !== null) return unitA - unitB;
    if (unitA !== null) return -1;
    if (unitB !== null) return 1;
    return 0;
  });
  const examIds = visible.map((e) => e.id);
  const submissionIds = (submissions ?? []).map((s) => Number(s.id));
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
      const examSections = sectionsByExam.get(Number(e.id)) ?? [];
      const publicQuestion = (q: Record<string, unknown>) => ({
        id: Number(q.id),
        number: Number(q.number),
        label: String(q.label),
        kind: String(q.kind),
        qtype: String(q.qtype || "기타"),
        points: Number(q.points),
        answerCount: String(q.kind) === "객관식" ? objectiveAnswerCount(String(q.answer ?? "")) : 0,
      });
      const submissionView = (
        row: Record<string, unknown> | undefined,
        scopedQuestions: Record<string, unknown>[],
        canEdit: boolean,
        blockedReason: string,
      ) => {
        if (!row) return null;
        const rowAnswers = answersBySubmission.get(Number(row.id)) ?? [];
        const byQuestion = new Map(rowAnswers.map((a) => [Number(a.question_id), a]));
        return {
          score: Number(row.score),
          maxScore: Number(row.max_score),
          needsReview: Boolean(row.needs_review),
          submittedAt: String(row.submitted_at ?? ""),
          editable: canEdit,
          editBlockedReason: canEdit ? "" : blockedReason,
          answers: Object.fromEntries(rowAnswers.map((a) => [String(a.question_id), String(a.answer ?? "")])),
          details: scopedQuestions.map((q) => {
            const a = byQuestion.get(Number(q.id));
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
        };
      };
      const sectionViews = examSections.map((section) => {
        const scoped = questionsInSection(
          examQuestions.map((q) => ({ ...(q as unknown as Record<string, unknown>), number: Number(q.number) })),
          section,
        ) as Record<string, unknown>[];
        const row = submissionBySection.get(section.id);
        const rowAnswers = row ? answersBySubmission.get(Number(row.id)) ?? [] : [];
        const byQuestion = new Map(rowAnswers.map((a) => [Number(a.question_id), a]));
        const confirmed = scoped.some((q) => {
          if (String(q.kind) === "객관식") return false;
          const a = byQuestion.get(Number(q.id));
          if (!a || a.needs_review) return false;
          return normalizeTextAnswer(String(a.answer ?? "")) !== normalizeTextAnswer(String(q.answer ?? ""));
        });
        const access = accessBySection.get(section.id);
        const sequentialLocked = Boolean(access?.locked);
        const state = sequentialLocked
          ? "section-closed"
          : sectionState(
              engramUnit(String(e.title)) !== null ? { ...section, deadlineAt: null } : section,
              Boolean(e.is_open),
            );
        const canEdit = state === "open" && !confirmed;
        const lockedReason = sequentialLocked
          ? `${access?.previousLabel || "이전 DAY"}를 제출하면 열려요.`
          : sectionClosedReason(state, section.name);
        return {
          id: section.id,
          name: section.name,
          startNumber: section.startNumber,
          endNumber: section.endNumber,
          isOpen: state === "open",
          masterOpen: Boolean(e.is_open) && section.isOpen,
          isCurrent: Boolean(access?.isCurrent),
          sequentialLocked,
          deadlineAt: engramUnit(String(e.title)) !== null ? null : section.deadlineAt,
          closedReason: lockedReason,
          questions: scoped.map(publicQuestion),
          submission: submissionView(
            row,
            scoped,
            canEdit,
            confirmed
              ? "선생님이 서술형 채점을 확정해서 답을 수정할 수 없어요."
              : lockedReason,
          ),
        };
      });
      return {
        id: Number(e.id),
        title: String(e.title),
        school: String(e.school || ""),
        isOpen:
          engramUnit(String(e.title)) !== null && sectionViews.length > 0
            ? sectionViews.some((section) => section.isOpen)
            : Boolean(e.is_open),
        deadlineAt:
          engramUnit(String(e.title)) !== null
            ? null
            : (e as { deadline_at?: string | null }).deadline_at
              ? String((e as { deadline_at?: string | null }).deadline_at)
              : null,
        alreadySubmitted: Boolean(sub) || sectionViews.some((section) => section.submission),
        questions: examQuestions.map((q) => publicQuestion(q as Record<string, unknown>)),
        sections: sectionViews,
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
