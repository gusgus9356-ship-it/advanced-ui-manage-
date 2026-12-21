import { NextResponse } from "next/server";
import { CIRCLED } from "@/lib/server/grading";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

const DEFAULT_MODEL = "claude-sonnet-4-5";

function fmtAnswer(kind: string, answer: string): string {
  const value = String(answer ?? "").trim();
  if (kind === "객관식" && "12345".includes(value)) return CIRCLED[Number(value) - 1];
  return value || "(무답)";
}

/**
 * Claude 오답 분석. ANTHROPIC_API_KEY가 없으면 안내만 반환하고
 * 가짜 분석을 저장하지 않는다. 결과는 wrong_analyses에 저장한다.
 * body: { submissionId }
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) {
    return jsonError("샘플 모드에서는 오답 분석을 실행할 수 없습니다. 환경변수를 먼저 등록하세요.");
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return jsonError("오답 분석을 실행할 수 없습니다. Vercel 환경변수에 ANTHROPIC_API_KEY를 등록하세요.");
  }
  const body = await readJson(request);
  const submissionId = Number(body.submissionId);
  if (!submissionId) return jsonError("submissionId가 필요합니다.");

  const db = getServiceClient();
  const { data: submission } = await db
    .from("submissions")
    .select("id,exam_id,student_id")
    .eq("id", submissionId)
    .maybeSingle();
  if (!submission) return jsonError("제출을 찾을 수 없습니다.", 404);

  const [{ data: student }, { data: exam }, { data: answers }] = await Promise.all([
    db.from("students").select("name").eq("id", submission.student_id).maybeSingle(),
    db.from("exams").select("title").eq("id", submission.exam_id).maybeSingle(),
    db.from("submission_answers").select("question_id,answer,is_correct").eq("submission_id", submissionId),
  ]);
  const wrongs = (answers ?? []).filter((a) => !a.is_correct);
  if (wrongs.length === 0) return jsonError("틀린 문항이 없어 분석할 내용이 없습니다.");

  const { data: questions } = await db
    .from("exam_questions")
    .select("id,label,kind,answer,qtype,difficulty,source,body")
    .in("id", wrongs.map((a) => a.question_id));
  const questionById = new Map((questions ?? []).map((q) => [Number(q.id), q]));

  const lines = [
    "너는 영어 내신·모의고사 오답 분석 전문가다. 아래 학생이 틀린 문항들을 보고",
    "문항별로 왜 그 오답을 골랐을지, 어떤 개념·독해 습관이 약한지 분석해라.",
    "마지막에 반복 패턴 요약과 다음 보강 방향 2~3가지를 써라. 한국어로, 간결하게.",
    "",
    `학생: ${student?.name ?? ""} / 회차: ${exam?.title ?? ""} / 오답 ${wrongs.length}문항`,
  ];
  for (const a of wrongs) {
    const q = questionById.get(Number(a.question_id));
    if (!q) continue;
    lines.push(
      "",
      `[${q.label}번 · ${q.qtype || "기타"} · 난이도 ${q.difficulty || "평범"}${q.source ? ` · 출처 ${q.source}` : ""}]`,
      `정답: ${fmtAnswer(String(q.kind), String(q.answer ?? ""))} / 학생 답: ${fmtAnswer(String(q.kind), String(a.answer ?? ""))}`,
    );
    const bodyText = String(q.body ?? "").trim();
    if (bodyText) lines.push(`문항 본문:\n${bodyText.slice(0, 3000)}`);
  }

  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  let content = "";
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 2500,
        messages: [{ role: "user", content: lines.join("\n") }],
      }),
    });
    if (!res.ok) {
      const detail = await res.text();
      const hint =
        res.status === 401
          ? "ANTHROPIC_API_KEY가 올바른지 확인하세요."
          : res.status === 400 && /credit|billing/i.test(detail)
            ? "Anthropic Console의 크레딧·결제 수단을 확인하세요."
            : res.status === 429
              ? "호출 한도에 걸렸습니다. 잠시 뒤 다시 시도하세요."
              : "AI 키와 모델 설정을 확인한 뒤 다시 시도하세요.";
      return jsonError(`오답 분석을 실행할 수 없습니다. ${hint}`, 502);
    }
    const payload = (await res.json()) as { content?: { type: string; text?: string }[] };
    content = (payload.content ?? [])
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("\n")
      .trim();
  } catch {
    return jsonError("오답 분석을 실행할 수 없습니다. 연결 상태를 확인한 뒤 다시 시도하세요.", 502);
  }
  if (!content) return jsonError("Claude 응답을 받지 못했습니다. 키와 모델 설정을 확인하세요.", 502);

  const { error } = await db.from("wrong_analyses").insert({
    submission_id: submission.id,
    student_id: submission.student_id,
    exam_id: submission.exam_id,
    content,
    model,
  });
  if (error) return jsonError(`분석 저장 실패: ${error.message}`, 500);
  return NextResponse.json({ ok: true, content });
}
