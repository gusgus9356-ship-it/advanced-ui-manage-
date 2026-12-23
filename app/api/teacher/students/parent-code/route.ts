import { NextResponse } from "next/server";
import { generateParentCode, hashPassword, normalizeParentCode } from "@/lib/server/auth";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생별 학부모 코드 발급/재발급/폐기.
 * 코드는 이 응답에서 한 번만 반환하고 DB에는 PBKDF2 해시만 저장한다.
 * 재발급하면 이전 코드는 바로 무효가 된다. body: { studentId, revoke? }
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 학부모 코드를 발급할 수 없습니다.");
  const body = await readJson(request);
  const studentId = Number(body.studentId);
  if (!studentId) return jsonError("studentId가 필요합니다.");

  const db = getServiceClient();
  const { data: student, error: findError } = await db
    .from("students")
    .select("id,login_id")
    .eq("id", studentId)
    .maybeSingle();
  if (findError || !student) return jsonError("학생을 찾을 수 없습니다.", 404);
  if (!student.login_id) {
    return jsonError("학부모 로그인은 학생 아이디로 하니, 로그인 아이디를 먼저 발급해주세요.");
  }

  if (body.revoke) {
    const { error } = await db.from("students").update({ parent_code_hash: "" }).eq("id", studentId);
    if (error) return parentCodeError(error.message);
    return NextResponse.json({ ok: true, revoked: true });
  }

  const parentCode = generateParentCode();
  const codeHash = await hashPassword(normalizeParentCode(parentCode));
  const { error } = await db.from("students").update({ parent_code_hash: codeHash }).eq("id", studentId);
  if (error) return parentCodeError(error.message);
  return NextResponse.json({ ok: true, loginId: String(student.login_id), parentCode });
}

function parentCodeError(message: string) {
  if (message.includes("parent_code_hash")) {
    return jsonError("학부모 코드 저장 칸이 아직 없어요. Supabase에서 schema_v4.sql을 먼저 실행해주세요.", 500);
  }
  return jsonError(`학부모 코드 처리 실패: ${message}`, 500);
}
