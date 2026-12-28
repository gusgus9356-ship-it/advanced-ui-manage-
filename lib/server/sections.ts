import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "./paginate";

/**
 * 회차 안 DAY 섹션.
 * - 섹션이 없는 회차는 기존 방식(회차 전체 제출)으로 동작한다.
 * - 섹션이 있으면 학생은 열린 섹션(예: DAY 01, 1~10번) 단위로 제출한다.
 * - exam_sections 테이블(schema_v9.sql)이 아직 없으면 섹션 없음으로 취급해
 *   기존 회차 운영이 깨지지 않는다.
 */

export interface SectionDef {
  name: string;
  startNumber: number;
  endNumber: number;
  isOpen: boolean;
  deadlineAt: string | null;
}

export interface ExamSectionRow extends SectionDef {
  id: number;
  examId: number;
  sortOrder: number;
}

/** 전체 학교/빈 학교는 모든 학생 대상이다. */
export function schoolMatches(examSchool: string, studentSchool: string): boolean {
  const exam = (examSchool ?? "").trim();
  if (!exam || exam === "전체 학교" || exam === "전체") return true;
  const student = (studentSchool ?? "").trim();
  return !student || exam === student;
}

/** 60문항을 10개씩 DAY 01~06으로 나눈다. 마지막 섹션은 남은 문항만큼. */
export function splitSections(
  questionCount: number,
  sectionSize = 10,
  prefix = "DAY",
): SectionDef[] {
  const total = Math.floor(Number(questionCount) || 0);
  const size = Math.max(1, Math.floor(Number(sectionSize) || 10));
  if (total <= 0) return [];
  const sections: SectionDef[] = [];
  for (let start = 1, index = 1; start <= total; start += size, index += 1) {
    sections.push({
      name: `${prefix} ${String(index).padStart(2, "0")}`,
      startNumber: start,
      endNumber: Math.min(total, start + size - 1),
      isOpen: false,
      deadlineAt: null,
    });
  }
  return sections;
}

/** 외부 입력(등록 API/선생님 화면)의 섹션 정의를 검증·정규화한다. */
export function normalizeSectionDefs(
  raw: unknown,
  questionCount?: number,
): { sections: SectionDef[]; error: string | null } {
  if (raw === undefined || raw === null) return { sections: [], error: null };
  if (!Array.isArray(raw)) return { sections: [], error: "sections는 배열이어야 해요." };
  if (raw.length > 100) return { sections: [], error: "섹션은 최대 100개까지 만들 수 있어요." };
  const sections: SectionDef[] = [];
  const names = new Set<string>();
  for (const item of raw) {
    const row = (item ?? {}) as Record<string, unknown>;
    const name = String(row.name ?? "").trim().slice(0, 60);
    const startNumber = Math.floor(Number(row.startNumber ?? row.start_number));
    const endNumber = Math.floor(Number(row.endNumber ?? row.end_number));
    if (!name) return { sections: [], error: "섹션 이름이 비어 있어요." };
    if (names.has(name)) return { sections: [], error: `섹션 이름이 중복돼요: ${name}` };
    names.add(name);
    if (!Number.isFinite(startNumber) || !Number.isFinite(endNumber) || startNumber < 1 || endNumber < startNumber) {
      return { sections: [], error: `${name} 문항 범위가 올바르지 않아요.` };
    }
    if (questionCount !== undefined && endNumber > questionCount) {
      return { sections: [], error: `${name} 범위가 전체 ${questionCount}문항을 넘어요.` };
    }
    const deadlineRaw = String(row.deadlineAt ?? row.deadline_at ?? "").trim();
    const deadlineAt =
      deadlineRaw && !Number.isNaN(new Date(deadlineRaw).getTime())
        ? new Date(deadlineRaw).toISOString()
        : null;
    sections.push({
      name,
      startNumber,
      endNumber,
      isOpen: row.isOpen === true || row.is_open === true,
      deadlineAt,
    });
  }
  sections.sort((a, b) => a.startNumber - b.startNumber);
  for (let i = 1; i < sections.length; i += 1) {
    if (sections[i].startNumber <= sections[i - 1].endNumber) {
      return { sections: [], error: "섹션 문항 범위가 겹쳐요." };
    }
  }
  return { sections, error: null };
}

/** 등록 요청에서 sectionSize 또는 sections를 읽어 섹션 정의를 만든다. */
export function sectionDefsFromBody(
  body: Record<string, unknown>,
  questionCount: number,
): { sections: SectionDef[]; error: string | null } {
  if (body.sections !== undefined) return normalizeSectionDefs(body.sections, questionCount);
  const size = Math.floor(Number(body.sectionSize ?? 0) || 0);
  if (size > 0) {
    const sections = splitSections(questionCount, size, String(body.sectionPrefix ?? "DAY").trim() || "DAY");
    if (body.sectionsOpen === true) {
      for (const section of sections) section.isOpen = true;
    }
    return { sections, error: null };
  }
  return { sections: [], error: null };
}

export function questionsInSection<T extends { number: number }>(
  questions: T[],
  section: Pick<SectionDef, "startNumber" | "endNumber">,
): T[] {
  return questions.filter((q) => q.number >= section.startNumber && q.number <= section.endNumber);
}

export type SectionState = "open" | "exam-closed" | "section-closed" | "deadline-passed";

export function sectionState(
  section: Pick<SectionDef, "isOpen" | "deadlineAt">,
  examIsOpen: boolean,
  now: Date = new Date(),
): SectionState {
  if (!examIsOpen) return "exam-closed";
  if (!section.isOpen) return "section-closed";
  if (section.deadlineAt && new Date(section.deadlineAt).getTime() < now.getTime()) {
    return "deadline-passed";
  }
  return "open";
}

export function sectionClosedReason(state: SectionState, sectionName: string): string {
  if (state === "exam-closed") return "회차가 아직 열리지 않았어요.";
  if (state === "section-closed") return `${sectionName}은 아직 열리지 않았어요. 선생님이 열면 입력할 수 있어요.`;
  if (state === "deadline-passed") return `${sectionName} 마감이 지나 답을 입력·수정할 수 없어요.`;
  return "";
}

/** ENGRAM UNIT 번호. ENGRAM 회차가 아니면 null. */
export function engramUnit(title: string): number | null {
  const match = String(title ?? "").match(/^ENGRAM\s+UNIT\s+(\d+)\b/i);
  return match ? Number(match[1]) : null;
}

export interface SequentialStep {
  examId: number;
  examTitle: string;
  unit: number;
  examIsOpen: boolean;
  section: ExamSectionRow;
  label: string;
}

/**
 * ENGRAM 순차 해금 순서: UNIT 01 DAY 01~06 → UNIT 02 DAY 01~06 → …
 * exam/section is_open은 선생님 마스터 스위치이고, 실제 학생 접근은
 * 이전 DAY 제출 여부로 한 단계씩 열린다.
 */
export function buildEngramSequence(
  exams: { id: number; title: string; isOpen: boolean }[],
  sectionsByExam: Map<number, ExamSectionRow[]>,
): SequentialStep[] {
  return exams
    .map((exam) => ({ exam, unit: engramUnit(exam.title) }))
    .filter((row): row is { exam: { id: number; title: string; isOpen: boolean }; unit: number } => row.unit !== null)
    .sort((a, b) => a.unit - b.unit || a.exam.id - b.exam.id)
    .flatMap(({ exam, unit }) =>
      [...(sectionsByExam.get(exam.id) ?? [])]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.startNumber - b.startNumber)
        .map((section) => ({
          examId: exam.id,
          examTitle: exam.title,
          unit,
          examIsOpen: exam.isOpen,
          section,
          label: `${exam.title} ${section.name}`,
        })),
    );
}

export interface SequentialAccess {
  isCurrent: boolean;
  locked: boolean;
  previousLabel: string;
}

export function sequentialAccess(
  steps: SequentialStep[],
  submittedSectionIds: Set<number>,
): Map<number, SequentialAccess> {
  const currentIndex = steps.findIndex((step) => !submittedSectionIds.has(step.section.id));
  return new Map(
    steps.map((step, index) => [
      step.section.id,
      {
        isCurrent: index === currentIndex,
        locked: currentIndex !== -1 && index > currentIndex && !submittedSectionIds.has(step.section.id),
        previousLabel: index > 0 ? steps[index - 1].label : "",
      },
    ]),
  );
}

export function engramProgress(
  steps: SequentialStep[],
  submittedSectionIds: Set<number>,
): {
  completed: number;
  total: number;
  currentLabel: string;
  currentUnit: number | null;
  currentDay: string | null;
  lastSubmittedAt: string | null;
} | null {
  if (steps.length === 0) return null;
  const completed = steps.filter((step) => submittedSectionIds.has(step.section.id)).length;
  const current = steps.find((step) => !submittedSectionIds.has(step.section.id));
  return {
    completed,
    total: steps.length,
    currentLabel: current ? current.label : "ENGRAM 전체 완료",
    currentUnit: current?.unit ?? null,
    currentDay: current?.section.name ?? null,
    lastSubmittedAt: null,
  };
}

export interface SectionStat {
  sectionId: number;
  submittedCount: number;
  totalStudents: number;
  submissionRate: number;
  /** 제출한 학생들의 평균 정답률(%). 제출이 없으면 null */
  avgRate: number | null;
  missingStudents: { id: number; name: string }[];
}

export function sectionStats(
  sections: ExamSectionRow[],
  submissions: { sectionId: number | null; studentId: number; score: number; maxScore: number }[],
  targets: { id: number; name: string }[],
): Map<number, SectionStat> {
  const result = new Map<number, SectionStat>();
  for (const section of sections) {
    const rows = submissions.filter((s) => s.sectionId === section.id);
    const submittedIds = new Set(rows.map((s) => s.studentId));
    const rates = rows
      .filter((s) => s.maxScore > 0)
      .map((s) => (s.score / s.maxScore) * 100);
    result.set(section.id, {
      sectionId: section.id,
      submittedCount: submittedIds.size,
      totalStudents: targets.length,
      submissionRate: targets.length
        ? Math.round((submittedIds.size / targets.length) * 1000) / 10
        : 0,
      avgRate: rates.length
        ? Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10
        : null,
      missingStudents: targets.filter((t) => !submittedIds.has(t.id)),
    });
  }
  return result;
}

function isMissingSectionsTable(message: string): boolean {
  return message.includes("exam_sections") || message.includes("section_id");
}

/** 섹션 조회. 테이블이 없으면 빈 목록 + available=false. */
export async function selectSections(
  db: SupabaseClient,
  examIds?: number[],
): Promise<{ sections: ExamSectionRow[]; available: boolean }> {
  let data: Record<string, unknown>[];
  try {
    data = await fetchAllPages("exam_sections", (from, to) => {
      let query = db
        .from("exam_sections")
        .select("id,exam_id,name,start_number,end_number,is_open,deadline_at,sort_order")
        .order("sort_order", { ascending: true })
        .order("start_number", { ascending: true })
        .order("id", { ascending: true });
      if (examIds && examIds.length > 0) query = query.in("exam_id", examIds);
      return query.range(from, to);
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isMissingSectionsTable(message)) return { sections: [], available: false };
    throw new Error(`섹션 조회 실패: ${message}`);
  }
  return {
    available: true,
    sections: data.map((row) => ({
      id: Number(row.id),
      examId: Number(row.exam_id),
      name: String(row.name),
      startNumber: Number(row.start_number),
      endNumber: Number(row.end_number),
      isOpen: Boolean(row.is_open),
      deadlineAt: row.deadline_at ? String(row.deadline_at) : null,
      sortOrder: Number(row.sort_order ?? 0),
    })),
  };
}

/**
 * 섹션 구성을 저장한다. 같은 이름 섹션은 id를 유지해 기존 제출 연결이 깨지지 않는다.
 * - preserveState: 기존 섹션의 열림/마감 상태를 유지한다(재등록 업데이트용).
 * - 제출이 있는 섹션을 지우려 하면 오류를 던진다.
 */
export async function replaceSections(
  db: SupabaseClient,
  examId: number,
  defs: SectionDef[],
  options: { preserveState?: boolean } = {},
): Promise<ExamSectionRow[]> {
  const { sections: existing, available } = await selectSections(db, [examId]);
  if (!available) {
    throw new Error("DAY 섹션은 Supabase에서 schema_v9.sql을 실행한 뒤 사용할 수 있어요.");
  }
  const existingByName = new Map(existing.map((s) => [s.name, s]));
  const nextNames = new Set(defs.map((d) => d.name));

  for (const old of existing) {
    if (nextNames.has(old.name)) continue;
    const { count } = await db
      .from("submissions")
      .select("id", { count: "exact", head: true })
      .eq("section_id", old.id);
    if (count && count > 0) {
      throw new Error(`${old.name}에는 제출 기록이 있어 섹션을 지울 수 없어요.`);
    }
    const { error } = await db.from("exam_sections").delete().eq("id", old.id);
    if (error) throw new Error(`섹션 삭제 실패: ${error.message}`);
  }

  const saved: ExamSectionRow[] = [];
  for (const [index, def] of defs.entries()) {
    const old = existingByName.get(def.name);
    const row = {
      exam_id: examId,
      name: def.name,
      start_number: def.startNumber,
      end_number: def.endNumber,
      is_open: options.preserveState && old ? old.isOpen : def.isOpen,
      deadline_at: options.preserveState && old ? old.deadlineAt : def.deadlineAt,
      sort_order: index,
    };
    const result = old
      ? await db.from("exam_sections").update(row).eq("id", old.id).select("id").single()
      : await db.from("exam_sections").insert(row).select("id").single();
    if (result.error || !result.data) {
      throw new Error(`섹션 저장 실패: ${result.error?.message ?? "알 수 없는 오류"}`);
    }
    saved.push({
      id: Number(result.data.id),
      examId,
      name: def.name,
      startNumber: def.startNumber,
      endNumber: def.endNumber,
      isOpen: row.is_open,
      deadlineAt: row.deadline_at,
      sortOrder: index,
    });
  }
  return saved;
}
