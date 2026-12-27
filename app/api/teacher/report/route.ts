import { NextResponse } from "next/server";
import { getDashboard, studentReportText } from "@/lib/server/dashboard";
import { jsonError, requireTeacher } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** 학부모 리포트 텍스트 생성 (?studentId=) */
export async function GET(request: Request) {
  const denied = await requireTeacher();
  if (denied) return denied;
  const studentId = Number(new URL(request.url).searchParams.get("studentId"));
  if (!studentId) return jsonError("studentId가 필요합니다.");
  try {
    const data = await getDashboard();
    return NextResponse.json({ ok: true, text: await studentReportText(data, studentId) });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "리포트를 만들지 못했습니다.", 500);
  }
}
