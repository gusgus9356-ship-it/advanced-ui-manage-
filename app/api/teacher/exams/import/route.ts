import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { checkPipelineSyncSecret, teacherSession } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { regradeExam } from "@/lib/server/regrade";
import { replaceSections, sectionDefsFromBody, type SectionDef } from "@/lib/server/sections";
import { selectAllRows } from "@/lib/server/paginate";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";
import type { QuestionMetadata } from "@/lib/server/question-metadata";
import { parseVerifiedMarkdown } from "@/lib/server/verified";

export const dynamic = "force-dynamic";

const MAX_MARKDOWN_BYTES = 2_000_000;

/**
 * verified markdown 자동 등록.
 *
 * 인증은 둘 중 하나다.
 * - 선생님 로그인 세션: 앱에서 파일을 골라 미리보기/등록
 * - x-pipeline-sync-secret 헤더: english-exam-bot이 검수 통과 직후 자동 등록
 *
 * body: { markdown, fileName, school, title?, deadlineAt?, isOpen?, dryRun?, onDuplicate? }
 * - 같은 내용 해시는 다시 등록하지 않는다.
 * - 같은 학교+회차명이 있으면 선생님 요청은 409로 막고(onDuplicate:"update"면 기존 회차 업데이트),
 *   파이프라인 요청은 기본으로 기존 회차를 업데이트해 중복 회차를 만들지 않는다.
 */
export async function POST(request: Request) {
  const pipelineAuthed = checkPipelineSyncSecret(request.headers.get("x-pipeline-sync-secret"));
  if (!pipelineAuthed && !(await teacherSession())) {
    return jsonError("선생님 로그인 또는 파이프라인 동기화 인증이 필요합니다.", 401);
  }

  const body = await readJson(request);
  const markdown = String(body.markdown ?? "");
  const fileName = String(body.fileName ?? "verified.md").trim().slice(0, 255) || "verified.md";
  const school = String(body.school ?? "").trim();
  const requestedTitle = String(body.title ?? "").trim();
  const dryRun = body.dryRun === true;
  const isOpen = body.isOpen === true;

  if (!markdown.trim()) return jsonError("verified 파일 내용이 비어 있어요.");
  if (Buffer.byteLength(markdown, "utf8") > MAX_MARKDOWN_BYTES) {
    return jsonError("verified 파일이 너무 커요. 2MB 이하 파일만 자동 등록할 수 있어요.", 413);
  }

  let parsed;
  try {
    parsed = parseVerifiedMarkdown(markdown, fileName.replace(/\.verified\.md$/i, "").replace(/\.md$/i, ""));
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "verified 파일을 해석하지 못했습니다.", 422);
  }

  const title = requestedTitle || parsed.title;
  const sectionResult = sectionDefsFromBody(body, parsed.questions.length);
  if (sectionResult.error) return jsonError(sectionResult.error, 422);
  const summary = {
    title,
    school,
    questionCount: parsed.questions.length,
    objectiveCount: parsed.objectiveCount,
    writtenCount: parsed.writtenCount,
    maxScore: parsed.maxScore,
    warnings: parsed.warnings,
    sections: sectionResult.sections.map((section) => ({
      name: section.name,
      startNumber: section.startNumber,
      endNumber: section.endNumber,
      isOpen: section.isOpen,
      deadlineAt: section.deadlineAt,
    })),
    questions: parsed.questions.map((q) => ({
      label: q.label,
      kind: q.kind,
      qtype: q.qtype,
      points: q.points,
      answerCount: q.answerCount,
      metadata: q.metadata,
    })),
  };
  const sourceHash = createHash("sha256").update(markdown, "utf8").digest("hex");
  if (dryRun) {
    let duplicate: { kind: string; examId: number } | null = null;
    if (isLiveConfigured()) {
      const db = getServiceClient();
      const { data: sameHash } = await db
        .from("exams")
        .select("id")
        .eq("source_hash", sourceHash)
        .limit(1)
        .maybeSingle();
      if (sameHash?.id) {
        duplicate = { kind: "same-content", examId: Number(sameHash.id) };
      } else {
        const { data: sameTitle } = await db
          .from("exams")
          .select("id")
          .eq("title", title)
          .eq("school", school)
          .limit(1)
          .maybeSingle();
        if (sameTitle?.id) duplicate = { kind: "same-title", examId: Number(sameTitle.id) };
      }
    }
    return NextResponse.json({ ok: true, dryRun: true, duplicate, ...summary });
  }
  if (!isLiveConfigured()) {
    return jsonError("샘플 모드에서는 회차를 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
  }

  const deadlineRaw = String(body.deadlineAt ?? "").trim();
  const deadlineAt =
    deadlineRaw && !Number.isNaN(new Date(deadlineRaw).getTime())
      ? new Date(deadlineRaw).toISOString()
      : null;
  const db = getServiceClient();

  const { data: synced } = await db
    .from("synced_files")
    .select("exam_id")
    .eq("file_name", fileName)
    .eq("file_hash", sourceHash)
    .maybeSingle();
  if (synced?.exam_id) {
    return NextResponse.json({ ok: true, duplicate: true, examId: Number(synced.exam_id), ...summary });
  }
  const { data: existingExam } = await db
    .from("exams")
    .select("id")
    .eq("source_file", fileName)
    .eq("source_hash", sourceHash)
    .maybeSingle();
  if (existingExam?.id) {
    await db.from("synced_files").insert({ file_name: fileName, file_hash: sourceHash, exam_id: existingExam.id });
    return NextResponse.json({ ok: true, duplicate: true, examId: Number(existingExam.id), ...summary });
  }

  const { data: sameTitle } = await db
    .from("exams")
    .select("id")
    .eq("title", title)
    .eq("school", school)
    .limit(1)
    .maybeSingle();
  if (sameTitle?.id) {
    const onDuplicate = String(body.onDuplicate ?? (pipelineAuthed ? "update" : "block"));
    if (onDuplicate !== "update") {
      return NextResponse.json(
        {
          ok: false,
          duplicate: true,
          duplicateKind: "same-title",
          examId: Number(sameTitle.id),
          message: "같은 학교·회차명의 회차가 이미 있어요. 기존 회차를 업데이트하거나 제목을 바꿔주세요.",
          ...summary,
        },
        { status: 409 },
      );
    }
    try {
      const updated = await updateExistingExam(db, Number(sameTitle.id), {
        title,
        school,
        isOpen,
        deadlineAt,
        fileName,
        sourceHash,
        questions: parsed.questions,
        sections: sectionResult.sections,
      });
      return NextResponse.json({ ok: true, duplicate: false, updated: true, ...updated, ...summary });
    } catch (err) {
      return jsonError(
        err instanceof Error ? err.message : "기존 회차 업데이트에 실패했습니다.",
        500,
      );
    }
  }

  const examRow: Record<string, unknown> = {
    title,
    school,
    is_open: isOpen,
    source_file: fileName,
    source_hash: sourceHash,
  };
  if (deadlineAt) examRow.deadline_at = deadlineAt;

  let insert = await db.from("exams").insert(examRow).select("id").single();
  let deadlineSaved = Boolean(deadlineAt);
  if (insert.error && deadlineAt && insert.error.message.includes("deadline_at")) {
    deadlineSaved = false;
    const { deadline_at: _deadlineAt, ...withoutDeadline } = examRow;
    insert = await db.from("exams").insert(withoutDeadline).select("id").single();
  }
  const { data: exam, error: examError } = insert;
  if (examError || !exam) {
    return jsonError(`회차 자동 등록 실패: ${examError?.message ?? "알 수 없는 오류"}`, 500);
  }

  const questionRows = parsed.questions.map((q) => ({
    exam_id: exam.id,
    number: q.number,
    label: q.label,
    kind: q.kind,
    answer: q.answer,
    qtype: q.qtype,
    points: q.points,
    difficulty: q.difficulty,
    source: q.source,
    body: q.body,
    rubric: q.rubric,
    metadata: q.metadata,
  }));

  let questionInsert = await db.from("exam_questions").insert(questionRows);
  let rubricSaved = true;
  let metadataSaved = true;
  if (questionInsert.error && questionInsert.error.message.includes("metadata")) {
    metadataSaved = false;
    questionInsert = await db
      .from("exam_questions")
      .insert(questionRows.map(({ metadata: _metadata, ...row }) => row));
  }
  if (questionInsert.error && questionInsert.error.message.includes("rubric")) {
    // schema_v7.sql 실행 전에도 동기화 자체는 동작하게 한다.
    rubricSaved = false;
    questionInsert = await db
      .from("exam_questions")
      .insert(questionRows.map(({ rubric: _rubric, metadata: _metadata, ...row }) => row));
  }
  if (questionInsert.error) {
    await db.from("exams").delete().eq("id", exam.id);
    return jsonError(`문항 자동 등록 실패: ${questionInsert.error.message}`, 500);
  }

  let savedSections: { id: number; name: string; startNumber: number; endNumber: number }[] = [];
  if (sectionResult.sections.length > 0) {
    try {
      const saved = await replaceSections(db, Number(exam.id), sectionResult.sections);
      savedSections = saved.map((section) => ({
        id: section.id,
        name: section.name,
        startNumber: section.startNumber,
        endNumber: section.endNumber,
      }));
    } catch (err) {
      await db.from("exam_questions").delete().eq("exam_id", exam.id);
      await db.from("exams").delete().eq("id", exam.id);
      return jsonError(err instanceof Error ? err.message : "섹션을 저장하지 못했습니다.", 409);
    }
  }

  const { error: syncError } = await db
    .from("synced_files")
    .insert({ file_name: fileName, file_hash: sourceHash, exam_id: exam.id });
  if (syncError) {
    // 회차는 이미 등록됐다. 다음 동기화에서는 exams.source_file/hash로 중복을 막는다.
    summary.warnings.push(`동기화 기록 저장 실패: ${syncError.message}`);
  }

  return NextResponse.json({
    ok: true,
    duplicate: false,
    examId: Number(exam.id),
    deadlineSaved,
    rubricSaved,
    metadataSaved,
    savedSections,
    ...summary,
  });
}

/**
 * 수정본 재업로드: 기존 회차 문항을 번호 기준으로 제자리 업데이트하고 재채점한다.
 * 제출 답안이 연결된 문항 id를 유지하므로 기존 제출 기록이 깨지지 않는다.
 */
async function updateExistingExam(
  db: ReturnType<typeof getServiceClient>,
  examId: number,
  args: {
    title: string;
    school: string;
    isOpen: boolean;
    deadlineAt: string | null;
    fileName: string;
    sourceHash: string;
    sections: SectionDef[];
    questions: {
      number: number;
      label: string;
      kind: string;
      answer: string;
      qtype: string;
      points: number;
      difficulty: string;
      source: string;
      body: string;
      rubric: string;
      metadata: QuestionMetadata;
    }[];
  },
): Promise<{
  examId: number;
  regraded: number;
  deadlineSaved: boolean;
  rubricSaved: boolean;
  metadataSaved: boolean;
  savedSections: { id: number; name: string; startNumber: number; endNumber: number }[];
}> {
  const oldRows = await selectAllRows(
    db,
    "exam_questions",
    "id,number,label,kind,answer,qtype,points",
    {
      order: [{ column: "number", ascending: true }],
      apply: (query) => query.eq("exam_id", examId),
    },
  );
  const oldByNumber = new Map(oldRows.map((q) => [Number(q.number), q]));
  let rubricSaved = true;
  let metadataSaved = true;

  for (const q of args.questions) {
    const row: Record<string, unknown> = {
      exam_id: examId,
      number: q.number,
      label: q.label,
      kind: q.kind,
      answer: q.answer,
      qtype: q.qtype,
      points: q.points,
      difficulty: q.difficulty,
      source: q.source,
      body: q.body,
      rubric: q.rubric,
      metadata: q.metadata,
    };
    const old = oldByNumber.get(q.number);
    let result = old
      ? await db.from("exam_questions").update(row).eq("id", old.id)
      : await db.from("exam_questions").insert(row);
    if (result.error && result.error.message.includes("metadata")) {
      metadataSaved = false;
      const { metadata: _metadata, ...withoutMetadata } = row;
      result = old
        ? await db.from("exam_questions").update(withoutMetadata).eq("id", old.id)
        : await db.from("exam_questions").insert(withoutMetadata);
    }
    if (result.error && result.error.message.includes("rubric")) {
      rubricSaved = false;
      const { rubric: _rubric, metadata: _metadata, ...withoutRubric } = row;
      result = old
        ? await db.from("exam_questions").update(withoutRubric).eq("id", old.id)
        : await db.from("exam_questions").insert(withoutRubric);
    }
    if (result.error) throw new Error(`문항 업데이트 실패: ${result.error.message}`);
  }
  // 새 파일에서 사라진 문항: 제출 답안이 없을 때만 지운다.
  const newNumbers = new Set(args.questions.map((q) => q.number));
  for (const old of oldRows) {
    if (newNumbers.has(Number(old.number))) continue;
    const { count } = await db
      .from("submission_answers")
      .select("id", { count: "exact", head: true })
      .eq("question_id", old.id);
    if (!count) await db.from("exam_questions").delete().eq("id", old.id);
  }

  const examUpdate: Record<string, unknown> = {
    title: args.title,
    school: args.school,
    is_open: args.isOpen,
    source_file: args.fileName,
    source_hash: args.sourceHash,
  };
  if (args.deadlineAt) examUpdate.deadline_at = args.deadlineAt;
  let deadlineSaved = Boolean(args.deadlineAt);
  let update = await db.from("exams").update(examUpdate).eq("id", examId);
  if (update.error && args.deadlineAt && update.error.message.includes("deadline_at")) {
    deadlineSaved = false;
    const { deadline_at: _d, ...withoutDeadline } = examUpdate;
    update = await db.from("exams").update(withoutDeadline).eq("id", examId);
  }
  if (update.error) throw new Error(`회차 업데이트 실패: ${update.error.message}`);

  await db.from("synced_files").delete().eq("exam_id", examId);
  await db.from("synced_files").insert({
    file_name: args.fileName,
    file_hash: args.sourceHash,
    exam_id: examId,
  });

  // 섹션을 지정한 재등록은 구성을 갱신하되 기존 DAY 열림/마감 상태는 유지한다.
  let savedSections: { id: number; name: string; startNumber: number; endNumber: number }[] = [];
  if (args.sections.length > 0) {
    const saved = await replaceSections(db, examId, args.sections, { preserveState: true });
    savedSections = saved.map((section) => ({
      id: section.id,
      name: section.name,
      startNumber: section.startNumber,
      endNumber: section.endNumber,
    }));
  }

  const regraded = await regradeExam(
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
  return { examId, regraded: regraded.submissionCount, deadlineSaved, rubricSaved, metadataSaved, savedSections };
}
