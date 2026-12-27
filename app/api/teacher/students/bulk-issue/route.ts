import { NextResponse } from "next/server";
import {
  generateParentCode,
  generateTemporaryPassword,
  hashPassword,
  normalizeParentCode,
} from "@/lib/server/auth";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생 계정·학부모 코드 일괄 발급 (선생님 전용).
 * body: { kind: "login" | "parent", scope: "missing" | "all" }
 * 발급된 임시 비밀번호/코드는 이 응답에서 한 번만 반환하고 DB에는 해시만 저장한다.
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 발급할 수 없습니다.");
  const body = await readJson(request);
  const kind = body.kind === "parent" ? "parent" : "login";
  const scope = body.scope === "all" ? "all" : "missing";

  const db = getServiceClient();
  let query = await db
    .from("students")
    .select("id,name,school,login_id,password_hash,parent_code_hash")
    .order("id", { ascending: true });
  if (query.error && query.error.message.includes("parent_code_hash")) {
    if (kind === "parent") {
      return jsonError("학부모 코드 저장 칸이 아직 없어요. Supabase에서 schema_v8.sql을 먼저 실행해주세요.", 409);
    }
    query = (await db
      .from("students")
      .select("id,name,school,login_id,password_hash")
      .order("id", { ascending: true })) as typeof query;
  }
  if (query.error) return jsonError(`학생 조회 실패: ${query.error.message}`, 500);
  const students = query.data ?? [];
  const usedLoginIds = new Set(
    students.map((s) => String(s.login_id || "").toLowerCase()).filter(Boolean),
  );

  const issued: { studentId: number; name: string; school: string; loginId: string; secret: string }[] = [];
  const skipped: { studentId: number; name: string; reason: string }[] = [];

  for (const student of students) {
    const id = Number(student.id);
    const name = String(student.name);
    const school = String(student.school || "");
    if (kind === "login") {
      if (scope === "missing" && student.password_hash) {
        skipped.push({ studentId: id, name, reason: "이미 발급됨" });
        continue;
      }
      let loginId = String(student.login_id || "").trim().toLowerCase();
      if (!loginId) {
        loginId = `student${id}`;
        let suffix = 1;
        while (usedLoginIds.has(loginId)) {
          suffix += 1;
          loginId = `student${id}-${suffix}`;
        }
        usedLoginIds.add(loginId);
      }
      const password = generateTemporaryPassword();
      const passwordHash = await hashPassword(password);
      let { error } = await db
        .from("students")
        .update({ login_id: loginId, password_hash: passwordHash, must_change_password: true })
        .eq("id", id);
      if (error && error.message.includes("must_change_password")) {
        ({ error } = await db
          .from("students")
          .update({ login_id: loginId, password_hash: passwordHash })
          .eq("id", id));
      }
      if (error) {
        skipped.push({ studentId: id, name, reason: error.message });
        continue;
      }
      issued.push({ studentId: id, name, school, loginId, secret: password });
    } else {
      const loginId = String(student.login_id || "").trim();
      if (!loginId) {
        skipped.push({ studentId: id, name, reason: "로그인 아이디 먼저 발급 필요" });
        continue;
      }
      if (scope === "missing" && (student as { parent_code_hash?: string }).parent_code_hash) {
        skipped.push({ studentId: id, name, reason: "이미 발급됨" });
        continue;
      }
      const parentCode = generateParentCode();
      const codeHash = await hashPassword(normalizeParentCode(parentCode));
      const { error } = await db.from("students").update({ parent_code_hash: codeHash }).eq("id", id);
      if (error) {
        skipped.push({ studentId: id, name, reason: error.message });
        continue;
      }
      issued.push({ studentId: id, name, school, loginId, secret: parentCode });
    }
  }

  return NextResponse.json({ ok: true, kind, scope, issued, skipped });
}
