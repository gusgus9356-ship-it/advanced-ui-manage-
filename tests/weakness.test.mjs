import assert from "node:assert/strict";
import {
  buildWeaknessStats,
  fallbackWeaknessAnalysis,
  parseWeaknessAnalysis,
  weaknessPrompt,
} from "../.test-build/weakness.js";

const items = Array.from({ length: 20 }, (_, i) => ({
  examTitle: "ENGRAM 빈칸 UNIT 04",
  sectionName: i < 10 ? "DAY 01" : "DAY 02",
  submittedAt: i < 10 ? "2026-12-27T10:00:00+09:00" : "2026-12-28T10:00:00+09:00",
  number: (i % 10) + 1,
  label: String((i % 10) + 1),
  kind: "객관식",
  qtype: i < 10 ? "빈칸" : "순서",
  points: 1,
  earned: i < 10 && i % 2 === 0 ? 0 : 1,
  isCorrect: !(i < 10 && i % 2 === 0),
  needsReview: false,
  myAnswer: "2",
  correctAnswer: "3",
  hasMetadata: false,
}));
const stats = buildWeaknessStats(items);
assert.equal(stats.sampleSize, 20);
assert.equal(stats.typeRates[0].qtype, "빈칸");
assert.equal(stats.typeRates[0].rate, 50);
const fallback = fallbackWeaknessAnalysis(stats);
assert.equal(fallback.weaknesses[0].title, "빈칸 유형");
assert.ok(fallback.weaknesses[0].evidence[0].includes("DAY 01"));
assert.ok(fallback.basisNote.includes("유형별 판단 기준"));
assert.ok(!fallback.parentSummary.includes("정답 3"));
for (const head of ["[현재 진도]", "[강점]", "[보완할 점과 근거]", "[다음 학습 처방]", "[학부모 안내]"]) {
  assert.ok(fallback.report.includes(head), head);
}
assert.ok(!fallback.report.includes("정답 3"));

const small = fallbackWeaknessAnalysis(buildWeaknessStats(items.slice(0, 5)));
assert.equal(small.insufficientData, true);
assert.ok(small.parentSummary.includes("기록이 적어"));

const metaItems = items.map((item) => ({
  ...item,
  hasMetadata: true,
  metadata: {
    skill: "빈칸 대상과 부정어 확인",
    trap: "not 놓치기",
    behaviorPattern: "주제문 미확인",
    reviewPoint: "선지를 가리고 자기 말로 채우기",
  },
}));
const metaFallback = fallbackWeaknessAnalysis(buildWeaknessStats(metaItems));
assert.ok(metaFallback.weaknesses[0].title.includes("주제문 미확인"));
assert.ok(metaFallback.prescription.retry[0].includes("자기 말로 채우기"));

const prompt = weaknessPrompt(buildWeaknessStats(metaItems), "student-anon");
assert.ok(prompt.includes("student-anon"));
assert.ok(prompt.includes("ENGRAM 빈칸 UNIT 04 DAY 01"));
assert.ok(prompt.includes("오답함정=not 놓치기"));
assert.ok(prompt.includes("행동 패턴으로 진단"));
assert.ok(!prompt.includes("권성현"));

const parsed = parseWeaknessAnalysis(
  JSON.stringify({
    weaknesses: [{ title: "빈칸 근거 찾기", evidence: ["ENGRAM 빈칸 UNIT 04 DAY 01 1번"], reason: "반복 오답" }],
    strengths: ["순서 유형 안정"],
    prescription: { retry: ["DAY 01 다시 풀기"], checkQuestions: ["근거 문장은?"] },
    parentSummary: "빈칸 유형을 집중 보강하겠습니다.",
  }),
  stats,
);
assert.equal(parsed.weaknesses[0].title, "빈칸 근거 찾기");
assert.ok(parsed.report.includes("[현재 진도]"));
assert.equal(parseWeaknessAnalysis("not json", stats), null);

console.log("weakness tests passed");
