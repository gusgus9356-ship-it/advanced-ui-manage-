export interface StudentSummary {
  id: number;
  name: string;
  school: string;
  grade: string;
  loginId: string;
  hasPassword: boolean;
  /** 평균 정답률(%). 기록이 없으면 null (가짜 수치 표시 금지) */
  accuracy: number | null;
  trend: number | null;
  predicted: number | null;
  range: [number, number] | null;
  simulation: { qtype: string; gain: number } | null;
  weak: string[];
  spark: number[];
  types: { label: string; value: number }[];
  rounds: number[];
  wrongTotal: number;
  assessmentCount: number;
  care: boolean;
  recentWrongs: { type: string; topic: string; count: number; memo: string }[];
  color: string;
}

export interface ExamSummary {
  id: number;
  title: string;
  school: string;
  isOpen: boolean;
  questionCount: number;
  submittedCount: number;
  totalStudents: number;
  status: string;
}

export interface PendingAnswer {
  id: number;
  label: string;
  answer: string;
  correctAnswer: string;
  points: number;
}

export interface SubmissionSummary {
  id: number;
  examId: number;
  examTitle: string;
  studentId: number;
  studentName: string;
  score: number;
  maxScore: number;
  needsReview: boolean;
  submittedAt: string;
  pendingAnswers: PendingAnswer[];
}

export interface DashboardData {
  mode: "sample" | "live";
  students: StudentSummary[];
  exams: ExamSummary[];
  submissions: SubmissionSummary[];
  banner: { pending: number; care: number; recent: number };
  /** 학생별 최신 오답 분석 텍스트 */
  analyses: Record<number, string>;
  aiConfigured: boolean;
}

export interface StudentExamQuestion {
  id: number;
  number: number;
  label: string;
  kind: string;
  qtype: string;
  points: number;
}

export interface StudentExam {
  id: number;
  title: string;
  school: string;
  questions: StudentExamQuestion[];
  alreadySubmitted: boolean;
}
