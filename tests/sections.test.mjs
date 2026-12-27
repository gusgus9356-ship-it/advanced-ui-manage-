import assert from "node:assert/strict";
import { gradeSubmission } from "../.test-build/grading.js";
import {
  buildEngramSequence,
  engramProgress,
  normalizeSectionDefs,
  questionsInSection,
  schoolMatches,
  sectionClosedReason,
  sectionState,
  sectionStats,
  sequentialAccess,
  splitSections,
} from "../.test-build/sections.js";

// 60문항을 10개씩 DAY 01~06으로 분할
const days = splitSections(60, 10);
assert.equal(days.length, 6);
assert.deepEqual(
  days.map((d) => [d.name, d.startNumber, d.endNumber]),
  [
    ["DAY 01", 1, 10],
    ["DAY 02", 11, 20],
    ["DAY 03", 21, 30],
    ["DAY 04", 31, 40],
    ["DAY 05", 41, 50],
    ["DAY 06", 51, 60],
  ],
);
assert.ok(days.every((d) => !d.isOpen && d.deadlineAt === null));

// 나누어떨어지지 않으면 마지막 섹션은 남은 문항만큼
assert.deepEqual(
  splitSections(27, 10).map((d) => [d.startNumber, d.endNumber]),
  [
    [1, 10],
    [11, 20],
    [21, 27],
  ],
);
assert.deepEqual(splitSections(0, 10), []);

// 섹션 정의 검증: 겹침·범위 초과·이름 중복 차단
assert.ok(normalizeSectionDefs([{ name: "DAY 01", startNumber: 1, endNumber: 10 }], 60).error === null);
assert.ok(
  normalizeSectionDefs(
    [
      { name: "DAY 01", startNumber: 1, endNumber: 10 },
      { name: "DAY 02", startNumber: 10, endNumber: 20 },
    ],
    60,
  ).error,
);
assert.ok(normalizeSectionDefs([{ name: "DAY 01", startNumber: 1, endNumber: 61 }], 60).error);
assert.ok(
  normalizeSectionDefs(
    [
      { name: "DAY 01", startNumber: 1, endNumber: 10 },
      { name: "DAY 01", startNumber: 11, endNumber: 20 },
    ],
    60,
  ).error,
);

// 섹션 채점: DAY 범위 문항만 채점하고 만점도 섹션 기준
const questions = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1,
  number: i + 1,
  label: String(i + 1),
  kind: "객관식",
  answer: "1",
  qtype: "빈칸",
  points: 1,
}));
const day2 = questionsInSection(questions, days[1]);
assert.equal(day2.length, 10);
assert.equal(day2[0].number, 11);
const graded = gradeSubmission(day2, Object.fromEntries(day2.map((q) => [q.id, "1"])));
assert.equal(graded.score, 10);
assert.equal(graded.maxScore, 10);

// 복수 정답·서술형 부분점수 규칙 유지 (섹션 안에서도 동일)
const mixed = gradeSubmission(
  [
    { id: 1, label: "1", kind: "객관식", answer: "25", qtype: "어휘", points: 3 },
    { id: 2, label: "2", kind: "서답형", answer: "because it works", qtype: "서답형", points: 5 },
  ],
  { 1: "52", 2: "wrong" },
);
assert.equal(mixed.score, 3);
assert.equal(mixed.needsReview, true);

// 열림/마감 판정
const now = new Date("2026-12-27T12:00:00+09:00");
assert.equal(sectionState({ isOpen: true, deadlineAt: null }, true, now), "open");
assert.equal(sectionState({ isOpen: false, deadlineAt: null }, true, now), "section-closed");
assert.equal(sectionState({ isOpen: true, deadlineAt: null }, false, now), "exam-closed");
assert.equal(
  sectionState({ isOpen: true, deadlineAt: "2026-12-27T11:00:00+09:00" }, true, now),
  "deadline-passed",
);
assert.ok(sectionClosedReason("section-closed", "DAY 02").includes("DAY 02"));

// 전체 학교는 모든 학생 대상
assert.equal(schoolMatches("전체 학교", "대명여고"), true);
assert.equal(schoolMatches("", "용인고"), true);
assert.equal(schoolMatches("대명여고", "용인고"), false);

// 섹션별 제출률·평균 정답률·미제출자
const stats = sectionStats(
  [{ id: 1, examId: 9, name: "DAY 01", startNumber: 1, endNumber: 10, isOpen: true, deadlineAt: null, sortOrder: 0 }],
  [
    { sectionId: 1, studentId: 1, score: 8, maxScore: 10 },
    { sectionId: 1, studentId: 2, score: 6, maxScore: 10 },
    { sectionId: null, studentId: 3, score: 10, maxScore: 10 },
  ],
  [
    { id: 1, name: "가" },
    { id: 2, name: "나" },
    { id: 3, name: "다" },
  ],
);
assert.equal(stats.get(1).submittedCount, 2);
assert.equal(stats.get(1).avgRate, 70);
assert.deepEqual(stats.get(1).missingStudents, [{ id: 3, name: "다" }]);

// ENGRAM 순차 해금: UNIT 01 DAY 01~06 → UNIT 02 DAY 01~06
const seqExams = [
  { id: 4, title: "ENGRAM UNIT 02 순서", isOpen: true },
  { id: 3, title: "ENGRAM UNIT 01 함축", isOpen: true },
  { id: 9, title: "일반 회차", isOpen: true },
];
const seqSections = new Map([
  [3, splitSections(60, 10).map((d, i) => ({ ...d, id: 101 + i, examId: 3, sortOrder: i, isOpen: true }))],
  [4, splitSections(60, 10).map((d, i) => ({ ...d, id: 201 + i, examId: 4, sortOrder: i, isOpen: true }))],
]);
const steps = buildEngramSequence(seqExams, seqSections);
assert.equal(steps.length, 12);
assert.equal(steps[0].label, "ENGRAM UNIT 01 함축 DAY 01");
assert.equal(steps[6].label, "ENGRAM UNIT 02 순서 DAY 01");
let access = sequentialAccess(steps, new Set());
assert.equal(access.get(101).isCurrent, true);
assert.equal(access.get(102).locked, true);
assert.equal(access.get(201).locked, true);
access = sequentialAccess(steps, new Set([101, 102, 103, 104, 105, 106]));
assert.equal(access.get(201).isCurrent, true);
assert.equal(access.get(202).locked, true);
assert.deepEqual(engramProgress(steps, new Set([101, 102])), {
  completed: 2,
  total: 12,
  currentLabel: "ENGRAM UNIT 01 함축 DAY 03",
  currentUnit: 1,
  currentDay: "DAY 03",
  lastSubmittedAt: null,
});
assert.equal(engramProgress(steps, new Set(steps.map((x) => x.section.id))).currentLabel, "ENGRAM 전체 완료");

console.log("sections tests passed");
