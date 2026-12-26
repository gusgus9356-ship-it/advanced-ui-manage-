/**
 * 정답표 파싱·채점 (Streamlit 앱 services/exams.py와 동일 규칙).
 * 객관식 즉시 채점, 서답형은 정규화 비교 + 불일치 시 선생님 확인 대기.
 */

export const CIRCLED = "①②③④⑤";

const TYPE_ALIASES: Record<string, string> = {
  "내용 불일치": "내용일치",
  "내용 일치": "내용일치",
  내용일치: "내용일치",
  제목: "제목·주제·요지",
  주제: "제목·주제·요지",
  요지: "제목·주제·요지",
  "제목·주제·요지": "제목·주제·요지",
  "답할 수 없는 질문": "내용일치",
  "무관한 문장": "삽입",
  무관: "삽입",
  "문장 삽입": "삽입",
  "문장 순서": "순서",
  "순서 배열": "순서",
  도표: "도표",
  빈칸: "빈칸",
  어휘: "어휘",
  어법: "어법",
  서답형: "서답형",
};

export function normalizeQtype(raw: string): string {
  const value = (raw ?? "").trim();
  if (!value) return "기타";
  if (TYPE_ALIASES[value]) return TYPE_ALIASES[value];
  for (const [key, mapped] of Object.entries(TYPE_ALIASES)) {
    if (value.includes(key)) return mapped;
  }
  return value;
}

/** '24135' / '2 4 1 3 5' / '②④①③⑤' → [2,4,1,3,5] */
export function parseAnswerString(text: string): number[] {
  const answers: number[] = [];
  for (const ch of text ?? "") {
    if ("12345".includes(ch)) answers.push(Number(ch));
    else if (CIRCLED.includes(ch)) answers.push(CIRCLED.indexOf(ch) + 1);
    else if (" \t\r\n,./-".includes(ch)) continue;
    else throw new Error(`정답 문자열에 해석할 수 없는 문자가 있어요: ${ch}`);
  }
  return answers;
}

/** 객관식 답을 중복 제거·정렬된 숫자 문자열로 정규화한다. 예: '⑤, ②' → '25' */
export function normalizeObjectiveAnswer(value: string): string {
  const selected = new Set<number>();
  for (const ch of String(value ?? "")) {
    if ("12345".includes(ch)) selected.add(Number(ch));
    else if (CIRCLED.includes(ch)) selected.add(CIRCLED.indexOf(ch) + 1);
  }
  return [...selected].sort((a, b) => a - b).join("");
}

export function objectiveAnswerCount(value: string): number {
  return normalizeObjectiveAnswer(value).length;
}

/** 복수 선택을 '25번'이 아닌 '2, 5번'으로 표시한다. */
export function formatObjectiveAnswer(value: string): string {
  const normalized = normalizeObjectiveAnswer(value);
  return normalized ? `${normalized.split("").join(", ")}번` : "";
}

export function normalizeTextAnswer(text: string): string {
  return (text ?? "").toLowerCase().replace(/[\s.,!?;:'"()[\]{}<>~\-_/\\|]+/g, "");
}

export interface GradableQuestion {
  id: number;
  label: string;
  kind: string;
  answer: string;
  qtype: string;
  points: number;
}

export interface GradeDetail {
  question_id: number;
  label: string;
  answer: string;
  is_correct: boolean;
  earned: number;
  needs_review: boolean;
}

export function gradeSubmission(
  questions: GradableQuestion[],
  answers: Record<number, string>,
): { score: number; maxScore: number; needsReview: boolean; details: GradeDetail[] } {
  const details: GradeDetail[] = [];
  let score = 0;
  let maxScore = 0;
  let needsReview = false;
  for (const q of questions) {
    const points = Number(q.points) || 0;
    maxScore += points;
    const rawGiven = String(answers[q.id] ?? "").trim();
    const given = q.kind === "객관식" ? normalizeObjectiveAnswer(rawGiven) : rawGiven;
    let correct: boolean;
    let review: boolean;
    if (q.kind === "객관식") {
      // 복수 정답도 부분점수 없이 선택 집합이 정확히 같을 때만 정답이다.
      correct = given !== "" && given === normalizeObjectiveAnswer(String(q.answer ?? ""));
      review = false;
    } else {
      correct = Boolean(given) && normalizeTextAnswer(given) === normalizeTextAnswer(q.answer ?? "");
      review = !correct;
    }
    const earned = correct ? points : 0;
    score += earned;
    needsReview = needsReview || review;
    details.push({
      question_id: q.id,
      label: q.label,
      answer: given,
      is_correct: correct,
      earned,
      needs_review: review,
    });
  }
  return {
    score: Math.round(score * 100) / 100,
    maxScore: Math.round(maxScore * 100) / 100,
    needsReview,
    details,
  };
}
