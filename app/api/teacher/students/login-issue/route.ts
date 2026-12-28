import { NextResponse } from "next/server";
import { findStudentByLoginId, generateLoginId, normalizeLoginId, validateLoginId } from "@/lib/server/auth";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생 로그인 아이디 발급/수정 (선생님 전용).
 * 학생·학부모 모두 이 아이디만으로 로그인한다.
 * body: { studentId, loginId? }
 * - loginId를 주면 그 값으로 바꾸고, 안 주면 기존 아이디를 유지한다.
 * - 기존 아이디도 없으면 예측할 수 없는 무작위 아이디를 발급한다.
 * - 아이디가 바뀌면 기존 학생·학부모 세션은 fingerprint 대조에서 끊긴다.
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

  const requested = normalizeLoginId(String(body.loginId ?? ""));
  const current = normalizeLoginId(String(student.login_id ?? ""));
  let loginId: string;
  try {
    loginId = requested
      ? validateLoginId(requested)
      : current
        ? validateLoginId(current)
        : generateLoginId(studentId);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "로그인 아이디 형식이 맞지 않습니다.");
  }

  // 무작위 발급이 겹치면 다시 뽑는다(수동 지정은 중복이면 오류).
  for (let attempt = 0; ; attempt += 1) {
    const { student: dup, error: dupError } = await findStudentByLoginId(loginId, "id,login_id");
    if (dupError) return jsonError(`아이디 중복 확인 실패: ${dupError}`, 500);
    if (!dup || Number(dup.id) === studentId) break;
    if (requested || current || attempt >= 5) {
      return jsonError("이미 사용 중인 로그인 아이디입니다.", 409);
    }
    loginId = generateLoginId(studentId);
  }

  const changed = loginId !== current;
  if (!changed && String(student.login_id ?? "") === loginId) {
    return NextResponse.json({ ok: true, loginId, changed: false });
  }
  // 아이디가 실제로 바뀔 때만 session_version(schema_v11)을 올려 기존 세션을
  // 강제 만료시킨다. 컬럼이 없으면 fingerprint 대조만으로 무효화되므로
  // 일반 업데이트로 폴백한다.
  let update = changed
    ? await db
        .from("students")
        .update({ login_id: loginId, session_version: (await currentSessionVersion(studentId)) + 1 })
        .eq("id", studentId)
    : await db.from("students").update({ login_id: loginId }).eq("id", studentId);
  if (update.error && update.error.message.includes("session_version")) {
    update = await db.from("students").update({ login_id: loginId }).eq("id", studentId);
  }
  if (update.error) return jsonError(`아이디 저장 실패: ${update.error.message}`, 500);
  return NextResponse.json({ ok: true, loginId, changed });
}

async function currentSessionVersion(studentId: number): Promise<number> {
  const { data, error } = await getServiceClient()
    .from("students")
    .select("session_version")
    .eq("id", studentId)
    .maybeSingle();
  if (error || !data) return 0;
  return Number((data as { session_version?: number | null }).session_version ?? 0);
}
