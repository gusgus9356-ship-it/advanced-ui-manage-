import { NextResponse } from "next/server";
import { normalizeQtype, parseAnswerString } from "@/lib/server/grading";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 회차 등록: 정답표 빠른 입력 문자열 + 유형으로 정답표를 만든다.
 * body: { title, school, answerString, qtypes(쉼표 구분, 문항 순서),
 *         objectivePoints, writtenCount, writtenAnswers(줄바꿈 구분), writtenPoints }
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 회차를 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");

  const body = await readJson(request);
  const title = String(body.title ?? "").trim();
  const school = String(body.school ?? "").trim();
  if (!title) return jsonError("회차 제목을 입력하세요.");

  let answers: number[];
  try {
    answers = parseAnswerString(String(body.answerString ?? ""));
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "정답 문자열을 해석하지 못했습니다.");
  }
  const writtenCount = Math.max(0, Math.min(500, Math.floor(Number(body.writtenCount ?? 0) || 0)));
  if (answers.length === 0 && writtenCount === 0) {
    return jsonError("객관식 정답이나 서답형 개수를 입력하세요.");
  }
  if (answers.length + writtenCount > 500) {
    return jsonError("한 회차는 최대 500문항까지 등록할 수 있어요.");
  }
  const qtypes = String(body.qtypes ?? "")
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (qtypes.length > 0 && qtypes.length !== answers.length) {
    return jsonError(`유형이 ${qtypes.length}개예요. 객관식 ${answers.length}문항과 개수를 맞춰주세요.`);
  }
  const objectivePoints = Number(body.objectivePoints ?? 3) || 3;
  const writtenPoints = Number(body.writtenPoints ?? 5) || 5;
  const writtenAnswers = String(body.writtenAnswers ?? "").split("\n").map((a) => a.trim());

  const deadlineRaw = String(body.deadlineAt ?? "").trim();
  const deadlineAt = deadlineRaw && !Number.isNaN(new Date(deadlineRaw).getTime())
    ? new Date(deadlineRaw).toISOString()
    : null;

  const db = getServiceClient();
  let deadlineSaved = Boolean(deadlineAt);
  let insert = await db
    .from("exams")
    .insert({ title, school, is_open: body.isOpen !== false, ...(deadlineAt ? { deadline_at: deadlineAt } : {}) })
    .select("id")
    .single();
  if (insert.error && deadlineAt && insert.error.message.includes("deadline_at")) {
    // schema_v6.sql 실행 전: 마감일 없이 회차만 등록하고 클라이언트에 알린다
    deadlineSaved = false;
    insert = await db
      .from("exams")
      .insert({ title, school, is_open: body.isOpen !== false })
      .select("id")
      .single();
  }
  const { data: exam, error: examError } = insert;
  if (examError || !exam) return jsonError(`회차 등록 실패: ${examError?.message ?? "알 수 없는 오류"}`, 500);

  const questions = [
    ...answers.map((answer, i) => ({
      exam_id: exam.id,
      number: i + 1,
      label: String(i + 1),
      kind: "객관식",
      answer: String(answer),
      qtype: normalizeQtype(qtypes[i] ?? qtypes[qtypes.length - 1] ?? "기타"),
      points: objectivePoints,
    })),
    ...Array.from({ length: writtenCount }, (_, i) => ({
      exam_id: exam.id,
      number: answers.length + i + 1,
      label: `서답${i + 1}`,
      kind: "서답형",
      answer: writtenAnswers[i] ?? "",
      qtype: "서답형",
      points: writtenPoints,
    })),
  ];
  const { error: qError } = await db.from("exam_questions").insert(questions);
  if (qError) {
    await db.from("exams").delete().eq("id", exam.id);
    return jsonError(`문항 등록 실패: ${qError.message}`, 500);
  }
  return NextResponse.json({ ok: true, examId: exam.id, questionCount: questions.length, deadlineSaved });
}

/** 회차 열기/닫기, 마감일 설정 */
export async function PATCH(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 변경할 수 없습니다.");
  const body = await readJson(request);
  const examId = Number(body.examId);
  if (!examId) return jsonError("examId가 필요합니다.");
  const update: Record<string, unknown> = {};
  if (typeof body.isOpen === "boolean") update.is_open = body.isOpen;
  if ("deadlineAt" in body) {
    const raw = String(body.deadlineAt ?? "").trim();
    update.deadline_at = raw && !Number.isNaN(new Date(raw).getTime()) ? new Date(raw).toISOString() : null;
  }
  if (Object.keys(update).length === 0) return jsonError("변경할 내용이 없습니다.");
  const { error } = await getServiceClient().from("exams").update(update).eq("id", examId);
  if (error) {
    if (error.message.includes("deadline_at")) {
      return jsonError("마감일 컬럼이 아직 없어요. Supabase에서 schema_v6.sql을 먼저 실행해주세요.", 409);
    }
    return jsonError(`회차 상태 변경 실패: ${error.message}`, 500);
  }
  return NextResponse.json({ ok: true });
}
