import { NextResponse } from "next/server";
import {
  createSessionToken,
  normalizeLoginId,
  setSessionCookie,
  STUDENT_COOKIE,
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

/** 학생 로그인: 선생님이 발급한 아이디만으로 로그인한다. 비밀번호는 선택 기능으로만 남긴다. */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 학생 로그인이 동작하지 않습니다.");
  const body = await readJson(request);
  const loginId = normalizeLoginId(String(body.loginId ?? ""));
  const rateKey = loginRateKey(request, "student", loginId);
  if (await isLoginBlocked(rateKey)) return jsonError(LOGIN_BLOCKED_MESSAGE, 429);

  if (!loginId) {
    await recordLoginFailure(rateKey);
    return jsonError("아이디를 입력해주세요.", 401);
  }
  const { data: student, error } = await getServiceClient()
    .from("students")
    .select("id,name,school")
    .ilike("login_id", loginId)
    .maybeSingle();
  if (error) return jsonError(`로그인 실패: ${error.message}`, 500);
  if (!student) {
    await recordLoginFailure(rateKey);
    return jsonError("등록된 아이디가 아닙니다. 아이디를 다시 확인해주세요.", 401);
  }
  await clearLoginFailures(rateKey);
  await setSessionCookie(STUDENT_COOKIE, createSessionToken({ role: "student", studentId: Number(student.id) }));
  return NextResponse.json({
    ok: true,
    student: {
      id: Number(student.id),
      name: String(student.name),
      school: String(student.school || ""),
      mustChangePassword: false,
    },
  });
}
