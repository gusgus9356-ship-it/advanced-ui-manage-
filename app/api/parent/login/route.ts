import { NextResponse } from "next/server";
import {
  createSessionToken,
  findStudentByLoginId,
  normalizeLoginId,
  setSessionCookie,
  studentSessionVersion,
  PARENT_COOKIE,
} from "@/lib/server/auth";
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

/** 학부모 로그인: 자녀 아이디만으로 해당 자녀 화면에 들어간다. */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 학부모 로그인이 동작하지 않습니다.");
  const body = await readJson(request);
  const loginId = normalizeLoginId(String(body.loginId ?? ""));
  const { idKey, ipKey, checks } = loginRateChecks(request, "parent", loginId);
  if (await isAnyLoginBlocked(checks)) return jsonError(LOGIN_BLOCKED_MESSAGE, 429);

  if (!loginId) {
    await recordLoginFailure([idKey, ipKey]);
    return jsonError("자녀 아이디를 입력해주세요.", 401);
  }
  const { student, error } = await findStudentByLoginId(loginId, "id,name,school,login_id");
  if (error) return jsonError(`로그인 실패: ${error}`, 500);
  if (!student) {
    await recordLoginFailure([idKey, ipKey]);
    return jsonError("등록된 자녀 아이디가 아닙니다. 아이디를 다시 확인해주세요.", 401);
  }
  // 성공 시 아이디 단위 기록만 지운다(IP 단위 열거 기록은 유지).
  await clearLoginFailures(idKey);
  await setSessionCookie(
    PARENT_COOKIE,
    createSessionToken({
      role: "parent",
      studentId: Number(student.id),
      loginId: String(student.login_id ?? loginId),
      sessionVersion: await studentSessionVersion(Number(student.id)),
    }),
  );
  return NextResponse.json({
    ok: true,
    student: {
      id: Number(student.id),
      name: String(student.name),
      school: String(student.school || ""),
    },
  });
}
