import type { StudentSummary } from "./types";

export function engramUnitFromTitle(title: string): number | null {
  const match = String(title ?? "").match(/^ENGRAM\s+UNIT\s+(\d+)\b/i);
  return match ? Number(match[1]) : null;
}

export function engramDayFromTitle(title: string): number {
  const match = String(title ?? "").match(/\bDAY\s+(\d+)\b/i);
  return match ? Number(match[1]) : 0;
}

/** ENGRAM은 UNIT 01→04, DAY 01→06 순서. 일반 회차는 ENGRAM 뒤에 둔다. */
export function compareEngramTitles(a: string, b: string): number {
  const unitA = engramUnitFromTitle(a);
  const unitB = engramUnitFromTitle(b);
  if (unitA !== null && unitB !== null) {
    return unitA - unitB || engramDayFromTitle(a) - engramDayFromTitle(b) || a.localeCompare(b, "ko");
  }
  if (unitA !== null) return -1;
  if (unitB !== null) return 1;
  return a.localeCompare(b, "ko");
}

export interface CurrentHomeworkItem {
  title: string;
  submitted: boolean;
  isCurrentSequential?: boolean;
  sequentialLocked?: boolean;
}

/**
 * 숙제 현황 카드에는 지금 할 숙제 하나만 올린다.
 * 잠긴 ENGRAM DAY는 개수와 목록 모두에서 제외한다.
 */
export function selectCurrentHomework<T extends CurrentHomeworkItem>(items: T[]): T[] {
  const visible = items.filter((item) => !item.sequentialLocked);
  const current = visible
    .filter((item) => item.isCurrentSequential && !item.submitted)
    .sort((a, b) => compareEngramTitles(a.title, b.title))[0];
  if (current) return [current];

  const engramPending = visible
    .filter((item) => engramUnitFromTitle(item.title) !== null && !item.submitted)
    .sort((a, b) => compareEngramTitles(a.title, b.title))[0];
  if (engramPending) return [engramPending];

  const pending = visible.find((item) => !item.submitted);
  if (pending) return [pending];
  return visible.length ? [visible[visible.length - 1]] : [];
}

export interface EngramStudentGroup {
  label: string;
  shortLabel: string;
  completed: number;
  students: StudentSummary[];
}

export interface EngramDashboardSummary {
  totalStudents: number;
  completedSlots: number;
  totalSlots: number;
  percent: number;
  groups: EngramStudentGroup[];
  notStarted: StudentSummary[];
  stalled: StudentSummary[];
  fastest: StudentSummary[];
  fastestCompleted: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function summarizeEngramStudents(
  students: StudentSummary[],
  now = new Date(),
): EngramDashboardSummary | null {
  const tracked = students.filter((student) => student.engramProgress);
  if (tracked.length === 0) return null;

  const groupsByLabel = new Map<string, EngramStudentGroup>();
  for (const student of tracked) {
    const progress = student.engramProgress!;
    const group = groupsByLabel.get(progress.currentLabel) ?? {
      label: progress.currentLabel,
      shortLabel: progress.currentLabel.replace(/^ENGRAM\s+/i, ""),
      completed: progress.completed,
      students: [],
    };
    group.students.push(student);
    groupsByLabel.set(progress.currentLabel, group);
  }

  const groups = [...groupsByLabel.values()].sort(
    (a, b) => a.completed - b.completed || compareEngramTitles(a.label, b.label),
  );
  const completedSlots = tracked.reduce(
    (sum, student) => sum + (student.engramProgress?.completed ?? 0),
    0,
  );
  const totalSlots = tracked.reduce(
    (sum, student) => sum + (student.engramProgress?.total ?? 0),
    0,
  );
  const fastestCompleted = Math.max(0, ...tracked.map((s) => s.engramProgress?.completed ?? 0));

  return {
    totalStudents: tracked.length,
    completedSlots,
    totalSlots,
    percent: totalSlots ? Math.round((completedSlots / totalSlots) * 100) : 0,
    groups,
    notStarted: tracked.filter((student) => student.engramProgress?.completed === 0),
    stalled: tracked.filter((student) => {
      const progress = student.engramProgress!;
      if (progress.completed === 0 || progress.completed >= progress.total) return false;
      if (!progress.lastSubmittedAt) return true;
      const last = new Date(progress.lastSubmittedAt).getTime();
      return Number.isNaN(last) || now.getTime() - last >= 3 * DAY_MS;
    }),
    fastest:
      fastestCompleted > 0
        ? tracked.filter((student) => student.engramProgress?.completed === fastestCompleted)
        : [],
    fastestCompleted,
  };
}
