import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { checkPipelineSyncSecret } from "@/lib/server/auth";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { selectSections } from "@/lib/server/sections";
import { deriveQuestionMetadata, hasQuestionMetadata } from "@/lib/server/question-metadata";
import { selectAllRows } from "@/lib/server/paginate";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";
import {
  buildWeaknessStats,
  fallbackWeaknessAnalysis,
  parseWeaknessAnalysis,
  weaknessPrompt,
  type WeaknessAnalysis,
  type WeaknessItemInput,
} from "@/lib/server/weakness";

export const dynamic = "force-dynamic";

const DEFAULT_MODEL = "claude-haiku-4-5";

type Row = Record<string, unknown>;

/**
 * 학생별 AI 약점 분석 (선생님 전용, 버튼 클릭 시에만 호출).
 * body: { studentId, examId?, sectionId?, regenerate? }
 * PATCH body: { analysisId, published } — 학부모 요약 공개 여부
 * 이름·학교·아이디는 외부 AI에 보내지 않고 익명 ID만 사용한다.
 * API 키가 없거나 호출이 실패하면 통계 기반 분석으로 폴백한다.
 */
export async function POST(request: Request) {
  const pipelineAuthed = checkPipelineSyncSecret(request.headers.get("x-pipeline-sync-secret"));
  if (!pipelineAuthed) {
    const denied = await requireTeacher();
    if (denied) return denied;
  }
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 약점 분석을 실행할 수 없습니다.");
  const body = await readJson(request);
  const studentId = Number(body.studentId);
  const examId = body.examId ? Number(body.examId) : null;
  const sectionId = body.sectionId ? Number(body.sectionId) : null;
  const regenerate = Boolean(body.regenerate);
  if (!studentId) return jsonError("studentId가 필요합니다.");

  const db = getServiceClient();
  const { data: student } = await db
    .from("students")
    .select("id,login_id,notes")
    .eq("id", studentId)
    .maybeSingle();
  if (!student) return jsonError("학생을 찾을 수 없습니다.", 404);
  // 파이프라인 인증은 실제 학생 분석에 쓰지 못하게 테스트 학생으로 제한한다.
  if (
    pipelineAuthed &&
    (String(student.notes || "") !== "pipeline-test" ||
      !String(student.login_id || "").startsWith("test-"))
  ) {
    return jsonError("파이프라인 인증으로는 테스트 학생만 분석할 수 있습니다.", 403);
  }

  let submissions: Row[];
  try {
    submissions = (await selectAllRows(db, "submissions", "id,exam_id,section_id,submitted_at", {
      order: [{ column: "submitted_at", ascending: true }],
      apply: (query) => query.eq("student_id", studentId),
    })) as Row[];
  } catch (err) {
    if (!(err instanceof Error) || !err.message.includes("section_id")) {
      return jsonError(err instanceof Error ? err.message : "제출 조회 실패", 500);
    }
    try {
      submissions = (await selectAllRows(db, "submissions", "id,exam_id,submitted_at", {
        order: [{ column: "submitted_at", ascending: true }],
        apply: (query) => query.eq("student_id", studentId),
      })) as Row[];
    } catch (fallbackErr) {
      return jsonError(
        fallbackErr instanceof Error ? fallbackErr.message : "제출 조회 실패",
        500,
      );
    }
  }
  if (examId) submissions = submissions.filter((s) => Number(s.exam_id) === examId);
  if (sectionId) submissions = submissions.filter((s) => Number(s.section_id) === sectionId);
  if (submissions.length === 0) {
    return jsonError("선택한 범위에 제출 기록이 없어 분석할 수 없습니다.");
  }

  const submissionIds = submissions.map((s) => Number(s.id));
  const examIds = [...new Set(submissions.map((s) => Number(s.exam_id)))];
  const [exams, { sections }, answers] = await Promise.all([
    selectAllRows(db, "exams", "id,title", { apply: (query) => query.in("id", examIds) }),
    selectSections(db).catch(() => ({ sections: [], available: false })),
    selectAllRows(
      db,
      "submission_answers",
      "submission_id,question_id,answer,is_correct,earned,needs_review",
      { apply: (query) => query.in("submission_id", submissionIds) },
    ),
  ]);
  const examTitle = new Map(exams.map((e) => [Number(e.id), String(e.title)]));
  const sectionName = new Map(sections.map((s) => [s.id, s.name]));
  const submissionById = new Map(submissions.map((s) => [Number(s.id), s]));

  const questionIds = [...new Set(answers.map((a) => Number(a.question_id)))];
  let questionRows: Row[] = [];
  for (const columns of [
    "id,number,label,kind,answer,qtype,points,difficulty,source,metadata",
    "id,number,label,kind,answer,qtype,points,difficulty,source",
    "id,number,label,kind,answer,qtype,points",
  ]) {
    try {
      questionRows = (await selectAllRows(db, "exam_questions", columns, {
        apply: (query) => query.in("id", questionIds),
      })) as Row[];
      break;
    } catch {
      // metadata/difficulty/source 컬럼이 없는 구 스키마면 좁은 컬럼으로 재시도
    }
  }
  const questionById = new Map(questionRows.map((q) => [Number(q.id), q]));

  const items: WeaknessItemInput[] = [];
  for (const answer of answers as Row[]) {
    const submission = submissionById.get(Number(answer.submission_id));
    const question = questionById.get(Number(answer.question_id));
    if (!submission || !question) continue;
    const examName = examTitle.get(Number(submission.exam_id)) ?? "회차";
    const dayName = submission.section_id ? sectionName.get(Number(submission.section_id)) ?? "" : "";
    const metadata = deriveQuestionMetadata({
      examTitle: examName,
      sectionName: dayName,
      qtype: String(question.qtype ?? ""),
      difficulty: question.difficulty ? String(question.difficulty) : undefined,
      source: question.source ? String(question.source) : undefined,
      metadata: question.metadata,
    });
    items.push({
      examTitle: examName,
      sectionName: dayName,
      submittedAt: String(submission.submitted_at ?? ""),
      number: Number(question.number ?? 0),
      label: String(question.label ?? question.number ?? ""),
      kind: String(question.kind ?? ""),
      qtype: String(question.qtype ?? "기타"),
      points: Number(question.points ?? 0),
      earned: Number(answer.earned ?? 0),
      isCorrect: Boolean(answer.is_correct),
      needsReview: Boolean(answer.needs_review),
      myAnswer: String(answer.answer ?? ""),
      correctAnswer: String(question.answer ?? ""),
      difficulty: metadata.difficultyLevel,
      source: question.source ? String(question.source) : undefined,
      metadata,
      hasMetadata: hasQuestionMetadata(metadata),
    });
  }
  items.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.number - b.number);
  const stats = buildWeaknessStats(items);
  const scopeKey = sectionId ? `section:${sectionId}` : examId ? `exam:${examId}` : "all";
  const dataHash = createHash("sha256").update(JSON.stringify({ scopeKey, items })).digest("hex");

  // 같은 데이터면 저장된 결과를 먼저 보여준다 (재생성 버튼을 눌렀을 때만 다시 호출).
  if (!regenerate) {
    const { data: cached } = await db
      .from("student_weakness_analyses")
      .select("id,content,source,model,parent_summary,published,created_at")
      .eq("student_id", studentId)
      .eq("scope_key", scopeKey)
      .eq("data_hash", dataHash)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const cachedContent = (cached?.content ?? {}) as { report?: unknown };
    const cachedHasReport = typeof cachedContent.report === "string" && cachedContent.report.trim().length > 0;
    if (cached && cachedHasReport) {
      return NextResponse.json({
        ok: true,
        cached: true,
        analysisId: Number(cached.id),
        source: String(cached.source),
        model: cached.model ? String(cached.model) : null,
        published: Boolean(cached.published),
        createdAt: String(cached.created_at),
        analysis: cached.content as WeaknessAnalysis,
      });
    }
  }

  let analysis = fallbackWeaknessAnalysis(stats);
  let source: "ai" | "stats" = "stats";
  let model: string | null = null;
  let fallbackReason = process.env.ANTHROPIC_API_KEY ? "" : "ANTHROPIC_API_KEY가 없어 통계 기반 분석으로 표시합니다.";
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim().replace(/^["']|["']$/g, "");
  if (apiKey) {
    model = process.env.ANTHROPIC_WEAKNESS_MODEL || process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
    try {
      const anonymousId = `student-${createHash("sha256").update(String(studentId)).digest("hex").slice(0, 8)}`;
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 1800,
          messages: [{ role: "user", content: weaknessPrompt(stats, anonymousId) }],
        }),
      });
      if (!res.ok) {
        const errorBody = (await res.json().catch(() => null)) as {
          error?: { type?: string; message?: string };
        } | null;
        const detail = [errorBody?.error?.type, errorBody?.error?.message]
          .filter(Boolean)
          .join(": ")
          .slice(0, 300);
        throw new Error(`status ${res.status}${detail ? ` ${detail}` : ""}`);
      }
      const payload = (await res.json()) as { content?: { type: string; text?: string }[] };
      const text = (payload.content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("\n");
      const parsed = parseWeaknessAnalysis(text, stats);
      if (!parsed) throw new Error("parse failed");
      analysis = parsed;
      source = "ai";
    } catch (err) {
      analysis = fallbackWeaknessAnalysis(stats);
      source = "stats";
      model = null;
      const detail = err instanceof Error ? err.message.slice(0, 300) : "unknown";
      fallbackReason = `AI 호출에 실패해 통계 기반 분석으로 표시합니다. (${detail})`;
    }
  }

  // 새 분석은 공개 상태를 상속받지 않는다. 학부모 화면에는 선생님이
  // PATCH로 명시적으로 공개한 분석만 표시된다.
  const publishNew = false;
  const { data: saved, error: saveError } = await db
    .from("student_weakness_analyses")
    .insert({
      student_id: studentId,
      exam_id: examId,
      section_id: sectionId,
      scope_key: scopeKey,
      data_hash: dataHash,
      content: analysis,
      parent_summary: analysis.parentSummary,
      published: publishNew,
      source,
      model,
    })
    .select("id,created_at")
    .single();
  return NextResponse.json({
    ok: true,
    cached: false,
    analysisId: saved ? Number(saved.id) : null,
    source,
    model,
    published: saved ? publishNew : false,
    createdAt: saved ? String(saved.created_at) : new Date().toISOString(),
    fallbackReason,
    storageNote: saveError
      ? "schema_v9.sql 실행 전이라 분석 결과를 저장하지 못했습니다. 통계/AI 분석 자체는 표시됩니다."
      : "",
    analysis,
  });
}

export async function PATCH(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 공개 설정을 바꿀 수 없습니다.");
  const body = await readJson(request);
  const analysisId = Number(body.analysisId);
  if (!analysisId) return jsonError("analysisId가 필요합니다.");
  const publish = Boolean(body.published);
  const db = getServiceClient();
  const { data: target, error: targetError } = await db
    .from("student_weakness_analyses")
    .select("student_id")
    .eq("id", analysisId)
    .maybeSingle();
  if (targetError) {
    return jsonError(
      targetError.message.includes("student_weakness_analyses")
        ? "schema_v9.sql을 먼저 실행해주세요."
        : `분석 조회 실패: ${targetError.message}`,
      500,
    );
  }
  if (!target) return jsonError("분석을 찾을 수 없습니다.", 404);
  if (publish) {
    // 다른 공개본을 먼저 내린다. 뒤 단계가 실패해도 미공개 분석이
    // 학부모에게 새는 상태는 되지 않는다.
    const { error: unpublishError } = await db
      .from("student_weakness_analyses")
      .update({ published: false })
      .eq("student_id", target.student_id)
      .neq("id", analysisId);
    if (unpublishError) return jsonError(`공개 설정 실패: ${unpublishError.message}`, 500);
  }
  const { error } = await db
    .from("student_weakness_analyses")
    .update({ published: publish })
    .eq("id", analysisId);
  if (error) return jsonError(`공개 설정 실패: ${error.message}`, 500);
  return NextResponse.json({ ok: true, published: publish });
}
