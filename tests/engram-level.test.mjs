import assert from "node:assert/strict";
import { engramLevel } from "../.test-build/engram-level.js";

const empty = engramLevel({ completedDays: 0, totalDays: 24, accuracy: null, recentAccuracy: null, types: [] });
assert.equal(empty.stage, "준비 중");
assert.equal(empty.provisional, true);
assert.deepEqual(empty.types.map((t) => t.status), ["아직 시작 전", "아직 시작 전", "아직 시작 전", "아직 시작 전"]);

const early = engramLevel({
  completedDays: 1,
  totalDays: 24,
  accuracy: 100,
  recentAccuracy: 100,
  types: [{ label: "함축적 의미", value: 100, count: 10 }],
});
assert.equal(early.stage, "실전 적응 중");
assert.equal(early.provisional, true);
assert.match(early.description, /판단은 보류/);
assert.equal(early.types[0].status, "강함");
assert.equal(early.types[1].status, "아직 시작 전");

const basic = engramLevel({ completedDays: 4, totalDays: 24, accuracy: 50, recentAccuracy: 60, types: [] });
assert.equal(basic.stage, "기초 다지는 중");
assert.equal(basic.provisional, false);

const advanced = engramLevel({
  completedDays: 6,
  totalDays: 24,
  accuracy: 85,
  recentAccuracy: 90,
  types: [
    { label: "함축적 의미", value: 90, count: 60 },
    { label: "순서 배열", value: 70, count: 10 },
    { label: "문장 삽입", value: 50, count: 10 },
  ],
});
assert.equal(advanced.stage, "고난도 도전 가능");
assert.deepEqual(advanced.types.map((t) => t.status), ["강함", "보통", "보완 필요", "아직 시작 전"]);

console.log("engram-level tests passed");
