export interface QuestionMetadata {
  topic?: string;
  coreLogic?: string;
  evidenceClue?: string;
  trap?: string;
  skill?: string;
  difficultyLevel?: string;
  expectedMinutes?: number;
  reviewPoint?: string;
  behaviorPattern?: string;
}

const clean = (value: unknown, max = 300): string | undefined => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return text || undefined;
};

export function normalizeQuestionMetadata(value: unknown): QuestionMetadata {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const minutes = Number(raw.expectedMinutes);
  return {
    topic: clean(raw.topic),
    coreLogic: clean(raw.coreLogic),
    evidenceClue: clean(raw.evidenceClue),
    trap: clean(raw.trap),
    skill: clean(raw.skill),
    difficultyLevel: clean(raw.difficultyLevel, 40),
    expectedMinutes: Number.isFinite(minutes) && minutes > 0 ? Math.min(30, minutes) : undefined,
    reviewPoint: clean(raw.reviewPoint),
    behaviorPattern: clean(raw.behaviorPattern),
  };
}

export function hasQuestionMetadata(value: QuestionMetadata | undefined): boolean {
  return Boolean(value && Object.values(value).some((v) => v !== undefined && v !== ""));
}

const ENGRAM_GUIDES: Record<string, Omit<QuestionMetadata, "difficultyLevel" | "expectedMinutes">> = {
  "함축": {
    skill: "비유·관용 표현을 자기 말로 풀고 주제문과 연결해 재진술 선지 고르기",
    evidenceClue: "밑줄 앞뒤 두 문장과 주제문, 재진술 신호어",
    trap: "관용 표현의 사전 뜻, 지문 단어를 그대로 재활용한 선지, 밑줄 문장만 읽고 판단",
    reviewPoint: "선지를 보기 전에 밑줄을 한국어 한 줄로 바꾸고 글의 방향과 맞추기",
    behaviorPattern: "비유를 문자 그대로 해석하거나 지문 단어가 있는 선지를 고르는 패턴",
  },
  "순서": {
    skill: "단락 첫 문장의 지시어·연결사·관사·한정어를 표시하고 불가능한 순서를 삭제하기",
    evidenceClue: "주어진 글 마지막 문장, 각 단락 첫 문장의 지시 대상과 연결사",
    trap: "같은 소재 단어 반복만으로 연결, 지시어 대상 미확인, 시간·일반-구체 흐름 무시",
    reviewPoint: "단락 끝 문장과 다음 단락 첫 문장을 이어 읽으며 논리 관계 확인하기",
    behaviorPattern: "소재 단어가 겹친다는 이유만으로 단락을 붙이는 패턴",
  },
  "삽입": {
    skill: "주어진 문장의 앞뒤 내용을 예측하고 본문에서 논리가 끊긴 자리를 찾기",
    evidenceClue: "대상 없는 지시어, 연결사 충돌, 일반에서 예시로 넘어가는 흐름 단절",
    trap: "this만 보고 바로 앞 명사 뒤에 삽입, 연결사 방향 무시, 뒤 문장 미확인",
    reviewPoint: "앞 문장+주어진 문장+뒤 문장을 세 문장으로 이어 읽어 확인하기",
    behaviorPattern: "연결어만 보고 삽입 위치를 고르거나 뒤 문장 연결을 확인하지 않는 패턴",
  },
  "빈칸": {
    skill: "빈칸 대상과 부정어를 확인하고 선지를 가린 채 자기 말로 먼저 채우기",
    evidenceClue: "재진술·반복, 대조·부정, 예시의 공통점, 인과·결론 신호",
    trap: "not 놓치기, 지문 단어 반복 선지, 예시 일부만 담은 지엽적 선지",
    reviewPoint: "빈칸을 한국어 한 줄로 채운 뒤 같은 뜻을 바꿔 말한 선지 고르기",
    behaviorPattern: "주제문을 확인하지 않거나 부정어를 놓쳐 반대 방향 선지를 고르는 패턴",
  },
};

export function deriveQuestionMetadata(input: {
  examTitle?: string;
  sectionName?: string;
  qtype?: string;
  difficulty?: string;
  source?: string;
  metadata?: unknown;
}): QuestionMetadata {
  const stored = normalizeQuestionMetadata(input.metadata);
  const title = input.examTitle ?? "";
  const qtype = input.qtype ?? "";
  const guideKey = Object.keys(ENGRAM_GUIDES).find((key) => qtype.includes(key) || title.includes(key));
  const isEngram = title.includes("ENGRAM") || (input.source ?? "").includes("ENGRAM");
  const day = Number((input.sectionName ?? input.source ?? "").match(/DAY\s*0?(\d+)/i)?.[1] ?? 0);
  const derived: QuestionMetadata = isEngram && guideKey
    ? {
        ...ENGRAM_GUIDES[guideKey],
        difficultyLevel: day >= 4 ? "고난도·킬러" : day >= 1 ? "기본" : input.difficulty,
        expectedMinutes: day >= 4 ? 2.5 : 1.5,
      }
    : {
        difficultyLevel: input.difficulty,
        skill: qtype ? `${qtype} 유형의 근거 문장 확인` : undefined,
      };
  return { ...derived, ...Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== undefined)) };
}
