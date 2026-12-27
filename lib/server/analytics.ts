/**
 * 실제 제출 데이터 기준 분석 계산.
 * - 유형별 정답률: submission_answers의 earned/points 합산 (부분점수 반영)
 * - 예상 점수: 최근 기록 가중 평균. 기록 2건 미만이면 표시하지 않는다(null).
 */

export interface TypeAccuracy {
  label: string;
  /** 획득 점수 / 배점 합계 (%) */
  value: number;
  /** 해당 유형 문항 수 */
  count: number;
  earned: number;
  points: number;
}

export function typeAccuracy(
  rows: { qtype: string; earned: number; points: number }[],
): TypeAccuracy[] {
  const byType = new Map<string, { earned: number; points: number; count: number }>();
  for (const row of rows) {
    const points = Number(row.points) || 0;
    if (points <= 0) continue;
    const label = String(row.qtype || "기타");
    const entry = byType.get(label) ?? { earned: 0, points: 0, count: 0 };
    entry.earned += Math.min(points, Math.max(0, Number(row.earned) || 0));
    entry.points += points;
    entry.count += 1;
    byType.set(label, entry);
  }
  return Array.from(byType.entries())
    .map(([label, v]) => ({
      label,
      value: Math.round((v.earned / v.points) * 1000) / 10,
      count: v.count,
      earned: Math.round(v.earned * 100) / 100,
      points: Math.round(v.points * 100) / 100,
    }))
    .sort((a, b) => a.value - b.value);
}

export interface Prediction {
  predicted: number | null;
  range: [number, number] | null;
  simulation: { qtype: string; gain: number } | null;
}

/**
 * 예상 점수: 최근 5건 가중 평균(최신일수록 가중치 큼).
 * 기록이 2건 미만이면 데이터 부족으로 보고 null을 반환한다.
 * 범위는 기록 변동성(표준편차)과 기록 수로 정한다.
 */
export function predictScore(pcts: number[], types: TypeAccuracy[]): Prediction {
  if (pcts.length < 2) return { predicted: null, range: null, simulation: null };
  const recent = pcts.slice(-5);
  let weighted = 0;
  let weightSum = 0;
  recent.forEach((pct, i) => {
    const weight = i + 1;
    weighted += pct * weight;
    weightSum += weight;
  });
  const avg = weighted / weightSum;
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const variance = recent.reduce((a, b) => a + (b - mean) ** 2, 0) / recent.length;
  const stdev = Math.sqrt(variance);
  const spread = Math.max(3, Math.min(15, Math.round(stdev * 0.8 + 8 / Math.sqrt(recent.length))));
  const predicted = Math.round(avg);

  let simulation: Prediction["simulation"] = null;
  const totalPoints = types.reduce((a, t) => a + t.points, 0);
  const weakest = types.filter((t) => t.count >= 2 && t.value < 85)[0];
  if (weakest && totalPoints > 0) {
    // 가장 약한 유형을 85%까지 올렸을 때 전체 점수 상승분 (실제 배점 비중 기준)
    const gain = Math.round(((85 - weakest.value) / 100) * (weakest.points / totalPoints) * 100);
    if (gain >= 1) simulation = { qtype: weakest.label, gain: Math.min(15, gain) };
  }

  return {
    predicted,
    range: [Math.max(0, predicted - spread), Math.min(100, predicted + spread)],
    simulation,
  };
}
