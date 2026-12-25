import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseVerifiedMarkdown } from "../.test-build/verified.js";

function syntheticExam(objectiveCount, writtenCount) {
  const objectiveHeads = Array.from({ length: objectiveCount }, (_, i) => `${i + 1} (3)`);
  const objectiveAnswers = Array.from({ length: objectiveCount }, (_, i) => String((i % 5) + 1));
  const writtenHeads = Array.from({ length: writtenCount }, (_, i) => `서답${i + 1} (5)`);
  const writtenAnswers = Array.from({ length: writtenCount }, () => "해설 참조");
  const chunks = [];
  const heads = [...objectiveHeads, ...writtenHeads];
  const answers = [...objectiveAnswers, ...writtenAnswers];
  for (let i = 0; i < heads.length; i += 25) {
    chunks.push(
      `| 번호 (배점) | ${heads.slice(i, i + 25).join(" | ")} |`,
      `|---|---|${"---|".repeat(Math.min(25, heads.length - i) - 1)}`,
      `| 정답 | ${answers.slice(i, i + 25).join(" | ")} |`,
    );
  }
  const writtenBodies = Array.from({ length: writtenCount }, (_, i) => `
[서답형 ${i + 1}] 다음 글을 읽고 답하시오. [5점]
(1) 첫째 답을 쓰시오. [2점]
(2) 둘째 답을 쓰시오. [3점]
`).join("\n");
  const writtenExplanations = Array.from({ length: writtenCount }, (_, i) => `
서답형 ${i + 1}. [합성 지문 · 서답형 · 5점] (1) first answer ${i + 1} (2) second answer ${i + 1}
채점 기준: (1) 2점, (2) 3점
`).join("\n");
  return `# 합성 ${objectiveCount + writtenCount}문항 회차

## 문제

${writtenBodies}

## 정답 및 해설

**정답표**

${chunks.join("\n")}

${writtenExplanations}
`;
}

for (const [objective, written] of [[40, 10], [80, 20]]) {
  const parsed = parseVerifiedMarkdown(syntheticExam(objective, written));
  assert.equal(parsed.objectiveCount, objective);
  assert.equal(parsed.writtenCount, written * 2, "서답형 소문항이 각각 분리돼야 한다");
  assert.equal(parsed.questions.length, objective + written * 2);
  assert.equal(parsed.maxScore, objective * 3 + written * 5);
  assert.equal(parsed.questions.at(-1).label, `서답${written}-(2)`);
  assert.match(parsed.questions.at(-1).answer, /second answer/);
  assert.match(parsed.questions.at(-1).rubric, /채점|2점/);
}

for (const file of [
  "교과서2과_ReadingAboutCulture.verified.md",
  "교과서2과_본문.verified.md",
]) {
  const path = join(homedir(), "english-exam-bot", "verified", file);
  const parsed = parseVerifiedMarkdown(readFileSync(path, "utf8"), file);
  assert.ok(parsed.objectiveCount > 0, `${file}: 객관식이 있어야 한다`);
  assert.equal(parsed.writtenCount, 4, `${file}: 서답 2개가 소문항 4개로 분리돼야 한다`);
  assert.ok(parsed.questions.every((q) => q.points > 0));
  assert.ok(parsed.questions.filter((q) => q.kind === "서답형").every((q) => q.answer));
}

console.log("verified parser tests passed");
