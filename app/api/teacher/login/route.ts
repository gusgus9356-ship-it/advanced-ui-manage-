import { NextResponse } from "next/server";
import { checkTeacherPassword, createSessionToken, setSessionCookie, TEACHER_COOKIE } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import {
  clearLoginFailures,
  isAnyLoginBlocked,
  LOGIN_BLOCKED_MESSAGE,
  loginRateChecks,
  recordLoginFailure,
} from "@/lib/server/rate-limit";
import { isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 선생님 로그인이 필요 없습니다.");
  const body = await readJson(request);
  const { idKey, ipKey, checks } = loginRateChecks(request, "teacher", "teacher");
  if (await isAnyLoginBlocked(checks)) return jsonError(LOGIN_BLOCKED_MESSAGE, 429);
  if (!checkTeacherPassword(String(body.password ?? ""))) {
    await recordLoginFailure([idKey, ipKey]);
    return jsonError("비밀번호가 맞지 않습니다.", 401);
  }
  await clearLoginFailures(idKey);
  await setSessionCookie(TEACHER_COOKIE, createSessionToken({ role: "teacher" }));
  return NextResponse.json({ ok: true });
}
