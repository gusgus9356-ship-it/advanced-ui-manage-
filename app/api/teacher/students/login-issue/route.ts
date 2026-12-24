import { NextResponse } from "next/server";
import { generateTemporaryPassword, hashPassword, validateLoginId } from "@/lib/server/auth";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생 로그인 아이디 발급/비밀번호 초기화.
 * 임시 비밀번호는 이 응답에서 한 번만 반환하고, DB에는 PBKDF2 해시만 저장한다.
 * body: { studentId, loginId?, password? } — password를 주면 그 값으로 설정.
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 로그인 계정을 발급할 수 없습니다.");
  const body = await readJson(request);
  const studentId = Number(body.studentId);
  if (!studentId) return jsonError("studentId가 필요합니다.");

  const db = getServiceClient();
  const { data: student, error: findError } = await db
    .from("students")
    .select("id,login_id")
    .eq("id", studentId)
    .maybeSingle();
  if (findError || !student) return jsonError("학생을 찾을 수 없습니다.", 404);

  let loginId: string;
  try {
    loginId = validateLoginId(String(body.loginId ?? student.login_id ?? ""));
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "로그인 아이디 형식이 맞지 않습니다.");
  }

  const { data: dup } = await db
    .from("students")
    .select("id")
    .ilike("login_id", loginId)
    .neq("id", studentId)
    .maybeSingle();
  if (dup) return jsonError("이미 사용 중인 로그인 아이디입니다.", 409);

  const password = String(body.password ?? "") || generateTemporaryPassword();
  let passwordHash: string;
  try {
    passwordHash = await hashPassword(password);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "비밀번호 형식이 맞지 않습니다.");
  }
  let { error } = await db
    .from("students")
    .update({ login_id: loginId, password_hash: passwordHash, must_change_password: true })
    .eq("id", studentId);
  if (error && error.message.includes("must_change_password")) {
    // schema_v5 실행 전이면 플래그 없이 발급한다
    ({ error } = await db
      .from("students")
      .update({ login_id: loginId, password_hash: passwordHash })
      .eq("id", studentId));
  }
  if (error) return jsonError(`로그인 발급 실패: ${error.message}`, 500);
  return NextResponse.json({ ok: true, loginId, temporaryPassword: password });
}
