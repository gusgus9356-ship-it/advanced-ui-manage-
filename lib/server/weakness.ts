export interface WeaknessItemInput {
  examTitle: string;
  sectionName: string;
  submittedAt: string;
  number: number;
  label: string;
  kind: string;
  qtype: string;
  points: number;
  earned: number;
  isCorrect: boolean;
  needsReview: boolean;
  myAnswer: string;
  correctAnswer: string;
  difficulty?: string;
  source?: string;
  hasMetadata: boolean;
}

export interface WeaknessAnalysis {
  sampleSize: number;
  submissionCount: number;
  insufficientData: boolean;
  metadataLimited: boolean;
  weaknesses: { title: string; evidence: string[]; reason: string }[];
  strengths: string[];
  prescription: { retry: string[]; checkQuestions: string[] };
  parentSummary: string;
  report: string;
  basisNote: string;
}

export interface WeaknessStats {
  sampleSize: number;
  submissionCount: number;
  typeRates: { qtype: string; total: number; earned: number; possible: number; rate: number; wrongLabels: string[] }[];
  sectionRates: { scope: string; total: number; rate: number; submittedAt: string }[];
  wrongs: WeaknessItemInput[];
  metadataLimited: boolean;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function buildWeaknessStats(items: WeaknessItemInput[]): WeaknessStats {
  const typeMap = new Map<string, WeaknessStats["typeRates"][number]>();
  const sectionMap = new Map<string, { total: number; earned: number; possible: number; submittedAt: string }>();
  const submissions = new Set<string>();
  for (const item of items) {
    submissions.add(`${item.examTitle}|${item.sectionName}|${item.submittedAt}`);
    const qtype = item.qtype || "기타";
    const type = typeMap.get(qtype) ?? { qtype, total: 0, earned: 0, possible: 0, rate: 0, wrongLabels: [] };
    type.total += 1;
    type.earned += item.earned;
    type.possible += item.points;
    if (!item.isCorrect) type.wrongLabels.push(`${item.examTitle}${item.sectionName ? ` ${item.sectionName}` : ""} ${item.label}번`);
    typeMap.set(qtype, type);

    const scope = `${item.examTitle}${item.sectionName ? ` ${item.sectionName}` : ""}`;
    const section = sectionMap.get(scope) ?? { total: 0, earned: 0, possible: 0, submittedAt: item.submittedAt };
    section.total += 1;
    section.earned += item.earned;
    section.possible += item.points;
    if (item.submittedAt > section.submittedAt) section.submittedAt = item.submittedAt;
    sectionMap.set(scope, section);
  }
  const typeRates = [...typeMap.values()]
    .map((t) => ({ ...t, rate: t.possible ? round1((t.earned / t.possible) * 100) : 0 }))
    .sort((a, b) => a.rate - b.rate || b.total - a.total);
  const sectionRates = [...sectionMap.entries()]
    .map(([scope, s]) => ({
      scope,
      total: s.total,
      rate: s.possible ? round1((s.earned / s.possible) * 100) : 0,
      submittedAt: s.submittedAt,
    }))
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  return {
    sampleSize: items.length,
    submissionCount: submissions.size,
    typeRates,
    sectionRates,
    wrongs: items.filter((i) => !i.isCorrect),
    metadataLimited: items.length === 0 || items.some((i) => !i.hasMetadata),
  };
}


type AnalysisParts = Omit<WeaknessAnalysis, "report">;

/** 분석 결과를 학부모에게 보낼 리포트 문장으로 구성한다. 정답 번호는 넣지 않는다. */
export function buildParentReport(parts: AnalysisParts, stats: WeaknessStats): string {
  const latest = stats.sectionRates[stats.sectionRates.length - 1];
  const lines: string[] = [];
  lines.push("[현재 진도]");
  lines.push(
    latest
      ? `최근 제출은 ${latest.scope}이며 정답률은 ${latest.rate}%입니다. 지금까지 제출 ${stats.submissionCount}건, 총 ${stats.sampleSize}문항 기록이 쌓였습니다.`
      : "아직 제출 기록이 없어 진도를 확인할 수 없습니다.",
  );
  if (parts.insufficientData) {
    lines.push("제출 기록이 아직 적어 수준과 약점은 잠정적으로만 보고 있으며, 다음 제출 후 다시 확인하겠습니다.");
  }
  lines.push("", "[강점]");
  lines.push(...(parts.strengths.length ? parts.strengths.map((x) => `- ${x}`) : ["- 아직 뚜렷한 강점을 판단할 기록이 적습니다."]));
  lines.push("", "[보완할 점과 근거]");
  if (parts.weaknesses.length) {
    for (const w of parts.weaknesses) {
      lines.push(`- ${w.title}: ${w.reason}${w.evidence.length ? ` (근거: ${w.evidence.slice(0, 5).join(", ")})` : ""}`);
    }
  } else {
    lines.push("- 현재 기록에서는 반복되는 약점이 확인되지 않았습니다.");
  }
  lines.push("", "[다음 학습 처방]");
  lines.push(...parts.prescription.retry.map((x) => `- ${x}`));
  lines.push(...parts.prescription.checkQuestions.map((x) => `- 수업에서 확인할 질문: ${x}`));
  lines.push("", "[학부모 안내]");
  lines.push(parts.parentSummary);
  return lines.join("\n");
}

export function fallbackWeaknessAnalysis(stats: WeaknessStats): WeaknessAnalysis {
  const insufficientData = stats.sampleSize < 10;
  const weakTypes = stats.typeRates.filter((t) => t.wrongLabels.length > 0).slice(0, 3);
  const strongTypes = [...stats.typeRates].filter((t) => t.total >= 2).sort((a, b) => b.rate - a.rate).slice(0, 2);
  const weakestSection = [...stats.sectionRates].sort((a, b) => a.rate - b.rate)[0];
  const weaknesses = weakTypes.map((t) => ({
    title: `${t.qtype} 유형`,
    evidence: t.wrongLabels.slice(0, 8),
    reason: `${t.total}문항 중 정답률 ${t.rate}%로, 같은 유형 오답이 반복됐습니다.`,
  }));
  if (weaknesses.length === 0 && stats.sampleSize > 0) {
    weaknesses.push({
      title: "뚜렷한 반복 약점 없음",
      evidence: [],
      reason: "현재 범위에서는 반복 오답 패턴이 확인되지 않았습니다.",
    });
  }
  const retry = [
    ...weakTypes.map((t) => `${t.qtype} 유형 오답 문항 다시 풀기`),
    ...(weakestSection && weakestSection.rate < 80 ? [`${weakestSection.scope} 다시 풀기`] : []),
  ].slice(0, 4);
  const parentSummary = insufficientData
    ? "아직 제출 기록이 적어 약점을 단정하기보다 다음 DAY 제출 후 다시 확인하겠습니다."
    : weakTypes[0]
      ? `최근 기록에서는 ${weakTypes[0].qtype} 유형 보강이 가장 필요해 다음 수업에서 집중 확인하겠습니다.`
      : "최근 기록에서는 뚜렷한 반복 약점이 없어 현재 학습 흐름을 유지하겠습니다.";
  const parts: AnalysisParts = {
    sampleSize: stats.sampleSize,
    submissionCount: stats.submissionCount,
    insufficientData,
    metadataLimited: stats.metadataLimited,
    weaknesses,
    strengths: strongTypes.map((t) => `${t.qtype} 유형 정답률 ${t.rate}% (${t.total}문항)`),
    prescription: {
      retry: retry.length ? retry : ["현재 범위 유지하며 다음 DAY 제출"],
      checkQuestions: weakTypes.slice(0, 3).map((t) => `${t.qtype} 문항에서 근거 문장을 어떻게 찾았는지 설명해보기`),
    },
    parentSummary,
    basisNote: [
      insufficientData ? "제출 10문항 미만이라 판단 보류·표본 부족입니다." : "",
      stats.metadataLimited
        ? "문항 해설 본문이 저장돼 있지 않아 유형·DAY·정답률 통계 기반 분석으로 제한됩니다."
        : "저장된 문항 메타데이터와 제출 통계를 함께 사용했습니다.",
    ].filter(Boolean).join(" "),
  };
  return { ...parts, report: buildParentReport(parts, stats) };
}

export function weaknessPrompt(stats: WeaknessStats, anonymousId: string): string {
  const wrongLines = stats.wrongs.slice(0, 80).map((w) =>
    [
      `${w.examTitle}${w.sectionName ? ` ${w.sectionName}` : ""} ${w.label}번`,
      `유형=${w.qtype || "기타"}`,
      `학생답=${w.myAnswer || "(무답)"}`,
      `정답=${w.correctAnswer}`,
      `배점=${w.points}`,
      `획득=${w.earned}`,
      w.difficulty ? `난이도=${w.difficulty}` : "",
      w.source ? `출처=${w.source}` : "",
      `제출=${w.submittedAt}`,
    ].filter(Boolean).join(" | "),
  );
  return [
    "너는 고등 영어 학습 약점 분석 전문가다. 아래 익명 학생의 제출 데이터만 근거로 분석하라.",
    "학생 식별정보는 제공되지 않았다. 데이터에 없는 해설·개념을 지어내지 마라.",
    "반드시 JSON 객체 하나만 출력하라. 마크다운 코드블록 금지.",
    '형식: {"weaknesses":[{"title":"...","evidence":["회차 DAY 문항번호"],"reason":"..."}],"strengths":["..."],"prescription":{"retry":["..."],"checkQuestions":["..."]},"parentSummary":"정답을 포함하지 않은 한 줄","report":"학부모에게 보낼 리포트 본문"}',
    "약점은 최대 3개, 강점은 1~2개. 근거에는 실제 틀린 문항 번호를 넣어라.",
    "report는 학부모에게 보낼 한국어 리포트 본문으로, [현재 진도] [강점] [보완할 점과 근거] [다음 학습 처방] [학부모 안내] 다섯 구획을 순서대로 포함하라. 각 구획은 1~3문장 또는 짧은 목록으로 쓰고, 위 분석 내용과 어긋나지 않게 하라.",
    "report와 parentSummary에는 정답 번호를 쓰지 마라. 과장, 등급·합격 보장, 적중 보장 표현을 쓰지 마라.",
    stats.sampleSize < 10 ? "표본이 10문항 미만이므로 약점을 단정하지 말고 판단 보류를 reason과 parentSummary에 명시하라." : "",
    stats.metadataLimited ? "문항 해설 본문이 없으므로 통계 기반 판단임을 reason에 반영하라." : "",
    "",
    `익명ID: ${anonymousId}`,
    `표본: 제출 ${stats.submissionCount}건, 문항 ${stats.sampleSize}개, 오답 ${stats.wrongs.length}개`,
    `유형별 정답률: ${JSON.stringify(stats.typeRates)}`,
    `회차/DAY 추이: ${JSON.stringify(stats.sectionRates)}`,
    "틀린 문항:",
    ...wrongLines,
  ].filter(Boolean).join("\n");
}

export function parseWeaknessAnalysis(text: string, stats: WeaknessStats): WeaknessAnalysis | null {
  try {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const fallback = fallbackWeaknessAnalysis(stats);
    const weaknesses = Array.isArray(raw.weaknesses)
      ? raw.weaknesses.slice(0, 3).map((w) => {
          const row = w as Record<string, unknown>;
          return {
            title: String(row.title ?? "약점"),
            evidence: Array.isArray(row.evidence) ? row.evidence.map(String).slice(0, 8) : [],
            reason: String(row.reason ?? ""),
          };
        }).filter((w) => w.reason)
      : [];
    if (weaknesses.length === 0) return null;
    const prescription = (raw.prescription ?? {}) as Record<string, unknown>;
    const parts: AnalysisParts = {
      ...fallback,
      weaknesses,
      strengths: Array.isArray(raw.strengths) ? raw.strengths.map(String).slice(0, 2) : fallback.strengths,
      prescription: {
        retry: Array.isArray(prescription.retry) ? prescription.retry.map(String).slice(0, 4) : fallback.prescription.retry,
        checkQuestions: Array.isArray(prescription.checkQuestions)
          ? prescription.checkQuestions.map(String).slice(0, 4)
          : fallback.prescription.checkQuestions,
      },
      parentSummary: String(raw.parentSummary ?? fallback.parentSummary).slice(0, 300),
    };
    const aiReport = typeof raw.report === "string" ? raw.report.trim().slice(0, 4000) : "";
    return { ...parts, report: aiReport || buildParentReport(parts, stats) };
  } catch {
    return null;
  }
}
