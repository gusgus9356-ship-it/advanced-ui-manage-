import { NextResponse } from "next/server";
import { clearSessionCookie, STUDENT_COOKIE } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  await clearSessionCookie(STUDENT_COOKIE);
  return NextResponse.json({ ok: true });
}
