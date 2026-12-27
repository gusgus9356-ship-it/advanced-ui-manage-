import assert from "node:assert/strict";
import { predictScore, typeAccuracy } from "../.test-build/analytics.js";
import { gradeSubmission } from "../.test-build/grading.js";

// 유형별 정답률은 실제 획득/배점 기준 (부분점수 반영)
const types = typeAccuracy([
  { qtype: "빈칸", earned: 3, points: 3 },
  { qtype: "빈칸", earned: 0, points: 3 },
  { qtype: "서답형", earned: 2.5, points: 5 },
  { qtype: "어법", earned: 0, points: 0 },
]);
assert.equal(types.length, 2);
assert.equal(types[0].label, "빈칸");
assert.equal(types[0].value, 50);
assert.equal(types[0].count, 2);
assert.equal(types[1].value, 50);

// 기록 2건 미만이면 예상 점수를 표시하지 않는다
assert.equal(predictScore([], types).predicted, null);
assert.equal(predictScore([80], types).predicted, null);

// 최근 기록 가중 평균
const pred = predictScore([60, 80], types);
assert.equal(pred.predicted, 73); // (60*1 + 80*2) / 3
assert.ok(pred.range[0] < pred.predicted && pred.range[1] > pred.predicted);

// 복수 정답 재채점: 순서 무관 집합 일치만 만점
const questions = [
  { id: 1, label: "1", kind: "객관식", answer: "25", qtype: "어휘", points: 3.6 },
  { id: 2, label: "2", kind: "서답형", answer: "because it works", qtype: "서답형", points: 5 },
];
assert.equal(gradeSubmission(questions, { 1: "52", 2: "Because it works." }).score, 8.6);
assert.equal(gradeSubmission(questions, { 1: "2", 2: "wrong" }).score, 0);
assert.equal(gradeSubmission(questions, { 1: "2", 2: "wrong" }).needsReview, true);

console.log("analytics tests passed");
