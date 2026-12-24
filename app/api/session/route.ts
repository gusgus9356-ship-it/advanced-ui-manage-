import { NextResponse } from "next/server";
import { parentSessionStudentId, studentSessionId, teacherSession } from "@/lib/server/auth";
import { isLiveConfigured, missingEnv } from "@/lib/server/supabase";
import { getServiceClient } from "@/lib/server/supabase";
import { isTelegramConfigured } from "@/lib/server/telegram";

export const dynamic = "force-dynamic";

/** 현재 모드(샘플/라이브)와 로그인 상태. 비밀 값은 반환하지 않는다. */
export async function GET() {
  const live = isLiveConfigured();
  let student: { id: number; name: string; school: string; mustChangePassword: boolean } | null = null;
  let parent: { id: number; name: string; school: string } | null = null;
  if (live) {
    const db = getServiceClient();
    const studentId = await studentSessionId();
    if (studentId) {
      let { data, error } = await db
        .from("students")
        .select("id,name,school,must_change_password")
        .eq("id", studentId)
        .maybeSingle();
      if (error && error.message.includes("must_change_password")) {
        ({ data } = await db
          .from("students")
          .select("id,name,school")
          .eq("id", studentId)
          .maybeSingle());
      }
      if (data) {
        student = {
          id: Number(data.id),
          name: String(data.name),
          school: String(data.school || ""),
          mustChangePassword: Boolean((data as { must_change_password?: boolean }).must_change_password),
        };
      }
    }
    const parentStudentId = await parentSessionStudentId();
    if (parentStudentId) {
      const { data } = await db
        .from("students")
        .select("id,name,school")
        .eq("id", parentStudentId)
        .maybeSingle();
      if (data) parent = { id: Number(data.id), name: String(data.name), school: String(data.school || "") };
    }
  }
  return NextResponse.json({
    ok: true,
    mode: live ? "live" : "sample",
    missingEnv: live ? [] : missingEnv(),
    teacherAuthed: live ? await teacherSession() : false,
    student,
    parent,
    aiConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
    telegramConfigured: isTelegramConfigured(),
  });
}
