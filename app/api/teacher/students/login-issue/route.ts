import { NextResponse } from "next/server";
import { validateLoginId } from "@/lib/server/auth";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생 로그인 아이디 발급/수정 (선생님 전용).
 * 학생·학부모 모두 이 아이디만으로 로그인한다.
 * body: { studentId, loginId? }
 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 아이디를 발급할 수 없습니다.");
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

  let loginId: string;
  try {
    loginId = validateLoginId(String(body.loginId ?? student.login_id ?? ""));
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "로그인 아이디 형식이 맞지 않습니다.");
  }

  const { data: dup } = await db
    .from("students")
    .select("id")
    .ilike("login_id", loginId)
    .neq("id", studentId)
    .maybeSingle();
  if (dup) return jsonError("이미 사용 중인 로그인 아이디입니다.", 409);

  const { error } = await db.from("students").update({ login_id: loginId }).eq("id", studentId);
  if (error) return jsonError(`아이디 저장 실패: ${error.message}`, 500);
  return NextResponse.json({ ok: true, loginId });
}
