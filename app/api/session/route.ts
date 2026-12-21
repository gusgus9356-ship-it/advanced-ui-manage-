import { NextResponse } from "next/server";
import { studentSessionId, teacherSession } from "@/lib/server/auth";
import { isLiveConfigured, missingEnv } from "@/lib/server/supabase";
import { getServiceClient } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/** 현재 모드(샘플/라이브)와 로그인 상태. 비밀 값은 반환하지 않는다. */
export async function GET() {
  const live = isLiveConfigured();
  let student: { id: number; name: string; school: string } | null = null;
  if (live) {
    const studentId = await studentSessionId();
    if (studentId) {
      const { data } = await getServiceClient()
        .from("students")
        .select("id,name,school")
        .eq("id", studentId)
        .maybeSingle();
      if (data) student = { id: Number(data.id), name: String(data.name), school: String(data.school || "") };
    }
  }
  return NextResponse.json({
    ok: true,
    mode: live ? "live" : "sample",
    missingEnv: live ? [] : missingEnv(),
    teacherAuthed: live ? await teacherSession() : false,
    student,
    aiConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
  });
}
