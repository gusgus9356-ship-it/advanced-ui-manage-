import { NextResponse } from "next/server";
import { checkTeacherPassword, createSessionToken, setSessionCookie, TEACHER_COOKIE } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 선생님 로그인이 필요 없습니다.");
  const body = await readJson(request);
  if (!checkTeacherPassword(String(body.password ?? ""))) {
    return jsonError("비밀번호가 맞지 않습니다.", 401);
  }
  await setSessionCookie(TEACHER_COOKIE, createSessionToken({ role: "teacher" }));
  return NextResponse.json({ ok: true });
}
