import { NextResponse } from "next/server";
import {
  createSessionToken,
  dummyVerify,
  normalizeLoginId,
  normalizeParentCode,
  PARENT_COOKIE,
  setSessionCookie,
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

/**
 * 학부모 로그인: 학생 로그인 아이디 + 선생님이 발급한 학부모 코드.
 * 코드는 students.parent_code_hash(PBKDF2)와 비교하고, 세션은 자녀 학생 id에 묶인다.
 */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 학부모 로그인이 동작하지 않습니다.");
  const body = await readJson(request);
  const loginId = normalizeLoginId(String(body.loginId ?? ""));
  const code = normalizeParentCode(String(body.code ?? ""));
  const rateKey = loginRateKey(request, "parent", loginId);
  if (await isLoginBlocked(rateKey)) return jsonError(LOGIN_BLOCKED_MESSAGE, 429);

  const { data: student, error } = await getServiceClient()
    .from("students")
    .select("id,name,school,parent_code_hash")
    .ilike("login_id", loginId)
    .maybeSingle();
  if (error) {
    if (error.message.includes("parent_code_hash")) {
      return jsonError("학부모 코드 저장 칸이 아직 없어요. Supabase에서 schema_v4.sql을 먼저 실행해주세요.", 500);
    }
    return jsonError(`로그인 실패: ${error.message}`, 500);
  }

  if (!student || !student.parent_code_hash) {
    await dummyVerify(code);
    await recordLoginFailure(rateKey);
    return jsonError("학생 아이디 또는 학부모 코드가 맞지 않습니다.", 401);
  }
  if (!(await verifyPassword(code, String(student.parent_code_hash)))) {
    await recordLoginFailure(rateKey);
    return jsonError("학생 아이디 또는 학부모 코드가 맞지 않습니다.", 401);
  }
  await clearLoginFailures(rateKey);
  await setSessionCookie(
    PARENT_COOKIE,
    createSessionToken({ role: "parent", studentId: Number(student.id) }),
  );
  return NextResponse.json({
    ok: true,
    student: { id: Number(student.id), name: String(student.name), school: String(student.school || "") },
  });
}
