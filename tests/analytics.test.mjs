import assert from "node:assert/strict";
import { isTrainingRecord, predictScore, selectParentHomework, typeAccuracy } from "../.test-build/analytics.js";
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


// ENGRAM·방학 공통·모의는 예상 내신 점수에서 제외
assert.equal(isTrainingRecord({ title: "ENGRAM UNIT 01 함축 DAY 01", school: "전체 학교" }), true);
assert.equal(isTrainingRecord({ title: "방학 공통 모의고사", school: "전체 학교" }), true);
assert.equal(isTrainingRecord({ title: "대명여고 실전모의고사 2회", school: "대명여고" }), true);
assert.equal(isTrainingRecord({ title: "대명여고 2학기 기말 대비", school: "대명여고", kind: "내신" }), false);

// 학부모 숙제는 현재 DAY 하나만, ENGRAM 마감은 표시하지 않음
const homework = selectParentHomework([
  { title: "ENGRAM UNIT 01 함축 DAY 02", deadlineAt: "2026-12-27T00:00:00Z", submitted: false, submittedAt: null, isCurrentSequential: true },
  { title: "ENGRAM UNIT 01 함축 DAY 03", deadlineAt: null, submitted: false, submittedAt: null },
  { title: "학교 회차", deadlineAt: "2026-12-28T00:00:00Z", submitted: false, submittedAt: null },
]);
assert.equal(homework.length, 1);
assert.equal(homework[0].title, "ENGRAM UNIT 01 함축 DAY 02");
assert.equal(homework[0].deadlineAt, null);
assert.equal(selectParentHomework([
  { title: "늦은 회차", deadlineAt: "2027-01-10T00:00:00Z", submitted: false, submittedAt: null },
  { title: "먼저 할 회차", deadlineAt: "2027-01-03T00:00:00Z", submitted: false, submittedAt: null },
])[0].title, "먼저 할 회차");
