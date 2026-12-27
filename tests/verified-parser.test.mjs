import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseVerifiedMarkdown } from "../.test-build/verified.js";
import {
  formatObjectiveAnswer,
  gradeSubmission,
  normalizeObjectiveAnswer,
} from "../.test-build/grading.js";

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

const verticalAnswerTable = parseVerifiedMarkdown(`# 세로형 정답표 테스트

## 문제

1. 첫째 문제
2. 둘째 문제

## 정답 및 해설

| 번호 | 정답 | 유형 | 배점 | 출처 |
|---|---|---|---|---|
| 1 | ① | 빈칸 | 3.6 | 테스트 출처 A |
| 2 | ⑤ | 어휘 | 3.4 | 테스트 출처 B |
`);
assert.equal(verticalAnswerTable.objectiveCount, 2);
assert.equal(verticalAnswerTable.maxScore, 7);
assert.deepEqual(
  verticalAnswerTable.questions.map((q) => [q.label, q.answer, q.qtype, q.points, q.source]),
  [
    ["1", "1", "빈칸", 3.6, "테스트 출처 A"],
    ["2", "5", "어휘", 3.4, "테스트 출처 B"],
  ],
);

const round2Path = join(
  homedir(),
  "english-exam-bot",
  "verified",
  "대명여고_실전모의고사_2회.verified.md",
);
const round2 = parseVerifiedMarkdown(readFileSync(round2Path, "utf8"), "대명여고 실전모의고사 2회");
assert.equal(round2.objectiveCount, 21);
assert.equal(round2.writtenCount, 11);
assert.equal(round2.maxScore, 100);
assert.deepEqual(round2.warnings, []);

// 복수 정답: 세로형 표의 표기 방식이 달라도 중복 제거·정렬해 보존한다.
const multiVertical = parseVerifiedMarkdown(`# 복수 정답 세로형

## 문제

1. 첫째 문제
2. 둘째 문제
3. 셋째 문제

## 정답 및 해설

| 번호 | 정답 | 유형 | 배점 | 출처 |
|---|---|---|---|---|
| 1 | ③ | 빈칸 | 3.6 | 테스트 |
| 2 | ⑤, ② | 어휘 | 3.8 | 테스트 |
| 3 | 4,4 | 어법 | 3.4 | 테스트 |

### 2번 정답 ②, ⑤
해설
`);
assert.deepEqual(
  multiVertical.questions.map((q) => [q.label, q.answer, q.answerCount]),
  [["1", "3", 1], ["2", "25", 2], ["3", "4", 1]],
);
assert.equal(multiVertical.maxScore, 10.8);

// 복수 정답: 가로형 정답표
const multiHorizontal = parseVerifiedMarkdown(`# 복수 정답 가로형

## 문제

1. 첫째 문제
2. 둘째 문제

## 정답 및 해설

| 번호 (배점) | 1 (3) | 2 (4) |
|---|---|---|
| 정답 | 2,5 | ⑤② |
`);
assert.deepEqual(
  multiHorizontal.questions.map((q) => [q.answer, q.answerCount]),
  [["25", 2], ["25", 2]],
);

// 복수 정답: 대괄호 해설 헤더와 ### 해설 헤더
const multiExplanationHeaders = parseVerifiedMarkdown(`# 복수 정답 해설 헤더

## 문제

1. 첫째 문제
2. 둘째 문제

## 정답 및 해설

1. [테스트 · 어휘 · 3점] ⑤, ② | 해설
### 2번 정답 ②⑤
해설
`);
assert.deepEqual(
  multiExplanationHeaders.questions.map((q) => [q.answer, q.answerCount, q.points]),
  [["25", 2, 3], ["25", 2, 3]],
);

assert.equal(normalizeObjectiveAnswer("⑤, ②, ⑤"), "25");
assert.equal(formatObjectiveAnswer("52"), "2, 5번");

const gradedMulti = gradeSubmission(
  [
    { id: 1, label: "1", kind: "객관식", answer: "3", qtype: "빈칸", points: 3.6 },
    { id: 2, label: "2", kind: "객관식", answer: "25", qtype: "어휘", points: 3.8 },
    { id: 3, label: "3", kind: "객관식", answer: "4", qtype: "어법", points: 3.4 },
  ],
  { 1: "3", 2: "52", 3: "4" },
);
assert.equal(gradedMulti.score, 10.8);
assert.deepEqual(gradedMulti.details.map((d) => [d.answer, d.is_correct]), [
  ["3", true],
  ["25", true],
  ["4", true],
]);

for (const partialOrExcess of ["2", "5", "235", ""]) {
  const graded = gradeSubmission(
    [{ id: 2, label: "2", kind: "객관식", answer: "25", qtype: "어휘", points: 3.8 }],
    { 2: partialOrExcess },
  );
  assert.equal(graded.score, 0, `부분/초과 선택 ${partialOrExcess}은 오답이어야 한다`);
  assert.equal(graded.details[0].is_correct, false);
}

const withMetadata = parseVerifiedMarkdown(`# 메타데이터 회차

## 문제

1. 첫째 문제

## 정답 및 해설

| 번호 | 정답 | 유형 | 배점 | 주제 | 오답 함정 | 요구 기술 |
|---|---|---|---|---|---|---|
| 1 | 3 | 빈칸 | 3 | 습관 형성 | not 놓치기 | 부정어 확인 |

1번 해설
- 핵심 논리: 작은 반복이 자동화를 만든다
- 정답 근거: In short 뒤 재진술
- 재학습 포인트: 선지를 가리고 자기 말로 채우기
`);
assert.equal(withMetadata.questions[0].metadata.topic, "습관 형성");
assert.equal(withMetadata.questions[0].metadata.trap, "not 놓치기");
assert.equal(withMetadata.questions[0].metadata.coreLogic, "작은 반복이 자동화를 만든다");
assert.equal(withMetadata.questions[0].metadata.reviewPoint, "선지를 가리고 자기 말로 채우기");

console.log("verified parser tests passed");
