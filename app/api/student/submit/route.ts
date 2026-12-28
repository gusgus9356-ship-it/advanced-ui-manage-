import { NextResponse } from "next/server";
import { studentSessionId } from "@/lib/server/auth";
import { isTrainingRecord } from "@/lib/server/analytics";
import { gradeSubmission, normalizeTextAnswer } from "@/lib/server/grading";
import { jsonError, readJson } from "@/lib/server/http";
import { selectAllRows } from "@/lib/server/paginate";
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
 * 회차(DAY 섹션)당 총 제출 횟수 상한. 최초 제출 + 수정 2회.
 * 제출 후 틀린 문항만 표시되는 구조에서 재제출을 반복해 정답을
 * 추출하는 것을 막는다. 정답 자체는 계속 비공개다.
 */
const MAX_SUBMISSIONS = 3;

type Row = Record<string, unknown>;

/**
 * 답안 제출: 서버에서 채점해 submissions/submission_answers/
 * assessments/wrong_answers에 저장한다.
 * body: { examId, sectionId?, answers: { [questionId]: string } }
 *
 * 저장 순서(비원자성 완화): 기존 답안·오답을 스냅샷으로 들고 있다가
 * 새 답안 upsert → 새 오답 삽입/옛 오답 삭제 → 기록·제출 갱신 순으로 쓰고,
 * 중간에 실패하면 스냅샷으로 되돌린다. 삭제부터 하지 않으므로 실패해도
 * 기존 제출이 사라지지 않는다.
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
  // deadline_at/deleted_at 컬럼이 없는 구 스키마면 그 컬럼만 빼고 조회한다.
  let exam: Row | null = null;
  {
    let columns = ["id", "title", "school", "is_open", "deadline_at", "deleted_at"];
    for (;;) {
      const result = await db
        .from("exams")
        .select(columns.join(","))
        .eq("id", examId)
        .maybeSingle();
      if (!result.error) {
        exam = (result.data ?? null) as Row | null;
        break;
      }
      const missing = ["deadline_at", "deleted_at"].find(
        (column) => columns.includes(column) && result.error.message.includes(column),
      );
      if (!missing) return jsonError(`회차 조회 실패: ${result.error.message}`, 500);
      columns = columns.filter((column) => column !== missing);
    }
  }
  const { data: student, error: studentError } = await db
    .from("students")
    .select("id,school,notes")
    .eq("id", studentId)
    .maybeSingle();
  if (studentError) return jsonError(`학생 조회 실패: ${studentError.message}`, 500);
  if (!exam || exam.deleted_at) return jsonError("회차를 찾을 수 없습니다.", 404);
  if (!student) return jsonError("학생 정보를 찾을 수 없습니다.", 404);
  if (!schoolMatches(String(exam.school || ""), String(student.school || ""))) {
    return jsonError("이 회차는 다른 학교 학생 대상이에요.", 403);
  }
  if (!exam.is_open) return jsonError("마감된 회차입니다.", 409);
  const isEngram = engramUnit(String(exam.title)) !== null;
  // 마감일이 지난 회차는 열려 있어도 제출을 받지 않는다(섹션 마감과 같은 의미).
  // 다시 열려면 선생님이 마감일을 연장/삭제해야 한다. ENGRAM은 순차 진도로
  // 관리하므로 마감일을 적용하지 않는다.
  if (
    !isEngram &&
    exam.deadline_at &&
    new Date(String(exam.deadline_at)).getTime() < Date.now()
  ) {
    return jsonError("마감일이 지난 회차라 제출할 수 없어요.", 409);
  }

  const { sections } = await selectSections(db, [examId]).catch(() => ({
    sections: [] as ExamSectionRow[],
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
      isEngram ? { ...section, deadlineAt: null } : section,
      Boolean(exam.is_open),
    );
    if (state !== "open") return jsonError(sectionClosedReason(state, section.name), 409);
    if (isEngram) {
      const [allExams, { sections: allSections }, mySubmissions] = await Promise.all([
        selectAllRows(db, "exams", "id,title,is_open"),
        selectSections(db).catch(() => ({ sections: [] as ExamSectionRow[], available: false })),
        selectAllRows(db, "submissions", "section_id", {
          apply: (query) => query.eq("student_id", studentId),
        }).catch(() => [] as Row[]),
      ]);
      const sectionsByExam = new Map<number, ExamSectionRow[]>();
      for (const item of allSections) {
        sectionsByExam.set(item.examId, [...(sectionsByExam.get(item.examId) ?? []), item]);
      }
      const steps = buildEngramSequence(
        allExams.map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: Boolean(e.is_open) })),
        sectionsByExam,
      );
      const submitted = new Set(
        mySubmissions.map((row) => Number(row.section_id)).filter(Boolean),
      );
      const access = sequentialAccess(steps, submitted).get(section.id);
      if (access?.locked) {
        return jsonError(`${access.previousLabel || "이전 DAY"}를 먼저 제출해주세요.`, 409);
      }
    }
  }

  // 본인 기존 제출이 있으면 재제출로 처리한다. 섹션 회차는 같은 DAY 제출만 갱신한다.
  // submit_count(schema_v11)가 없으면 횟수를 셀 수 없어 제한 없이 기존처럼 동작한다.
  let existingRowsAll: Row[];
  {
    let columns = [
      "id",
      "assessment_id",
      "section_id",
      "score",
      "max_score",
      "needs_review",
      "submitted_at",
      "submit_count",
    ];
    for (;;) {
      try {
        existingRowsAll = (await selectAllRows(db, "submissions", columns.join(","), {
          order: [{ column: "submitted_at", ascending: false }],
          apply: (query) => query.eq("exam_id", examId).eq("student_id", studentId),
        })) as Row[];
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const missing = ["section_id", "submit_count"].find(
          (column) => columns.includes(column) && message.includes(column),
        );
        if (!missing) return jsonError(message, 500);
        columns = columns.filter((column) => column !== missing);
      }
    }
  }
  const existingRows = existingRowsAll.filter((row) =>
    section ? Number(row.section_id) === section.id : !row.section_id,
  );
  const existing = existingRows[0] ?? null;
  const submitCountKnown = Boolean(existing && "submit_count" in existing);
  const currentSubmitCount = submitCountKnown
    ? Math.max(1, Number(existing?.submit_count) || 1)
    : null;
  if (existing && currentSubmitCount !== null && currentSubmitCount >= MAX_SUBMISSIONS) {
    return NextResponse.json(
      {
        ok: false,
        message: `제출 횟수(${MAX_SUBMISSIONS}회)를 모두 사용해서 더 이상 수정할 수 없어요. 선생님께 문의해주세요.`,
        submissionCount: currentSubmitCount,
        remainingSubmissions: 0,
        maxSubmissions: MAX_SUBMISSIONS,
      },
      { status: 409 },
    );
  }

  let allQuestions: Row[];
  try {
    allQuestions = (await selectAllRows(
      db,
      "exam_questions",
      "id,number,label,kind,answer,qtype,points",
      {
        order: [{ column: "number", ascending: true }],
        apply: (query) => query.eq("exam_id", examId),
      },
    )) as Row[];
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "문항을 불러오지 못했습니다.", 500);
  }
  if (allQuestions.length === 0) return jsonError("문항을 불러오지 못했습니다.", 500);
  const questions: Row[] = section
    ? (questionsInSection(
        allQuestions.map((q) => ({ ...q, number: Number(q.number) })),
        section,
      ) as Row[])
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
  const questionById = new Map(questions.map((q) => [Number(q.id), q]));
  const today = new Date().toISOString().slice(0, 10);
  const assessmentKind = isTrainingRecord({ title: String(exam.title), school: String(exam.school || "") })
    ? "유형훈련"
    : "내신";
  const warnings: string[] = [];

  const answerRowsFor = (submissionId: number) =>
    graded.details.map((d) => ({
      submission_id: submissionId,
      question_id: d.question_id,
      answer: d.answer,
      is_correct: d.is_correct,
      earned: d.earned,
      needs_review: d.needs_review,
    }));
  const wrongRowsFor = (assessmentId: number) =>
    graded.details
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

  let assessmentId: number;
  let submission: { id: number; submitted_at: string | null };
  let newSubmitCount: number | null;

  if (existing) {
    assessmentId = Number(existing.assessment_id) || 0;
    const existingId = Number(existing.id);

    // 스냅샷: 실패 시 되돌릴 기존 답안·오답·기록
    const prevAnswers = (await selectAllRows(
      db,
      "submission_answers",
      "id,question_id,answer,is_correct,earned,needs_review",
      { apply: (query) => query.eq("submission_id", existingId) },
    ).catch(() => null)) as Row[] | null;
    if (!prevAnswers) return jsonError("기존 답안을 불러오지 못했습니다.", 500);

    // 선생님이 서답 채점을 확정했으면 수정 불가:
    // 자동 채점 불일치는 needs_review=true이므로, 불일치인데 false면 확정된 것이다.
    const prevByQuestion = new Map(prevAnswers.map((a) => [Number(a.question_id), a]));
    const teacherConfirmed = questions.some((q) => {
      if (String(q.kind) === "객관식") return false;
      const a = prevByQuestion.get(Number(q.id));
      if (!a || a.needs_review) return false;
      return normalizeTextAnswer(String(a.answer ?? "")) !== normalizeTextAnswer(String(q.answer ?? ""));
    });
    if (teacherConfirmed) {
      return jsonError("선생님이 서술형 채점을 확정해서 답을 수정할 수 없어요.", 409);
    }

    const prevWrongs = assessmentId
      ? ((await selectAllRows(
          db,
          "wrong_answers",
          "id,student_id,assessment_id,qtype,topic,count,note",
          { apply: (query) => query.eq("assessment_id", assessmentId) },
        ).catch(() => null)) as Row[] | null)
      : [];
    if (!prevWrongs) return jsonError("기존 오답 기록을 불러오지 못했습니다.", 500);
    let prevAssessment: Row | null = null;
    if (assessmentId) {
      const { data, error } = await db
        .from("assessments")
        .select("score,max_score,taken_at,kind")
        .eq("id", assessmentId)
        .maybeSingle();
      if (error) return jsonError(`기록 조회 실패: ${error.message}`, 500);
      prevAssessment = (data ?? null) as Row | null;
    }

    const prevAnswerRows = prevAnswers.map((a) => ({
      submission_id: existingId,
      question_id: Number(a.question_id),
      answer: a.answer,
      is_correct: a.is_correct,
      earned: a.earned,
      needs_review: a.needs_review,
    }));
    const restoreAnswers = async () => {
      // 새 답안 중 기존에 없던 문항 행을 지우고 기존 답안을 되돌린다.
      const prevQuestionIds = new Set(prevAnswerRows.map((row) => row.question_id));
      const extraIds = graded.details
        .map((d) => d.question_id)
        .filter((questionId) => !prevQuestionIds.has(questionId));
      if (extraIds.length > 0) {
        await db
          .from("submission_answers")
          .delete()
          .eq("submission_id", existingId)
          .in("question_id", extraIds);
      }
      if (prevAnswerRows.length === 0) return;
      const upsert = await db
        .from("submission_answers")
        .upsert(prevAnswerRows, { onConflict: "submission_id,question_id" });
      if (upsert.error) {
        await db.from("submission_answers").delete().eq("submission_id", existingId);
        await db.from("submission_answers").insert(prevAnswerRows);
      }
    };
    let insertedWrongIds: number[] = [];
    let oldWrongsDeleted = false;
    const restoreWrongs = async () => {
      if (insertedWrongIds.length > 0) {
        await db.from("wrong_answers").delete().in("id", insertedWrongIds);
        insertedWrongIds = [];
      }
      if (oldWrongsDeleted && prevWrongs.length > 0) {
        await db.from("wrong_answers").insert(
          prevWrongs.map(({ id: _id, ...row }) => row),
        );
        oldWrongsDeleted = false;
      }
    };
    const restoreAssessment = async () => {
      if (assessmentId && prevAssessment) {
        await db.from("assessments").update(prevAssessment).eq("id", assessmentId);
      }
    };
    const fail = async (message: string, status = 500) => {
      await restoreWrongs();
      await restoreAssessment();
      await restoreAnswers();
      return jsonError(message, status);
    };

    // 1) 새 답안 upsert (삭제부터 하지 않는다)
    const newAnswerRows = answerRowsFor(existingId);
    let answerWrite = await db
      .from("submission_answers")
      .upsert(newAnswerRows, { onConflict: "submission_id,question_id" });
    if (answerWrite.error && /unique|constraint|on conflict/i.test(answerWrite.error.message)) {
      // schema_v11의 unique 인덱스 실행 전: 스냅샷이 있으니 삭제 후 삽입으로 폴백
      const deleteResult = await db
        .from("submission_answers")
        .delete()
        .eq("submission_id", existingId);
      if (deleteResult.error) {
        return jsonError(`답안 저장 실패: ${deleteResult.error.message}`, 500);
      }
      answerWrite = await db.from("submission_answers").insert(newAnswerRows);
      if (answerWrite.error) {
        await restoreAnswers();
        return jsonError(`답안 저장 실패: ${answerWrite.error.message}`, 500);
      }
    } else if (answerWrite.error) {
      return jsonError(`답안 저장 실패: ${answerWrite.error.message}`, 500);
    }
    // 문항 구성에서 빠진 기존 답안 행 정리
    const newQuestionIds = new Set(newAnswerRows.map((row) => row.question_id));
    const staleAnswerIds = prevAnswers
      .filter((a) => !newQuestionIds.has(Number(a.question_id)))
      .map((a) => Number(a.id));
    if (staleAnswerIds.length > 0) {
      const { error } = await db.from("submission_answers").delete().in("id", staleAnswerIds);
      if (error) return fail(`답안 저장 실패: ${error.message}`);
    }

    // 2) 새 오답 삽입 후 옛 오답 삭제
    if (assessmentId) {
      const newWrongs = wrongRowsFor(assessmentId);
      if (newWrongs.length > 0) {
        const { data: inserted, error } = await db
          .from("wrong_answers")
          .insert(newWrongs)
          .select("id");
        if (error) return fail(`오답 저장 실패: ${error.message}`);
        insertedWrongIds = (inserted ?? []).map((row) => Number(row.id));
      }
      if (prevWrongs.length > 0) {
        const { error } = await db
          .from("wrong_answers")
          .delete()
          .in("id", prevWrongs.map((row) => Number(row.id)));
        if (error) return fail(`오답 저장 실패: ${error.message}`);
        oldWrongsDeleted = true;
      }

      // 3) 기록 갱신
      const { error } = await db
        .from("assessments")
        .update({ score: graded.score, max_score: graded.maxScore, taken_at: today, kind: assessmentKind })
        .eq("id", assessmentId);
      if (error) return fail(`기록 저장 실패: ${error.message}`);
    }

    // 4) 제출 갱신. submit_count가 있으면 읽은 값과 같을 때만 올려
    //    동시 재제출이 횟수 제한을 우회하지 못하게 한다.
    const submissionUpdate: Row = {
      score: graded.score,
      max_score: graded.maxScore,
      needs_review: graded.needsReview,
      submitted_at: new Date().toISOString(),
    };
    if (currentSubmitCount !== null) submissionUpdate.submit_count = currentSubmitCount + 1;
    let updateQuery = db
      .from("submissions")
      .update(submissionUpdate)
      .eq("id", existingId)
      .eq("student_id", studentId);
    if (currentSubmitCount !== null) {
      updateQuery = updateQuery.eq("submit_count", currentSubmitCount);
    }
    const { data: updated, error: uError } = await updateQuery
      .select("id,submitted_at")
      .maybeSingle();
    if (uError) return fail(`재제출 저장 실패: ${uError.message}`);
    if (!updated) {
      return fail("다른 제출이 먼저 반영됐어요. 화면을 새로고침한 뒤 다시 확인해주세요.", 409);
    }
    submission = updated as { id: number; submitted_at: string | null };
    newSubmitCount = currentSubmitCount !== null ? currentSubmitCount + 1 : null;

    // 오답 분석은 낡은 내용이 되므로 지운다. 실패해도 제출 자체는 유지하고 알린다.
    const { error: analysisError } = await db
      .from("wrong_analyses")
      .delete()
      .eq("submission_id", existingId);
    if (analysisError) {
      console.warn("[submit] wrong_analyses cleanup failed");
      warnings.push("이전 오답 분석을 지우지 못했어요. 선생님 화면에 옛 분석이 남을 수 있어요.");
    }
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
    const cleanupNew = async (submissionId?: number) => {
      if (submissionId) {
        await db.from("submission_answers").delete().eq("submission_id", submissionId);
        await db.from("submissions").delete().eq("id", submissionId);
      }
      await db.from("wrong_answers").delete().eq("assessment_id", assessmentId);
      await db.from("assessments").delete().eq("id", assessmentId);
    };

    const submissionRow: Row = {
      exam_id: examId,
      student_id: studentId,
      score: graded.score,
      max_score: graded.maxScore,
      needs_review: graded.needsReview,
      assessment_id: assessmentId,
      submit_count: 1,
    };
    if (section) submissionRow.section_id = section.id;
    let insertResult = await db
      .from("submissions")
      .insert(submissionRow)
      .select("id,submitted_at")
      .single();
    if (insertResult.error && insertResult.error.message.includes("submit_count")) {
      const { submit_count: _submitCount, ...withoutCount } = submissionRow;
      insertResult = await db
        .from("submissions")
        .insert(withoutCount)
        .select("id,submitted_at")
        .single();
    }
    if (insertResult.error && insertResult.error.message.includes("section_id") && section) {
      const { section_id: _sectionId, submit_count: _submitCount, ...withoutSection } = submissionRow;
      insertResult = await db
        .from("submissions")
        .insert(withoutSection)
        .select("id,submitted_at")
        .single();
    }
    if (insertResult.error || !insertResult.data) {
      await cleanupNew();
      const message = insertResult.error?.message ?? "";
      if (/duplicate|unique/i.test(message)) {
        return jsonError("이미 제출한 회차예요. 화면을 새로고침한 뒤 수정해주세요.", 409);
      }
      return jsonError(`제출 저장 실패: ${message}`, 500);
    }
    submission = insertResult.data as { id: number; submitted_at: string | null };
    newSubmitCount = 1;

    const { error: ansError } = await db
      .from("submission_answers")
      .insert(answerRowsFor(Number(submission.id)));
    if (ansError) {
      await cleanupNew(Number(submission.id));
      return jsonError(`답안 저장 실패: ${ansError.message}`, 500);
    }
    const wrongRows = wrongRowsFor(assessmentId);
    if (wrongRows.length > 0) {
      const { error: wError } = await db.from("wrong_answers").insert(wrongRows);
      if (wError) {
        await cleanupNew(Number(submission.id));
        return jsonError(`오답 저장 실패: ${wError.message}`, 500);
      }
    }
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
    submissionCount: newSubmitCount,
    remainingSubmissions:
      newSubmitCount !== null ? Math.max(0, MAX_SUBMISSIONS - newSubmitCount) : null,
    maxSubmissions: MAX_SUBMISSIONS,
    warnings,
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
