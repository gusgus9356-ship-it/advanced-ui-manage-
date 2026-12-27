import { NextResponse } from "next/server";
import { normalizeQtype, parseAnswerString } from "@/lib/server/grading";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { deleteExamCascade } from "@/lib/server/regrade";
import {
  normalizeSectionDefs,
  replaceSections,
  sectionDefsFromBody,
  selectSections,
  splitSections,
} from "@/lib/server/sections";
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

  const sectionResult = sectionDefsFromBody(body, answers.length + writtenCount);
  if (sectionResult.error) return jsonError(sectionResult.error);

  const db = getServiceClient();
  if (body.allowDuplicate !== true) {
    const { data: dup } = await db
      .from("exams")
      .select("id")
      .eq("title", title)
      .eq("school", school)
      .limit(1)
      .maybeSingle();
    if (dup?.id) {
      return jsonError(
        `같은 학교·제목의 회차가 이미 있어요 (회차 ${dup.id}). 수정하려면 회차 목록에서 수정하고, 그래도 새로 만들려면 중복 허용을 선택하세요.`,
        409,
      );
    }
  }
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
  let savedSections: { id: number; name: string }[] = [];
  if (sectionResult.sections.length > 0) {
    try {
      const saved = await replaceSections(db, Number(exam.id), sectionResult.sections);
      savedSections = saved.map((section) => ({ id: section.id, name: section.name }));
    } catch (err) {
      await db.from("exam_questions").delete().eq("exam_id", exam.id);
      await db.from("exams").delete().eq("id", exam.id);
      return jsonError(err instanceof Error ? err.message : "섹션을 저장하지 못했습니다.", 409);
    }
  }
  return NextResponse.json({
    ok: true,
    examId: exam.id,
    questionCount: questions.length,
    deadlineSaved,
    sections: savedSections,
  });
}

/** 회차 수정: 제목/학교/열림 상태/마감일, 휴지통 복원 */
export async function PATCH(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 변경할 수 없습니다.");
  const body = await readJson(request);
  const examId = Number(body.examId);
  if (!examId) return jsonError("examId가 필요합니다.");
  const db = getServiceClient();

  if (body.action === "restore") {
    const { error } = await db.from("exams").update({ deleted_at: null }).eq("id", examId);
    if (error) {
      if (error.message.includes("deleted_at")) {
        return jsonError("휴지통 기능은 Supabase에서 schema_v8.sql을 실행한 뒤 사용할 수 있어요.", 409);
      }
      return jsonError(`복원 실패: ${error.message}`, 500);
    }
    return NextResponse.json({ ok: true, restored: true });
  }

  // DAY 섹션 구성: 자동 분할 / 직접 지정 / 개별 열기·마감
  if (body.action === "splitSections" || body.action === "setSections" || body.action === "updateSection") {
    const { data: examRow } = await db.from("exams").select("id").eq("id", examId).maybeSingle();
    if (!examRow) return jsonError("회차를 찾을 수 없습니다.", 404);
    try {
      if (body.action === "updateSection") {
        const sectionId = Number(body.sectionId);
        if (!sectionId) return jsonError("sectionId가 필요합니다.");
        const { sections, available } = await selectSections(db, [examId]);
        if (!available) return jsonError("DAY 섹션은 Supabase에서 schema_v9.sql을 실행한 뒤 사용할 수 있어요.", 409);
        const current = sections.find((section) => section.id === sectionId);
        if (!current) return jsonError("섹션을 찾을 수 없습니다.", 404);
        const next = sections.map((section) =>
          section.id === sectionId
            ? {
                ...section,
                name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : section.name,
                isOpen: typeof body.isOpen === "boolean" ? body.isOpen : section.isOpen,
                deadlineAt:
                  "deadlineAt" in body
                    ? String(body.deadlineAt ?? "").trim() &&
                      !Number.isNaN(new Date(String(body.deadlineAt)).getTime())
                      ? new Date(String(body.deadlineAt)).toISOString()
                      : null
                    : section.deadlineAt,
              }
            : section,
        );
        const saved = await replaceSections(db, examId, next);
        return NextResponse.json({ ok: true, sections: saved });
      }
      const { count } = await db
        .from("exam_questions")
        .select("id", { count: "exact", head: true })
        .eq("exam_id", examId);
      const questionCount = count ?? 0;
      if (questionCount === 0) return jsonError("문항이 없는 회차는 섹션을 나눌 수 없어요.", 409);
      const defs =
        body.action === "splitSections"
          ? splitSections(questionCount, Number(body.sectionSize ?? 10) || 10)
          : normalizeSectionDefs(body.sections, questionCount).sections;
      if (body.action === "setSections") {
        const checked = normalizeSectionDefs(body.sections, questionCount);
        if (checked.error) return jsonError(checked.error);
      }
      const saved = await replaceSections(db, examId, defs, { preserveState: true });
      return NextResponse.json({ ok: true, sections: saved });
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "섹션을 저장하지 못했습니다.", 409);
    }
  }

  const update: Record<string, unknown> = {};
  if (typeof body.title === "string") {
    const title = body.title.trim();
    if (!title) return jsonError("회차 제목을 입력하세요.");
    update.title = title;
  }
  if (typeof body.school === "string") update.school = body.school.trim();
  if (typeof body.isOpen === "boolean") update.is_open = body.isOpen;
  if ("deadlineAt" in body) {
    const raw = String(body.deadlineAt ?? "").trim();
    update.deadline_at = raw && !Number.isNaN(new Date(raw).getTime()) ? new Date(raw).toISOString() : null;
  }
  if (Object.keys(update).length === 0) return jsonError("변경할 내용이 없습니다.");

  // 제목/학교를 바꾸면 같은 학교+제목 중복을 막는다.
  if ("title" in update || "school" in update) {
    const { data: current } = await db.from("exams").select("title,school").eq("id", examId).maybeSingle();
    if (!current) return jsonError("회차를 찾을 수 없습니다.", 404);
    const nextTitle = String(update.title ?? current.title);
    const nextSchool = String(update.school ?? current.school ?? "");
    const { data: dup } = await db
      .from("exams")
      .select("id")
      .eq("title", nextTitle)
      .eq("school", nextSchool)
      .neq("id", examId)
      .limit(1)
      .maybeSingle();
    if (dup?.id) return jsonError("같은 학교·제목의 회차가 이미 있어요.", 409);
  }

  const { data, error } = await db.from("exams").update(update).eq("id", examId).select("id");
  if (error) {
    if (error.message.includes("deadline_at")) {
      return jsonError("마감일 컬럼이 아직 없어요. Supabase에서 schema_v8.sql을 먼저 실행해주세요.", 409);
    }
    return jsonError(`회차 수정 실패: ${error.message}`, 500);
  }
  if (!data || data.length === 0) return jsonError("회차를 찾을 수 없습니다.", 404);
  return NextResponse.json({ ok: true });
}

/**
 * 회차 삭제. body: { examId, confirm: true, permanent?: boolean }
 * - 기본은 휴지통 이동(deleted_at). schema_v8 실행 전이면 영구 삭제로 동작한다.
 * - permanent=true면 제출 기록까지 모두 지운다.
 */
export async function DELETE(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 삭제할 수 없습니다.");
  const body = await readJson(request);
  const examId = Number(body.examId);
  if (!examId) return jsonError("examId가 필요합니다.");
  if (body.confirm !== true) return jsonError("삭제 확인이 필요합니다.", 400);
  const db = getServiceClient();
  const { data: exam } = await db.from("exams").select("id,title").eq("id", examId).maybeSingle();
  if (!exam) return jsonError("회차를 찾을 수 없습니다.", 404);

  if (body.permanent === true) {
    try {
      await deleteExamCascade(db, examId);
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "삭제하지 못했습니다.", 500);
    }
    return NextResponse.json({ ok: true, permanent: true });
  }

  const { error } = await db
    .from("exams")
    .update({ deleted_at: new Date().toISOString(), is_open: false })
    .eq("id", examId);
  if (error) {
    if (error.message.includes("deleted_at")) {
      // 휴지통 컬럼이 없으면 영구 삭제로 처리하고 클라이언트에 알린다.
      try {
        await deleteExamCascade(db, examId);
      } catch (err) {
        return jsonError(err instanceof Error ? err.message : "삭제하지 못했습니다.", 500);
      }
      return NextResponse.json({ ok: true, permanent: true, trashUnavailable: true });
    }
    return jsonError(`삭제 실패: ${error.message}`, 500);
  }
  return NextResponse.json({ ok: true, permanent: false });
}
