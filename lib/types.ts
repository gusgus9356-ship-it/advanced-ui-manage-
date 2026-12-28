export interface ScoreHistoryPoint {
  title: string;
  takenAt: string;
  score: number;
  maxScore: number;
  rate: number;
  /** 같은 회차 응시 학생 평균 정답률. 선생님 화면 전용이며 학부모 응답에서는 제거한다. */
  classAverageRate: number | null;
}

export interface StudentSummary {
  id: number;
  name: string;
  school: string;
  grade: string;
  loginId: string;
  /** ENGRAM 순차 진도. ENGRAM 회차가 없으면 null */
  engramProgress: {
    completed: number;
    total: number;
    currentLabel: string;
    currentUnit: number | null;
    currentDay: string | null;
    lastSubmittedAt: string | null;
  } | null;
  /** ENGRAM 정답률(%). 예상 내신 점수와 분리한 별도 지표 */
  engramAccuracy: number | null;
  engramAssessmentCount: number;
  engramTypes: { label: string; value: number; count?: number }[];
  /** 학교 내신 평균 정답률(%). ENGRAM·모의·공통훈련 제외 */
  accuracy: number | null;
  trend: number | null;
  predicted: number | null;
  range: [number, number] | null;
  simulation: { qtype: string; gain: number } | null;
  weak: string[];
  spark: number[];
  types: { label: string; value: number; count?: number }[];
  rounds: number[];
  scoreHistory: { assessment: ScoreHistoryPoint[]; training: ScoreHistoryPoint[] };
  wrongTotal: number;
  assessmentCount: number;
  care: boolean;
  recentWrongs: { type: string; topic: string; count: number; memo: string }[];
  color: string;
}

export interface ExamSectionSummary {
  id: number;
  name: string;
  startNumber: number;
  endNumber: number;
  isOpen: boolean;
  deadlineAt: string | null;
  questionCount: number;
  submittedCount: number;
  totalStudents: number;
  submissionRate: number;
  avgRate: number | null;
  missingStudents: { id: number; name: string }[];
}

export interface ExamSummary {
  id: number;
  title: string;
  school: string;
  isOpen: boolean;
  /** 마감 일시(ISO). schema_v6.sql 실행 전이거나 미설정이면 null */
  deadlineAt: string | null;
  questionCount: number;
  submittedCount: number;
  totalStudents: number;
  status: string;
  /** 아직 제출하지 않은 대상 학생 (선생님 화면 전용) */
  missingStudents: { id: number; name: string }[];
  sections: ExamSectionSummary[];
  avgRate: number | null;
}

export interface PendingAnswer {
  id: number;
  label: string;
  answer: string;
  correctAnswer: string;
  points: number;
  qtype: string;
  rubric: string;
  earned: number;
}

export interface SubmissionSummary {
  id: number;
  examId: number;
  examTitle: string;
  sectionName: string;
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
  /** 휴지통 회차 (schema_v8 실행 후에만 채워짐) */
  trashExams: ExamSummary[];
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
  /** 객관식에서 골라야 하는 개수만 전달한다. 정답 값은 포함하지 않는다. */
  answerCount: number;
}

/** 학부모 화면용 자녀 요약. 로그인 아이디와 반 평균 비교는 제외한다. */
export type ParentStudentSummary = Omit<StudentSummary, "loginId" | "scoreHistory"> & {
  scoreHistory: {
    assessment: Omit<ScoreHistoryPoint, "classAverageRate">[];
    training: Omit<ScoreHistoryPoint, "classAverageRate">[];
  };
};

export interface ParentSubmission {
  id: number;
  examTitle: string;
  sectionName: string;
  score: number;
  maxScore: number;
  needsReview: boolean;
  submittedAt: string;
}

export interface ParentOpenExam {
  id: number;
  examId: number;
  sectionId: number | null;
  sectionName: string;
  title: string;
  school: string;
  deadlineAt: string | null;
  submitted: boolean;
  submittedAt: string | null;
}

export interface ParentViewData {
  mode: "sample" | "live";
  student: ParentStudentSummary;
  submissions: ParentSubmission[];
  /** 자녀 학교 대상 열린 회차 (마감 표시용) */
  openExams: ParentOpenExam[];
  report: string;
  analysis: string | null;
  /** 선생님이 공개한 AI 약점 분석 요약만. 원문·정답은 포함하지 않는다. */
  publishedSummary: string | null;
  /** 유형별 오답 문항 번호만. 정답은 포함하지 않는다. */
  wrongsByType: { type: string; items: string[] }[];
}

/** 학생 본인 누적 기록. 정답 데이터는 포함하지 않는다. */
export interface StudentStats {
  mode: "sample" | "live";
  /** 학교 내신 기록만 */
  rounds: { title: string; rate: number; score: number; maxScore: number; takenAt: string }[];
  wrongTypes: { label: string; count: number }[];
  wrongTotal: number;
  averageRate: number | null;
  /** ENGRAM·모의·공통훈련 기록은 내신 평균과 분리 */
  trainingRounds: { title: string; rate: number; score: number; maxScore: number; takenAt: string }[];
  trainingAverageRate: number | null;
}

export interface StudentSubmissionDetail {
  questionId: number;
  label: string;
  kind: string;
  qtype: string;
  myAnswer: string;
  isCorrect: boolean;
  earned: number;
  points: number;
  needsReview: boolean;
}

export interface StudentExamSection {
  id: number;
  name: string;
  startNumber: number;
  endNumber: number;
  isOpen: boolean;
  /** 선생님 마스터 스위치 상태 */
  masterOpen: boolean;
  /** 순차 해금에서 지금 해야 할 DAY인지 */
  isCurrent: boolean;
  /** 이전 DAY를 제출해야 열리는지 */
  sequentialLocked: boolean;
  deadlineAt: string | null;
  closedReason: string;
  questions: StudentExamQuestion[];
  submission: {
    score: number;
    maxScore: number;
    needsReview: boolean;
    submittedAt: string;
    editable: boolean;
    editBlockedReason: string;
    answers: Record<string, string>;
    details: StudentSubmissionDetail[];
  } | null;
}

export interface StudentExam {
  id: number;
  title: string;
  school: string;
  isOpen: boolean;
  deadlineAt: string | null;
  questions: StudentExamQuestion[];
  alreadySubmitted: boolean;
  /** DAY 섹션. 비어 있으면 회차 전체를 한 번에 제출하는 기존 방식 */
  sections: StudentExamSection[];
  submission: {
    score: number;
    maxScore: number;
    needsReview: boolean;
    submittedAt: string;
    editable: boolean;
    editBlockedReason: string;
    answers: Record<string, string>;
    details: StudentSubmissionDetail[];
  } | null;
}
