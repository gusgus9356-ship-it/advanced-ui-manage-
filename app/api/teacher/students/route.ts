import { NextResponse } from "next/server";
import { jsonError, readJson, requireTeacher } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/** 학생 등록 */
export async function POST(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 학생을 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
  const body = await readJson(request);
  const name = String(body.name ?? "").trim();
  if (!name) return jsonError("학생 이름을 입력하세요.");
  const { data, error } = await getServiceClient()
    .from("students")
    .insert({
      name,
      school: String(body.school ?? "").trim(),
      grade: String(body.grade ?? "").trim(),
      class_name: String(body.className ?? "").trim(),
      notes: String(body.notes ?? "").trim(),
    })
    .select("id")
    .single();
  if (error || !data) return jsonError(`학생 등록 실패: ${error?.message ?? "알 수 없는 오류"}`, 500);
  return NextResponse.json({ ok: true, studentId: data.id });
}
