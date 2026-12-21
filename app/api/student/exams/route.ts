import { NextResponse } from "next/server";
import { studentSessionId } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";

export const dynamic = "force-dynamic";

/**
 * 학생이 풀 수 있는 열린 회차 목록.
 * 정답(answer)과 문항 본문(body)은 절대 내려보내지 않는다.
 */
export async function GET() {
  if (!isLiveConfigured()) return jsonError("샘플 모드에서는 실제 회차를 불러올 수 없습니다.");
  const studentId = await studentSessionId();
  if (!studentId) return jsonError("학생 로그인이 필요합니다.", 401);

  const db = getServiceClient();
  const { data: student } = await db.from("students").select("id,school").eq("id", studentId).maybeSingle();
  if (!student) return jsonError("학생 정보를 찾을 수 없습니다.", 404);

  const { data: exams, error } = await db
    .from("exams")
    .select("id,title,school")
    .eq("is_open", true)
    .order("created_at", { ascending: false });
  if (error) return jsonError(`회차 조회 실패: ${error.message}`, 500);

  const visible = (exams ?? []).filter(
    (e) => !e.school || !student.school || String(e.school) === String(student.school),
  );
  const examIds = visible.map((e) => e.id);
  const [{ data: questions }, { data: submissions }] = await Promise.all([
    examIds.length
      ? db
          .from("exam_questions")
          .select("id,exam_id,number,label,kind,qtype,points")
          .in("exam_id", examIds)
          .order("number", { ascending: true })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    db.from("submissions").select("exam_id").eq("student_id", studentId),
  ]);
  const submittedExamIds = new Set((submissions ?? []).map((s) => Number(s.exam_id)));

  return NextResponse.json({
    ok: true,
    exams: visible.map((e) => ({
      id: Number(e.id),
      title: String(e.title),
      school: String(e.school || ""),
      alreadySubmitted: submittedExamIds.has(Number(e.id)),
      questions: (questions ?? [])
        .filter((q) => Number(q.exam_id) === Number(e.id))
        .map((q) => ({
          id: Number(q.id),
          number: Number(q.number),
          label: String(q.label),
          kind: String(q.kind),
          qtype: String(q.qtype || "기타"),
          points: Number(q.points),
        })),
    })),
  });
}
