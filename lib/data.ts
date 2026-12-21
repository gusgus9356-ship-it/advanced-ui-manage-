export type School = "대명여고" | "금정여고" | "용인고";

export interface Student {
  id: number;
  name: string;
  school: School;
  grade: string;
  accuracy: number;
  trend: number;
  predicted: number;
  range: [number, number];
  weak: string[];
  spark: number[];
  types: { label: string; value: number }[];
  rounds: number[];
  wrongTotal: number;
  loginId: string;
  color: string;
  care?: boolean;
}

export const schools: ("전체" | School)[] = ["전체", "대명여고", "금정여고", "용인고"];

export const students: Student[] = [
  {
    id: 1, name: "서새봄", school: "대명여고", grade: "고1", accuracy: 58, trend: -3,
    predicted: 62, range: [58, 66], weak: ["빈칸", "어법"], spark: [64, 61, 63, 59, 60, 58],
    types: [{ label: "빈칸", value: 48 }, { label: "어법", value: 52 }, { label: "삽입", value: 45 }],
    rounds: [64, 61, 63, 59, 60, 58], wrongTotal: 31, loginId: "saebom01", color: "#FDE2E4", care: true,
  },
  {
    id: 2, name: "현나연", school: "대명여고", grade: "고1", accuracy: 84, trend: 4,
    predicted: 86, range: [82, 90], weak: ["삽입", "순서"], spark: [76, 79, 78, 82, 83, 84],
    types: [{ label: "빈칸", value: 86 }, { label: "어법", value: 82 }, { label: "삽입", value: 74 }],
    rounds: [76, 79, 78, 82, 83, 84], wrongTotal: 14, loginId: "nayeon01", color: "#E0E7FF",
  },
  {
    id: 3, name: "연현정", school: "금정여고", grade: "고1", accuracy: 72, trend: 2,
    predicted: 74, range: [70, 78], weak: ["빈칸", "어휘"], spark: [68, 70, 69, 72, 71, 72],
    types: [{ label: "빈칸", value: 66 }, { label: "어법", value: 74 }, { label: "삽입", value: 70 }],
    rounds: [68, 70, 69, 72, 71, 72], wrongTotal: 21, loginId: "hyeonjeong01", color: "#D1FAE5",
  },
  {
    id: 4, name: "김민주", school: "금정여고", grade: "고1", accuracy: 88, trend: 4,
    predicted: 90, range: [86, 94], weak: ["어법", "빈칸"], spark: [81, 83, 85, 84, 87, 88],
    types: [{ label: "빈칸", value: 84 }, { label: "어법", value: 80 }, { label: "삽입", value: 88 }],
    rounds: [81, 83, 85, 84, 87, 88], wrongTotal: 10, loginId: "minju01", color: "#F3E8FF",
  },
  {
    id: 5, name: "박지혜", school: "금정여고", grade: "고1", accuracy: 68, trend: 1,
    predicted: 70, range: [66, 74], weak: ["빈칸", "삽입"], spark: [63, 66, 64, 67, 66, 68],
    types: [{ label: "빈칸", value: 60 }, { label: "어법", value: 70 }, { label: "삽입", value: 62 }],
    rounds: [63, 66, 64, 67, 66, 68], wrongTotal: 24, loginId: "jihye01", color: "#FEF3C7",
  },
  {
    id: 6, name: "김기호", school: "용인고", grade: "고1", accuracy: 76, trend: 3,
    predicted: 78, range: [74, 82], weak: ["어법", "빈칸"], spark: [70, 72, 74, 73, 75, 76],
    types: [{ label: "빈칸", value: 72 }, { label: "어법", value: 68 }, { label: "삽입", value: 78 }],
    rounds: [70, 72, 74, 73, 75, 76], wrongTotal: 18, loginId: "kiho01", color: "#DBEAFE",
  },
  {
    id: 7, name: "김세현", school: "용인고", grade: "고1", accuracy: 82, trend: 5,
    predicted: 84, range: [80, 88], weak: ["순서", "삽입"], spark: [74, 77, 76, 80, 81, 82],
    types: [{ label: "빈칸", value: 84 }, { label: "어법", value: 80 }, { label: "삽입", value: 72 }],
    rounds: [74, 77, 76, 80, 81, 82], wrongTotal: 15, loginId: "sehyeon01", color: "#FFE4E6",
  },
  {
    id: 8, name: "김경호", school: "용인고", grade: "고1", accuracy: 79, trend: 2,
    predicted: 81, range: [77, 85], weak: ["빈칸", "어휘"], spark: [74, 75, 77, 76, 78, 79],
    types: [{ label: "빈칸", value: 70 }, { label: "어법", value: 82 }, { label: "삽입", value: 76 }],
    rounds: [74, 75, 77, 76, 78, 79], wrongTotal: 17, loginId: "gyeongho01", color: "#E7F5E9",
  },
];

export const recentWrongs = [
  { type: "빈칸", topic: "추론 및 문맥 파악", count: 5, memo: "연결사 및 지시어 단서 재확인 필요" },
  { type: "어법", topic: "관계대명사 · 분사구문", count: 4, memo: "수동태와 능동태 구별 오답 반복" },
  { type: "삽입", topic: "글의 흐름 및 전환", count: 3, memo: "역접 접속사 앞뒤 논리 구조 점검" },
  { type: "순서", topic: "문단 배열 및 논리", count: 2, memo: "대명사 지시 대상 연결 연습 권장" },
];

export const exams = [
  { id: 1, title: "기말 대비 실전모의고사 7회차", school: "대명여고", questions: 27, submitted: 2, total: 2, status: "진행 중" },
  { id: 2, title: "금정여고 기말 3회차", school: "금정여고", questions: 27, submitted: 2, total: 3, status: "진행 중" },
  { id: 3, title: "용인고 빈칸 집중 Lv2", school: "용인고", questions: 20, submitted: 3, total: 3, status: "채점 완료" },
];

/** 샘플 회차 정답표 (27문항) */
export const answerKey = [3, 1, 4, 2, 5, 3, 2, 4, 1, 5, 2, 3, 4, 1, 5, 2, 3, 5, 1, 4, 2, 3, 5, 1, 4, 2, 3];
