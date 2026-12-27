export interface EngramLevelInput {
  completedDays: number;
  totalDays: number;
  accuracy: number | null;
  recentAccuracy: number | null;
  types: { label: string; value: number; count?: number }[];
}

export interface EngramTypeLevel {
  label: string;
  accuracy: number | null;
  status: "강함" | "보통" | "보완 필요" | "아직 시작 전";
}

export interface EngramLevel {
  stage: "준비 중" | "기초 다지는 중" | "실전 적응 중" | "고난도 도전 가능";
  provisional: boolean;
  description: string;
  types: EngramTypeLevel[];
}

const TYPE_LABELS = ["함축", "순서", "삽입", "빈칸"] as const;

function typeStatus(accuracy: number | null): EngramTypeLevel["status"] {
  if (accuracy === null) return "아직 시작 전";
  if (accuracy >= 80) return "강함";
  if (accuracy >= 60) return "보통";
  return "보완 필요";
}

/**
 * 학부모 화면용 ENGRAM 훈련 수준.
 * 다른 학생과 비교하지 않고 자녀의 진도와 정답률만으로 판단한다.
 * 완료 3개 DAY(30문항) 미만이면 단계는 잠정 표시로 둔다.
 */
export function engramLevel(input: EngramLevelInput): EngramLevel {
  const types = TYPE_LABELS.map((label) => {
    const found = input.types.find((type) => type.label.includes(label));
    const accuracy = found && (found.count ?? 1) > 0 ? Math.round(found.value) : null;
    return { label, accuracy, status: typeStatus(accuracy) };
  });

  if (input.completedDays === 0 || input.accuracy === null) {
    return {
      stage: "준비 중",
      provisional: true,
      description: "아직 제출한 DAY가 없어 수준 판단은 보류해요. 첫 DAY를 제출하면 수준이 표시돼요.",
      types,
    };
  }

  const provisional = input.completedDays < 3;
  const accuracy = input.accuracy;
  let stage: EngramLevel["stage"];
  if (accuracy >= 80 && input.completedDays >= 6) stage = "고난도 도전 가능";
  else if (accuracy >= 60) stage = "실전 적응 중";
  else stage = "기초 다지는 중";

  const basis = `완료한 ${input.completedDays}개 DAY 정답률 ${Math.round(accuracy)}% 기준이에요.`;
  return {
    stage,
    provisional,
    description: provisional
      ? `${basis} 아직 표본이 적어 판단은 보류하고, 3개 DAY를 마치면 더 정확해져요.`
      : basis,
    types,
  };
}
