import { NextResponse } from "next/server";
import {
  createSessionToken,
  dummyVerify,
  normalizeLoginId,
  setSessionCookie,
  STUDENT_COOKIE,
  verifyPassword,
} from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import {
  clearLoginFailures,
  isLoginBlocked,
  LOGIN_BLOCKED_MESSAGE,
  loginRateKey,
  recordLoginFailure,
} from "@/lib/server/rate-limit";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/** 학생 로그인: students.login_id/password_hash(PBKDF2) 검증 */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 학생 로그인이 동작하지 않습니다.");
  const body = await readJson(request);
  const loginId = normalizeLoginId(String(body.loginId ?? ""));
  const password = String(body.password ?? "");
  const rateKey = loginRateKey(request, "student", loginId);
  if (await isLoginBlocked(rateKey)) return jsonError(LOGIN_BLOCKED_MESSAGE, 429);

  const db = getServiceClient();
  // must_change_password 컬럼(schema_v5)이 아직 없으면 없이 조회한다
  let { data: student, error: findError } = await db
    .from("students")
    .select("id,name,school,password_hash,must_change_password")
    .ilike("login_id", loginId)
    .maybeSingle();
  if (findError && findError.message.includes("must_change_password")) {
    ({ data: student } = await db
      .from("students")
      .select("id,name,school,password_hash")
      .ilike("login_id", loginId)
      .maybeSingle());
  }

  if (!student || !student.password_hash) {
    await dummyVerify(password);
    await recordLoginFailure(rateKey);
    return jsonError("아이디 또는 비밀번호가 맞지 않습니다.", 401);
  }
  if (!(await verifyPassword(password, String(student.password_hash)))) {
    await recordLoginFailure(rateKey);
    return jsonError("아이디 또는 비밀번호가 맞지 않습니다.", 401);
  }
  await clearLoginFailures(rateKey);
  await setSessionCookie(STUDENT_COOKIE, createSessionToken({ role: "student", studentId: Number(student.id) }));
  return NextResponse.json({
    ok: true,
    student: {
      id: Number(student.id),
      name: String(student.name),
      school: String(student.school || ""),
      mustChangePassword: Boolean((student as { must_change_password?: boolean }).must_change_password),
    },
  });
}
