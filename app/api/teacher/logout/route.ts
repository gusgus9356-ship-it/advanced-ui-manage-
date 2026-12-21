import { NextResponse } from "next/server";
import { clearSessionCookie, TEACHER_COOKIE } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  await clearSessionCookie(TEACHER_COOKIE);
  return NextResponse.json({ ok: true });
}
