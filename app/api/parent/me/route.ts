import { NextResponse } from "next/server";
import { parentSessionStudentId } from "@/lib/server/auth";
import { parentViewData } from "@/lib/server/dashboard";
import { jsonError } from "@/lib/server/http";
import { isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학부모 화면 데이터. 라이브 모드에서는 학부모 세션에 묶인 자녀 1명만 반환한다.
 * 샘플 모드에서는 화면 확인용으로 첫 샘플 학생의 예시 데이터를 반환한다.
 */
export async function GET() {
  if (!isLiveConfigured()) {
    const view = await parentViewData(1);
    if (!view) return jsonError("샘플 학생을 찾을 수 없습니다.", 404);
    return NextResponse.json({ ok: true, data: view });
  }
  const studentId = await parentSessionStudentId();
  if (!studentId) return jsonError("학부모 로그인이 필요합니다.", 401);
  try {
    const view = await parentViewData(studentId);
    if (!view) return jsonError("자녀 정보를 찾을 수 없습니다. 선생님께 문의해주세요.", 404);
    return NextResponse.json({ ok: true, data: view });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "데이터를 불러오지 못했습니다.", 500);
  }
}
