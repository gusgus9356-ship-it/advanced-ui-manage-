import { NextResponse } from "next/server";
import { checkPipelineSyncSecret, validateLoginId } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { selectSections } from "@/lib/server/sections";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 파이프라인 운영 작업 (x-pipeline-sync-secret 인증).
 * 선생님 비밀번호 없이 ENGRAM DAY 개설, 학생 아이디 확인/발급,
 * 테스트 학생 생성/정리를 하기 위한 내부 경로다.
 * 비밀번호·학부모 코드 해시는 절대 반환하지 않는다.
 */
export async function POST(request: Request) {
  if (!checkPipelineSyncSecret(request.headers.get("x-pipeline-sync-secret"))) {
    return jsonError("파이프라인 동기화 인증이 필요합니다.", 401);
  }
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 운영 작업을 할 수 없습니다.");
  const body = await readJson(request);
  const action = String(body.action ?? "");
  const db = getServiceClient();

  if (action === "status" || action === "ensure-login-ids") {
    const { data: students, error } = await db
      .from("students")
      .select("id,name,school,login_id,notes")
      .order("id", { ascending: true });
    if (error) return jsonError(`학생 조회 실패: ${error.message}`, 500);
    const rows = students ?? [];
    const assigned: { studentId: number; loginId: string }[] = [];
    if (action === "ensure-login-ids") {
      const used = new Set(rows.map((s) => String(s.login_id || "").toLowerCase()).filter(Boolean));
      for (const student of rows) {
        if (String(student.notes || "") === "pipeline-test") continue;
        if (String(student.login_id || "").trim()) continue;
        let loginId = `student${student.id}`;
        let suffix = 1;
        while (used.has(loginId)) {
          suffix += 1;
          loginId = `student${student.id}-${suffix}`;
        }
        used.add(loginId);
        let update = await db
          .from("students")
          .update({ login_id: loginId, must_change_password: false })
          .eq("id", student.id);
        if (update.error && update.error.message.includes("must_change_password")) {
          update = await db.from("students").update({ login_id: loginId }).eq("id", student.id);
        }
        if (update.error) return jsonError(`아이디 발급 실패: ${update.error.message}`, 500);
        student.login_id = loginId;
        assigned.push({ studentId: Number(student.id), loginId });
      }
    }
    const { data: exams } = await db
      .from("exams")
      .select("id,title,school,is_open,deadline_at")
      .ilike("title", "ENGRAM UNIT%")
      .order("id", { ascending: true });
    const { sections } = await selectSections(db, (exams ?? []).map((e) => Number(e.id))).catch(() => ({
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
          loginId: String(s.login_id || ""),
        })),
      exams: (exams ?? []).map((e) => ({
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

  if (action === "open-engram-day01") {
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
    const examUpdate = await db
      .from("exams")
      .update({ is_open: true, deadline_at: null })
      .in("id", examIds);
    if (examUpdate.error) return jsonError(`회차 열기 실패: ${examUpdate.error.message}`, 500);
    const closeOthers = await db
      .from("exam_sections")
      .update({ is_open: false })
      .in("exam_id", examIds)
      .neq("name", "DAY 01");
    if (closeOthers.error) return jsonError(`DAY 닫기 실패: ${closeOthers.error.message}`, 500);
    const openDay = await db
      .from("exam_sections")
      .update({ is_open: true, deadline_at: null })
      .in("exam_id", examIds)
      .eq("name", "DAY 01")
      .select("id,exam_id,name,is_open,deadline_at");
    if (openDay.error) return jsonError(`DAY 01 열기 실패: ${openDay.error.message}`, 500);
    if (!openDay.data || openDay.data.length !== 4) {
      return jsonError(`DAY 01 섹션이 4개가 아닙니다: ${openDay.data?.length ?? 0}개`, 409);
    }
    return NextResponse.json({
      ok: true,
      exams: exams.map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: true })),
      openedSections: openDay.data.map((s) => ({
        id: Number(s.id),
        examId: Number(s.exam_id),
        name: String(s.name),
        isOpen: Boolean(s.is_open),
        deadlineAt: s.deadline_at ? String(s.deadline_at) : null,
      })),
    });
  }

  if (action === "create-test-student") {
    let loginId: string;
    try {
      loginId = validateLoginId(String(body.loginId ?? ""));
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "테스트 아이디 형식이 맞지 않습니다.");
    }
    if (!loginId.startsWith("test-")) return jsonError("테스트 아이디는 test-로 시작해야 합니다.");
    const { data: existing } = await db
      .from("students")
      .select("id,notes")
      .ilike("login_id", loginId)
      .maybeSingle();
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
    const loginId = String(body.loginId ?? "").trim().toLowerCase();
    const { data: student } = await db
      .from("students")
      .select("id,login_id,notes")
      .ilike("login_id", loginId)
      .maybeSingle();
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
