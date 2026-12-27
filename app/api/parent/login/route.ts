import { NextResponse } from "next/server";
import {
  createSessionToken,
  normalizeLoginId,
  PARENT_COOKIE,
  setSessionCookie,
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
 * 학부모 로그인: 자녀 아이디만으로 해당 자녀 화면에 들어간다.
 * 별도 학부모 코드 발급 기능은 선택 기능으로 남기되 기본 로그인에는 쓰지 않는다.
 */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 학부모 로그인이 동작하지 않습니다.");
  const body = await readJson(request);
  const loginId = normalizeLoginId(String(body.loginId ?? ""));
  const rateKey = loginRateKey(request, "parent", loginId);
  if (await isLoginBlocked(rateKey)) return jsonError(LOGIN_BLOCKED_MESSAGE, 429);

  if (!loginId) {
    await recordLoginFailure(rateKey);
    return jsonError("자녀 아이디를 입력해주세요.", 401);
  }
  const { data: student, error } = await getServiceClient()
    .from("students")
    .select("id,name,school")
    .ilike("login_id", loginId)
    .maybeSingle();
  if (error) return jsonError(`로그인 실패: ${error.message}`, 500);
  if (!student) {
    await recordLoginFailure(rateKey);
    return jsonError("등록된 자녀 아이디가 아닙니다. 아이디를 다시 확인해주세요.", 401);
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
