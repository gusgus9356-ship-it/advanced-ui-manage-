import { NextResponse } from "next/server";
import { hashPassword, studentSessionId, verifyPassword } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생 본인 비밀번호 변경. 세션에 묶인 학생 본인만 바꿀 수 있다.
 * body: { currentPassword, newPassword }
 * must_change_password 컬럼(schema_v5)이 없으면 해시만 바꾸고 나머지는 그대로 동작한다.
 */
export async function POST(request: Request) {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 비밀번호를 바꿀 수 없습니다.");
  const studentId = await studentSessionId();
  if (!studentId) return jsonError("학생 로그인이 필요합니다.", 401);
  const body = await readJson(request);
  const currentPassword = String(body.currentPassword ?? "");
  const newPassword = String(body.newPassword ?? "");
  if (newPassword.length < 8 || newPassword.length > 128) {
    return jsonError("새 비밀번호는 8~128자로 정해주세요.");
  }
  if (newPassword === currentPassword) {
    return jsonError("지금 비밀번호와 다른 비밀번호로 정해주세요.");
  }

  const db = getServiceClient();
  const { data: student } = await db
    .from("students")
    .select("id,password_hash")
    .eq("id", studentId)
    .maybeSingle();
  if (!student || !student.password_hash) return jsonError("학생 계정을 찾을 수 없습니다.", 404);
  if (!(await verifyPassword(currentPassword, String(student.password_hash)))) {
    return jsonError("지금 비밀번호가 맞지 않습니다.", 401);
  }

  const passwordHash = await hashPassword(newPassword);
  const { error } = await db
    .from("students")
    .update({ password_hash: passwordHash, must_change_password: false })
    .eq("id", studentId);
  if (error) {
    if (!error.message.includes("must_change_password")) {
      return jsonError("비밀번호 변경에 실패했습니다. 잠시 뒤 다시 시도하세요.", 500);
    }
    const { error: retryError } = await db
      .from("students")
      .update({ password_hash: passwordHash })
      .eq("id", studentId);
    if (retryError) return jsonError("비밀번호 변경에 실패했습니다. 잠시 뒤 다시 시도하세요.", 500);
  }
  return NextResponse.json({ ok: true });
}
