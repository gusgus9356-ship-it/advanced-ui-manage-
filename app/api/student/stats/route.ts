import { NextResponse } from "next/server";
import { students as sampleStudents } from "@/lib/data";
import { studentSessionId } from "@/lib/server/auth";
import { isTrainingRecord } from "@/lib/server/analytics";
import { jsonError } from "@/lib/server/http";
import { getServiceClient, isLiveConfigured } from "@/lib/server/supabase";
import type { StudentStats } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * 학생 본인 누적 기록: 회차별 점수 추이 + 유형별 오답 집계.
 * - 세션 본인 데이터만 반환한다.
 * - 정답 데이터는 포함하지 않는다 (틀린 문항 표시 정책 유지).
 */
export async function GET() {
  if (!isLiveConfigured()) {
    const s = sampleStudents[0];
    const wrongTypes = s.weak.map((label, i) => ({ label, count: Math.max(1, s.wrongTotal - i * 3) }));
    const stats: StudentStats = {
      mode: "sample",
      rounds: s.rounds.map((rate, i) => ({
        title: `샘플 회차 ${i + 1}`,
        rate,
        score: rate,
        maxScore: 100,
        takenAt: "",
      })),
      wrongTypes,
      wrongTotal: s.wrongTotal,
      averageRate: s.accuracy,
      trainingRounds: [],
      trainingAverageRate: null,
    };
    return NextResponse.json({ ok: true, stats });
  }

  const studentId = await studentSessionId();
  if (!studentId) return jsonError("학생 로그인이 필요합니다.", 401);

  const db = getServiceClient();
  const [{ data: assessments, error: aError }, { data: wrongs, error: wError }] = await Promise.all([
    db
      .from("assessments")
      .select("id,title,kind,score,max_score,taken_at")
      .eq("student_id", studentId)
      .order("taken_at", { ascending: true }),
    db.from("wrong_answers").select("assessment_id,qtype,topic,count").eq("student_id", studentId),
  ]);
  if (aError) return jsonError(`기록 조회 실패: ${aError.message}`, 500);
  if (wError) return jsonError(`오답 조회 실패: ${wError.message}`, 500);

  const assessmentById = new Map((assessments ?? []).map((a) => [Number(a.id), a]));
  const allRounds = (assessments ?? []).map((a) => {
    const score = Number(a.score);
    const maxScore = Number(a.max_score);
    return {
      title: String(a.title || "회차"),
      rate: maxScore ? Math.round((score / maxScore) * 1000) / 10 : 0,
      score,
      maxScore,
      takenAt: String(a.taken_at ?? ""),
      isTraining: isTrainingRecord({ title: String(a.title || ""), kind: String(a.kind || "") }),
    };
  });
  const rounds = allRounds.filter((r) => !r.isTraining).map(({ isTraining: _isTraining, ...r }) => r);
  const trainingRounds = allRounds.filter((r) => r.isTraining).map(({ isTraining: _isTraining, ...r }) => r);
  const byType = new Map<string, number>();
  for (const w of wrongs ?? []) {
    const assessment = w.assessment_id ? assessmentById.get(Number(w.assessment_id)) : undefined;
    if (
      assessment
        ? isTrainingRecord({ title: String(assessment.title || ""), kind: String(assessment.kind || "") })
        : isTrainingRecord({ title: String(w.topic || "") })
    ) continue;
    const label = String(w.qtype || "기타");
    byType.set(label, (byType.get(label) ?? 0) + Number(w.count || 1));
  }
  const wrongTypes = Array.from(byType.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
  const stats: StudentStats = {
    mode: "live",
    rounds,
    wrongTypes,
    wrongTotal: wrongTypes.reduce((a, t) => a + t.count, 0),
    averageRate: rounds.length
      ? Math.round((rounds.reduce((a, r) => a + r.rate, 0) / rounds.length) * 10) / 10
      : null,
    trainingRounds,
    trainingAverageRate: trainingRounds.length
      ? Math.round((trainingRounds.reduce((a, r) => a + r.rate, 0) / trainingRounds.length) * 10) / 10
      : null,
  };
  return NextResponse.json({ ok: true, stats });
}
