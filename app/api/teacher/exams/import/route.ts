import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { checkPipelineSyncSecret, teacherSession } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";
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
 * body: { markdown, fileName, school, title?, deadlineAt?, isOpen?, dryRun? }
 * 같은 파일명+내용 해시는 다시 등록하지 않는다.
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
  const summary = {
    title,
    school,
    questionCount: parsed.questions.length,
    objectiveCount: parsed.objectiveCount,
    writtenCount: parsed.writtenCount,
    maxScore: parsed.maxScore,
    warnings: parsed.warnings,
    questions: parsed.questions.map((q) => ({
      label: q.label,
      kind: q.kind,
      qtype: q.qtype,
      points: q.points,
      answerCount: q.answerCount,
    })),
  };
  if (dryRun) return NextResponse.json({ ok: true, dryRun: true, ...summary });
  if (!isLiveConfigured()) {
    return jsonError("샘플 모드에서는 회차를 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
  }

  const deadlineRaw = String(body.deadlineAt ?? "").trim();
  const deadlineAt =
    deadlineRaw && !Number.isNaN(new Date(deadlineRaw).getTime())
      ? new Date(deadlineRaw).toISOString()
      : null;
  const sourceHash = createHash("sha256").update(markdown, "utf8").digest("hex");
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
  }));

  let questionInsert = await db.from("exam_questions").insert(questionRows);
  let rubricSaved = true;
  if (questionInsert.error && questionInsert.error.message.includes("rubric")) {
    // schema_v7.sql 실행 전에도 동기화 자체는 동작하게 한다.
    rubricSaved = false;
    questionInsert = await db
      .from("exam_questions")
      .insert(questionRows.map(({ rubric: _rubric, ...row }) => row));
  }
  if (questionInsert.error) {
    await db.from("exams").delete().eq("id", exam.id);
    return jsonError(`문항 자동 등록 실패: ${questionInsert.error.message}`, 500);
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
    ...summary,
  });
}
