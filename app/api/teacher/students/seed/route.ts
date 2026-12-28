import { NextResponse } from "next/server";
import { generateLoginId } from "@/lib/server/auth";
import { jsonError, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 실제 학생 8명 일괄 등록.
 * 점수·오답 등 기록은 만들지 않고 학생 행만 등록한다.
 * 이미 같은 이름+학교가 있으면 건너뛰므로 여러 번 눌러도 중복되지 않는다.
 */
const REAL_STUDENTS: { name: string; school: string }[] = [
  { name: "서새봄", school: "대명여고" },
  { name: "현나연", school: "대명여고" },
  { name: "연현정", school: "금정여고" },
  { name: "김민주", school: "금정여고" },
  { name: "박지혜", school: "금정여고" },
  { name: "김기호", school: "용인고" },
  { name: "김세현", school: "용인고" },
  { name: "김경호", school: "용인고" },
];

export async function POST() {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) {
    return jsonError("샘플 모드에서는 학생을 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
  }

  const db = getServiceClient();
  const { data: existing, error: findError } = await db
    .from("students")
    .select("name,school")
    .in(
      "name",
      REAL_STUDENTS.map((s) => s.name),
    );
  if (findError) return jsonError(`기존 학생 확인 실패: ${findError.message}`, 500);

  const existingKeys = new Set(
    (existing ?? []).map((s) => `${String(s.name).trim()}|${String(s.school ?? "").trim()}`),
  );
  const toInsert = REAL_STUDENTS.filter((s) => !existingKeys.has(`${s.name}|${s.school}`));
  const skipped = REAL_STUDENTS.filter((s) => existingKeys.has(`${s.name}|${s.school}`));

  if (toInsert.length > 0) {
    const { error } = await db.from("students").insert(
      toInsert.map((s) => ({
        name: s.name,
        school: s.school,
        grade: "",
        class_name: "",
        notes: "",
        // 예측할 수 없는 무작위 아이디를 함께 발급한다.
        login_id: generateLoginId(),
      })),
    );
    if (error) return jsonError(`학생 일괄 등록 실패: ${error.message}`, 500);
  }

  return NextResponse.json({
    ok: true,
    inserted: toInsert.length,
    skipped: skipped.length,
    insertedNames: toInsert.map((s) => `${s.school} ${s.name}`),
    skippedNames: skipped.map((s) => `${s.school} ${s.name}`),
  });
}
