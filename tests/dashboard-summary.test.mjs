import assert from "node:assert/strict";
import {
  compareEngramTitles,
  selectCurrentHomework,
  summarizeEngramStudents,
} from "../.test-build/dashboard-summary.js";

// 역순으로 들어와도 UNIT 01 DAY 01이 현재 숙제 하나만 남는다.
const homework = selectCurrentHomework([
  { title: "ENGRAM UNIT 04 빈칸 DAY 01", submitted: false, sequentialLocked: true },
  { title: "ENGRAM UNIT 01 함축 DAY 02", submitted: false, sequentialLocked: true },
  { title: "기말1", submitted: true },
  { title: "ENGRAM UNIT 01 함축 DAY 01", submitted: false, isCurrentSequential: true },
]);
assert.deepEqual(homework.map((item) => item.title), ["ENGRAM UNIT 01 함축 DAY 01"]);

assert.deepEqual(
  [
    "ENGRAM UNIT 04 빈칸 DAY 01",
    "ENGRAM UNIT 01 함축 DAY 06",
    "ENGRAM UNIT 02 순서 DAY 01",
    "ENGRAM UNIT 01 함축 DAY 01",
  ].sort(compareEngramTitles),
  [
    "ENGRAM UNIT 01 함축 DAY 01",
    "ENGRAM UNIT 01 함축 DAY 06",
    "ENGRAM UNIT 02 순서 DAY 01",
    "ENGRAM UNIT 04 빈칸 DAY 01",
  ],
);

function student(id, name, completed, currentLabel, lastSubmittedAt) {
  return {
    id,
    name,
    engramProgress: {
      completed,
      total: 24,
      currentLabel,
      currentUnit: 1,
      currentDay: "DAY 01",
      lastSubmittedAt,
    },
  };
}

const summary = summarizeEngramStudents(
  [
    student(1, "가", 0, "ENGRAM UNIT 01 함축 DAY 01", null),
    student(2, "나", 0, "ENGRAM UNIT 01 함축 DAY 01", null),
    student(3, "다", 1, "ENGRAM UNIT 01 함축 DAY 02", "2026-12-20T00:00:00.000Z"),
    student(4, "라", 3, "ENGRAM UNIT 01 함축 DAY 04", "2026-12-27T00:00:00.000Z"),
  ],
  new Date("2026-12-27T12:00:00.000Z"),
);
assert.equal(summary.totalStudents, 4);
assert.equal(summary.completedSlots, 4);
assert.equal(summary.totalSlots, 96);
assert.deepEqual(
  summary.groups.map((group) => [group.shortLabel, group.students.length]),
  [
    ["UNIT 01 함축 DAY 01", 2],
    ["UNIT 01 함축 DAY 02", 1],
    ["UNIT 01 함축 DAY 04", 1],
  ],
);
assert.deepEqual(summary.notStarted.map((s) => s.name), ["가", "나"]);
assert.deepEqual(summary.stalled.map((s) => s.name), ["다"]);
assert.deepEqual(summary.fastest.map((s) => s.name), ["라"]);

console.log("dashboard summary tests passed");
