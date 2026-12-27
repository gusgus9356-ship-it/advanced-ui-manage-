import { normalizeObjectiveAnswer, normalizeQtype } from "./grading";
import { normalizeQuestionMetadata, type QuestionMetadata } from "./question-metadata";

/**
 * english-exam-bot verified markdown 파서.
 *
 * 한 파일이 한 회차다. 문항 수는 고정하지 않는다(50문항, 100문항 모두 가능).
 * 객관식은 정답표와 해설 헤더에서 정답·유형·배점을 읽고,
 * 서답형은 (1), (2) 소문항이 있으면 각각 별도 답안 칸으로 나눈다.
 * 소문항 배점은 문제 섹션의 [n점] 표기를 우선한다.
 */

export interface ParsedVerifiedQuestion {
  number: number;
  label: string;
  kind: "객관식" | "서답형";
  answer: string;
  /** 객관식에서 골라야 하는 정답 개수. 서답형은 0이다. */
  answerCount: number;
  qtype: string;
  points: number;
  source: string;
  difficulty: string;
  body: string;
  rubric: string;
  metadata: QuestionMetadata;
}

export interface ParsedVerifiedExam {
  title: string;
  questions: ParsedVerifiedQuestion[];
  objectiveCount: number;
  writtenCount: number;
  maxScore: number;
  warnings: string[];
}

interface MutableQuestion {
  label: string;
  kind: "객관식" | "서답형";
  answer: string;
  qtype: string;
  points: number | null;
  source: string;
  difficulty: string;
  body: string;
  rubric: string;
  metadata: QuestionMetadata;
  order: number;
}

const MAX_QUESTIONS = 500;

function cleanCell(value: string): string {
  return value.replace(/\*\*/g, "").trim();
}

function parsePoints(value: string | undefined): number | null {
  if (!value) return null;
  const match = value.match(/(\d+(?:\.\d+)?)\s*점?/);
  if (!match) return null;
  const points = Number(match[1]);
  return Number.isFinite(points) && points > 0 ? points : null;
}

function answerNumbers(value: string): string {
  // '②, ⑤', '2,5', '②⑤'를 모두 중복 제거·정렬된 '25'로 보존한다.
  return normalizeObjectiveAnswer(value);
}

function labelFromHead(head: string): { label: string; kind: "객관식" | "서답형"; points: number | null } | null {
  const text = cleanCell(head);
  const writtenSub = text.match(/^서답\s*(\d+)\s*[-–—]\s*\(?\s*(\d+)\s*\)?\s*(?:\(([\d.]+)\))?/);
  if (writtenSub) {
    return {
      label: `서답${writtenSub[1]}-(${writtenSub[2]})`,
      kind: "서답형",
      points: parsePoints(writtenSub[3]),
    };
  }
  const written = text.match(/^서답\s*(\d+)\s*(?:\(([\d.]+)\))?/);
  if (written) {
    return { label: `서답${written[1]}`, kind: "서답형", points: parsePoints(written[2]) };
  }
  const objective = text.match(/^(\d+)\s*(?:\(([\d.]+)\))?/);
  if (objective) {
    return { label: objective[1], kind: "객관식", points: parsePoints(objective[2]) };
  }
  return null;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(cleanCell);
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, "")));
}

function questionBodies(markdown: string): Map<string, string> {
  const bodies = new Map<string, string>();
  if (!markdown.includes("## 문제")) return bodies;
  const section = markdown.split("## 문제", 2)[1]?.split("## 정답 및 해설", 1)[0] ?? "";
  const pattern = /^(?:\[서답형\s*(\d+)\]|(\d+)\.)\s/gm;
  const matches = [...section.matchAll(pattern)];
  matches.forEach((match, index) => {
    const label = match[1] ? `서답${match[1]}` : match[2];
    const start = match.index ?? 0;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? section.length) : section.length;
    bodies.set(label, section.slice(start, end).trim().replace(/^-{3,}\s*$/gm, "").trim());
  });
  return bodies;
}

function writtenSubquestions(body: string): { index: number; points: number | null; prompt: string }[] {
  const found = new Map<number, { index: number; points: number | null; prompt: string }>();
  for (const line of body.split(/\r?\n/)) {
    const match = line.trim().match(/^\((\d+)\)\s*(.+)$/);
    if (!match) continue;
    const index = Number(match[1]);
    const prompt = match[2].trim();
    const pointMatches = [...prompt.matchAll(/\[(\d+(?:\.\d+)?)\s*점\]/g)];
    const points = pointMatches.length ? Number(pointMatches[pointMatches.length - 1][1]) : null;
    if (!found.has(index)) found.set(index, { index, points, prompt });
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}

function splitWrittenAnswer(answer: string): Map<number, string> {
  const result = new Map<number, string>();
  const pattern = /(?:^|\s)\((\d+)\)\s*/g;
  const matches = [...answer.matchAll(pattern)];
  matches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? answer.length) : answer.length;
    result.set(Number(match[1]), answer.slice(start, end).trim());
  });
  return result;
}

export function parseVerifiedMarkdown(markdown: string, fallbackTitle = ""): ParsedVerifiedExam {
  const md = markdown.replace(/^\uFEFF/, "");
  const title = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallbackTitle.trim() || "자동 등록 회차";
  const answerSection = md.includes("## 정답 및 해설") ? md.split("## 정답 및 해설", 2)[1] : md;
  const questions = new Map<string, MutableQuestion>();
  const warnings: string[] = [];
  const labelOrder = (label: string, kind: "객관식" | "서답형"): number => {
    const number = Number(label.match(/\d+/)?.[0] ?? 0);
    return kind === "객관식" ? number : 10000 + number;
  };

  const ensure = (label: string, kind: "객관식" | "서답형"): MutableQuestion => {
    const existing = questions.get(label);
    if (existing) return existing;
    const created: MutableQuestion = {
      label,
      kind,
      answer: "",
      qtype: kind === "서답형" ? "서답형" : "기타",
      points: null,
      source: "",
      difficulty: "평범",
      body: "",
      rubric: "",
      metadata: {},
      // 해설 헤더를 정답표보다 먼저 읽어도 실제 문항 번호 순서를 유지한다.
      order: labelOrder(label, kind),
    };
    questions.set(label, created);
    return created;
  };

  // 1) 정답표. 50·100문항 파일은 표가 여러 덩어리로 나뉠 수 있어 반복해서 읽는다.
  let headerCells: string[] = [];
  for (const rawLine of answerSection.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) continue;
    const cells = splitTableRow(line);
    if (isSeparatorRow(cells)) continue;
    if (cells[0]?.includes("번호") && cells.some((cell) => cell.includes("유형"))) {
      // 아래 요약표에서 따로 처리한다.
      headerCells = [];
      continue;
    }
    if (cells[0]?.includes("번호")) {
      headerCells = cells.slice(1);
      continue;
    }
    if (cells[0] === "정답" && headerCells.length > 0) {
      headerCells.forEach((head, index) => {
        const parsedHead = labelFromHead(head);
        if (!parsedHead) return;
        const entry = ensure(parsedHead.label, parsedHead.kind);
        if (parsedHead.points !== null) entry.points = parsedHead.points;
        if (parsedHead.kind === "객관식") entry.answer = answerNumbers(cells[index + 1] ?? "");
      });
    }
  }

  // 2) 객관식 해설 헤더: 1. [출처 · 유형 · 2.8점] ④ | ...
  for (const match of answerSection.matchAll(
    /^(\d+)\.\s*\[([^\]]+)\]\s*([①②③④⑤1-5](?:\s*[,·/]?\s*[①②③④⑤1-5])*)?\s*\|/gm,
  )) {
    const entry = ensure(match[1], "객관식");
    const parts = match[2].split("·").map((part) => part.trim()).filter(Boolean);
    if (parts.length >= 2) entry.qtype = normalizeQtype(parts[parts.length - 2]);
    if (parts.length >= 1) entry.source = parts[0];
    const points = parsePoints(parts[parts.length - 1]);
    if (points !== null) entry.points = points;
    if (!entry.answer && match[3]) entry.answer = answerNumbers(match[3]);
  }

  // 2-1) '### 2번 정답 ②, ⑤' 형식의 해설 헤더도 복수 정답을 보존한다.
  for (const match of answerSection.matchAll(
    /^#{2,4}\s*(\d+)\s*번\s*정답\s*[:：]?\s*([①②③④⑤1-5](?:\s*[,·/]?\s*[①②③④⑤1-5])*)/gm,
  )) {
    const entry = ensure(match[1], "객관식");
    if (!entry.answer) entry.answer = answerNumbers(match[2]);
  }

  // 3) 서답형 해설 헤더와 바로 다음 채점 기준.
  const writtenPattern = /^서답형\s*(\d+)\.\s*\[([^\]]+)\]\s*(.*)$/gm;
  const writtenMatches = [...answerSection.matchAll(writtenPattern)];
  writtenMatches.forEach((match, index) => {
    const entry = ensure(`서답${match[1]}`, "서답형");
    const parts = match[2].split("·").map((part) => part.trim()).filter(Boolean);
    if (parts.length >= 1) entry.source = parts[0];
    if (parts.length >= 3) entry.qtype = normalizeQtype(parts[parts.length - 2]);
    const points = parsePoints(parts[parts.length - 1]);
    if (points !== null) entry.points = points;
    if (match[3]?.trim()) entry.answer = match[3].trim();

    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < writtenMatches.length ? (writtenMatches[index + 1].index ?? answerSection.length) : answerSection.length;
    const following = answerSection.slice(start, end);
    const rubric = following.match(/^\s*채점 기준:\s*(.+)$/m)?.[1]?.trim();
    if (rubric) entry.rubric = rubric;
  });

  // 4) 세로형 정답표/요약표. 열 순서는 헤더 이름으로 찾는다.
  // 예: | 번호 | 유형 | 출처 | 배점 | 정답 | 난이도 | 근거 |
  // 예: | 번호 | 정답 | 유형 | 배점 | 출처 |
  let summaryColumns: Record<string, number> | null = null;
  const columnAliases: Record<string, string[]> = {
    number: ["번호", "문항", "문항번호"],
    answer: ["정답"],
    qtype: ["유형", "문항유형"],
    source: ["출처"],
    points: ["배점", "점수"],
    difficulty: ["난이도"],
    topic: ["주제", "소재", "주제소재"],
    coreLogic: ["핵심논리", "논리"],
    evidenceClue: ["정답근거", "근거단서", "정답단서"],
    trap: ["오답함정", "함정"],
    skill: ["요구기술", "기술", "풀이기술"],
    expectedMinutes: ["예상풀이시간", "풀이시간"],
    reviewPoint: ["재학습포인트", "복습포인트"],
    behaviorPattern: ["행동패턴", "오답패턴"],
  };
  for (const rawLine of answerSection.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) continue;
    const cells = splitTableRow(line);
    if (isSeparatorRow(cells)) continue;

    const normalizedHeaders = cells.map((cell) => cell.replace(/[\s()]/g, ""));
    const isSummaryHeader =
      normalizedHeaders.some((cell) => columnAliases.number.includes(cell)) &&
      normalizedHeaders.some((cell) => columnAliases.answer.includes(cell)) &&
      normalizedHeaders.some(
        (cell) => columnAliases.qtype.includes(cell) || columnAliases.points.includes(cell),
      );
    if (isSummaryHeader) {
      summaryColumns = {};
      for (const [field, aliases] of Object.entries(columnAliases)) {
        const index = normalizedHeaders.findIndex((cell) => aliases.includes(cell));
        if (index >= 0) summaryColumns[field] = index;
      }
      continue;
    }
    if (cells[0]?.includes("번호")) continue;

    const columns = summaryColumns ?? {
      number: 0,
      qtype: 1,
      source: 2,
      points: 3,
      answer: 4,
      difficulty: 5,
    };
    const numberCell = cells[columns.number ?? 0] ?? "";
    const parsedHead = labelFromHead(numberCell);
    if (!parsedHead) continue;

    const qtypeCell = columns.qtype === undefined ? "" : (cells[columns.qtype] ?? "");
    const answerCell = columns.answer === undefined ? "" : (cells[columns.answer] ?? "");
    // 정답표의 가로형 행은 유형/정답 칸이 숫자/원문자라 세로형 표로 오인하지 않는다.
    if (!qtypeCell && !answerCell) continue;
    if (qtypeCell && !/[가-힣A-Za-z]/.test(qtypeCell)) continue;

    const entry = ensure(parsedHead.label, parsedHead.kind);
    if (qtypeCell) {
      entry.qtype = parsedHead.kind === "서답형" ? qtypeCell : normalizeQtype(qtypeCell);
    }
    const sourceCell = columns.source === undefined ? "" : (cells[columns.source] ?? "");
    if (sourceCell) entry.source = sourceCell;
    const points = parsePoints(columns.points === undefined ? undefined : cells[columns.points]);
    if (points !== null) entry.points = points;
    if (parsedHead.kind === "객관식" && answerCell) entry.answer = answerNumbers(answerCell);
    const difficultyCell =
      columns.difficulty === undefined ? "" : (cells[columns.difficulty] ?? "");
    if (difficultyCell) entry.difficulty = difficultyCell;
    const metaCell = (field: string) => columns[field] === undefined ? "" : (cells[columns[field]] ?? "");
    entry.metadata = normalizeQuestionMetadata({
      ...entry.metadata,
      topic: metaCell("topic") || entry.metadata.topic,
      coreLogic: metaCell("coreLogic") || entry.metadata.coreLogic,
      evidenceClue: metaCell("evidenceClue") || entry.metadata.evidenceClue,
      trap: metaCell("trap") || entry.metadata.trap,
      skill: metaCell("skill") || entry.metadata.skill,
      difficultyLevel: difficultyCell || entry.metadata.difficultyLevel,
      expectedMinutes: Number(metaCell("expectedMinutes").match(/[\d.]+/)?.[0]) || entry.metadata.expectedMinutes,
      reviewPoint: metaCell("reviewPoint") || entry.metadata.reviewPoint,
      behaviorPattern: metaCell("behaviorPattern") || entry.metadata.behaviorPattern,
    });
  }

  // 5) 해설 본문의 구조화 메타데이터 줄. 해설 전체를 복제하지 않고 필드만 저장한다.
  const metadataLabels: Record<string, keyof QuestionMetadata> = {
    "주제": "topic", "소재": "topic", "핵심 논리": "coreLogic", "핵심논리": "coreLogic",
    "정답 근거": "evidenceClue", "근거 단서": "evidenceClue", "오답 함정": "trap", "함정": "trap",
    "요구 기술": "skill", "풀이 포인트": "reviewPoint", "재학습 포인트": "reviewPoint",
    "행동 패턴": "behaviorPattern", "오답 패턴": "behaviorPattern",
  };
  let currentLabel = "";
  for (const rawLine of answerSection.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*]\s*/, "");
    const head = line.match(/^(?:#{2,4}\s*)?(\d+)\s*(?:번|\.)(?:\s|$)/);
    if (head && questions.has(head[1])) currentLabel = head[1];
    if (!currentLabel) continue;
    const field = line.match(/^([^:：]{2,12})\s*[:：]\s*(.+)$/);
    if (!field) continue;
    const key = metadataLabels[field[1].trim()];
    if (!key) continue;
    const entry = questions.get(currentLabel);
    if (entry) entry.metadata = normalizeQuestionMetadata({ ...entry.metadata, [key]: field[2] });
  }

  if (questions.size === 0) {
    throw new Error("정답표를 찾지 못했어요. '## 정답 및 해설'과 정답표가 있는 verified 파일인지 확인하세요.");
  }
  if (questions.size > MAX_QUESTIONS) {
    throw new Error(`문항이 ${questions.size}개예요. 한 회차는 최대 ${MAX_QUESTIONS}문항까지 자동 등록할 수 있어요.`);
  }

  const bodies = questionBodies(md);
  const expanded: MutableQuestion[] = [];

  for (const entry of [...questions.values()].sort((a, b) => a.order - b.order)) {
    entry.body = (bodies.get(entry.label) ?? "").slice(0, 12000);
    if (entry.kind !== "서답형" || entry.label.includes("-(")) {
      expanded.push(entry);
      continue;
    }

    const subquestions = writtenSubquestions(entry.body);
    if (subquestions.length <= 1) {
      expanded.push(entry);
      continue;
    }

    const answers = splitWrittenAnswer(entry.answer);
    const subtotal = subquestions.reduce((sum, sub) => sum + (sub.points ?? 0), 0);
    if (entry.points !== null && subtotal > 0 && Math.abs(subtotal - entry.points) > 0.01) {
      warnings.push(`${entry.label} 배점 ${entry.points}점과 소문항 합계 ${subtotal}점이 달라 소문항 배점을 사용했어요.`);
    }
    subquestions.forEach((sub) => {
      const answer = answers.get(sub.index) ?? "";
      if (!answer) warnings.push(`${entry.label}-(${sub.index}) 모범답안을 분리하지 못했어요. 선생님 확인 대기로 채점돼요.`);
      expanded.push({
        ...entry,
        label: `${entry.label}-(${sub.index})`,
        answer,
        points: sub.points ?? (entry.points ? entry.points / subquestions.length : null),
        body: `${entry.body}\n\n[소문항 (${sub.index})] ${sub.prompt}`.slice(0, 12000),
        order: entry.order + sub.index / 100,
      });
    });
  }

  expanded.sort((a, b) => a.order - b.order);
  const parsedQuestions = expanded.map((entry, index) => {
    const points = entry.points ?? (entry.kind === "서답형" ? 5 : 3);
    if (entry.kind === "객관식" && !entry.answer) {
      throw new Error(`${entry.label}번 객관식 정답을 찾지 못했어요. 정답표를 확인하세요.`);
    }
    if (entry.kind === "서답형" && !entry.answer) {
      warnings.push(`${entry.label} 모범답안이 비어 있어 선생님 확인 대기로 채점돼요.`);
    }
    return {
      number: index + 1,
      label: entry.label,
      kind: entry.kind,
      answer: entry.answer,
      answerCount: entry.kind === "객관식" ? entry.answer.length : 0,
      qtype: entry.qtype || (entry.kind === "서답형" ? "서답형" : "기타"),
      points: Math.round(points * 100) / 100,
      source: entry.source,
      difficulty: entry.difficulty || "평범",
      body: entry.body,
      rubric: entry.rubric,
      metadata: normalizeQuestionMetadata({ difficultyLevel: entry.difficulty, ...entry.metadata }),
    } satisfies ParsedVerifiedQuestion;
  });

  const labels = new Set<string>();
  for (const question of parsedQuestions) {
    if (labels.has(question.label)) throw new Error(`문항 번호 ${question.label}가 중복돼요.`);
    labels.add(question.label);
  }

  return {
    title,
    questions: parsedQuestions,
    objectiveCount: parsedQuestions.filter((q) => q.kind === "객관식").length,
    writtenCount: parsedQuestions.filter((q) => q.kind === "서답형").length,
    maxScore: Math.round(parsedQuestions.reduce((sum, q) => sum + q.points, 0) * 100) / 100,
    warnings: [...new Set(warnings)],
  };
}
