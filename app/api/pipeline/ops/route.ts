import { NextResponse } from "next/server";
import {
  checkPipelineOpsSecret,
  findStudentByLoginId,
  generateLoginId,
  normalizeLoginId,
  validateLoginId,
} from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { fetchAllPages } from "@/lib/server/paginate";
import {
  clearLoginFailures,
  isAnyLoginBlocked,
  loginRateChecks,
  recordLoginFailure,
} from "@/lib/server/rate-limit";
import { selectSections } from "@/lib/server/sections";
import { deriveQuestionMetadata } from "@/lib/server/question-metadata";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 파이프라인 운영 작업 (x-pipeline-ops-secret 또는 x-pipeline-sync-secret 인증).
 * 선생님 비밀번호 없이 ENGRAM DAY 개설, 학생 아이디 발급,
 * 테스트 학생 생성/정리를 하기 위한 내부 경로다.
 * - PIPELINE_OPS_SECRET이 설정되면 그 값으로만 열린다(동기화 비밀값과 분리).
 * - 전 학생 로그인 아이디는 반환하지 않는다. 새로 발급한 아이디만 assigned로 돌려준다.
 * - 인증 실패는 로그인 제한과 같은 방식으로 IP 단위까지 누적해 차단한다.
 */
export async function POST(request: Request) {
  const { idKey, ipKey, checks } = loginRateChecks(request, "pipeline-ops", "ops");
  if (await isAnyLoginBlocked(checks)) {
    console.warn("[pipeline-ops] blocked by rate limit");
    return jsonError("시도가 너무 많아요. 15분 뒤에 다시 시도해주세요.", 429);
  }
  const secret =
    request.headers.get("x-pipeline-ops-secret") ??
    request.headers.get("x-pipeline-sync-secret");
  if (!checkPipelineOpsSecret(secret)) {
    await recordLoginFailure([idKey, ipKey]);
    console.warn("[pipeline-ops] auth failed");
    return jsonError("파이프라인 운영 인증이 필요합니다.", 401);
  }
  await clearLoginFailures(idKey);
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 운영 작업을 할 수 없습니다.");
  const body = await readJson(request);
  const action = String(body.action ?? "");
  const db = getServiceClient();

  if (action === "status" || action === "ensure-login-ids") {
    let rows: Record<string, unknown>[];
    try {
      rows = await fetchAllPages("students", (from, to) =>
        db
          .from("students")
          .select("id,name,school,login_id,notes")
          .order("id", { ascending: true })
          .range(from, to),
      );
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "학생 조회 실패", 500);
    }
    const assigned: { studentId: number; loginId: string }[] = [];
    if (action === "ensure-login-ids") {
      const used = new Set(rows.map((s) => String(s.login_id || "").toLowerCase()).filter(Boolean));
      for (const student of rows) {
        if (String(student.notes || "") === "pipeline-test") continue;
        if (String(student.login_id || "").trim()) continue;
        // 예측 가능한 student{번호} 대신 무작위 접미사를 붙인다.
        let loginId = generateLoginId(Number(student.id));
        while (used.has(loginId)) {
          loginId = generateLoginId(Number(student.id));
        }
        used.add(loginId);
        const update = await db.from("students").update({ login_id: loginId }).eq("id", student.id);
        if (update.error) return jsonError(`아이디 발급 실패: ${update.error.message}`, 500);
        student.login_id = loginId;
        assigned.push({ studentId: Number(student.id), loginId });
      }
    }
    const exams = await fetchAllPages("exams", (from, to) =>
      db
        .from("exams")
        .select("id,title,school,is_open,deadline_at")
        .ilike("title", "ENGRAM UNIT%")
        .order("id", { ascending: true })
        .range(from, to),
    ).catch((err) => {
      console.warn("[pipeline-ops] exams lookup failed", err instanceof Error ? err.message : "unknown");
      return [] as Record<string, unknown>[];
    });
    const { sections } = await selectSections(db, exams.map((e) => Number(e.id))).catch(() => ({
      sections: [],
      available: false,
    }));
    return NextResponse.json({
      ok: true,
      assigned,
      students: rows
        .filter((s) => String(s.notes || "") !== "pipeline-test")
        .map((s) => ({
          id: Number(s.id),
          name: String(s.name),
          school: String(s.school || ""),
          // 전 학생 로그인 아이디는 반환하지 않는다(발급 여부만).
          hasLoginId: Boolean(String(s.login_id || "").trim()),
        })),
      exams: exams.map((e) => ({
        id: Number(e.id),
        title: String(e.title),
        school: String(e.school || ""),
        isOpen: Boolean(e.is_open),
        deadlineAt: e.deadline_at ? String(e.deadline_at) : null,
        sections: sections
          .filter((s) => s.examId === Number(e.id))
          .map((s) => ({ id: s.id, name: s.name, isOpen: s.isOpen, deadlineAt: s.deadlineAt })),
      })),
    });
  }

  if (action === "close-engram" || action === "open-engram-sequential" || action === "clear-engram-deadlines") {
    const open = action !== "close-engram";
    const { data: exams, error } = await db
      .from("exams")
      .select("id,title")
      .ilike("title", "ENGRAM UNIT%")
      .order("id", { ascending: true });
    if (error) return jsonError(`회차 조회 실패: ${error.message}`, 500);
    if (!exams || exams.length !== 4) {
      return jsonError(`ENGRAM UNIT 회차가 4개가 아닙니다: ${exams?.length ?? 0}개`, 409);
    }
    const examIds = exams.map((e) => Number(e.id));
    const sectionUpdate = await db
      .from("exam_sections")
      .update({ is_open: open, deadline_at: null })
      .in("exam_id", examIds)
      .select("id,exam_id,name,is_open");
    if (sectionUpdate.error) return jsonError(`DAY 상태 변경 실패: ${sectionUpdate.error.message}`, 500);
    const examUpdate = await db
      .from("exams")
      .update({ is_open: open, deadline_at: null })
      .in("id", examIds);
    if (examUpdate.error) return jsonError(`회차 상태 변경 실패: ${examUpdate.error.message}`, 500);
    return NextResponse.json({
      ok: true,
      mode: action === "clear-engram-deadlines" ? "deadlines-cleared" : open ? "sequential" : "closed",
      exams: exams.map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: open })),
      sections: (sectionUpdate.data ?? []).map((section) => ({
        id: Number(section.id),
        examId: Number(section.exam_id),
        name: String(section.name),
        isOpen: Boolean(section.is_open),
      })),
    });
  }

  if (action === "fill-engram-metadata") {
    const { data: exams, error } = await db
      .from("exams")
      .select("id,title")
      .ilike("title", "ENGRAM UNIT%")
      .order("id", { ascending: true });
    if (error) return jsonError(`회차 조회 실패: ${error.message}`, 500);
    if (!exams || exams.length !== 4) return jsonError(`ENGRAM UNIT 회차가 4개가 아닙니다: ${exams?.length ?? 0}개`, 409);
    const { sections } = await selectSections(db, exams.map((e) => Number(e.id))).catch(() => ({ sections: [], available: false }));
    let updated = 0;
    for (const exam of exams) {
      let questions: Record<string, unknown>[];
      try {
        questions = await fetchAllPages("exam_questions", (from, to) =>
          db
            .from("exam_questions")
            .select("id,number,qtype,difficulty,source,metadata")
            .eq("exam_id", exam.id)
            .order("number", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : "문항 조회 실패";
        return jsonError(
          message.includes("metadata")
            ? "schema_v10.sql 실행 후 ENGRAM 메타데이터를 저장할 수 있습니다. 실행 전에도 분석 프롬프트에는 기본 메타데이터가 반영됩니다."
            : message,
          409,
        );
      }
      for (const q of questions) {
        const section = sections.find(
          (sec) => sec.examId === Number(exam.id) && Number(q.number) >= sec.startNumber && Number(q.number) <= sec.endNumber,
        );
        const metadata = deriveQuestionMetadata({
          examTitle: String(exam.title),
          sectionName: section?.name ?? "",
          qtype: String(q.qtype ?? ""),
          difficulty: q.difficulty ? String(q.difficulty) : undefined,
          source: q.source ? String(q.source) : undefined,
          metadata: q.metadata,
        });
        const result = await db
          .from("exam_questions")
          .update({ metadata, difficulty: metadata.difficultyLevel ?? (q.difficulty as string | null) })
          .eq("id", q.id);
        if (result.error) return jsonError(`메타데이터 저장 실패: ${result.error.message}`, 500);
        updated += 1;
      }
    }
    return NextResponse.json({ ok: true, updated, exams: exams.length });
  }

  if (action === "create-test-student") {
    let loginId: string;
    try {
      loginId = validateLoginId(String(body.loginId ?? ""));
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "테스트 아이디 형식이 맞지 않습니다.");
    }
    if (!loginId.startsWith("test-")) return jsonError("테스트 아이디는 test-로 시작해야 합니다.");
    const { student: existing, error: existingError } = await findStudentByLoginId(
      loginId,
      "id,notes,login_id",
    );
    if (existingError) return jsonError(`테스트 아이디 확인 실패: ${existingError}`, 500);
    if (existing) return jsonError("이미 있는 테스트 아이디입니다.", 409);
    const { data, error } = await db
      .from("students")
      .insert({
        name: "테스트학생",
        school: "전체 학교",
        grade: "",
        class_name: "",
        notes: "pipeline-test",
        login_id: loginId,
      })
      .select("id,name,school,login_id")
      .single();
    if (error || !data) return jsonError(`테스트 학생 생성 실패: ${error?.message ?? ""}`, 500);
    return NextResponse.json({
      ok: true,
      student: { id: Number(data.id), name: String(data.name), school: String(data.school), loginId: String(data.login_id) },
    });
  }

  if (action === "delete-test-student") {
    const loginId = normalizeLoginId(String(body.loginId ?? ""));
    const { student, error: findError } = await findStudentByLoginId(
      loginId,
      "id,login_id,notes",
    );
    if (findError) return jsonError(`테스트 학생 조회 실패: ${findError}`, 500);
    if (!student) return NextResponse.json({ ok: true, deleted: false });
    if (String(student.notes || "") !== "pipeline-test" || !String(student.login_id || "").startsWith("test-")) {
      return jsonError("테스트 학생만 삭제할 수 있습니다.", 403);
    }
    const studentId = Number(student.id);
    const { data: submissions } = await db.from("submissions").select("id").eq("student_id", studentId);
    const submissionIds = (submissions ?? []).map((s) => Number(s.id));
    if (submissionIds.length) {
      await db.from("submission_answers").delete().in("submission_id", submissionIds);
      await db.from("wrong_analyses").delete().in("submission_id", submissionIds);
    }
    await db.from("student_weakness_analyses").delete().eq("student_id", studentId);
    await db.from("submissions").delete().eq("student_id", studentId);
    await db.from("wrong_answers").delete().eq("student_id", studentId);
    await db.from("assessments").delete().eq("student_id", studentId);
    const { error } = await db.from("students").delete().eq("id", studentId);
    if (error) return jsonError(`테스트 학생 삭제 실패: ${error.message}`, 500);
    return NextResponse.json({ ok: true, deleted: true, studentId });
  }

  return jsonError("알 수 없는 운영 작업입니다.");
}
