import { NextResponse } from "next/server";
import { clearSessionCookie, PARENT_COOKIE } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  await clearSessionCookie(PARENT_COOKIE);
  return NextResponse.json({ ok: true });
}
