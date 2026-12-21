import { NextResponse } from "next/server";
import { getDashboard } from "@/lib/server/dashboard";
import { jsonError, requireTeacher } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await requireTeacher();
  if (denied) return denied;
  try {
    return NextResponse.json({ ok: true, data: await getDashboard() });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "데이터를 불러오지 못했습니다.", 500);
  }
}
