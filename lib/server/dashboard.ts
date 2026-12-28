import {
  answerKey as sampleAnswerKey,
  exams as sampleExams,
  recentWrongs as sampleWrongs,
  students as sampleStudents,
} from "@/lib/data";
import type { DashboardData, ParentOpenExam, ParentSubmission, ParentViewData, StudentSummary } from "@/lib/types";
import { isTrainingRecord, predictScore, selectParentHomework, typeAccuracy } from "./analytics";
import {
  buildEngramSequence,
  engramProgress,
  engramUnit,
  schoolMatches,
  sectionStats,
  selectSections,
  sequentialAccess,
  type ExamSectionRow,
} from "./sections";
import { getServiceClient, isLiveConfigured } from "./supabase";

/**
 * 대시보드 집계. 계산 규칙은 Streamlit 앱 services/analytics.py와 동일하다.
 * - 평균 정답률: assessments 점수율 평균
 * - 예상 점수: 최근 기록 가중 평균 (기록 2건 미만이면 표시 안 함)
 * - 유형별 정답률: submission_answers의 획득/배점 합산 (부분점수 반영)
 * 기록이 없는 학생은 null로 두고 화면에서 빈 상태로 표시한다.
 */

const PALETTE = ["#f43f5e", "#6366f1", "#10b981", "#8b5cf6", "#f59e0b", "#3b82f6", "#ec4899", "#14b8a6"];

function pct(score: number, maxScore: number): number {
  return maxScore ? Math.round((score / maxScore) * 1000) / 10 : 0;
}


export function sampleDashboard(): DashboardData {
  const students: StudentSummary[] = sampleStudents.map((s) => {
    const weakest = [...s.types].sort((a, b) => a.value - b.value)[0];
    return {
      id: s.id,
      name: s.name,
      school: s.school,
      grade: s.grade,
      loginId: s.loginId,
      engramProgress: null,
      engramAccuracy: null,
      engramAssessmentCount: 0,
      engramTypes: [],
      accuracy: s.accuracy,
      trend: s.trend,
      predicted: s.predicted,
      range: s.range,
      simulation: weakest ? { qtype: weakest.label, gain: Math.max(3, Math.round((Math.min(95, weakest.value + 15) - weakest.value) / 2)) } : null,
      weak: s.weak,
      spark: s.spark,
      types: s.types,
      rounds: s.rounds,
      scoreHistory: {
        assessment: s.rounds.map((rate, i) => ({
          title: `샘플 내신 ${i + 1}회`,
          takenAt: new Date(Date.now() - (s.rounds.length - 1 - i) * 7 * 24 * 3600 * 1000).toISOString(),
          score: rate,
          maxScore: 100,
          rate,
          classAverageRate: Math.max(0, Math.min(100, rate + (i % 2 === 0 ? 4 : -3))),
        })),
        training: [],
      },
      wrongTotal: s.wrongTotal,
      assessmentCount: s.rounds.length,
      care: Boolean(s.care),
      recentWrongs: sampleWrongs,
      color: s.color,
    };
  });
  return {
    mode: "sample",
    students,
    exams: sampleExams.map((e) => ({
      id: e.id,
      title: e.title,
      school: e.school,
      isOpen: e.status === "진행 중",
      deadlineAt: null,
      questionCount: e.questions,
      submittedCount: e.submitted,
      totalStudents: e.total,
      status: e.status,
      missingStudents: [],
      sections: [],
      avgRate: null,
    })),
    trashExams: [],
    submissions: [],
    banner: { pending: 14, care: students.filter((s) => s.care).length, recent: 28 },
    analyses: {},
    aiConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
  };
}

export { sampleAnswerKey };

interface Row {
  [key: string]: unknown;
}

async function selectAll(table: string, columns: string, order?: { column: string; ascending: boolean }): Promise<Row[]> {
  const db = getServiceClient();
  let query = db.from(table).select(columns);
  if (order) query = query.order(order.column, { ascending: order.ascending });
  const { data, error } = await query;
  if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
  return (data ?? []) as unknown as Row[];
}

async function selectStudents(): Promise<Row[]> {
  return selectAll("students", "id,name,school,grade,login_id", {
    column: "id",
    ascending: true,
  });
}

/**
 * 회차 조회. deadline_at 컬럼(schema_v6.sql)이 아직 없으면 마감일만 null로 두고 동작한다.
 */
export async function selectExams(columns = "id,title,school,is_open,created_at"): Promise<Row[]> {
  const db = getServiceClient();
  // deleted_at(schema_v8)이 있으면 휴지통 회차를 제외한다.
  const withTrash = await db
    .from("exams")
    .select(`${columns},deadline_at,deleted_at`)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (!withTrash.error) return (withTrash.data ?? []) as unknown as Row[];
  try {
    return await selectAll("exams", `${columns},deadline_at`, { column: "created_at", ascending: false });
  } catch (err) {
    if (err instanceof Error && err.message.includes("deadline_at")) {
      return selectAll("exams", columns, { column: "created_at", ascending: false });
    }
    throw err;
  }
}

/** 휴지통 회차 목록. deleted_at 컬럼이 없으면 빈 목록. */
async function selectTrashExams(): Promise<Row[]> {
  try {
    const { data, error } = await getServiceClient()
      .from("exams")
      .select("id,title,school,is_open,created_at,deadline_at,deleted_at")
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false });
    if (error) return [];
    return (data ?? []) as unknown as Row[];
  } catch {
    return [];
  }
}

/** 문항 조회. rubric 컬럼(schema_v7.sql)이 아직 없으면 채점 기준만 비워 둔다. */
async function selectExamQuestions(): Promise<Row[]> {
  try {
    return await selectAll("exam_questions", "id,exam_id,label,answer,points,qtype,rubric");
  } catch (err) {
    if (err instanceof Error && err.message.includes("rubric")) {
      return selectAll("exam_questions", "id,exam_id,label,answer,points,qtype");
    }
    throw err;
  }
}

async function selectSubmissions(): Promise<Row[]> {
  try {
    return await selectAll(
      "submissions",
      "id,exam_id,student_id,score,max_score,needs_review,submitted_at,section_id,assessment_id",
      { column: "submitted_at", ascending: false },
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes("section_id")) {
      return selectAll("submissions", "id,exam_id,student_id,score,max_score,needs_review,submitted_at,assessment_id", {
        column: "submitted_at",
        ascending: false,
      });
    }
    throw err;
  }
}

export async function liveDashboard(): Promise<DashboardData> {
  const [students, assessments, wrongs, exams, questions, submissions, subAnswers, analyses] = await Promise.all([
    selectStudents(),
    selectAll("assessments", "id,student_id,title,kind,score,max_score,taken_at", { column: "taken_at", ascending: true }),
    selectAll("wrong_answers", "id,student_id,assessment_id,qtype,topic,count,note,created_at", { column: "created_at", ascending: false }),
    selectExams(),
    selectExamQuestions(),
    selectSubmissions(),
    selectAll("submission_answers", "id,submission_id,question_id,answer,is_correct,earned,needs_review"),
    selectAll("wrong_analyses", "id,student_id,content,created_at", { column: "created_at", ascending: false }),
  ]);

  const { sections: allSections } = await selectSections(getServiceClient()).catch(() => ({
    sections: [] as ExamSectionRow[],
    available: false,
  }));
  const sectionsByExam = new Map<number, ExamSectionRow[]>();
  for (const section of allSections) {
    sectionsByExam.set(section.examId, [...(sectionsByExam.get(section.examId) ?? []), section]);
  }
  const sectionNameById = new Map(allSections.map((section) => [section.id, section.name]));
  const engramSteps = buildEngramSequence(
    exams.map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: Boolean(e.is_open) })),
    sectionsByExam,
  );
  const submittedSectionsByStudent = new Map<number, Set<number>>();
  const engramSectionIds = new Set(engramSteps.map((step) => step.section.id));
  const lastEngramSubmittedAtByStudent = new Map<number, string>();
  for (const sub of submissions) {
    if (!sub.section_id) continue;
    const studentId = Number(sub.student_id);
    const sectionId = Number(sub.section_id);
    const set = submittedSectionsByStudent.get(studentId) ?? new Set<number>();
    set.add(sectionId);
    submittedSectionsByStudent.set(studentId, set);
    // submissions는 최신순이라 학생별 첫 ENGRAM 제출이 마지막 활동이다.
    if (engramSectionIds.has(sectionId) && !lastEngramSubmittedAtByStudent.has(studentId)) {
      lastEngramSubmittedAtByStudent.set(studentId, String(sub.submitted_at));
    }
  }

  const examById = new Map(exams.map((e) => [Number(e.id), e]));
  const examByAssessmentId = new Map<number, Row>();
  for (const sub of submissions) {
    if (!sub.assessment_id) continue;
    const exam = examById.get(Number(sub.exam_id));
    if (exam) examByAssessmentId.set(Number(sub.assessment_id), exam);
  }
  const assessmentIsTraining = (a: Row) => {
    const exam = examByAssessmentId.get(Number(a.id));
    return isTrainingRecord({
      title: String(exam?.title ?? a.title ?? ""),
      school: String(exam?.school ?? ""),
      kind: String(a.kind ?? ""),
    });
  };
  const assessmentById = new Map(assessments.map((a) => [Number(a.id), a]));

  const byStudent = new Map<number, Row[]>();
  const trainingByStudent = new Map<number, Row[]>();
  for (const a of assessments) {
    const target = assessmentIsTraining(a) ? trainingByStudent : byStudent;
    const list = target.get(Number(a.student_id)) ?? [];
    list.push(a);
    target.set(Number(a.student_id), list);
  }
  const wrongByStudent = new Map<number, Record<string, number>>();
  const recentWrongByStudent = new Map<number, StudentSummary["recentWrongs"]>();
  for (const w of wrongs) {
    const assessment = w.assessment_id ? assessmentById.get(Number(w.assessment_id)) : undefined;
    if (
      assessment
        ? assessmentIsTraining(assessment)
        : isTrainingRecord({ title: String(w.topic ?? "") })
    ) continue;
    const sid = Number(w.student_id);
    const map = wrongByStudent.get(sid) ?? {};
    map[String(w.qtype)] = (map[String(w.qtype)] ?? 0) + Number(w.count || 1);
    wrongByStudent.set(sid, map);
    const recent = recentWrongByStudent.get(sid) ?? [];
    if (recent.length < 8 && !recent.some((r) => r.type === String(w.qtype))) {
      recent.push({
        type: String(w.qtype),
        topic: String(w.topic || ""),
        count: map[String(w.qtype)],
        memo: String(w.note || ""),
      });
    }
    recentWrongByStudent.set(sid, recent);
  }

  // 유형별 실제 정답률도 내신과 ENGRAM·훈련을 분리한다.
  const questionInfoById = new Map(questions.map((q) => [Number(q.id), q]));
  const submissionById = new Map(submissions.map((sub) => [Number(sub.id), sub]));
  const typeRowsByStudent = new Map<number, { qtype: string; earned: number; points: number }[]>();
  const trainingTypeRowsByStudent = new Map<number, { qtype: string; earned: number; points: number }[]>();
  for (const a of subAnswers) {
    const sub = submissionById.get(Number(a.submission_id));
    const q = questionInfoById.get(Number(a.question_id));
    if (!sub || !q) continue;
    const sid = Number(sub.student_id);
    const exam = examById.get(Number(sub.exam_id));
    const target = isTrainingRecord({
      title: String(exam?.title ?? ""),
      school: String(exam?.school ?? ""),
    })
      ? trainingTypeRowsByStudent
      : typeRowsByStudent;
    const list = target.get(sid) ?? [];
    list.push({
      qtype: String(q.qtype || "기타"),
      earned: Number(a.earned ?? 0),
      points: Number(q.points ?? 0),
    });
    target.set(sid, list);
  }

  // 같은 회차 제목으로 응시한 학생들의 평균. 2명 미만이면 비교값으로 쓰지 않는다.
  const classAverageByTitle = new Map<string, number | null>();
  {
    const grouped = new Map<string, number[]>();
    for (const a of assessments) {
      const key = `${assessmentIsTraining(a) ? "training" : "assessment"}:${String(a.title ?? "").trim()}`;
      grouped.set(key, [...(grouped.get(key) ?? []), pct(Number(a.score), Number(a.max_score))]);
    }
    for (const [key, values] of grouped) {
      classAverageByTitle.set(
        key,
        values.length >= 2 ? Math.round((values.reduce((x, y) => x + y, 0) / values.length) * 10) / 10 : null,
      );
    }
  }
  const toScoreHistory = (rows: Row[], kind: "assessment" | "training") =>
    rows.map((a) => ({
      title: String(a.title ?? "회차"),
      takenAt: String(a.taken_at ?? ""),
      score: Number(a.score),
      maxScore: Number(a.max_score),
      rate: pct(Number(a.score), Number(a.max_score)),
      classAverageRate: classAverageByTitle.get(`${kind}:${String(a.title ?? "").trim()}`) ?? null,
    }));

  const summaries: StudentSummary[] = students.map((s, i) => {
    const id = Number(s.id);
    const records = byStudent.get(id) ?? [];
    const pcts = records.map((a) => pct(Number(a.score), Number(a.max_score)));
    const trainingPcts = (trainingByStudent.get(id) ?? []).map((a) =>
      pct(Number(a.score), Number(a.max_score)),
    );
    const avg = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null;
    const trainingAvg = trainingPcts.length
      ? Math.round((trainingPcts.reduce((a, b) => a + b, 0) / trainingPcts.length) * 10) / 10
      : null;
    const trend = pcts.length >= 2 ? Math.round((pcts[pcts.length - 1] - pcts[pcts.length - 2]) * 10) / 10 : null;
    const wrongBy = wrongByStudent.get(id) ?? {};
    const wrongTotal = Object.values(wrongBy).reduce((a, b) => a + b, 0);
    const actualTypes = typeAccuracy(typeRowsByStudent.get(id) ?? []);
    const trainingTypes = typeAccuracy(trainingTypeRowsByStudent.get(id) ?? []);
    const { predicted, range, simulation } = predictScore(pcts, actualTypes);
    const weakFromTypes = actualTypes.filter((t) => t.count >= 2).slice(0, 2).map((t) => t.label);
    const weak = weakFromTypes.length > 0
      ? weakFromTypes
      : Object.entries(wrongBy).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => t);
    return {
      id,
      name: String(s.name),
      school: String(s.school || ""),
      grade: String(s.grade || ""),
      loginId: String(s.login_id || ""),
      engramProgress: (() => {
        const progress = engramProgress(engramSteps, submittedSectionsByStudent.get(id) ?? new Set());
        return progress
          ? { ...progress, lastSubmittedAt: lastEngramSubmittedAtByStudent.get(id) ?? null }
          : null;
      })(),
      engramAccuracy: trainingAvg === null ? null : Math.round(trainingAvg),
      engramAssessmentCount: trainingPcts.length,
      engramTypes: trainingTypes.map((t) => ({ label: t.label, value: Math.round(t.value), count: t.count })),
      accuracy: avg === null ? null : Math.round(avg),
      trend,
      predicted,
      range,
      simulation,
      weak,
      spark: pcts.slice(-8),
      types: actualTypes.map((t) => ({ label: t.label, value: Math.round(t.value), count: t.count })),
      rounds: pcts,
      scoreHistory: {
        assessment: toScoreHistory(records, "assessment"),
        training: toScoreHistory(trainingByStudent.get(id) ?? [], "training"),
      },
      wrongTotal,
      assessmentCount: pcts.length,
      care: predicted !== null && predicted < 60,
      recentWrongs: (recentWrongByStudent.get(id) ?? []).map((r) => ({ ...r, count: wrongBy[r.type] ?? r.count })),
      color: PALETTE[i % PALETTE.length],
    };
  });

  const questionCountByExam = new Map<number, number>();
  const questionById = new Map<number, Row>();
  for (const q of questions) {
    questionCountByExam.set(Number(q.exam_id), (questionCountByExam.get(Number(q.exam_id)) ?? 0) + 1);
    questionById.set(Number(q.id), q);
  }
  const submittedByExam = new Map<number, Set<number>>();
  for (const sub of submissions) {
    const set = submittedByExam.get(Number(sub.exam_id)) ?? new Set<number>();
    set.add(Number(sub.student_id));
    submittedByExam.set(Number(sub.exam_id), set);
  }
  const examTitle = new Map(exams.map((e) => [Number(e.id), String(e.title)]));
  const studentName = new Map(students.map((s) => [Number(s.id), String(s.name)]));

  const pendingBySubmission = new Map<
    number,
    { id: number; label: string; answer: string; correctAnswer: string; points: number; qtype: string; rubric: string; earned: number }[]
  >();
  for (const a of subAnswers) {
    if (!a.needs_review) continue;
    const q = questionById.get(Number(a.question_id));
    const list = pendingBySubmission.get(Number(a.submission_id)) ?? [];
    list.push({
      id: Number(a.id),
      label: String(q?.label ?? ""),
      answer: String(a.answer || ""),
      correctAnswer: String(q?.answer ?? ""),
      points: Number(q?.points ?? 0),
      qtype: String(q?.qtype || "서답형"),
      rubric: String(q?.rubric || ""),
      earned: Number(a.earned ?? 0),
    });
    pendingBySubmission.set(Number(a.submission_id), list);
  }

  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const latestAnalysis: Record<number, string> = {};
  for (const a of analyses) {
    const sid = Number(a.student_id);
    if (!(sid in latestAnalysis)) latestAnalysis[sid] = String(a.content);
  }

  return {
    mode: "live",
    students: summaries,
    exams: exams.map((e) => {
      const school = String(e.school || "");
      const targets = students.filter((s) => schoolMatches(school, String(s.school || "")));
      const examSections = sectionsByExam.get(Number(e.id)) ?? [];
      const examSubmissions = submissions.filter((sub) => Number(sub.exam_id) === Number(e.id));
      const stats = sectionStats(
        examSections,
        examSubmissions.map((sub) => ({
          sectionId: sub.section_id ? Number(sub.section_id) : null,
          studentId: Number(sub.student_id),
          score: Number(sub.score),
          maxScore: Number(sub.max_score),
        })),
        targets.map((s) => ({ id: Number(s.id), name: String(s.name) })),
      );
      // 섹션 회차의 제출 완료는 모든 DAY를 낸 학생 기준, 아니면 기존 제출 기준이다.
      const completed = examSections.length
        ? new Set(
            targets
              .filter((s) =>
                examSections.every((section) =>
                  examSubmissions.some(
                    (sub) => Number(sub.section_id) === section.id && Number(sub.student_id) === Number(s.id),
                  ),
                ),
              )
              .map((s) => Number(s.id)),
          )
        : submittedByExam.get(Number(e.id)) ?? new Set<number>();
      const rates = examSubmissions
        .filter((sub) => Number(sub.max_score) > 0)
        .map((sub) => (Number(sub.score) / Number(sub.max_score)) * 100);
      return {
        id: Number(e.id),
        title: String(e.title),
        school,
        isOpen: Boolean(e.is_open),
        deadlineAt: engramUnit(String(e.title)) !== null ? null : e.deadline_at ? String(e.deadline_at) : null,
        questionCount: questionCountByExam.get(Number(e.id)) ?? 0,
        submittedCount: completed.size,
        totalStudents: targets.length,
        status: e.is_open ? "진행 중" : "마감",
        missingStudents: targets
          .filter((s) => !completed.has(Number(s.id)))
          .map((s) => ({ id: Number(s.id), name: String(s.name) })),
        sections: examSections.map((section) => {
          const stat = stats.get(section.id);
          return {
            id: section.id,
            name: section.name,
            startNumber: section.startNumber,
            endNumber: section.endNumber,
            isOpen: section.isOpen,
            deadlineAt: engramUnit(String(e.title)) !== null ? null : section.deadlineAt,
            questionCount: Math.max(0, section.endNumber - section.startNumber + 1),
            submittedCount: stat?.submittedCount ?? 0,
            totalStudents: stat?.totalStudents ?? targets.length,
            submissionRate: stat?.submissionRate ?? 0,
            avgRate: stat?.avgRate ?? null,
            missingStudents: stat?.missingStudents ?? [],
          };
        }),
        avgRate: rates.length
          ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10
          : null,
      };
    }),
    trashExams: (await selectTrashExams()).map((e) => ({
      id: Number(e.id),
      title: String(e.title),
      school: String(e.school || ""),
      isOpen: Boolean(e.is_open),
      deadlineAt: e.deadline_at ? String(e.deadline_at) : null,
      questionCount: questionCountByExam.get(Number(e.id)) ?? 0,
      submittedCount: submittedByExam.get(Number(e.id))?.size ?? 0,
      totalStudents: 0,
      status: "휴지통",
      missingStudents: [],
      sections: [],
      avgRate: null,
    })),
    submissions: submissions.slice(0, 30).map((sub) => ({
      id: Number(sub.id),
      examId: Number(sub.exam_id),
      examTitle: examTitle.get(Number(sub.exam_id)) ?? "",
      sectionName: sub.section_id ? sectionNameById.get(Number(sub.section_id)) ?? "" : "",
      studentId: Number(sub.student_id),
      studentName: studentName.get(Number(sub.student_id)) ?? "",
      score: Number(sub.score),
      maxScore: Number(sub.max_score),
      needsReview: Boolean(sub.needs_review),
      submittedAt: String(sub.submitted_at),
      pendingAnswers: pendingBySubmission.get(Number(sub.id)) ?? [],
    })),
    banner: {
      pending: submissions.filter((s) => s.needs_review).length,
      care: summaries.filter((s) => s.care).length,
      recent: submissions.filter((s) => new Date(String(s.submitted_at)).getTime() >= weekAgo).length,
    },
    analyses: latestAnalysis,
    aiConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
  };
}

export async function getDashboard(): Promise<DashboardData> {
  return isLiveConfigured() ? liveDashboard() : sampleDashboard();
}

/** 학부모 리포트 텍스트 (Streamlit services/reports.py와 동일 구성) */
export function parentReport(data: DashboardData, studentId: number): string {
  const student = data.students.find((s) => s.id === studentId);
  if (!student) return "학생을 찾을 수 없습니다.";
  const lines = [`[${student.name} 영어 학습 리포트]`];
  if (student.school) lines.push(`${student.school} ${student.grade}`.trim());
  const target = data.submissions.find((s) => s.studentId === studentId);
  if (target) {
    const rate = target.maxScore ? Math.round((target.score / target.maxScore) * 1000) / 10 : 0;
    lines.push(
      `최근 회차 '${target.examTitle}': ${target.score}/${target.maxScore}점 (정답률 ${rate}%)` +
        (target.needsReview ? " · 서답형 확인 중" : ""),
    );
  }
  if (student.accuracy !== null) {
    lines.push(`학교 내신 평균 정답률 ${student.accuracy}% (기록 ${student.assessmentCount}건)`);
  }
  if (student.weak.length > 0) {
    lines.push(`취약 유형: ${student.weak.join(", ")}`);
  }
  if (student.predicted !== null && student.range) {
    lines.push(`예상 내신 점수: ${student.predicted}점 (학교 내신 기록 기준 예상 범위 ${student.range[0]}~${student.range[1]}점)`);
  }
  if (student.engramProgress) {
    lines.push(
      `ENGRAM 진도: ${student.engramProgress.completed}/${student.engramProgress.total} · 현재 ${student.engramProgress.currentLabel}` +
        (student.engramAccuracy !== null ? ` · ENGRAM 정답률 ${student.engramAccuracy}%` : ""),
    );
  }
  // 정답이 섞일 수 있는 오답 분석 원문은 학부모 리포트에 포함하지 않는다.
  lines.push("", "다음 수업에서는 취약 유형 중심으로 보강하겠습니다.");
  return lines.join("\n");
}


/** 최신 약점 분석(공개 여부 선택)의 학부모 리포트 본문과 요약을 가져온다. */
export async function latestAnalysisReport(
  studentId: number,
  publishedOnly: boolean,
): Promise<{ report: string; summary: string | null; source: string } | null> {
  const db = getServiceClient();
  let query = db
    .from("student_weakness_analyses")
    .select("content,parent_summary,source,scope_key,created_at,published")
    .eq("student_id", studentId);
  if (publishedOnly) query = query.eq("published", true);
  const { data: publishedRow } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  let row = publishedRow;
  if (publishedOnly && publishedRow) {
    // 공개 중인 옛 분석보다 최신 전체 분석이 있으면 새 본문을 우선한다.
    // (재생성 시 공개 상태가 새 분석으로 옮겨가기 전 생성된 분석도 반영)
    const { data: latest } = await db
      .from("student_weakness_analyses")
      .select("content,parent_summary,source,scope_key,created_at,published")
      .eq("student_id", studentId)
      .eq("scope_key", "all")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const latestReport = (latest?.content as { report?: unknown } | null)?.report;
    if (
      latest &&
      String(latest.created_at) > String(publishedRow.created_at) &&
      typeof latestReport === "string" &&
      latestReport.trim()
    ) {
      row = latest;
    }
  }
  if (!row) return null;
  const content = (row.content ?? {}) as { report?: unknown };
  const report = typeof content.report === "string" ? content.report.trim() : "";
  if (!report && !row.parent_summary) return null;
  return {
    report,
    summary: row.parent_summary ? String(row.parent_summary) : null,
    source: String(row.source ?? "stats"),
  };
}

function reportHeader(data: DashboardData, studentId: number): string {
  const student = data.students.find((s) => s.id === studentId);
  if (!student) return "";
  return [`[${student.name} 영어 학습 리포트]`, student.school ? `${student.school} ${student.grade}`.trim() : ""]
    .filter(Boolean)
    .join("\n");
}

/**
 * 선생님이 복사해 보낼 리포트. 최신 AI/통계 분석 본문이 있으면 그것을 쓰고,
 * 없으면 통계 요약에 분석 실행 안내를 붙인다.
 */
export async function studentReportText(data: DashboardData, studentId: number): Promise<string> {
  if (data.mode === "live") {
    const latest = await latestAnalysisReport(studentId, false).catch(() => null);
    if (latest?.report) {
      const basis = latest.source === "ai" ? "AI 약점 분석 기반 리포트입니다." : "통계 기반 분석 리포트입니다.";
      return [reportHeader(data, studentId), "", latest.report, "", `(${basis})`].filter(Boolean).join("\n");
    }
  }
  return `${parentReport(data, studentId)}\n\n(통계 기반 요약입니다. 학생 상세에서 AI 약점 분석을 실행하면 강점·약점·처방이 담긴 리포트로 바뀝니다.)`;
}

/**
 * 학부모 화면 데이터. 세션에 묶인 자녀 1명의 요약·최근 제출·리포트만 반환한다.
 * 다른 학생 데이터는 응답에 포함하지 않는다.
 */
export async function parentViewData(studentId: number): Promise<ParentViewData | null> {
  const data = await getDashboard();
  const student = data.students.find((s) => s.id === studentId);
  if (!student) return null;
  const { loginId: _loginId, scoreHistory, ...rest } = student;
  const stripAverage = (points: typeof scoreHistory.assessment) =>
    points.map(({ classAverageRate: _classAverageRate, ...point }) => point);
  const child = {
    ...rest,
    scoreHistory: {
      assessment: stripAverage(scoreHistory.assessment),
      training: stripAverage(scoreHistory.training),
    },
  };

  let submissions: ParentSubmission[];
  let openExams: ParentOpenExam[] = [];
  let wrongsByType: ParentViewData["wrongsByType"] = [];
  if (data.mode === "live") {
    // 대시보드 제출 목록(최근 30건)에서 자르면 자녀 기록이 밀릴 수 있어 직접 조회한다.
    const db = getServiceClient();
    let rowsQuery = await db
      .from("submissions")
      .select("id,exam_id,score,max_score,needs_review,submitted_at,section_id")
      .eq("student_id", studentId)
      .order("submitted_at", { ascending: false });
    if (rowsQuery.error && rowsQuery.error.message.includes("section_id")) {
      rowsQuery = (await db
        .from("submissions")
        .select("id,exam_id,score,max_score,needs_review,submitted_at")
        .eq("student_id", studentId)
        .order("submitted_at", { ascending: false })) as typeof rowsQuery;
    }
    const { data: rows, error } = rowsQuery;
    if (error) throw new Error(`제출 기록 조회 실패: ${error.message}`);
    const { sections: parentSections } = await selectSections(db).catch(() => ({
      sections: [] as ExamSectionRow[],
      available: false,
    }));
    const parentSectionName = new Map(parentSections.map((section) => [section.id, section.name]));
    const examIds = Array.from(new Set((rows ?? []).map((r) => Number(r.exam_id))));
    const titles = new Map<number, string>();
    if (examIds.length > 0) {
      const { data: examRows } = await db.from("exams").select("id,title").in("id", examIds);
      for (const e of examRows ?? []) titles.set(Number(e.id), String(e.title));
    }
    submissions = (rows ?? []).map((r) => ({
      id: Number(r.id),
      examTitle: titles.get(Number(r.exam_id)) ?? "회차",
      sectionName: (r as { section_id?: number | null }).section_id
        ? parentSectionName.get(Number((r as { section_id?: number | null }).section_id)) ?? ""
        : "",
      score: Number(r.score),
      maxScore: Number(r.max_score),
      needsReview: Boolean(r.needs_review),
      submittedAt: String(r.submitted_at),
    }));
    // 오답노트: 유형별로 틀린 문항 번호만 묶는다 (정답 미포함).
    if (submissions.length > 0) {
      const { data: wrongAnswers } = await db
        .from("submission_answers")
        .select("submission_id,question_id")
        .in("submission_id", submissions.map((sub) => sub.id))
        .eq("is_correct", false);
      const questionIds = [...new Set((wrongAnswers ?? []).map((a) => Number(a.question_id)))];
      if (questionIds.length > 0) {
        const { data: wrongQuestions } = await db
          .from("exam_questions")
          .select("id,label,number,qtype")
          .in("id", questionIds);
        const questionById = new Map((wrongQuestions ?? []).map((q) => [Number(q.id), q]));
        const submissionById = new Map(submissions.map((sub) => [sub.id, sub]));
        const grouped = new Map<string, string[]>();
        for (const answer of wrongAnswers ?? []) {
          const question = questionById.get(Number(answer.question_id));
          const submission = submissionById.get(Number(answer.submission_id));
          if (!question || !submission) continue;
          const type = String(question.qtype || "기타");
          const label = `${submission.examTitle.replace("ENGRAM ", "")}${submission.sectionName ? ` ${submission.sectionName}` : ""} ${String(question.label ?? question.number)}번`;
          grouped.set(type, [...(grouped.get(type) ?? []), label]);
        }
        wrongsByType = [...grouped.entries()]
          .map(([type, items]) => ({ type, items: items.slice(0, 30) }))
          .sort((a, b) => b.items.length - a.items.length);
      }
    }
    // 자녀 학교 대상 열린 회차 + 마감일 (제출 여부 포함)
    const submittedAtByExam = new Map<number, string>();
    const submittedAtBySection = new Map<number, string>();
    for (const r of rows ?? []) {
      const examId = Number(r.exam_id);
      if (!submittedAtByExam.has(examId)) submittedAtByExam.set(examId, String(r.submitted_at));
      const sectionId = (r as { section_id?: number | null }).section_id;
      if (sectionId && !submittedAtBySection.has(Number(sectionId))) {
        submittedAtBySection.set(Number(sectionId), String(r.submitted_at));
      }
    }
    const examRows = await selectExams("id,title,school,is_open");
    const sectionsByParentExam = new Map<number, ExamSectionRow[]>();
    for (const section of parentSections) {
      sectionsByParentExam.set(section.examId, [
        ...(sectionsByParentExam.get(section.examId) ?? []),
        section,
      ]);
    }
    const parentEngramSteps = buildEngramSequence(
      examRows.map((e) => ({ id: Number(e.id), title: String(e.title), isOpen: Boolean(e.is_open) })),
      sectionsByParentExam,
    );
    const parentAccess = sequentialAccess(parentEngramSteps, new Set(submittedAtBySection.keys()));
    const currentEngramStep = parentEngramSteps.find(
      (step) => parentAccess.get(step.section.id)?.isCurrent && step.examIsOpen && step.section.isOpen,
    );
    const homeworkCandidates = examRows
      .filter((e) => Boolean(e.is_open) && schoolMatches(String(e.school || ""), student.school))
      .flatMap<ParentOpenExam & { isCurrentSequential?: boolean }>((e) => {
        const examSections = sectionsByParentExam.get(Number(e.id)) ?? [];
        if (engramUnit(String(e.title)) !== null) {
          // ENGRAM은 순차 순서의 현재 DAY 하나만 숙제로 보여준다.
          if (!currentEngramStep || currentEngramStep.examId !== Number(e.id)) return [];
          const section = currentEngramStep.section;
          return [{
            id: section.id,
            examId: Number(e.id),
            sectionId: section.id,
            sectionName: section.name,
            title: currentEngramStep.label,
            school: String(e.school || ""),
            // ENGRAM은 마감일 대신 순차 진도로 관리한다.
            deadlineAt: null,
            submitted: false,
            submittedAt: null,
            isCurrentSequential: true,
          }];
        }
        if (examSections.length === 0) {
          return [{
            id: Number(e.id),
            examId: Number(e.id),
            sectionId: null,
            sectionName: "",
            title: String(e.title),
            school: String(e.school || ""),
            deadlineAt: e.deadline_at ? String(e.deadline_at) : null,
            submitted: submittedAtByExam.has(Number(e.id)),
            submittedAt: submittedAtByExam.get(Number(e.id)) ?? null,
          }];
        }
        return examSections
          .filter((section) => section.isOpen)
          .map((section) => ({
            id: section.id,
            examId: Number(e.id),
            sectionId: section.id,
            sectionName: section.name,
            title: `${String(e.title)} ${section.name}`,
            school: String(e.school || ""),
            deadlineAt: section.deadlineAt,
            submitted: submittedAtBySection.has(section.id),
            submittedAt: submittedAtBySection.get(section.id) ?? null,
          }));
      });
    // 학부모 화면에는 지금 할 숙제 하나만 올린다. 잠긴 DAY와 다음 차례는 미제출로 세지 않는다.
    openExams = selectParentHomework(homeworkCandidates).map(
      ({ isCurrentSequential: _isCurrentSequential, ...homework }) => homework,
    );
  } else {
    openExams = selectParentHomework(data.exams
      .filter((e) => e.isOpen && (!e.school || !student.school || e.school === student.school))
      .map((e, i) => ({
        id: e.id,
        examId: e.id,
        sectionId: null,
        sectionName: "",
        title: e.title,
        school: e.school,
        deadlineAt: e.deadlineAt,
        submitted: i > 0,
        submittedAt: i > 0 ? new Date(Date.now() - i * 3600 * 1000).toISOString() : null,
      })));
    submissions = student.rounds
      .map((score, i) => ({
        id: i + 1,
        examTitle: `샘플 회차 ${i + 1}`,
        sectionName: "",
        score,
        maxScore: 100,
        needsReview: false,
        submittedAt: "",
      }))
      .reverse();
  }

  const scoped: DashboardData = {
    ...data,
    students: [student],
    submissions: submissions.map((s) => ({
      id: s.id,
      examId: 0,
      examTitle: s.examTitle,
      sectionName: s.sectionName,
      studentId,
      studentName: student.name,
      score: s.score,
      maxScore: s.maxScore,
      needsReview: s.needsReview,
      submittedAt: s.submittedAt,
      pendingAnswers: [],
    })),
  };
  let publishedSummary: string | null = null;
  let report = `${parentReport(scoped, studentId)}\n\n(통계 기반 요약입니다. 선생님이 AI 약점 분석을 공개하면 강점·약점·처방이 담긴 리포트로 바뀝니다.)`;
  if (data.mode === "live") {
    const published = await latestAnalysisReport(studentId, true).catch(() => null);
    if (published) {
      publishedSummary = published.summary;
      if (!published.report) {
        // 리포트 본문이 없는 이전 분석은 요약만 표시하고 본문은 통계 요약 유지
      } else {
      const basis = published.source === "ai" ? "AI 약점 분석 기반 리포트입니다." : "통계 기반 분석 리포트입니다.";
      report = [reportHeader(scoped, studentId), "", published.report, "", `(${basis})`].filter(Boolean).join("\n");
      }
    }
  }
  return {
    mode: data.mode,
    student: child,
    submissions,
    openExams,
    report,
    analysis: null, // 정답 노출 방지를 위해 학부모 응답에서 제외
    publishedSummary,
    wrongsByType,
  };
}
