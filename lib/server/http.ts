import { NextResponse } from "next/server";
import { teacherSession } from "./auth";
import { isLiveConfigured } from "./supabase";

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ ok: false, message }, { status });
}

/** 라이브 모드에서 선생님 세션이 없으면 401 응답을, 있으면 null을 반환 */
export async function requireTeacher(): Promise<NextResponse | null> {
  if (!isLiveConfigured()) return null; // 샘플 모드에서는 로그인 없이 시안 확인
  if (await teacherSession()) return null;
  return jsonError("선생님 로그인이 필요합니다.", 401);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
