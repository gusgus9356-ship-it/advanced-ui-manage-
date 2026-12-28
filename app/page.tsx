"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { answerKey, schools } from "@/lib/data";
import {
  compareEngramTitles,
  engramUnitFromTitle,
  selectCurrentHomework,
  summarizeEngramStudents,
} from "@/lib/dashboard-summary";
import { engramLevel } from "@/lib/engram-level";
import type { DashboardData, ParentViewData, ScoreHistoryPoint, StudentExam, StudentExamSection, StudentStats, StudentSummary } from "@/lib/types";

type View = "dashboard" | "overview" | "students" | "exams" | "prediction" | "stats" | "detail" | "settings";
type Mode = "entry" | "teacher" | "student" | "parent";

interface SessionInfo {
  mode: "sample" | "live";
  missingEnv: string[];
  teacherAuthed: boolean;
  student: { id: number; name: string; school: string } | null;
  parent: { id: number; name: string; school: string } | null;
  aiConfigured: boolean;
  telegramConfigured: boolean;
}

interface ImportPreview {
  title: string;
  questionCount: number;
  objectiveCount: number;
  writtenCount: number;
  maxScore: number;
  warnings: string[];
  multiAnswerQuestions: { label: string; answerCount: number }[];
  duplicate: { kind: string; examId: number } | null;
}

interface ExamQuestionEdit {
  id: number;
  label: string;
  kind: string;
  answer: string;
  qtype: string;
  points: number;
}

function objectiveSelections(value: string | undefined): number[] {
  const selected = new Set<number>();
  for (const ch of String(value ?? "")) {
    if ("12345".includes(ch)) selected.add(Number(ch));
    else if ("①②③④⑤".includes(ch)) selected.add("①②③④⑤".indexOf(ch) + 1);
  }
  return [...selected].sort((a, b) => a - b);
}

function formatObjectiveSelections(value: string | undefined): string {
  const selected = objectiveSelections(value);
  return selected.length ? `${selected.join(", ")}번` : "";
}

function isQuestionComplete(
  question: StudentExam["questions"][number],
  answers: Record<number, string>,
): boolean {
  if (question.kind === "서답형") return String(answers[question.id] ?? "").trim() !== "";
  const required = Math.max(1, question.answerCount || 1);
  return objectiveSelections(answers[question.id]).length === required;
}

const nav: { key: View; label: string; icon: string }[] = [
  { key: "dashboard", label: "대시보드", icon: "home" },
  { key: "overview", label: "학습 현황", icon: "clipboard" },
  { key: "stats", label: "성적 통계", icon: "chart" },
  { key: "exams", label: "과제 시험", icon: "file" },
  { key: "students", label: "학생 관리", icon: "users" },
  { key: "settings", label: "설정", icon: "gear" },
];


const iconPaths: Record<string, string[]> = {
  home: ["M3 10.5 12 3l9 7.5", "M5 9.5V21h14V9.5", "M9.5 21v-6h5v6"],
  clipboard: ["M9 4h6", "M9 2.5h6v3H9z", "M7 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-1", "m9 14 2 2 4-4"],
  users: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M22 21v-2a4 4 0 0 0-3-3.9", "M16 3.1a4 4 0 0 1 0 7.8"],
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z", "M14 2v6h6", "M9 13h6", "M9 17h6"],
  trend: ["m3 17 6-6 4 4 8-8", "M15 7h6v6"],
  chart: ["M4 20V10", "M10 20V4", "M16 20v-7", "M22 20H2"],
  gear: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", "M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 1.9.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.9v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1Z"],
  cap: ["m12 4 10 5-10 5L2 9Z", "M6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5", "M22 9v5"],
  bell: ["M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8", "M13.7 20a2 2 0 0 1-3.4 0"],
  help: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.6-3 4", "M12 17h.01"],
  sliders: ["M4 6h10", "M18 6h2", "M16 4v4", "M4 12h4", "M12 12h8", "M10 10v4", "M4 18h13", "M21 18h-1", "M18 16v4"],
  calendar: ["M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z", "M3 10h18", "M8 2v4", "M16 2v4"],
  refresh: ["M21 12a9 9 0 1 1-2.6-6.4", "M21 3v6h-6"],
  book: ["M4 19.5A2.5 2.5 0 0 1 6.5 17H20", "M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"],
  logout: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "m16 17 5-5-5-5", "M21 12H9"],
};

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {(iconPaths[name] ?? []).map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

const schoolDot: Record<string, string> = {
  대명여고: "#3b82f6",
  금정여고: "#10b981",
  용인고: "#f59e0b",
};

const schoolChip: Record<string, { bg: string; fg: string }> = {
  대명여고: { bg: "#e3efff", fg: "#2563eb" },
  금정여고: { bg: "#dcf5e9", fg: "#047857" },
  용인고: { bg: "#fdf0d5", fg: "#b45309" },
};

async function fetchJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || body.ok === false) {
    // 선생님 세션이 만료됐으면 배너만 띄우지 말고 로그인 화면으로 보내기 위한 신호
    if (res.status === 401 && url.startsWith("/api/teacher/") && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("teacher-auth-expired"));
    }
    const err = new Error(String(body.message ?? `요청 실패 (${res.status})`)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return body;
}

function initials(name: string) {
  return name.slice(1) || name;
}

function TrendChart({ data, danger }: { data: number[]; danger?: boolean }) {
  const w = 320;
  const h = 76;
  const top = 14;
  const bottom = 66;
  const color = danger ? "#e03131" : "#3182f6";
  const grid = [top, (top + bottom) / 2, bottom];
  if (data.length === 0) {
    return (
      <span className="trend-chart-wrap trend-empty" aria-hidden="true">
        <svg className="trend-chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          {grid.map((y, i) => (
            <line key={y} x1="4" y1={y} x2={w - 4} y2={y} stroke={i === grid.length - 1 ? "#cbd2da" : "#e5e8ec"} strokeWidth="1.5" strokeDasharray={i === grid.length - 1 ? undefined : "5 6"} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        <span>내신 기록이 쌓이면 추이 곡선이 그려져요</span>
      </span>
    );
  }
  // 0~100 고정 축이라 학생끼리 곡선 높이를 그대로 비교할 수 있다.
  const pts = data.map((v, i) => [
    data.length === 1 ? w / 2 : 10 + (i / (data.length - 1)) * (w - 20),
    bottom - (Math.min(100, Math.max(0, v)) / 100) * (bottom - top),
  ]);
  // Catmull-Rom → 베지어 변환으로 꺾인 선이 아닌 부드러운 곡선을 만든다.
  const curve = pts.reduce((path, [x, y], i) => {
    if (i === 0) return `M ${x},${y}`;
    const [px, py] = pts[i - 1];
    const [ppx, ppy] = pts[Math.max(0, i - 2)];
    const [nx, ny] = pts[Math.min(pts.length - 1, i + 1)];
    const c1x = px + (x - ppx) / 6;
    const c1y = py + (y - ppy) / 6;
    const c2x = x - (nx - px) / 6;
    const c2y = y - (ny - py) / 6;
    return `${path} C ${c1x},${c1y} ${c2x},${c2y} ${x},${y}`;
  }, "");
  const [lastX] = pts[pts.length - 1];
  return (
    <span
      className="trend-chart-wrap"
      role="img"
      aria-label={`내신 정답률 추이 ${data.map((v) => `${Math.round(v)}%`).join(", ")}`}
      style={{ "--trend-color": color } as CSSProperties}
    >
      <svg className="trend-chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {grid.map((y, i) => (
          <line key={y} x1="4" y1={y} x2={w - 4} y2={y} stroke={i === grid.length - 1 ? "#cbd2da" : "#e5e8ec"} strokeWidth="1.5" strokeDasharray={i === grid.length - 1 ? undefined : "5 6"} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
        {data.length >= 2 && <path d={`${curve} L ${lastX},${bottom} L ${pts[0][0]},${bottom} Z`} fill={color} opacity="0.09" stroke="none" />}
        {data.length >= 2 && <path d={curve} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      {pts.map(([x, y], i) => (
        <span
          key={i}
          className={`trend-point${i === pts.length - 1 ? " last" : ""}`}
          style={{ left: `${(x / w) * 100}%`, top: `${(y / h) * 100}%` }}
          aria-hidden="true"
        />
      ))}
      {data.length === 1 && (
        <span className="trend-point-label" style={{ left: `${(pts[0][0] / w) * 100}%`, top: `${(pts[0][1] / h) * 100}%` }} aria-hidden="true">
          {Math.round(data[0])}%
        </span>
      )}
    </span>
  );
}

function StudentCard({ s, onOpen }: { s: StudentSummary; onOpen: () => void }) {
  const chip = schoolChip[s.school] ?? { bg: "#eef1f4", fg: "#4e5968" };
  const falling = s.trend !== null && s.trend < 0;
  return (
    <button className={`card student-card ${s.care ? "care" : ""}`} onClick={onOpen}>
      <span className="student-card-top">
        <span className="student-name-line">
          <b>{s.name}</b>
          <span className="school-chip" style={{ background: chip.bg, color: chip.fg }}>{s.school || "학교 미입력"}</span>
        </span>
        <span className="student-predicted">
          <small>예상 내신</small>
          <b>{s.predicted === null ? "—" : `${s.predicted}점`}</b>
        </span>
      </span>
      <span className="chips">
        {s.weak.length > 0
          ? s.weak.map((w) => <span className="chip chip-weak" key={w}>{w}</span>)
          : <span className="empty-note">오답 기록 없음</span>}
      </span>
      <span className="trend-head">
        <span>내신 정답률 추이{s.spark.length > 0 ? ` · 최근 ${s.spark.length}회` : ""}</span>
        <b className={falling ? "down" : ""}>{s.accuracy === null ? "—" : `평균 ${s.accuracy}%`}</b>
      </span>
      <TrendChart data={s.spark} danger={s.care || falling} />
      {s.engramProgress && (
        <span className="meta" style={{ display: "block", marginTop: 8 }}>
          ENGRAM 진도 {s.engramProgress.completed}/{s.engramProgress.total} DAY 완료{s.engramAccuracy !== null ? ` · ENGRAM 정답률 ${s.engramAccuracy}%` : ""}
        </span>
      )}
    </button>
  );
}

function formatRelative(iso: string) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = Date.now() - t;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "방금 전";
  if (min < 60) return `${min}분 전`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}시간 전`;
  const day = Math.floor(hour / 24);
  if (day < 7) return `${day}일 전`;
  return formatSubmittedAt(iso);
}

function LineChart({ data }: { data: number[] }) {
  if (data.length === 0) return <p className="empty-note">아직 기록이 없어요. 회차를 제출하면 추이가 그려집니다.</p>;
  const w = 560;
  const h = 220;
  const pad = 34;
  const points = data.map((v, i) => [
    data.length === 1 ? w / 2 : pad + (i / (data.length - 1)) * (w - pad * 2),
    h - 28 - (v / 100) * (h - 56),
  ]);
  const line = points.map((p) => p.join(",")).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="회차별 정답률 추이">
      {[0, 25, 50, 75, 100].map((v) => {
        const y = h - 28 - (v / 100) * (h - 56);
        return (
          <g key={v}>
            <line x1={pad} x2={w - pad} y1={y} y2={y} stroke="#eeeef4" />
            <text x={4} y={y + 4} fontSize="11" fill="#9a9ab0">{v}%</text>
          </g>
        );
      })}
      {data.length > 1 && (
        <>
          <polygon points={`${line} ${w - pad},${h - 28} ${pad},${h - 28}`} fill="#333d4d" opacity="0.1" />
          <polyline points={line} fill="none" stroke="#333d4d" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {points.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="4.5" fill="#fff" stroke="#333d4d" strokeWidth="2.5" />
          <text x={x} y={h - 8} fontSize="11" fill="#9a9ab0" textAnchor="middle">{i + 1}회</text>
        </g>
      ))}
    </svg>
  );
}

type ScorePointView = Omit<ScoreHistoryPoint, "classAverageRate"> & { classAverageRate?: number | null };

function formatChartDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}

/** 학생 상세용 점수 추이. 선생님 화면에서만 반 평균 점선을 함께 그린다. */
function ScoreTrendPanel({
  studentName,
  history,
  showClassAverage,
}: {
  studentName: string;
  history: { assessment: ScorePointView[]; training: ScorePointView[] };
  showClassAverage: boolean;
}) {
  const [kind, setKind] = useState<"assessment" | "training">("assessment");
  const points = history[kind].slice(-12);
  const average = points.length
    ? Math.round((points.reduce((a, point) => a + point.rate, 0) / points.length) * 10) / 10
    : null;
  const recent = points.slice(-3);
  const recentDelta = recent.length >= 2 ? Math.round((recent[recent.length - 1].rate - recent[0].rate) * 10) / 10 : null;
  const w = 620;
  const h = 250;
  const padL = 38;
  const padR = 18;
  const padT = 28;
  const padB = 34;
  const x = (i: number) => (points.length === 1 ? (padL + w - padR) / 2 : padL + (i / (points.length - 1)) * (w - padL - padR));
  const y = (v: number) => padT + (1 - Math.min(100, Math.max(0, v)) / 100) * (h - padT - padB);
  const line = points.map((point, i) => `${x(i)},${y(point.rate)}`).join(" ");
  const averagePoints = points
    .map((point, i) => (point.classAverageRate === null || point.classAverageRate === undefined ? null : `${x(i)},${y(point.classAverageRate)}`))
    .filter(Boolean)
    .join(" ");
  const hasClassAverage = showClassAverage && averagePoints.split(" ").filter(Boolean).length >= 2;
  return (
    <div className="score-trend">
      <div className="score-trend-head">
        <div>
          <h2>회차 평가 점수</h2>
          <p className="meta">
            {points.length === 0
              ? "아직 기록이 없어요."
              : `${points.length}회 응시 · 평균 ${average}점${recentDelta !== null ? ` · 최근 ${recent.length}회 ${recentDelta > 0 ? "▲ 상승" : recentDelta < 0 ? "▼ 하락" : "— 유지"} (${recentDelta > 0 ? "+" : ""}${recentDelta}%p)` : ""}`}
          </p>
        </div>
        <select
          className="select score-trend-select"
          value={kind}
          onChange={(e) => setKind(e.target.value as "assessment" | "training")}
          aria-label="점수 추이 종류"
        >
          <option value="assessment">내신 · 점수 /100</option>
          <option value="training">ENGRAM · 정답률 /100</option>
        </select>
      </div>
      {points.length === 0 ? (
        <p className="empty-note">{kind === "assessment" ? "내신 회차를 제출하면 점수 추이가 그려져요." : "ENGRAM DAY를 제출하면 정답률 추이가 그려져요."}</p>
      ) : (
        <>
          <div className="score-trend-legend">
            <span><i className="legend-line own" />{studentName}</span>
            {hasClassAverage && <span><i className="legend-line average" />반 평균</span>}
          </div>
          <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={`${studentName} ${kind === "assessment" ? "내신" : "ENGRAM"} 점수 추이 ${points.map((point) => `${Math.round(point.rate)}점`).join(", ")}`}>
            {[0, 25, 50, 75, 100].map((v) => (
              <g key={v}>
                <line x1={padL} x2={w - padR} y1={y(v)} y2={y(v)} stroke="#e8ebef" strokeDasharray={v === 0 ? "" : "3 5"} />
                <text x={padL - 8} y={y(v) + 4} fontSize="11" fill="#6b7684" textAnchor="end">{v}</text>
              </g>
            ))}
            {hasClassAverage && <polyline points={averagePoints} fill="none" stroke="#b0b8c1" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" strokeLinejoin="round" />}
            {points.length > 1 && <polyline points={line} fill="none" stroke="#0f4c5c" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
            {points.map((point, i) => (
              <g key={`${point.title}-${point.takenAt}-${i}`}>
                <title>{`${point.title} · ${point.score}/${point.maxScore}점 · 정답률 ${point.rate}%`}</title>
                <circle cx={x(i)} cy={y(point.rate)} r="5" fill="#0f4c5c" stroke="#fff" strokeWidth="2" />
                <text x={x(i)} y={Math.max(14, y(point.rate) - 12)} fontSize="13" fontWeight="700" fill="#0f4c5c" textAnchor="middle">
                  {Math.round(point.rate)}
                </text>
                <text x={x(i)} y={h - 10} fontSize="11" fill="#6b7684" textAnchor="middle">
                  {formatChartDate(point.takenAt) || `${i + 1}회`}
                </text>
              </g>
            ))}
          </svg>
        </>
      )}
    </div>
  );
}

function barColor(value: number) {
  if (value >= 75) return "#10b981";
  if (value >= 60) return "#f59e0b";
  return "#f43f5e";
}

function formatSubmittedAt(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 마감 일시 표시. 임박(24시간 이내) 여부도 함께 반환한다. */
function deadlineInfo(iso: string | null | undefined): { label: string; urgent: boolean; overdue: boolean } | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const now = Date.now();
  const time = new Date(t).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayMs = 24 * 3600 * 1000;
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(new Date(t)) - startOfDay(new Date(now))) / dayMs);
  const dateLabel = new Date(t).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", weekday: "short" });
  if (t < now) return { label: `마감 지남 (${dateLabel} ${time})`, urgent: false, overdue: true };
  const when = dayDiff === 0 ? `오늘 ${time}` : dayDiff === 1 ? `내일 ${time}` : `${dateLabel} ${time} (D-${dayDiff})`;
  return { label: `${when} 마감`, urgent: t - now <= dayMs, overdue: false };
}

/** 숙제 마감 표시: 마감일 = 다음 수업일 기준 */
function homeworkDeadline(iso: string | null | undefined): string {
  const d = deadlineInfo(iso);
  if (!d) return "마감일 미정 (다음 수업까지)";
  return d.overdue ? d.label.replace("마감 지남", "다음 수업일이 지났어요") : `다음 수업까지 · ${d.label.replace(/ 마감$/, "")}`;
}

/** 다음 해당 요일(오늘 제외)의 datetime-local 값. 기존 입력의 시간은 유지, 없으면 18:00. */
function nextWeekdayInput(weekday: number, current: string): string {
  const now = new Date();
  const diff = ((weekday - now.getDay() + 7) % 7) || 7;
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  const time = current.includes("T") ? current.split("T")[1].slice(0, 5) : "18:00";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${time}`;
}

/** ISO 일시를 datetime-local 입력값(로컬 시간)으로 변환 */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Home() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState<Mode>("entry");
  const [view, setView] = useState<View>("dashboard");
  const [school, setSchool] = useState<(typeof schools)[number]>("전체");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [sessionRetrying, setSessionRetrying] = useState(false);
  const [dashboardRetrying, setDashboardRetrying] = useState(false);

  const live = session?.mode === "live";
  const teacherReady = Boolean(session && (!live || session.teacherAuthed));

  // 새로고침해도 보던 역할/화면 유지 (세션이 살아 있을 때만 복원)
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!session || restored) return;
    setRestored(true);
    try {
      const savedMode = window.localStorage.getItem("ui-mode") as Mode | null;
      const savedView = window.localStorage.getItem("teacher-view") as View | null;
      if (savedView) setView(savedView);
      if (!savedMode || savedMode === "entry") return;
      if (session.mode === "sample") { setMode(savedMode); return; }
      if (savedMode === "teacher" && session.teacherAuthed) setMode("teacher");
      else if (savedMode === "student" && session.student) setMode("student");
      else if (savedMode === "parent" && session.parent) setMode("parent");
    } catch { /* 저장소 접근 불가 시 무시 */ }
  }, [session, restored]);

  useEffect(() => {
    if (!restored) return;
    try {
      window.localStorage.setItem("ui-mode", mode);
      window.localStorage.setItem("teacher-view", view);
    } catch { /* 무시 */ }
  }, [mode, view, restored]);

  const loadSession = useCallback(async () => {
    const body = await fetchJson("/api/session");
    setSession(body as unknown as SessionInfo);
    return body as unknown as SessionInfo;
  }, []);

  const loadDashboard = useCallback(async () => {
    const body = await fetchJson("/api/teacher/dashboard");
    const next = body.data as DashboardData;
    setData(next);
    setLoadError("");
    setSelectedId((prev) => prev ?? next.students[0]?.id ?? null);
  }, []);

  useEffect(() => {
    loadSession().catch((err) => setLoadError(err instanceof Error ? err.message : "세션을 불러오지 못했습니다."));
  }, [loadSession]);

  useEffect(() => {
    const onAuthExpired = () => {
      loadSession()
        .then((info) => {
          setLoadError("");
          setNotice("");
          if (info.mode === "live" && !info.teacherAuthed) setData(null);
        })
        .catch(() => undefined);
    };
    window.addEventListener("teacher-auth-expired", onAuthExpired);
    return () => window.removeEventListener("teacher-auth-expired", onAuthExpired);
  }, [loadSession]);

  // 화면을 옮기면 이전 화면의 에러/안내 배너는 남기지 않는다
  useEffect(() => {
    setNotice("");
    setLoadError("");
  }, [view]);

  useEffect(() => {
    // 선생님 화면에 들어갈 때만 전체 데이터를 불러온다 (학부모/학생 화면에 섞이지 않게)
    if (mode === "teacher" && teacherReady && !data) {
      loadDashboard().catch((err) => setLoadError(err instanceof Error ? err.message : "데이터를 불러오지 못했습니다."));
    }
  }, [mode, teacherReady, data, loadDashboard]);

  useEffect(() => {
    if (mode !== "teacher" || !teacherReady || !data) return;
    const timer = setInterval(() => {
      loadDashboard().catch(() => undefined);
    }, 60000);
    return () => clearInterval(timer);
  }, [mode, teacherReady, Boolean(data), loadDashboard]);

  const refresh = useCallback(async () => {
    setNotice("");
    await loadDashboard();
  }, [loadDashboard]);

  const students = data?.students ?? [];
  const filtered = useMemo(
    () => (school === "전체" ? students : students.filter((s) => s.school === school)),
    [school, students],
  );
  const selected: StudentSummary | undefined =
    students.find((s) => s.id === selectedId) ?? students[0];
  const withAccuracy = filtered.filter((s) => s.accuracy !== null);
  const avgAccuracy = withAccuracy.length
    ? Math.round(withAccuracy.reduce((a, s) => a + (s.accuracy ?? 0), 0) / withAccuracy.length)
    : null;
  const withPredicted = filtered.filter((s) => s.predicted !== null);
  const avgPredicted = withPredicted.length
    ? (withPredicted.reduce((a, s) => a + (s.predicted ?? 0), 0) / withPredicted.length).toFixed(1)
    : null;
  const wrongTotal = filtered.reduce((a, s) => a + s.wrongTotal, 0);
  const openExams = (data?.exams ?? []).filter((e) => e.isOpen);
  const engramExams = openExams
    .filter((e) => engramUnitFromTitle(e.title) !== null)
    .sort((a, b) => compareEngramTitles(a.title, b.title));
  const regularOpenExams = openExams
    .filter((e) => engramUnitFromTitle(e.title) === null)
    .sort((a, b) => {
      const ta = a.deadlineAt ? new Date(a.deadlineAt).getTime() : Number.POSITIVE_INFINITY;
      const tb = b.deadlineAt ? new Date(b.deadlineAt).getTime() : Number.POSITIVE_INFINITY;
      return ta - tb || a.title.localeCompare(b.title, "ko");
    });
  const engramSummary = engramExams.length ? summarizeEngramStudents(students) : null;
  const careStudents = students.filter((s) => s.care);
  const recentSubmissions = (data?.submissions ?? []).slice(0, 8);
  // ENGRAM은 순차 진도로 관리하므로 일반 회차 미제출 건수에 섞지 않는다.
  const missingTotal = regularOpenExams.reduce(
    (a, e) => a + Math.max(0, e.totalStudents - e.submittedCount),
    0,
  );
  const todayCheckStudents = Array.from(
    new Map(
      [
        ...careStudents,
        ...regularOpenExams.flatMap((exam) =>
          exam.missingStudents
            .map((missing) => students.find((student) => student.id === missing.id))
            .filter((student): student is StudentSummary => Boolean(student)),
        ),
      ].map((student) => [student.id, student]),
    ).values(),
  );
  const dashStudents = [...students].sort((a, b) => (a.predicted ?? 999) - (b.predicted ?? 999));
  // 성적 통계 (전체 학생 기준, 기록 있는 학생만 평균에 포함)
  const schoolNames = Array.from(
    new Set([
      ...schools.filter((x) => x !== "전체"),
      ...students.map((s) => s.school || "학교 미입력"),
    ]),
  ).filter((name) => students.some((s) => (s.school || "학교 미입력") === name));
  const schoolStats = schoolNames.map((name) => {
    const group = students.filter((s) => (s.school || "학교 미입력") === name);
    const acc = group.filter((s) => s.accuracy !== null);
    const pred = group.filter((s) => s.predicted !== null);
    return {
      name,
      count: group.length,
      recordCount: acc.length,
      avgAccuracy: acc.length
        ? Math.round(acc.reduce((a, s) => a + (s.accuracy ?? 0), 0) / acc.length)
        : null,
      avgPredicted: pred.length
        ? (pred.reduce((a, s) => a + (s.predicted ?? 0), 0) / pred.length).toFixed(1)
        : null,
    };
  });
  const typeMap = new Map<string, number[]>();
  for (const st of students) {
    for (const t of st.types) {
      typeMap.set(t.label, [...(typeMap.get(t.label) ?? []), t.value]);
    }
  }
  const typeStats = Array.from(typeMap.entries())
    .map(([label, values]) => ({
      label,
      value: Math.round(values.reduce((a, v) => a + v, 0) / values.length),
      count: values.length,
    }))
    .sort((a, b) => a.value - b.value);
  const recordedStudents = students.filter((s) => s.accuracy !== null);
  const distribution = [
    { label: "90% 이상", color: "#047857", count: recordedStudents.filter((s) => (s.accuracy ?? 0) >= 90).length },
    { label: "80~89%", color: "#10b981", count: recordedStudents.filter((s) => (s.accuracy ?? 0) >= 80 && (s.accuracy ?? 0) < 90).length },
    { label: "70~79%", color: "#f59e0b", count: recordedStudents.filter((s) => (s.accuracy ?? 0) >= 70 && (s.accuracy ?? 0) < 80).length },
    { label: "60~69%", color: "#f97316", count: recordedStudents.filter((s) => (s.accuracy ?? 0) >= 60 && (s.accuracy ?? 0) < 70).length },
    { label: "60% 미만", color: "#e11d48", count: recordedStudents.filter((s) => (s.accuracy ?? 0) < 60).length },
  ];
  const noRecordCount = students.length - recordedStudents.length;
  // KPI 보조 문구용 실제 데이터 (회차별 평균 정답률)
  const maxRounds = Math.max(0, ...filtered.map((st) => st.rounds.length));
  const roundAverages = Array.from({ length: maxRounds }, (_, i) => {
    const vals = filtered.map((st) => st.rounds[i]).filter((v) => typeof v === "number");
    return vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) / vals.length) : 0;
  }).filter((v) => v > 0);
  const pendingCount = live ? data?.banner.pending ?? 0 : (data?.submissions ?? []).filter((sub) => sub.needsReview).length;
  const recentCount = live
    ? data?.banner.recent ?? 0
    : (data?.submissions ?? []).filter((sub) => Date.now() - new Date(sub.submittedAt).getTime() < 7 * 24 * 3600 * 1000).length;

  if (!session) {
    return (
      <div className="student-shell">
        <div className="phone">
          <div className="login-hero">
            <div className="logo-mark"><Icon name="cap" size={26} /></div>
            <h1>ENGRAM</h1>
            {loadError ? (
              <>
                <p role="alert">{loadError}</p>
                <button
                  className="full-btn"
                  type="button"
                  disabled={sessionRetrying}
                  onClick={async () => {
                    setSessionRetrying(true);
                    try {
                      await loadSession();
                      setLoadError("");
                    } catch (err) {
                      setLoadError(err instanceof Error ? err.message : "세션을 불러오지 못했습니다.");
                    } finally {
                      setSessionRetrying(false);
                    }
                  }}
                >
                  {sessionRetrying ? "다시 불러오는 중…" : "다시 시도"}
                </button>
              </>
            ) : (
              <p role="status" aria-live="polite">불러오는 중이에요…</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (mode === "entry") {
    return (
      <RoleSelect
        live={live}
        teacherAuthed={session.teacherAuthed}
        student={session.student}
        parent={session.parent}
        onPick={setMode}
      />
    );
  }

  if (mode === "student") {
    return (
      <StudentMode
        live={live}
        initialStudent={session.student}
        onBack={() => setMode("entry")}
        onSessionChange={loadSession}
      />
    );
  }

  if (mode === "parent") {
    return (
      <ParentMode
        live={live}
        initialParent={session.parent}
        onBack={() => setMode("entry")}
        onSessionChange={loadSession}
      />
    );
  }

  if (live && !session.teacherAuthed) {
    return (
      <TeacherLogin
        onDone={async () => {
          setLoadError("");
          setNotice("");
          await loadSession();
        }}
        onBack={() => setMode("entry")}
      />
    );
  }

  const copyReport = async () => {
    if (!selected) return;
    try {
      const body = await fetchJson(`/api/teacher/report?studentId=${selected.id}`);
      await navigator.clipboard.writeText(String(body.text ?? ""));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "리포트를 만들지 못했습니다.");
    }
  };

  return (
    <div className="shell">
      <header className="topbar">
        <button className="logo" onClick={() => setView("dashboard")} aria-label="대시보드로">
          <span className="logo-mark"><Icon name="book" size={22} /></span> ENGRAM
        </button>
        <nav className="topnav" aria-label="선생님 메뉴">
          {nav.map((item) => (
            <button
              key={item.key}
              className={`nav-item ${view === item.key || (item.key === "stats" && view === "prediction") || (item.key === "overview" && view === "detail") ? "active" : ""}`}
              onClick={() => setView(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          <span className="topbar-date">
            {new Date().toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" })}
          </span>
          <button className="icon-btn" aria-label="새로고침" onClick={() => refresh().catch((e) => setNotice(String(e.message ?? e)))}><Icon name="refresh" size={17} /></button>
          <button className="icon-btn" aria-label="채점 확인 대기 보기" onClick={() => setView("exams")}><Icon name="bell" size={18} /></button>
          <button className="new-exam-btn" onClick={() => setView("exams")}>새 회차</button>
        </div>
      </header>

      <main className="main">
        {!live && (
          <div className="sample-banner">
            샘플 모드예요. 아래 수치는 화면 확인용 예시이며, 실제 데이터 연결이 완료되면 실제 학생 데이터로 바뀝니다.
          </div>
        )}
        {notice && <div className="notice" role="status" aria-live="polite">{notice}</div>}
        {loadError && data && <div className="notice error" role="alert">{loadError}</div>}
        {!data ? (
          loadError ? (
            <section className="card state-card" role="alert">
              <h1 className="page-title">데이터를 불러오지 못했어요</h1>
              <p className="meta">{loadError}</p>
              <button
                className="primary-btn"
                type="button"
                disabled={dashboardRetrying}
                onClick={async () => {
                  setDashboardRetrying(true);
                  try {
                    await refresh();
                  } catch (err) {
                    setLoadError(err instanceof Error ? err.message : "데이터를 불러오지 못했습니다.");
                  } finally {
                    setDashboardRetrying(false);
                  }
                }}
              >
                {dashboardRetrying ? "다시 불러오는 중…" : "다시 시도"}
              </button>
            </section>
          ) : (
            <p className="empty-note" role="status" aria-live="polite">데이터를 불러오는 중이에요…</p>
          )
        ) : (
          <>
            {view === "dashboard" && (
              <>
              <div className="page-head">
                <div>
                  <h1 className="page-title">대시보드</h1>
                  <p className="page-subtitle">오늘 확인할 제출과 학생 현황이에요.</p>
                </div>
              </div>
              <div className="dash-layout">
                <div className="dash-main">
                  <div className="dash-top-row">
                    <section className="card todo-card">
                      <div className="card-head">
                        <h2>오늘 할 일</h2>
                        <span className="live-pill">1분마다 자동 갱신</span>
                      </div>
                      <button className="todo-row" onClick={() => setView("exams")}>
                        <span className={`todo-check ${pendingCount === 0 ? "done" : ""}`} aria-hidden="true" />
                        <span className="todo-label">서술형 채점 확인<small className="todo-desc">{pendingCount > 0 ? "서답형 확인이 필요해요" : "처리할 항목이 없어요"}</small></span>
                        <b>{pendingCount}건</b>
                      </button>
                      <button
                        className="todo-row"
                        onClick={() => {
                          if (careStudents[0]) { setSelectedId(careStudents[0].id); setView("detail"); }
                          else setView("overview");
                        }}
                      >
                        <span className={`todo-check ${careStudents.length === 0 ? "done" : ""}`} aria-hidden="true" />
                        <span className="todo-label">약점 클리닉 배정<small className="todo-desc">{careStudents.length > 0 ? `${careStudents[0].name} 학생부터 확인` : "집중 관리 대상이 없어요"}</small></span>
                        <b>{careStudents.length}명</b>
                      </button>
                      <button className="todo-row" onClick={() => setView("exams")}>
                        <span className={`todo-check ${missingTotal === 0 ? "done" : ""}`} aria-hidden="true" />
                        <span className="todo-label">미제출 확인<small className="todo-desc">{missingTotal > 0 ? "아직 제출하지 않은 회차가 있어요" : "미제출이 없어요"}</small></span>
                        <b>{missingTotal}건</b>
                      </button>
                    </section>
                  </div>

                  <section className="card chart-card dash-section">
                    <h2>제출 현황</h2>
                    {engramSummary && (
                      <div className="engram-summary">
                        <div className="engram-summary-head">
                          <div>
                            <b>ENGRAM 진도</b>
                            <small>
                              전체 {engramSummary.completedSlots}/{engramSummary.totalSlots} DAY 완료 · 학생 {engramSummary.totalStudents}명
                            </small>
                          </div>
                          <strong>{engramSummary.percent}%</strong>
                        </div>
                        <span className="bar-track engram-summary-bar">
                          <span
                            className="bar-fill"
                            style={{ display: "block", width: `${engramSummary.percent}%`, background: "#333d4d" }}
                          />
                        </span>
                        <div className="engram-groups">
                          {engramSummary.groups.map((group) => (
                            <div className="engram-group" key={group.label}>
                              <span>
                                <b>{group.shortLabel}</b>
                                <small>
                                  {group.completed >= (group.students[0]?.engramProgress?.total ?? 0)
                                    ? "완료"
                                    : "진행 중"}{" "}
                                  {group.students.length}명
                                </small>
                              </span>
                              <span className="engram-student-links">
                                {group.students.map((student) => (
                                  <button
                                    key={student.id}
                                    onClick={() => { setSelectedId(student.id); setView("detail"); }}
                                  >
                                    {student.name}
                                  </button>
                                ))}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="engram-insights">
                          <div>
                            <small>오늘 확인할 학생</small>
                            <b>{todayCheckStudents.length ? todayCheckStudents.map((student) => student.name).join(", ") : "없음"}</b>
                          </div>
                          <div>
                            <small>미제출 학생</small>
                            <b>
                              {engramSummary.stalled.length
                                ? engramSummary.stalled.map((student) => student.name).join(", ")
                                : engramSummary.notStarted.length
                                  ? `시작 전 ${engramSummary.notStarted.length}명`
                                  : "없음"}
                            </b>
                          </div>
                          <div>
                            <small>진도 빠른 학생</small>
                            <b>
                              {engramSummary.fastest.length
                                ? `${engramSummary.fastest.map((student) => student.name).join(", ")} · ${engramSummary.fastestCompleted} DAY 완료`
                                : "아직 없음"}
                            </b>
                          </div>
                        </div>
                      </div>
                    )}
                    {regularOpenExams.length === 0 ? (
                      !engramSummary && (
                        <p className="empty-note">열린 회차가 없어요. 새 회차 버튼으로 회차를 등록하세요.</p>
                      )
                    ) : (
                      regularOpenExams.map((exam) => {
                        const pct = exam.totalStudents > 0
                          ? Math.min(100, Math.round((exam.submittedCount / exam.totalStudents) * 100))
                          : 0;
                        const dl = deadlineInfo(exam.deadlineAt);
                        return (
                          <button key={exam.id} className="exam-progress-row" onClick={() => setView("exams")}>
                            <span className="exam-progress-title">
                              {exam.title}
                              {dl && (
                                <small style={{ display: "block", color: dl.overdue ? "#be123c" : dl.urgent ? "#b45309" : "var(--muted)", fontWeight: dl.urgent || dl.overdue ? 700 : 400 }}>
                                  {dl.label}
                                </small>
                              )}
                              {exam.sections.filter((section) => section.isOpen).map((section) => (
                                <small key={section.id} style={{ display: "block", color: "var(--muted)" }}>
                                  {section.name} 제출 {section.submittedCount}/{section.totalStudents}명
                                  {section.avgRate !== null ? ` · 평균 정답률 ${section.avgRate}%` : ""}
                                  {section.missingStudents.length > 0
                                    ? ` · 미제출 ${section.missingStudents.length}명`
                                    : ""}
                                </small>
                              ))}
                              {exam.sections.length === 0 && exam.missingStudents.length > 0 && (
                                <small style={{ display: "block", color: "var(--muted)" }}>
                                  미제출 {exam.missingStudents.length}명 · {exam.missingStudents.map((m) => m.name).join(", ")}
                                </small>
                              )}
                            </span>
                            <span className="bar-track exam-progress-bar">
                              <span className="bar-fill" style={{ display: "block", width: `${pct}%`, background: dl?.overdue ? "#e11d48" : dl?.urgent ? "#f59e0b" : "#333d4d" }} />
                            </span>
                            <span className="exam-progress-count">{exam.submittedCount} / {exam.totalStudents}명 ({pct}%)</span>
                          </button>
                        );
                      })
                    )}
                  </section>

                  <div className="dash-section-head">
                    <h2>학생 현황</h2>
                    <span className="school-legend">
                      {Object.entries(schoolDot).map(([name, color]) => (
                        <span key={name}><span className="dot" style={{ background: color }} />{name}</span>
                      ))}
                    </span>
                  </div>
                  {dashStudents.length === 0 ? (
                    <p className="empty-note">등록된 학생이 없어요. 학생 관리에서 추가하세요.</p>
                  ) : (
                    <section className="student-grid dash-students">
                      {dashStudents.map((s) => (
                        <StudentCard key={s.id} s={s} onOpen={() => { setSelectedId(s.id); setView("detail"); }} />
                      ))}
                    </section>
                  )}
                </div>

                <aside className="card recent-card" id="recent-submissions">
                  <div className="card-head">
                    <h2>최근 제출 목록</h2>
                    <span className="recent-count">최근 7일 {recentCount}건</span>
                  </div>
                  {recentSubmissions.length === 0 ? (
                    <p className="empty-note">아직 제출 기록이 없어요. 학생이 답안을 제출하면 여기에 떠요.</p>
                  ) : (
                    recentSubmissions.map((sub) => {
                      const stu = students.find((x) => x.id === sub.studentId);
                      const chip = schoolChip[stu?.school ?? ""] ?? { bg: "#eef1f4", fg: "#4e5968" };
                      return (
                        <button key={sub.id} className="recent-row" onClick={() => setView("exams")}>
                          <span className="recent-main">
                            <span className="recent-name-line">
                              <b>{sub.studentName}</b>
                              {stu?.school && (
                                <span className="school-chip" style={{ background: chip.bg, color: chip.fg }}>
                                  <span className="dot" style={{ background: schoolDot[stu.school] ?? "#9aa4b2" }} />{stu.school}
                                </span>
                              )}
                            </span>
                            <small>{sub.examTitle} · {formatRelative(sub.submittedAt)}</small>
                          </span>
                          <span className={`tag ${sub.needsReview ? "red" : "gray"}`}>{sub.needsReview ? "채점 대기" : "완료"}</span>
                        </button>
                      );
                    })
                  )}
                  <button className="recent-all" onClick={() => setView("exams")}>전체 보기</button>
                </aside>
              </div>
              </>
            )}


            {view === "overview" && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">학습 현황</h1>
                    <p className="page-subtitle">영어 내신 시험 관리 현황</p>
                    <p className="page-subtitle">사용 교재 ENGRAM · 예비 고2 · 1등급 목표 · 네 유형 × 60문항 = 240문항 (UNIT 01 함축 · UNIT 02 순서 · UNIT 03 삽입 · UNIT 04 빈칸)</p>
                  </div>
                  <div className="head-actions">
                    <div className="pills">
                      {schools.map((s) => (
                        <button key={s} className={`pill ${school === s ? "active" : ""}`} onClick={() => setSchool(s)}>
                          {s}
                        </button>
                      ))}
                    </div>
                    <button className="icon-btn" aria-label="새로고침" onClick={() => refresh().catch((e) => setNotice(String(e.message ?? e)))}><Icon name="refresh" size={18} /></button>
                    <button className={`icon-btn ${pendingCount > 0 ? "has-dot" : ""}`} aria-label="채점 확인 대기 보기" onClick={() => setView("exams")}><Icon name="bell" size={19} /></button>
                    <button className="icon-btn" aria-label="설정" onClick={() => setView("settings")}><Icon name="gear" size={19} /></button>
                    <span className="avatar head-avatar">권</span>
                  </div>
                </div>


                <section className="kpi-row">
                  <div className="card kpi">
                    <small>전체 학생</small>
                    <b>{filtered.length}명</b>
                    <div className="sub">{school === "전체" ? schoolNames.map((name) => `${name} ${students.filter((st) => (st.school || "학교 미입력") === name).length}명`).join(" · ") || "현재 관리 중" : `${school} 현재 관리 중`}</div>
                  </div>
                  <div className="card kpi">
                    <small>내신 평균 정답률</small>
                    <b>{avgAccuracy === null ? "—" : `${avgAccuracy}%`}</b>
                    <div className="sub">{avgAccuracy === null ? "아직 기록 없음" : <>기록 있는 학생 {withAccuracy.length}명 평균{roundAverages.length ? ` · 최근 회차 평균 ${roundAverages[roundAverages.length - 1]}%` : ""}</>}</div>
                  </div>
                  <div className="card kpi">
                    <small>누적 오답</small>
                    <b>{wrongTotal}개</b>
                    <div className="sub">{filtered.length ? `학생당 평균 ${Math.round(wrongTotal / filtered.length)}개 · 가장 많은 학생 ${Math.max(...filtered.map((st) => st.wrongTotal))}개` : "전체 누적"}</div>
                  </div>
                  <div className="card kpi">
                    <small>예상 내신</small>
                    <b>{avgPredicted === null ? "—" : `${avgPredicted}점`}</b>
                    <div className="sub">{avgPredicted === null ? "아직 기록 없음" : `평균 예상 환산점수 · 학생별 ${Math.min(...withPredicted.map((st) => st.predicted ?? 0))}~${Math.max(...withPredicted.map((st) => st.predicted ?? 0))}점`}</div>
                  </div>
                </section>

                {filtered.length === 0 ? (
                  <p className="empty-note">등록된 학생이 없어요. 학생 관리에서 추가하세요.</p>
                ) : (
                  <section className="student-grid">
                    {[...filtered]
                      .sort((a, b) => (a.predicted ?? 999) - (b.predicted ?? 999))
                      .map((s) => (
                        <StudentCard key={s.id} s={s} onOpen={() => { setSelectedId(s.id); setView("detail"); }} />
                      ))}
                  </section>
                )}
              </>
            )}

            {view === "prediction" && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">내신 점수 예측</h1>
                    <p className="page-subtitle">학교 내신 기록만으로 계산해요. ENGRAM·모의·공통훈련은 제외됩니다.</p>
                  </div>
                </div>
                <div className="head-row">
                  <div className="pills">
                    {schools.map((s) => (
                      <button key={s} className={`pill ${school === s ? "active" : ""}`} onClick={() => setSchool(s)}>{s}</button>
                    ))}
                  </div>
                  <div className="refresh"><button aria-label="새로고침" onClick={() => refresh().catch(() => undefined)}>⟳</button>{live ? "실제 데이터" : "샘플 데이터"}</div>
                </div>
                {Array.from(new Set(students.map((s) => s.school || "학교 미입력")))
                  .filter((sc) => school === "전체" || school === sc)
                  .map((sc) => {
                    const group = students.filter((s) => (s.school || "학교 미입력") === sc);
                    if (group.length === 0) return null;
                    return (
                      <section className="school-group" key={sc}>
                        <h2><span className="dot" style={{ background: schoolDot[sc] ?? "#9a9ab0" }} />{sc} <span>{group.length}명</span></h2>
                        <div className="pred-grid">
                          {group.map((s) => (
                            <article className="card pred-card" key={s.id}>
                              <div className="pred-head">
                                <div className="who">
                                  <span className="avatar" style={{ background: schoolDot[s.school] ?? "#64748b" }}>{initials(s.name)}</span>
                                  <span><b>{s.name}</b><small>{s.grade || "학년 미입력"}</small></span>
                                </div>
                                <div className="pred-score">
                                  {s.predicted === null || !s.range ? (
                                    <span>{s.assessmentCount > 0 ? "기록 부족 (2건부터 표시)" : "기록 없음"}</span>
                                  ) : (
                                    <>
                                      <b style={{ color: s.predicted >= 80 ? "var(--green)" : s.predicted >= 70 ? "var(--amber)" : "var(--red)" }}>
                                        {s.predicted}<small>/100</small>
                                      </b>
                                      <span>예상 범위 {s.range[0]}~{s.range[1]}점 · 내신 기록 {s.assessmentCount}건 기준</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              {s.types.length === 0 ? (
                                <p className="empty-note">내신 유형별 기록이 아직 없어요.</p>
                              ) : (
                                s.types.map((t) => (
                                  <div className="bar-row" key={t.label}>
                                    <span>{t.label}</span>
                                    <span className="bar-track with-target"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
                                    <b>{t.value}%</b>
                                  </div>
                                ))
                              )}
                              {s.simulation && (
                                <div className="boost">🎯 {s.simulation.qtype} 보강 시 +{s.simulation.gain}점 상승 여지</div>
                              )}
                            </article>
                          ))}
                        </div>
                      </section>
                    );
                  })}
              </>
            )}

            {view === "stats" && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">성적 통계</h1>
                    <p className="page-subtitle">학교별·유형별 평균과 정답률 분포예요.</p>
                  </div>
                </div>
                <div className="head-row">
                  <span className="dash-sub">기록 있는 학생만 평균에 들어가요.</span>
                  <button className="ghost-btn" onClick={() => setView("prediction")}>내신 점수 예측 보기 →</button>
                  <div className="refresh">
                    <button aria-label="새로고침" onClick={() => refresh().catch((e) => setNotice(String(e.message ?? e)))}>⟳</button>
                    {live ? "실제 데이터" : "샘플 데이터"}
                  </div>
                </div>

                {students.length === 0 ? (
                  <p className="empty-note">등록된 학생이 없어요. 학생 관리에서 추가하세요.</p>
                ) : (
                  <>
                    <section className="card chart-card dash-recent">
                      <h2>학교별 평균</h2>
                      {schoolStats.map((g) => (
                        <div className="stat-school" key={g.name}>
                          <div className="stat-school-head">
                            <b><span className="dot" style={{ background: schoolDot[g.name] ?? "#9a9ab0" }} />{g.name}</b>
                            <span>
                              학생 {g.count}명 · 기록 {g.recordCount}명 · 평균 정답률{" "}
                              <b>{g.avgAccuracy === null ? "—" : `${g.avgAccuracy}%`}</b> · 평균 예상점수{" "}
                              <b>{g.avgPredicted === null ? "—" : `${g.avgPredicted}점`}</b>
                            </span>
                          </div>
                          {g.avgAccuracy === null ? (
                            <p className="empty-note">아직 기록이 없어요.</p>
                          ) : (
                            <span className="bar-track stat-bar">
                              <span className="bar-fill" style={{ display: "block", width: `${g.avgAccuracy}%`, background: barColor(g.avgAccuracy) }} />
                            </span>
                          )}
                        </div>
                      ))}
                    </section>

                    <div className="dash-grid">
                      <section className="card chart-card">
                        <h2>전체 유형별 정답률 (약한 순)</h2>
                        {typeStats.length === 0 ? (
                          <p className="empty-note">유형별 기록이 아직 없어요. 회차 제출이 쌓이면 유형별 평균이 떠요.</p>
                        ) : (
                          typeStats.map((t) => (
                            <div className="type-bar" key={t.label}>
                              <span>{t.label}</span>
                              <span className="bar-track with-target"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
                              <b style={{ color: barColor(t.value), textAlign: "right" }}>{t.value}%</b>
                            </div>
                          ))
                        )}
                        {typeStats.length > 0 && (
                          <p className="empty-note">기록 있는 학생 {Math.max(...typeStats.map((t) => t.count))}명 기준 평균이에요. 세로선이 70% 기준이에요.</p>
                        )}
                      </section>

                      <section className="card chart-card">
                        <h2>정답률 구간 분포</h2>
                        {recordedStudents.length === 0 ? (
                          <p className="empty-note">아직 정답률 기록이 없어요. (기록 없음 {noRecordCount}명)</p>
                        ) : (
                          <>
                            {distribution.map((b) => (
                              <div className="type-bar" key={b.label}>
                                <span className="dist-label">{b.label}</span>
                                <span className="bar-track">
                                  <span className="bar-fill" style={{ display: "block", width: `${recordedStudents.length ? Math.round((b.count / recordedStudents.length) * 100) : 0}%`, background: b.color }} />
                                </span>
                                <b style={{ textAlign: "right" }}>{b.count}명</b>
                              </div>
                            ))}
                            {noRecordCount > 0 && (
                              <p className="empty-note">기록 없음 {noRecordCount}명은 분포에서 제외했어요.</p>
                            )}
                          </>
                        )}
                      </section>
                    </div>

                    <section className="card chart-card dash-recent">
                      <h2>학생별 상세 보기</h2>
                      <div className="quick-row" style={{ marginTop: 0 }}>
                        {students.map((s) => (
                          <button
                            key={s.id}
                            className="ghost-btn"
                            onClick={() => { setSelectedId(s.id); setView("detail"); }}
                          >
                            {s.name} · {s.school || "학교 미입력"}
                          </button>
                        ))}
                      </div>
                    </section>
                  </>
                )}
              </>
            )}

            {view === "detail" && selected && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">학생 상세 분석</h1>
                    <p className="page-subtitle">회차 추이와 유형별 약점을 봐요.</p>
                  </div>
                </div>
                <button className="back-link" onClick={() => setView("overview")}>← 학습 현황으로</button>
                <div className="detail-head">
                  <select className="select" aria-label="학생 선택" value={selected.id} onChange={(e) => setSelectedId(Number(e.target.value))}>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} · {s.school || "학교 미입력"}{s.grade ? ` · ${s.grade}` : ""}</option>
                    ))}
                  </select>
                  <span>
                    <button className="primary-btn" onClick={copyReport}>▤ 학부모 리포트 복사</button>
                    {copied && <span className="copied" role="status" aria-live="polite">복사됐어요</span>}
                  </span>
                </div>
                <section className="kpi-row three">
                  <div className="card kpi"><small>평균 내신 정답률</small><b>{selected.accuracy === null ? "—" : `${selected.accuracy}%`}{selected.trend !== null && <span className={`trend ${selected.trend >= 0 ? "up" : "down"}`}>{selected.trend >= 0 ? "+" : ""}{selected.trend}%p</span>}</b><div className="sub">{selected.accuracy === null ? "아직 기록 없음" : "지난 회차 대비"}</div></div>
                  <div className="card kpi"><small>완료 내신 회차</small><b>{selected.assessmentCount}회</b><div className="sub">{selected.engramProgress ? `ENGRAM ${selected.engramProgress.completed}/${selected.engramProgress.total} 완료${selected.engramAccuracy !== null ? ` · 정답률 ${selected.engramAccuracy}%` : ""}` : "누적 기록"}</div></div>
                  <div className="card kpi"><small>누적 오답</small><b>{selected.wrongTotal}문항</b><div className="sub">전체 누적</div></div>
                </section>
                <section className="chart-grid">
                  <div className="card chart-card">
                    <ScoreTrendPanel studentName={selected.name} history={selected.scoreHistory} showClassAverage />
                  </div>
                  <div className="card chart-card">
                    <h2>내신 유형별 정답률 (실제 제출 기준)</h2>
                    {selected.types.length === 0 ? (
                      <p className="empty-note">내신 유형별 기록이 아직 없어요.</p>
                    ) : (
                      selected.types.map((t) => (
                        <div className="type-bar" key={t.label}>
                          <span>{t.label}{t.count ? ` (${t.count}문항)` : ""}</span>
                          <span className="bar-track with-target"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
                          <b style={{ color: barColor(t.value), textAlign: "right" }}>{t.value}%</b>
                        </div>
                      ))
                    )}
                    {selected.predicted === null && selected.assessmentCount > 0 && (
                      <p className="empty-note">예상 내신 점수는 학교 내신 기록이 2건 이상 쌓이면 표시돼요. ENGRAM은 제외됩니다.</p>
                    )}
                  </div>
                </section>
                <section className="card table-card">
                  <h2>최근 오답 내역</h2>
                  {selected.recentWrongs.length === 0 ? (
                    <p className="empty-note">오답 기록이 없어요.</p>
                  ) : (
                    <table>
                      <thead><tr><th>유형</th><th>주제</th><th>문항 수</th><th>메모</th></tr></thead>
                      <tbody>
                        {selected.recentWrongs.map((r) => (
                          <tr key={`${r.type}-${r.topic}`}>
                            <td><span className={`tag ${r.count >= 5 ? "red" : r.count >= 3 ? "amber" : "green"}`}>{r.type}</span></td>
                            <td>{r.topic}</td>
                            <td>{r.count}개</td>
                            <td>{r.memo}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
                <WeaknessPanel live={live} studentId={selected.id} exams={data.exams} aiConfigured={data.aiConfigured} />
              </>
            )}

            {view === "detail" && !selected && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">학생 상세 분석</h1>
                    <p className="page-subtitle">회차 추이와 유형별 약점을 봐요.</p>
                  </div>
                </div>
                <p className="empty-note">등록된 학생이 없어요. 학생 관리에서 추가하세요.</p>
              </>
            )}

            {view === "students" && (
              <StudentsView
                live={live}
                students={filtered}
                school={school}
                setSchool={setSchool}
                onSelect={(id) => { setSelectedId(id); setView("detail"); }}
                onChanged={refresh}
                setNotice={setNotice}
              />
            )}

            {view === "exams" && (
              <ExamsView live={live} data={data} onChanged={refresh} setNotice={setNotice} onStudentMode={() => setMode("student")} />
            )}

            {view === "settings" && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">설정</h1>
                    <p className="page-subtitle">데이터 연결과 로그인 상태를 확인해요.</p>
                  </div>
                </div>
                <section className="card list-card">
                  <div className="list-row">
                    <div><b>화면 전환</b><div className="meta">학생·학부모 화면을 확인하거나 역할 선택으로 돌아가요.</div></div>
                    <span className="head-actions">
                      <button className="ghost-btn" onClick={() => setMode("student")}>학생 화면</button>
                      <button className="ghost-btn" onClick={() => setMode("parent")}>학부모 화면</button>
                      <button className="ghost-btn" onClick={() => setMode("entry")}>역할 선택</button>
                    </span>
                  </div>
                  <div className="list-row">
                    <div>
                      <b>데이터 연결</b>
                      <div className="meta">
                        {live
                          ? "실제 학생 데이터로 동작 중이에요."
                          : "샘플 모드예요. 실제 데이터 연결이 완료되면 실제 학생 데이터로 바뀝니다."}
                      </div>
                      {!live && session.missingEnv.length > 0 && (
                        <details className="tech-details">
                          <summary>연결 세부 정보</summary>
                          <div className="meta">아직 등록되지 않은 연결 항목: {session.missingEnv.join(", ")}</div>
                        </details>
                      )}
                    </div>
                    <span className={`status ${live ? "done" : ""}`}>{live ? "연결됨" : "샘플 모드"}</span>
                  </div>
                  <div className="list-row">
                    <div><b>학생 로그인</b><div className="meta">학생은 아이디만으로 로그인해요.</div></div>
                    <span className={`status ${live ? "done" : ""}`}>{live ? "사용 가능" : "샘플 모드"}</span>
                  </div>
                  <div className="list-row">
                    <div><b>학부모 로그인</b><div className="meta">학부모는 자녀 아이디만으로 자녀 기록을 볼 수 있어요.</div></div>
                    <span className={`status ${live ? "done" : ""}`}>{live ? "사용 가능" : "샘플 모드"}</span>
                  </div>
                  <div className="list-row">
                    <div><b>AI 오답 분석</b><div className="meta">연결되면 AI 분석을, 연결되지 않으면 통계 기반 분석을 보여줘요.</div></div>
                    <span className={`status ${session.aiConfigured ? "done" : ""}`}>{session.aiConfigured ? "연결됨" : "연결 안 됨"}</span>
                  </div>
                  <div className="list-row">
                    <div><b>텔레그램 제출 알림</b><div className="meta">학생이 답안을 제출하면 텔레그램으로 알려요.</div></div>
                    <span className={`status ${session.telegramConfigured ? "done" : ""}`}>{session.telegramConfigured ? "연결됨" : "설정 필요"}</span>
                  </div>
                  {live && (
                    <div className="list-row">
                      <div>
                        <b>백업 · 내보내기</b>
                        <div className="meta">학생·회차·제출 데이터를 내려받아요. 회차 삭제 전에 받아두세요.</div>
                      </div>
                      <span className="head-actions" style={{ flexWrap: "wrap" }}>
                        <a className="ghost-btn" href="/api/teacher/export?format=json">전체 백업 JSON</a>
                        <a className="ghost-btn" href="/api/teacher/export?format=csv&dataset=submissions">제출 CSV</a>
                        <a className="ghost-btn" href="/api/teacher/export?format=csv&dataset=students">학생 CSV</a>
                        <a className="ghost-btn" href="/api/teacher/export?format=csv&dataset=exams">회차 CSV</a>
                      </span>
                    </div>
                  )}
                  {live && (
                    <div className="list-row">
                      <div><b>선생님 세션</b><div className="meta">로그아웃하면 비밀번호를 다시 입력해야 해요.</div></div>
                      <button
                        className="ghost-btn"
                        onClick={async () => {
                          await fetchJson("/api/teacher/logout", { method: "POST" });
                          setData(null);
                          await loadSession();
                        }}
                      >
                        로그아웃
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function TeacherLogin({ onDone, onBack }: { onDone: () => Promise<void>; onBack: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="student-shell">
      <div className="phone">
        <div className="login-hero">
          <div className="logo-mark"><Icon name="cap" size={26} /></div>
          <h1>선생님 로그인</h1>
          <p>대시보드 데이터는 로그인 후에만 볼 수 있어요.</p>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await fetchJson("/api/teacher/login", { method: "POST", body: JSON.stringify({ password }) });
              await onDone();
            } catch (err) {
              setError(err instanceof Error ? err.message : "로그인하지 못했습니다.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="field">
            <label htmlFor="teacher-pw">비밀번호</label>
            <input id="teacher-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="선생님 비밀번호" autoComplete="current-password" />
          </div>
          {error && <div className="warn" role="alert">{error}</div>}
          <button className="full-btn" type="submit" disabled={busy}>{busy ? "확인 중…" : "로그인"}</button>
        </form>
        <button className="ghost-btn full-ghost" onClick={onBack}>역할 선택으로 돌아가기</button>
      </div>
    </div>
  );
}


interface WeaknessAnalysisView {
  sampleSize: number;
  submissionCount: number;
  insufficientData: boolean;
  metadataLimited: boolean;
  weaknesses: { title: string; evidence: string[]; reason: string }[];
  strengths: string[];
  prescription: { retry: string[]; checkQuestions: string[] };
  parentSummary: string;
  report?: string;
  basisNote: string;
}

function formatWeaknessAnalysis(a: WeaknessAnalysisView): string {
  if (!a) return "";
  return [
    `표본: 제출 ${a.submissionCount}건 · ${a.sampleSize}문항${a.insufficientData ? " · 판단 보류(표본 부족)" : ""}`,
    "",
    "핵심 약점",
    ...a.weaknesses.map((w, i) => `${i + 1}. ${w.title}\n   근거: ${w.evidence.join(", ") || "반복 오답 없음"}\n   이유: ${w.reason}`),
    "",
    "강점",
    ...(a.strengths.length ? a.strengths.map((x) => `- ${x}`) : ["- 아직 뚜렷한 강점 데이터가 적어요."]),
    "",
    "다음 학습 처방",
    ...a.prescription.retry.map((x) => `- 다시 풀기: ${x}`),
    ...a.prescription.checkQuestions.map((x) => `- 수업 확인 질문: ${x}`),
    "",
    `학부모 한 줄 요약: ${a.parentSummary}`,
    a.basisNote ? `\n분석 기준: ${a.basisNote}` : "",
  ].join("\n");
}

function WeaknessPanel({
  live,
  studentId,
  exams,
  aiConfigured,
}: {
  live: boolean;
  studentId: number;
  exams: DashboardData["exams"];
  aiConfigured: boolean;
}) {
  const [scope, setScope] = useState("all");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    analysis: WeaknessAnalysisView;
    analysisId: number | null;
    cached: boolean;
    source: string;
    published: boolean;
    fallbackReason?: string;
    storageNote?: string;
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setResult(null);
    setError("");
    setScope("all");
  }, [studentId]);

  const run = async (regenerate: boolean) => {
    setBusy(true);
    setError("");
    try {
      const [kind, id] = scope.split(":");
      const body = await fetchJson("/api/teacher/analysis", {
        method: "POST",
        body: JSON.stringify({
          studentId,
          examId: kind === "exam" ? Number(id) : undefined,
          sectionId: kind === "section" ? Number(id) : undefined,
          regenerate,
        }),
      });
      setResult({
        analysis: body.analysis as WeaknessAnalysisView,
        analysisId: body.analysisId ? Number(body.analysisId) : null,
        cached: Boolean(body.cached),
        source: String(body.source ?? "stats"),
        published: Boolean(body.published),
        fallbackReason: body.fallbackReason ? String(body.fallbackReason) : "",
        storageNote: body.storageNote ? String(body.storageNote) : "",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "분석하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card table-card">
      <h2>AI 약점 분석</h2>
      <p className="meta">
        버튼을 눌렀을 때만 분석해요. 같은 데이터면 저장된 결과를 먼저 보여주고, 이름·학교·아이디는 외부 AI에 보내지 않아요.
        학부모 공개 중인 분석이 있으면 재생성한 새 분석이 학부모 코멘트와 리포트를 자동으로 교체해요.
        {!aiConfigured && " 현재 AI 분석이 연결되지 않아 통계 기반 분석으로 표시돼요."}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
        <select className="select" value={scope} onChange={(e) => { setScope(e.target.value); setResult(null); }} aria-label="분석 범위">
          <option value="all">전체 기록</option>
          {exams.map((exam) => (
            <option key={`exam-${exam.id}`} value={`exam:${exam.id}`}>{exam.title} 전체</option>
          ))}
          {exams.flatMap((exam) =>
            exam.sections.map((section) => (
              <option key={`section-${section.id}`} value={`section:${section.id}`}>
                {exam.title} {section.name}
              </option>
            )),
          )}
        </select>
        <button className="primary-btn" disabled={!live || busy} onClick={() => run(false)}>
          {busy ? "분석 중…" : "AI 약점 분석"}
        </button>
        {result && (
          <button className="ghost-btn" disabled={busy} onClick={() => run(true)}>재생성</button>
        )}
        {result?.analysisId && (
          <button
            className="ghost-btn"
            disabled={busy}
            onClick={async () => {
              try {
                await fetchJson("/api/teacher/analysis", {
                  method: "PATCH",
                  body: JSON.stringify({ analysisId: result.analysisId, published: !result.published }),
                });
                setResult({ ...result, published: !result.published });
              } catch (err) {
                setError(err instanceof Error ? err.message : "공개 설정을 바꾸지 못했습니다.");
              }
            }}
          >
            {result.published ? "학부모 공개 중 · 숨기기" : "학부모에게 공개하기"}
          </button>
        )}
      </div>
      {!live && <p className="empty-note">샘플 모드에서는 실제 분석을 실행할 수 없어요.</p>}
      {error && <div className="warn" role="alert">{error}</div>}
      {result && (
        <>
          <p className={`analysis-publish-status ${result.published ? "published" : ""}`} role="status" aria-live="polite">
            {result.published ? "학부모 화면에 공개 중입니다. 재생성하면 새 코멘트와 리포트로 교체됩니다." : "아직 학부모 화면에 공개되지 않았습니다."}
          </p>
          <p className="meta" role="status" aria-live="polite">
            {result.source === "ai" ? "AI 분석" : "통계 기반 분석"}
            {result.cached ? " · 저장된 결과" : ""}
            {result.fallbackReason ? " · AI 분석을 사용할 수 없어 통계 기반으로 표시해요" : ""}
          </p>
          {(result.fallbackReason || result.storageNote) && (
            <details className="tech-details">
              <summary>분석 세부 정보</summary>
              <div className="meta">{[result.fallbackReason, result.storageNote].filter(Boolean).join(" · ")}</div>
            </details>
          )}
          <pre className="analysis-text">{formatWeaknessAnalysis(result.analysis)}</pre>
          <h3 style={{ margin: "18px 0 8px" }}>학부모 리포트</h3>
          {result.analysis.report ? (
            <>
              <pre className="analysis-text">{result.analysis.report}</pre>
              <button
                className="ghost-btn"
                style={{ marginTop: 10 }}
                onClick={async () => { await navigator.clipboard.writeText(result.analysis.report ?? ""); }}
              >
                리포트 복사
              </button>
              <p className="meta" style={{ marginTop: 8 }}>
                학부모 공개 중이면 이 리포트와 한 줄 코멘트가 학부모 화면에 표시돼요. 재생성하면 새 본문으로 교체돼요.
              </p>
            </>
          ) : (
            <p className="empty-note">이전 분석이라 리포트 본문이 없어요. 재생성을 누르면 리포트까지 새로 만들어요.</p>
          )}
        </>
      )}
    </section>
  );
}

function StudentsView({
  live,
  students,
  school,
  setSchool,
  onSelect,
  onChanged,
  setNotice,
}: {
  live: boolean;
  students: StudentSummary[];
  school: (typeof schools)[number];
  setSchool: (s: (typeof schools)[number]) => void;
  onSelect: (id: number) => void;
  onChanged: () => Promise<void>;
  setNotice: (msg: string) => void;
}) {
  const [newName, setNewName] = useState("");
  const [newSchool, setNewSchool] = useState("대명여고");
  const [newGrade, setNewGrade] = useState("고1");
  const [loginInputs, setLoginInputs] = useState<Record<number, string>>({});
  const [seeding, setSeeding] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [showQr, setShowQr] = useState(false);


  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">학생 관리</h1>
          <p className="page-subtitle">학생 등록과 아이디 발급을 해요. 학생·학부모 모두 아이디만으로 로그인해요.</p>
        </div>
      </div>
      <div className="pills">
        {schools.map((s) => (
          <button key={s} className={`pill ${school === s ? "active" : ""}`} onClick={() => setSchool(s)}>{s}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 18 }}>
        <button
          className="primary-btn"
          disabled={seeding}
          onClick={async () => {
            if (!live) {
              setNotice("샘플 모드에서는 학생을 저장할 수 없습니다. 실제 데이터 연결 후 저장할 수 있어요.");
              return;
            }
            const ok = window.confirm(
              "실제 학생 8명을 등록할까요?\n\n대명여고 서새봄·현나연\n금정여고 연현정·김민주·박지혜\n용인고 김기호·김세현·김경호\n\n점수·오답 없이 학생만 등록되고, 이미 같은 이름·학교가 있으면 건너뜁니다.",
            );
            if (!ok) return;
            setSeeding(true);
            try {
              const body = await fetchJson("/api/teacher/students/seed", { method: "POST" });
              await onChanged();
              const inserted = Number(body.inserted ?? 0);
              const skipped = Number(body.skipped ?? 0);
              setNotice(
                `실제 학생 ${inserted}명을 등록했어요.` +
                  (skipped > 0 ? ` 이미 등록돼 있어 ${skipped}명은 건너뛰었어요.` : ""),
              );
            } catch (err) {
              setNotice(err instanceof Error ? err.message : "등록하지 못했습니다.");
            } finally {
              setSeeding(false);
            }
          }}
        >
          {seeding ? "등록 중…" : "실제 학생 8명 등록"}
        </button>
        <span className="meta" style={{ color: "var(--muted)", fontSize: 13.5 }}>
          옛 샘플 학생을 먼저 삭제한 뒤 눌러주세요. 이미 있는 학생은 중복 등록되지 않아요.
        </span>
      </div>
      {live && (
        <section className="card form-card">
          <h2>학생 로그인 QR</h2>
          <p className="meta">학생과 학부모는 아이디만 입력하면 로그인해요.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            <button className="ghost-btn" onClick={() => setShowQr((v) => !v)}>{showQr ? "QR 닫기" : "학생 로그인 QR 보기"}</button>
          </div>
          {showQr && typeof window !== "undefined" && (
            <div style={{ marginTop: 12, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
              {/* QR에는 사이트 주소만 담긴다. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt="학생 로그인 QR 코드"
                width={160}
                height={160}
                src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(window.location.origin)}`}
              />
              <span className="meta">
                학생이 스캔하면 사이트로 이동해요. 역할 선택에서 학생을 골라 로그인하면 됩니다.
                <br />
                <button
                  className="ghost-btn"
                  style={{ marginTop: 8 }}
                  onClick={async () => {
                    await navigator.clipboard.writeText(window.location.origin);
                    setNotice("사이트 주소를 복사했어요.");
                  }}
                >
                  사이트 주소 복사
                </button>
              </span>
            </div>
          )}
        </section>
      )}
      <section className="card list-card">
        {students.length === 0 && <p className="empty-note">등록된 학생이 없어요.</p>}
        {students.map((s) => (
          <div className="list-row" key={s.id}>
            <div className="who">
              <span className="avatar" style={{ background: schoolDot[s.school] ?? "#64748b" }}>{initials(s.name)}</span>
              <span>
                <b>{s.name}</b>
                <span className="meta" style={{ display: "block" }}>
                  {s.school || "학교 미입력"}{s.grade ? ` · ${s.grade}` : ""} · 로그인 아이디 {s.loginId || "미발급"}
                  {s.accuracy !== null ? ` · 정답률 ${s.accuracy}%` : " · 기록 없음"}
                  {s.engramProgress ? ` · ENGRAM ${s.engramProgress.completed}/${s.engramProgress.total} 완료` : ""}
                </span>
              </span>
            </div>
            <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {live && (
                <>
                  <input
                    className="inline-input"
                    aria-label={`${s.name} 로그인 아이디`}
                    placeholder="로그인 아이디"
                    value={loginInputs[s.id] ?? s.loginId}
                    onChange={(e) => setLoginInputs((prev) => ({ ...prev, [s.id]: e.target.value }))}
                  />
                  <button
                    className="ghost-btn"
                    onClick={async () => {
                      try {
                        const body = await fetchJson("/api/teacher/students/login-issue", {
                          method: "POST",
                          body: JSON.stringify({ studentId: s.id, loginId: loginInputs[s.id] ?? s.loginId }),
                        });
                        setNotice(`${s.name} 아이디를 저장했어요: ${String(body.loginId)}`);
                        await onChanged();
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : "발급하지 못했습니다.");
                      }
                    }}
                  >
                    {s.loginId ? "아이디 저장" : "아이디 발급"}
                  </button>
                </>
              )}
              <button className="ghost-btn" onClick={() => onSelect(s.id)}>상세 보기</button>
              <button
                className="ghost-btn"
                style={{ color: "#be123c", borderColor: "#fecdd3" }}
                disabled={deletingId === s.id}
                onClick={async () => {
                  if (!live) {
                    setNotice("샘플 모드에서는 학생을 삭제할 수 없습니다. 실제 데이터 연결 후 삭제할 수 있어요.");
                    return;
                  }
                  const ok = window.confirm(
                    `${s.school || "학교 미입력"} ${s.name} 학생을 삭제할까요?\n\n이 학생의 제출·점수·오답 기록도 함께 삭제되며, 되돌릴 수 없습니다.`,
                  );
                  if (!ok) return;
                  setDeletingId(s.id);
                  try {
                    await fetchJson("/api/teacher/students", {
                      method: "DELETE",
                      body: JSON.stringify({ studentId: s.id }),
                    });
                    await onChanged();
                    setNotice(`${s.name} 학생을 삭제했어요.`);
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : "삭제하지 못했습니다.");
                  } finally {
                    setDeletingId(null);
                  }
                }}
              >
                {deletingId === s.id ? "삭제 중…" : "삭제"}
              </button>
            </span>
          </div>
        ))}
      </section>
      <form
        className="add-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          if (!live) {
            setNotice("샘플 모드에서는 학생을 저장할 수 없습니다. 실제 데이터 연결 후 저장할 수 있어요.");
            return;
          }
          try {
            await fetchJson("/api/teacher/students", {
              method: "POST",
              body: JSON.stringify({ name: newName.trim(), school: newSchool, grade: newGrade }),
            });
            setNewName("");
            setNotice("학생을 등록했어요.");
            await onChanged();
          } catch (err) {
            setNotice(err instanceof Error ? err.message : "등록하지 못했습니다.");
          }
        }}
      >
        <label className="form-field form-field-grow">
          <span>새 학생 이름</span>
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="예: 김민주" />
        </label>
        <label className="form-field">
          <span>학교</span>
          <select value={newSchool} onChange={(e) => setNewSchool(e.target.value)}>
            <option>대명여고</option><option>금정여고</option><option>용인고</option>
          </select>
        </label>
        <label className="form-field">
          <span>학년</span>
          <input value={newGrade} onChange={(e) => setNewGrade(e.target.value)} placeholder="예: 고1" style={{ width: 90 }} />
        </label>
        <button className="primary-btn" type="submit">학생 추가</button>
      </form>
      {!live && <p className="sample-note">샘플 모드라 추가·발급·삭제·실제 학생 8명 등록은 저장되지 않아요.</p>}
    </>
  );
}

function ExamsView({
  live,
  data,
  onChanged,
  setNotice,
  onStudentMode,
}: {
  live: boolean;
  data: DashboardData;
  onChanged: () => Promise<void>;
  setNotice: (msg: string) => void;
  onStudentMode: () => void;
}) {
  const [title, setTitle] = useState("");
  const [examSchool, setExamSchool] = useState("대명여고");
  const [answerString, setAnswerString] = useState("");
  const [qtypes, setQtypes] = useState("");
  const [writtenCount, setWrittenCount] = useState(0);
  const [deadline, setDeadline] = useState("");
  const [deadlineEdits, setDeadlineEdits] = useState<Record<number, string>>({});
  const [writtenAnswers, setWrittenAnswers] = useState("");
  const [analysisBusy, setAnalysisBusy] = useState<number | null>(null);
  const [analysisResult, setAnalysisResult] = useState<Record<number, string>>({});
  const [importFile, setImportFile] = useState<{ name: string; markdown: string } | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [reviewScores, setReviewScores] = useState<Record<number, string>>({});
  const [importUpdateExisting, setImportUpdateExisting] = useState(true);
  const [editingExamId, setEditingExamId] = useState<number | null>(null);
  const [examEdits, setExamEdits] = useState<Record<number, { title: string; school: string }>>({});
  const [questionEdits, setQuestionEdits] = useState<Record<number, ExamQuestionEdit[]>>({});
  const [examBusy, setExamBusy] = useState(false);
  const [allowDuplicateExam, setAllowDuplicateExam] = useState(false);
  const [splitByDay, setSplitByDay] = useState(false);
  const [sectionSize, setSectionSize] = useState(10);
  const [sectionDeadlineEdits, setSectionDeadlineEdits] = useState<Record<number, string>>({});

  const pending = data.submissions.filter((s) => s.needsReview);
  const answerCount = [...answerString].filter((ch) => "12345①②③④⑤".includes(ch)).length;
  const qtypeCount = qtypes.split(/[,\\n]/).map((t) => t.trim()).filter(Boolean).length;
  const qtypeMismatch = qtypeCount > 0 && answerCount > 0 && qtypeCount !== answerCount;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">과제 · 시험</h1>
          <p className="page-subtitle">회차 등록과 서답형 채점 확인을 해요.</p>
        </div>
      </div>

      <section className="card form-card">
        <h2>검수 완료 파일 자동 등록</h2>
        <p className="meta">
          검수가 끝난 문제 파일(파일명에 verified 표시)을 고르면 문항 수와 상관없이 정답·유형·문항별 배점을 읽어요.
          서답형 소문항은 따로 나눠 입력받습니다. 자동 등록이 켜지면 이 과정도 자동으로 됩니다.
        </p>
        <div className="form-grid">
          <label className="form-field">
            <span>검수 완료 문제 파일</span>
            <input
            type="file"
            accept=".md,text/markdown,text/plain"
            aria-label="검수 완료 문제 파일"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setImportPreview(null);
              if (!file) {
                setImportFile(null);
                return;
              }
              try {
                const markdown = await file.text();
                setImportFile({ name: file.name, markdown });
                setImportBusy(true);
                const body = await fetchJson("/api/teacher/exams/import", {
                  method: "POST",
                  body: JSON.stringify({ markdown, fileName: file.name, school: examSchool, dryRun: true }),
                });
                setImportPreview({
                  title: String(body.title ?? file.name),
                  questionCount: Number(body.questionCount ?? 0),
                  objectiveCount: Number(body.objectiveCount ?? 0),
                  writtenCount: Number(body.writtenCount ?? 0),
                  maxScore: Number(body.maxScore ?? 0),
                  warnings: Array.isArray(body.warnings) ? body.warnings.map(String) : [],
                  multiAnswerQuestions: Array.isArray(body.questions)
                    ? body.questions
                        .filter((q: { answerCount?: unknown }) => Number(q.answerCount ?? 1) > 1)
                        .map((q: { label?: unknown; answerCount?: unknown }) => ({
                          label: String(q.label ?? ""),
                          answerCount: Number(q.answerCount ?? 1),
                        }))
                    : [],
                  duplicate:
                    body.duplicate && typeof body.duplicate === "object"
                      ? {
                          kind: String((body.duplicate as { kind?: unknown }).kind ?? ""),
                          examId: Number((body.duplicate as { examId?: unknown }).examId ?? 0),
                        }
                      : null,
                });
              } catch (err) {
                setImportFile(null);
                setNotice(err instanceof Error ? err.message : "파일을 읽지 못했습니다.");
              } finally {
                setImportBusy(false);
              }
            }}
            />
          </label>
          <label className="form-field">
            <span>대상 학교</span>
            <select value={examSchool} onChange={(e) => setExamSchool(e.target.value)}>
              <option>대명여고</option><option>금정여고</option><option>용인고</option><option value="">전체 학교</option>
            </select>
          </label>
        </div>
        {importPreview && (
          <p className="meta" style={{ margin: "12px 0 0" }} role="status" aria-live="polite">
            {importPreview.title} · 전체 {importPreview.questionCount}문항
            (객관식 {importPreview.objectiveCount} · 서답형 {importPreview.writtenCount}) · {importPreview.maxScore}점 만점
            {importPreview.multiAnswerQuestions.length > 0 &&
              ` · 복수 정답 ${importPreview.multiAnswerQuestions
                .map((q) => `${q.label}번(${q.answerCount}개 선택)`)
                .join(", ")}`}
            {importPreview.warnings.length > 0 && ` · 확인: ${importPreview.warnings.join(" ")}`}
          </p>
        )}
        {importPreview?.duplicate && (
          <p className="meta" style={{ margin: "10px 0 0", color: "#b45309" }}>
            {importPreview.duplicate.kind === "same-content"
              ? "이미 등록된 파일과 내용이 같아요. 다시 등록해도 중복 회차는 생기지 않아요."
              : "같은 학교·회차명의 회차가 이미 있어요. 아래 선택대로 처리해요."}
          </p>
        )}
        {importPreview?.duplicate?.kind === "same-title" && (
          <label className="inline-label" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={importUpdateExisting} onChange={(e) => setImportUpdateExisting(e.target.checked)} />
            기존 회차를 이 파일로 업데이트하고 재채점하기 (끄면 등록 차단)
          </label>
        )}
        <label className="inline-label" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={importOpen} onChange={(e) => setImportOpen(e.target.checked)} />
          등록하자마자 학생에게 열기
        </label>
        <label className="inline-label" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={splitByDay} onChange={(e) => setSplitByDay(e.target.checked)} />
          DAY 섹션으로 나누기
          <input
            type="number"
            min={1}
            max={500}
            value={sectionSize}
            disabled={!splitByDay}
            onChange={(e) => setSectionSize(Number(e.target.value))}
            style={{ width: 72 }}
            aria-label="DAY당 문항 수"
          />
          문항씩 (예: 60문항이면 DAY 01~06, 각 DAY는 닫힌 상태로 등록)
        </label>
        <div>
          <button
            type="button"
            className="primary-btn"
            style={{ marginTop: 14 }}
            disabled={!live || !importFile || !importPreview || importBusy}
            onClick={async () => {
              if (!importFile) return;
              setImportBusy(true);
              try {
                const body = await fetchJson("/api/teacher/exams/import", {
                  method: "POST",
                  body: JSON.stringify({
                    markdown: importFile.markdown,
                    fileName: importFile.name,
                    school: examSchool,
                    deadlineAt: deadline || null,
                    isOpen: importOpen,
                    ...(splitByDay ? { sectionSize } : {}),
                    onDuplicate: importUpdateExisting ? "update" : "block",
                  }),
                });
                setNotice(
                  body.duplicate
                    ? "이미 등록된 파일이라 중복 등록하지 않았어요."
                    : body.updated
                      ? `기존 회차를 업데이트하고 제출 ${body.regraded ?? 0}건을 재채점했어요.`
                      : `자동 등록했어요 (${body.questionCount}문항, ${importOpen ? "열린 회차" : "닫힌 회차"}).` +
                          (body.rubricSaved === false ? " 단, 채점 기준은 아직 저장되지 않았어요. 저장 기능 연결이 필요합니다." : ""),
                );
                setImportFile(null);
                setImportPreview(null);
                await onChanged();
              } catch (err) {
                setNotice(err instanceof Error ? err.message : "자동 등록하지 못했습니다.");
              } finally {
                setImportBusy(false);
              }
            }}
          >
            {importBusy ? "읽는 중…" : "파일로 회차 등록"}
          </button>
        </div>
      </section>

      <section className="card form-card">
        <h2>회차 등록 (정답표)</h2>
        <p className="meta">종이 시험지를 나눠주고 학생은 로그인해서 답만 입력해요. 정답은 24135…처럼 이어서 입력하세요. 이 빠른 입력은 문항마다 정답 1개만 지원해요. 복수 정답 문항은 검수 완료 파일로 등록하세요.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              setExamSchool("");
              if (!title.trim()) setTitle("방학 모의고사 1회차");
            }}
          >
            방학 공통 모의고사 (전체 학교)
          </button>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              if (!examSchool) setExamSchool("대명여고");
            }}
          >
            학교별 내신 회차
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!live) {
              setNotice("샘플 모드에서는 회차를 저장할 수 없습니다. 실제 데이터 연결 후 저장할 수 있어요.");
              return;
            }
            if (qtypeMismatch) {
              setNotice(`유형이 ${qtypeCount}개예요. 객관식 ${answerCount}문항과 개수를 맞춰주세요. 안 맞으면 유형별 통계가 틀어져요.`);
              return;
            }
            try {
              const body = await fetchJson("/api/teacher/exams", {
                method: "POST",
                body: JSON.stringify({ title, school: examSchool, answerString, qtypes, writtenCount, writtenAnswers, deadlineAt: deadline || null, allowDuplicate: allowDuplicateExam, ...(splitByDay ? { sectionSize } : {}) }),
              });
              setTitle("");
              setAnswerString("");
              setQtypes("");
              setWrittenCount(0);
              setWrittenAnswers("");
              setDeadline("");
              setNotice(
                `회차를 등록했어요 (${body.questionCount}문항).` +
                  (deadline && body.deadlineSaved === false
                    ? " 단, 마감일은 아직 저장되지 않았어요. 저장 기능 연결이 필요합니다."
                    : ""),
              );
              await onChanged();
            } catch (err) {
              setNotice(err instanceof Error ? err.message : "등록하지 못했습니다.");
            }
          }}
        >
          <div className="form-grid">
            <label className="form-field">
              <span>회차 제목</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 기말 1회차" />
            </label>
            <label className="form-field">
              <span>대상 학교</span>
              <select value={examSchool} onChange={(e) => setExamSchool(e.target.value)}>
                <option>대명여고</option><option>금정여고</option><option>용인고</option><option value="">전체 학교</option>
              </select>
            </label>
            <label className="form-field">
              <span>객관식 정답 빠른 입력 (문항당 1개)</span>
              <input value={answerString} onChange={(e) => setAnswerString(e.target.value)} placeholder="예: 24135…" />
            </label>
            <label className="form-field">
              <span>유형 목록 (쉼표 구분)</span>
              <input value={qtypes} onChange={(e) => setQtypes(e.target.value)} placeholder="예: 빈칸,어법,삽입…" />
            </label>
            <label className="inline-label">
              서답형 개수
              <input type="number" min={0} max={500} value={writtenCount} onChange={(e) => setWrittenCount(Number(e.target.value))} style={{ width: 80 }} />
            </label>
            <label className="inline-label">
              마감일 = 다음 수업일 (선택)
              <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </label>
            <span className="deadline-presets">
              {([["학원 · 다음 화요일", 2], ["학원 · 다음 토요일", 6], ["과외 · 다음 월요일", 1], ["과외 · 다음 목요일", 4]] as const).map(([label, weekday]) => (
                <button
                  key={label}
                  type="button"
                  className="ghost-btn preset-btn"
                  onClick={() => setDeadline(nextWeekdayInput(weekday, deadline))}
                >
                  {label}
                </button>
              ))}
              {deadline && (
                <button type="button" className="ghost-btn preset-btn" onClick={() => setDeadline("")}>마감일 지우기</button>
              )}
            </span>
          </div>
          {writtenCount > 0 && (
            <label className="form-field" style={{ marginTop: 10 }}>
              <span>서답형 모범답안 (한 줄에 하나씩)</span>
              <textarea
                className="form-textarea"
                style={{ marginTop: 0 }}
                value={writtenAnswers}
                onChange={(e) => setWrittenAnswers(e.target.value)}
                placeholder="모범답안을 한 줄에 하나씩 입력하세요"
                rows={Math.min(12, Math.max(3, writtenCount))}
              />
            </label>
          )}
          <p className="meta" style={{ margin: "12px 0 0" }}>
            {examSchool
              ? `${examSchool} 학생에게만 보여요.`
              : "전체 학교 학생 모두에게 보여요. 방학 공통 모의고사는 이걸로 등록하세요."}
            {answerCount > 0 ? ` 객관식 ${answerCount}문항` : ""}
            {qtypeCount > 0 ? ` · 유형 ${qtypeCount}개` : ""}
            {qtypeMismatch ? " · 개수가 달라 등록할 수 없어요." : ""}
            {" 마감일은 다음 수업일로 넣으면 학부모·학생 화면 숙제 현황에 그대로 보여요. 시간은 수업 시작 전으로 조정하세요."}
          </p>
          <label className="inline-label" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={allowDuplicateExam} onChange={(e) => setAllowDuplicateExam(e.target.checked)} />
            같은 학교·제목 회차가 있어도 새로 등록 (중복 허용)
          </label>
          <div>
            <button className="primary-btn" type="submit" style={{ marginTop: 14 }}>회차 등록</button>
          </div>
        </form>
      </section>

      <section className="card list-card">
        {data.exams.length === 0 && <p className="empty-note">등록된 회차가 없어요.</p>}
        {data.exams.map((exam) => (
          <div key={exam.id}>
          <div className="list-row">
            <div className="exam-main">
              <b>{exam.title}</b>
              <div className="meta">
                {exam.school || "전체 학교"} · {exam.questionCount}문항 · 제출 {exam.submittedCount}/{exam.totalStudents}명
                {exam.missingStudents.length > 0
                  ? ` · 미제출 ${exam.missingStudents.map((m) => m.name).join(", ")}`
                  : exam.totalStudents > 0 ? " · 전원 제출" : ""}
                {(() => { const d = deadlineInfo(exam.deadlineAt); return d ? ` · ${d.label}` : ""; })()}
                {exam.avgRate !== null ? ` · 평균 정답률 ${exam.avgRate}%` : ""}
                {exam.sections.length > 0 ? ` · DAY ${exam.sections.length}개` : ""}
              </div>
              {live && (
                <span style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                  <input
                    type="datetime-local"
                    aria-label={`${exam.title} 마감일 (다음 수업일)`}
                    value={deadlineEdits[exam.id] ?? toLocalInput(exam.deadlineAt)}
                    onChange={(e) => setDeadlineEdits((prev) => ({ ...prev, [exam.id]: e.target.value }))}
                  />
                  <button
                    className="ghost-btn"
                    onClick={async () => {
                      try {
                        await fetchJson("/api/teacher/exams", {
                          method: "PATCH",
                          body: JSON.stringify({ examId: exam.id, deadlineAt: deadlineEdits[exam.id] ?? exam.deadlineAt ?? null }),
                        });
                        setNotice("마감일을 저장했어요.");
                        await onChanged();
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : "마감일을 저장하지 못했습니다.");
                      }
                    }}
                  >
                    마감일 저장
                  </button>
                </span>
              )}
              <span className="bar-track dash-bar">
                <span
                  className="bar-fill"
                  style={{
                    display: "block",
                    width: `${exam.totalStudents > 0 ? Math.min(100, Math.round((exam.submittedCount / exam.totalStudents) * 100)) : 0}%`,
                    background: exam.totalStudents > 0 && exam.submittedCount >= exam.totalStudents ? "#10b981" : "var(--violet)",
                  }}
                />
              </span>
            </div>
            <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <span className={`status ${exam.isOpen ? "" : "done"}`}>{exam.status}</span>
              {live && (
                <button
                  className="ghost-btn"
                  onClick={async () => {
                    try {
                      await fetchJson("/api/teacher/exams", {
                        method: "PATCH",
                        body: JSON.stringify({ examId: exam.id, isOpen: !exam.isOpen }),
                      });
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "변경하지 못했습니다.");
                    }
                  }}
                >
                  {exam.isOpen ? "마감하기" : "다시 열기"}
                </button>
              )}
              {live && (
                <button
                  className="ghost-btn"
                  onClick={async () => {
                    if (editingExamId === exam.id) {
                      setEditingExamId(null);
                      return;
                    }
                    setEditingExamId(exam.id);
                    setExamEdits((prev) => ({ ...prev, [exam.id]: { title: exam.title, school: exam.school } }));
                    if (!questionEdits[exam.id]) {
                      try {
                        const body = await fetchJson(`/api/teacher/exams/questions?examId=${exam.id}`);
                        setQuestionEdits((prev) => ({
                          ...prev,
                          [exam.id]: (body.questions as ExamQuestionEdit[]) ?? [],
                        }));
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : "정답표를 불러오지 못했습니다.");
                      }
                    }
                  }}
                >
                  {editingExamId === exam.id ? "수정 닫기" : "수정·정답표"}
                </button>
              )}
              {live && (
                <button
                  className="ghost-btn"
                  style={{ color: "#be123c", borderColor: "#fecdd3" }}
                  disabled={examBusy}
                  onClick={async () => {
                    const ok = window.confirm(
                      `「${exam.title}」 회차를 삭제할까요?\n\n제출 ${exam.submittedCount}건이 연결돼 있어요. 삭제 전 설정 화면에서 백업 내보내기를 해두는 걸 권해요.\n휴지통 복원이 가능한 상태에서는 휴지통으로 이동하고, 그렇지 않으면 제출 기록까지 영구 삭제돼요.`,
                    );
                    if (!ok) return;
                    if (!window.confirm("정말 삭제할까요?")) return;
                    setExamBusy(true);
                    try {
                      const body = await fetchJson("/api/teacher/exams", {
                        method: "DELETE",
                        body: JSON.stringify({ examId: exam.id, confirm: true }),
                      });
                      setNotice(body.permanent ? "회차를 영구 삭제했어요." : "회차를 휴지통으로 옮겼어요. 아래 휴지통에서 복원할 수 있어요.");
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "삭제하지 못했습니다.");
                    } finally {
                      setExamBusy(false);
                    }
                  }}
                >
                  삭제
                </button>
              )}
              <button className="ghost-btn" onClick={onStudentMode}>학생 화면</button>
            </span>
          </div>
          {live && exam.sections.length === 0 && exam.questionCount > 10 && (
            <div style={{ margin: "0 18px 14px" }}>
              <button
                className="ghost-btn"
                disabled={examBusy}
                onClick={async () => {
                  if (!window.confirm(`「${exam.title}」 ${exam.questionCount}문항을 10문항씩 DAY 섹션으로 나눌까요? 각 DAY는 닫힌 상태로 만들어져요.`)) return;
                  setExamBusy(true);
                  try {
                    await fetchJson("/api/teacher/exams", {
                      method: "PATCH",
                      body: JSON.stringify({ examId: exam.id, action: "splitSections", sectionSize: 10 }),
                    });
                    setNotice("DAY 섹션으로 나눴어요. 아래에서 DAY별로 열고 마감일을 정하세요.");
                    await onChanged();
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : "섹션을 나누지 못했습니다.");
                  } finally {
                    setExamBusy(false);
                  }
                }}
              >
                10문항씩 DAY로 나누기
              </button>
            </div>
          )}
          {exam.sections.length > 0 && (
            <div className="pending-block" style={{ margin: "0 18px 16px" }}>
              <b>DAY 섹션{exam.title.startsWith("ENGRAM UNIT") ? " · 순차 해금" : ""}</b>
              {exam.sections.map((section) => {
                const d = deadlineInfo(section.deadlineAt);
                return (
                  <div key={section.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                    <b style={{ minWidth: 76 }}>{section.name}</b>
                    <span className="meta">
                      {section.startNumber}~{section.endNumber}번 · 제출 {section.submittedCount}/{section.totalStudents}명 ({section.submissionRate}%)
                      {section.avgRate !== null ? ` · 평균 정답률 ${section.avgRate}%` : ""}
                      {section.missingStudents.length > 0
                        ? ` · 미제출 ${section.missingStudents.map((m) => m.name).join(", ")}`
                        : section.totalStudents > 0 ? " · 전원 제출" : ""}
                      {d ? ` · ${d.label}` : ""}
                    </span>
                    {live && (
                      <>
                        <input
                          type="datetime-local"
                          aria-label={`${section.name} 마감일`}
                          value={sectionDeadlineEdits[section.id] ?? toLocalInput(section.deadlineAt)}
                          onChange={(e) => setSectionDeadlineEdits((prev) => ({ ...prev, [section.id]: e.target.value }))}
                        />
                        <button
                          className="ghost-btn"
                          disabled={examBusy}
                          onClick={async () => {
                            setExamBusy(true);
                            try {
                              await fetchJson("/api/teacher/exams", {
                                method: "PATCH",
                                body: JSON.stringify({
                                  examId: exam.id,
                                  action: "updateSection",
                                  sectionId: section.id,
                                  deadlineAt: sectionDeadlineEdits[section.id] ?? section.deadlineAt ?? null,
                                }),
                              });
                              setNotice(`${section.name} 마감일을 저장했어요.`);
                              await onChanged();
                            } catch (err) {
                              setNotice(err instanceof Error ? err.message : "마감일을 저장하지 못했습니다.");
                            } finally {
                              setExamBusy(false);
                            }
                          }}
                        >
                          마감일 저장
                        </button>
                        <button
                          className="ghost-btn"
                          disabled={examBusy}
                          onClick={async () => {
                            setExamBusy(true);
                            try {
                              await fetchJson("/api/teacher/exams", {
                                method: "PATCH",
                                body: JSON.stringify({
                                  examId: exam.id,
                                  action: "updateSection",
                                  sectionId: section.id,
                                  isOpen: !section.isOpen,
                                }),
                              });
                              setNotice(section.isOpen ? `${section.name} DAY를 닫았어요.` : `${section.name} DAY를 열었어요. ENGRAM은 이전 DAY를 제출한 학생에게만 순서대로 열려요.`);
                              await onChanged();
                            } catch (err) {
                              setNotice(err instanceof Error ? err.message : "변경하지 못했습니다.");
                            } finally {
                              setExamBusy(false);
                            }
                          }}
                        >
                          {section.isOpen ? "DAY 닫기" : "DAY 열기"}
                        </button>
                      </>
                    )}
                    <span className={`status ${section.isOpen ? "" : "done"}`}>{section.isOpen ? "열림" : "닫힘"}</span>
                  </div>
                );
              })}
            </div>
          )}
          {live && editingExamId === exam.id && (
            <div className="pending-block" style={{ margin: "0 18px 16px" }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  className="inline-input"
                  style={{ minWidth: 220 }}
                  aria-label="회차 제목"
                  value={examEdits[exam.id]?.title ?? exam.title}
                  onChange={(e) =>
                    setExamEdits((prev) => ({ ...prev, [exam.id]: { title: e.target.value, school: prev[exam.id]?.school ?? exam.school } }))
                  }
                />
                <select
                  aria-label="대상 학교"
                  value={examEdits[exam.id]?.school ?? exam.school}
                  onChange={(e) =>
                    setExamEdits((prev) => ({ ...prev, [exam.id]: { title: prev[exam.id]?.title ?? exam.title, school: e.target.value } }))
                  }
                >
                  <option>대명여고</option><option>금정여고</option><option>용인고</option><option value="">전체 학교</option>
                </select>
                <button
                  className="ghost-btn"
                  disabled={examBusy}
                  onClick={async () => {
                    setExamBusy(true);
                    try {
                      await fetchJson("/api/teacher/exams", {
                        method: "PATCH",
                        body: JSON.stringify({
                          examId: exam.id,
                          title: examEdits[exam.id]?.title ?? exam.title,
                          school: examEdits[exam.id]?.school ?? exam.school,
                        }),
                      });
                      setNotice("회차 정보를 수정했어요.");
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "수정하지 못했습니다.");
                    } finally {
                      setExamBusy(false);
                    }
                  }}
                >
                  제목·학교 저장
                </button>
              </div>
              <p className="meta" style={{ marginTop: 12 }}>
                정답표 수정 후 저장하면 기존 제출 전체를 재채점해요. 객관식 복수 정답은 25처럼 이어서 입력하세요.
                서술형 부분점수를 확정한 답안은 확정 점수를 유지해요.
              </p>
              {(questionEdits[exam.id] ?? []).length === 0 ? (
                <p className="empty-note">정답표를 불러오는 중이에요…</p>
              ) : (
                <div style={{ maxHeight: 420, overflowY: "auto", marginTop: 8 }}>
                  {(questionEdits[exam.id] ?? []).map((q, qi) => (
                    <div key={q.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                      <b style={{ minWidth: 64 }}>{q.label}번 · {q.kind}</b>
                      <input
                        className="inline-input"
                        style={{ minWidth: 180 }}
                        aria-label={`${q.label}번 정답`}
                        value={q.answer}
                        onChange={(e) =>
                          setQuestionEdits((prev) => ({
                            ...prev,
                            [exam.id]: (prev[exam.id] ?? []).map((x, i) => (i === qi ? { ...x, answer: e.target.value } : x)),
                          }))
                        }
                      />
                      <input
                        className="inline-input"
                        style={{ width: 90 }}
                        aria-label={`${q.label}번 배점`}
                        type="number"
                        min={0}
                        max={100}
                        step={0.1}
                        value={q.points}
                        onChange={(e) =>
                          setQuestionEdits((prev) => ({
                            ...prev,
                            [exam.id]: (prev[exam.id] ?? []).map((x, i) => (i === qi ? { ...x, points: Number(e.target.value) } : x)),
                          }))
                        }
                      />
                      <input
                        className="inline-input"
                        style={{ width: 130 }}
                        aria-label={`${q.label}번 유형`}
                        value={q.qtype}
                        onChange={(e) =>
                          setQuestionEdits((prev) => ({
                            ...prev,
                            [exam.id]: (prev[exam.id] ?? []).map((x, i) => (i === qi ? { ...x, qtype: e.target.value } : x)),
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
              <button
                className="primary-btn"
                style={{ marginTop: 12 }}
                disabled={examBusy || (questionEdits[exam.id] ?? []).length === 0}
                onClick={async () => {
                  if (!window.confirm("정답표를 저장하고 기존 제출 전체를 재채점할까요?")) return;
                  setExamBusy(true);
                  try {
                    const body = await fetchJson("/api/teacher/exams/questions", {
                      method: "PATCH",
                      body: JSON.stringify({
                        examId: exam.id,
                        questions: (questionEdits[exam.id] ?? []).map((q) => ({
                          id: q.id, answer: q.answer, points: q.points, qtype: q.qtype,
                        })),
                      }),
                    });
                    setNotice(`정답표를 수정하고 제출 ${body.regraded ?? 0}건을 재채점했어요 (만점 ${body.maxScore}점).`);
                    await onChanged();
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : "재채점하지 못했습니다.");
                  } finally {
                    setExamBusy(false);
                  }
                }}
              >
                정답표 저장 + 재채점
              </button>
            </div>
          )}
          </div>
        ))}
      </section>

      {live && data.trashExams.length > 0 && (
        <section className="card list-card">
          <div className="list-row"><b>휴지통</b><span className="meta">복원하거나 영구 삭제할 수 있어요.</span></div>
          {data.trashExams.map((exam) => (
            <div className="list-row" key={exam.id}>
              <div>
                <b>{exam.title}</b>
                <div className="meta">{exam.school || "전체 학교"} · {exam.questionCount}문항 · 제출 {exam.submittedCount}건</div>
              </div>
              <span style={{ display: "flex", gap: 8 }}>
                <button
                  className="ghost-btn"
                  disabled={examBusy}
                  onClick={async () => {
                    setExamBusy(true);
                    try {
                      await fetchJson("/api/teacher/exams", {
                        method: "PATCH",
                        body: JSON.stringify({ examId: exam.id, action: "restore" }),
                      });
                      setNotice("회차를 복원했어요.");
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "복원하지 못했습니다.");
                    } finally {
                      setExamBusy(false);
                    }
                  }}
                >
                  복원
                </button>
                <button
                  className="ghost-btn"
                  style={{ color: "#be123c", borderColor: "#fecdd3" }}
                  disabled={examBusy}
                  onClick={async () => {
                    if (!window.confirm(`「${exam.title}」를 영구 삭제할까요?\n\n제출 기록까지 모두 지워지고 되돌릴 수 없어요. 먼저 설정에서 백업을 내려받는 걸 권해요.`)) return;
                    setExamBusy(true);
                    try {
                      await fetchJson("/api/teacher/exams", {
                        method: "DELETE",
                        body: JSON.stringify({ examId: exam.id, confirm: true, permanent: true }),
                      });
                      setNotice("회차를 영구 삭제했어요.");
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "삭제하지 못했습니다.");
                    } finally {
                      setExamBusy(false);
                    }
                  }}
                >
                  영구 삭제
                </button>
              </span>
            </div>
          ))}
        </section>
      )}

      {live && pending.length > 0 && (
        <section className="card form-card">
          <h2>서답형 채점 확인 대기 ({pending.length}건)</h2>
          {pending.map((sub) => (
            <div key={sub.id} className="pending-block">
              <b>{sub.studentName}</b> · {sub.examTitle}{sub.sectionName ? ` ${sub.sectionName}` : ""} · 현재 {sub.score}/{sub.maxScore}점
              {sub.pendingAnswers.map((a) => (
                <div key={a.id} className="pending-row">
                  <span>
                    {a.label} · {a.qtype} · 학생 답 “{a.answer || "(무답)"}” · 모범답안 “{a.correctAnswer || "(없음)"}” ({a.points}점)
                    {a.rubric && <span className="meta" style={{ display: "block", marginTop: 4 }}>채점 기준: {a.rubric}</span>}
                  </span>
                  <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <input
                      type="number"
                      min={0}
                      max={a.points}
                      step={0.5}
                      aria-label={`${a.label} 부분점수`}
                      placeholder={`0~${a.points}`}
                      value={reviewScores[a.id] ?? ""}
                      onChange={(e) => setReviewScores((prev) => ({ ...prev, [a.id]: e.target.value }))}
                      style={{ width: 84, border: "1px solid var(--line)", borderRadius: 10, padding: "9px 10px" }}
                    />
                    <button
                      className="ghost-btn"
                      onClick={async () => {
                        const score = Number(reviewScores[a.id]);
                        if (reviewScores[a.id] === undefined || reviewScores[a.id] === "" || !Number.isFinite(score)) {
                          setNotice("부분점수를 먼저 입력하세요.");
                          return;
                        }
                        try {
                          await fetchJson("/api/teacher/review", {
                            method: "POST",
                            body: JSON.stringify({ submissionId: sub.id, decisions: { [a.id]: score } }),
                          });
                          setNotice("부분점수를 반영했어요.");
                          await onChanged();
                        } catch (err) {
                          setNotice(err instanceof Error ? err.message : "반영하지 못했습니다.");
                        }
                      }}
                    >
                      부분점수 저장
                    </button>
                    {[true, false].map((correct) => (
                      <button
                        key={String(correct)}
                        className="ghost-btn"
                        onClick={async () => {
                          try {
                            await fetchJson("/api/teacher/review", {
                              method: "POST",
                              body: JSON.stringify({ submissionId: sub.id, decisions: { [a.id]: correct } }),
                            });
                            setNotice("채점을 반영했어요.");
                            await onChanged();
                          } catch (err) {
                            setNotice(err instanceof Error ? err.message : "반영하지 못했습니다.");
                          }
                        }}
                      >
                        {correct ? "만점" : "0점"}
                      </button>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </section>
      )}

      {live && (
        <section className="card form-card">
          <h2>최근 제출 · AI 약점 분석</h2>
          {data.submissions.length === 0 && <p className="empty-note">아직 제출이 없어요.</p>}
          {data.submissions.slice(0, 10).map((sub) => (
            <div key={sub.id} className="pending-block">
              <div className="pending-row">
                <span>
                  <b>{sub.studentName}</b> · {sub.examTitle}{sub.sectionName ? ` ${sub.sectionName}` : ""} · {sub.score}/{sub.maxScore}점
                  {sub.needsReview ? " · 서답 확인 대기" : ""}
                </span>
                <button
                  className="ghost-btn"
                  disabled={analysisBusy === sub.id}
                  onClick={async () => {
                    setAnalysisBusy(sub.id);
                    try {
                      const body = await fetchJson("/api/teacher/analysis", {
                        method: "POST",
                        body: JSON.stringify({ studentId: sub.studentId, examId: sub.examId }),
                      });
                      setAnalysisResult((prev) => ({
                        ...prev,
                        [sub.id]: formatWeaknessAnalysis(body.analysis as WeaknessAnalysisView),
                      }));
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "분석하지 못했습니다.");
                    } finally {
                      setAnalysisBusy(null);
                    }
                  }}
                >
                  {analysisBusy === sub.id ? "분석 중…" : "AI 약점 분석"}
                </button>
              </div>
              {analysisResult[sub.id] && <pre className="analysis-text">{analysisResult[sub.id]}</pre>}
            </div>
          ))}
          {!data.aiConfigured && <p className="empty-note">AI 분석이 연결되지 않으면 통계 기반 약점 분석으로 표시돼요.</p>}
        </section>
      )}
    </>
  );
}

/** 답안 임시저장 (브라우저 로컬, 학생+회차 단위 키라 다른 학생과 섞이지 않음) */
function draftKey(studentId: number, examId: number, sectionId?: number | null) {
  return sectionId ? `exam-draft:${studentId}:${examId}:${sectionId}` : `exam-draft:${studentId}:${examId}`;
}
function loadDraft(studentId: number, examId: number, sectionId?: number | null): { answers: Record<number, string>; savedAt: string } | null {
  try {
    const raw = window.localStorage.getItem(draftKey(studentId, examId, sectionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { answers?: Record<string, string>; savedAt?: string };
    if (!parsed.answers) return null;
    return {
      answers: Object.fromEntries(Object.entries(parsed.answers).map(([k, v]) => [Number(k), String(v)])),
      savedAt: String(parsed.savedAt ?? ""),
    };
  } catch {
    return null;
  }
}
function saveDraft(studentId: number, examId: number, answers: Record<number, string>, sectionId?: number | null) {
  try {
    window.localStorage.setItem(
      draftKey(studentId, examId, sectionId),
      JSON.stringify({ answers, savedAt: new Date().toISOString() }),
    );
  } catch { /* 저장소 가득 참 등 무시 */ }
}
function clearDraft(studentId: number, examId: number, sectionId?: number | null) {
  try { window.localStorage.removeItem(draftKey(studentId, examId, sectionId)); } catch { /* 무시 */ }
}
function clearStudentDrafts(studentId: number) {
  try {
    const prefix = `exam-draft:${studentId}:`;
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix)) window.localStorage.removeItem(key);
    }
  } catch { /* 무시 */ }
}

function StudentMode({
  live,
  initialStudent,
  onBack,
  onSessionChange,
}: {
  live: boolean;
  initialStudent: { id: number; name: string; school: string } | null;
  onBack: () => void;
  onSessionChange: () => Promise<unknown>;
}) {
  const [student, setStudent] = useState(initialStudent);
  const [loginId, setLoginId] = useState("");
  const [error, setError] = useState("");
  const [exams, setExams] = useState<StudentExam[] | null>(null);
  const [exam, setExam] = useState<StudentExam | null>(null);
  const [baseExam, setBaseExam] = useState<StudentExam | null>(null);
  const [sectionId, setSectionId] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [loginBusy, setLoginBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [draftNotice, setDraftNotice] = useState("");
  const [selectionNotice, setSelectionNotice] = useState("");
  const [stats, setStats] = useState<StudentStats | null>(null);
  const [result, setResult] = useState<null | {
    score: number;
    maxScore: number;
    needsReview: boolean;
    details: { label: string; kind?: string; qtype?: string; myAnswer?: string; isCorrect: boolean; needsReview: boolean }[];
  }>(null);

  const sampleExam: StudentExam = useMemo(
    () => ({
      id: 0,
      title: "기말 대비 실전모의고사 (샘플)",
      school: "",
      isOpen: true,
      deadlineAt: null,
      alreadySubmitted: false,
      sections: [],
      submission: null,
      questions: answerKey.map((_, i) => ({
        id: i + 1,
        number: i + 1,
        label: String(i + 1),
        kind: "객관식",
        qtype: "기타",
        points: 3,
        answerCount: 1,
      })),
    }),
    [],
  );

  const loadExams = useCallback(async () => {
    const body = await fetchJson("/api/student/exams");
    setExams(body.exams as StudentExam[]);
  }, []);

  useEffect(() => {
    if (student && !exam && !stats) {
      fetchJson("/api/student/stats")
        .then((body) => setStats(body.stats as StudentStats))
        .catch(() => undefined);
    }
  }, [student, exam, stats, live]);

  useEffect(() => {
    if (live && student && !exams && !exam) {
      loadExams().catch((err) => {
        if ((err as { status?: number })?.status === 401) {
          setStudent(null);
          setExams(null);
          setError("로그인이 만료됐어요. 다시 로그인해주세요.");
          return;
        }
        setError(err instanceof Error ? err.message : "회차를 불러오지 못했습니다.");
      });
    }
  }, [live, student, exams, exam, loadExams]);

  const startExam = (next: StudentExam, section?: StudentExamSection) => {
    if (next.sections.length > 0 && !section) {
      // DAY 선택 화면으로 간다.
      setBaseExam(next);
      setExam(next);
      setSectionId(null);
      setResult(null);
      setError("");
      return;
    }
    const active: StudentExam = section
      ? {
          ...next,
          title: `${next.title} ${section.name}`,
          isOpen: section.isOpen,
          deadlineAt: section.deadlineAt,
          questions: section.questions,
          submission: section.submission,
          alreadySubmitted: Boolean(section.submission),
        }
      : next;
    setBaseExam(next);
    setSectionId(section?.id ?? null);
    setExam(active);
    const editable = !active.submission || active.submission.editable;
    const draft = editable && student ? loadDraft(student.id, next.id, section?.id ?? null) : null;
    const draftCount = draft ? Object.values(draft.answers).filter((v) => String(v).trim() !== "").length : 0;
    if (draft && draftCount > 0) {
      setAnswers(draft.answers);
      setDraftNotice(
        `임시저장된 답안을 불러왔어요${draft.savedAt ? ` (${formatSubmittedAt(draft.savedAt)} 저장)` : ""}. 이어서 입력하세요.`,
      );
    } else {
      setAnswers(
        active.submission
          ? Object.fromEntries(Object.entries(active.submission.answers).map(([k, v]) => [Number(k), v]))
          : {},
      );
      setDraftNotice("");
    }
    setReadOnly(Boolean(active.submission && !active.submission.editable));
    setConfirming(false);
    setResult(null);
    setError("");
    setSelectionNotice("");
  };

  const answeredCount = exam
    ? exam.questions.filter((q) => isQuestionComplete(q, answers)).length
    : 0;
  const unanswered = exam ? exam.questions.length - answeredCount : 0;

  // 입력 중 자동 임시저장 (제출 전, 수정 가능한 회차만)
  useEffect(() => {
    if (!exam || !student || readOnly || result) return;
    // 복수 정답을 일부만 고른 상태도 임시저장해야 새로고침 후 이어서 고를 수 있다.
    if (!Object.values(answers).some((value) => String(value).trim() !== "")) return;
    saveDraft(student.id, baseExam?.id ?? exam.id, answers, sectionId);
  }, [answers, exam, student, readOnly, result]);


  const jumpToQuestion = (question: StudentExam["questions"][number]) => {
    const target = document.getElementById(`question-${question.id}`);
    if (!target) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    const focusTarget =
      target instanceof HTMLTextAreaElement
        ? target
        : target.querySelector<HTMLButtonElement>("button:not(:disabled)");
    (focusTarget ?? target).focus({ preventScroll: true });
  };

  const submit = async () => {
    if (!exam || submitBusy) return;
    const incompleteMultiIndex = exam.questions.findIndex((q) => {
      if (q.kind === "서답형" || (q.answerCount || 1) <= 1) return false;
      const selectedCount = objectiveSelections(answers[q.id]).length;
      return selectedCount > 0 && selectedCount !== q.answerCount;
    });
    if (incompleteMultiIndex !== -1) {
      const q = exam.questions[incompleteMultiIndex];
      const selectedCount = objectiveSelections(answers[q.id]).length;
      setConfirming(false);
      jumpToQuestion(q);
      setSelectionNotice(
        selectedCount < q.answerCount
          ? `${q.label}번은 정답 ${q.answerCount}개를 모두 골라야 해요. 현재 ${selectedCount}개만 골랐어요.`
          : `${q.label}번은 정답 ${q.answerCount}개만 골라야 해요. 현재 ${selectedCount}개를 골랐어요.`,
      );
      return;
    }
    if (unanswered > 0 && !confirming) {
      setConfirming(true);
      return;
    }
    setError("");
    setSubmitBusy(true);
    try {
      if (!live) {
        const details = exam.questions.map((q, i) => ({
          label: q.label,
          kind: q.kind,
          qtype: q.qtype,
          myAnswer: answers[q.id] ?? "",
          isCorrect: Number(answers[q.id]) === answerKey[i],
          needsReview: false,
        }));
        const correct = details.filter((d) => d.isCorrect).length;
        if (student) clearDraft(student.id, baseExam?.id ?? exam.id, sectionId);
        setDraftNotice("");
        setResult({
          score: Math.round((correct / exam.questions.length) * 100),
          maxScore: 100,
          needsReview: false,
          details,
        });
        return;
      }
      const body = await fetchJson("/api/student/submit", {
        method: "POST",
        body: JSON.stringify({ examId: baseExam?.id ?? exam.id, sectionId, answers }),
      });
      if (student) clearDraft(student.id, baseExam?.id ?? exam.id, sectionId);
      setDraftNotice("");
      setStats(null);
      setResult({
        score: Number(body.score),
        maxScore: Number(body.maxScore),
        needsReview: Boolean(body.needsReview),
        details: body.details as { label: string; isCorrect: boolean; needsReview: boolean }[],
      });
      setExams(null);
    } catch (err) {
      if ((err as { status?: number })?.status === 401) {
        setStudent(null);
        setExam(null);
        setExams(null);
        setError("로그인이 만료됐어요. 다시 로그인한 뒤 답안을 다시 입력해 주세요.");
        return;
      }
      setError(err instanceof Error ? err.message : "제출하지 못했습니다.");
    } finally {
      setSubmitBusy(false);
    }
  };

  return (
    <div className="student-shell">
      <div className={`phone ${exam && !result && !(exam.sections.length > 0 && !sectionId) ? "omr-phone" : ""}`}>
        {!student && !exam ? (
          <>
            <div className="phone-top">
              <button aria-label="선생님 화면으로" onClick={onBack}>‹</button>
              <span />
            </div>
            <div className="login-hero">
              <div className="logo-mark"><Icon name="cap" size={26} /></div>
              <h1>학생 로그인</h1>
              <p>선생님께 받은 아이디만 입력하면 로그인돼요.</p>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (loginBusy) return;
                setError("");
                setLoginBusy(true);
                try {
                  if (!live) {
                    setStudent({ id: 0, name: "샘플 학생", school: "" });
                    startExam(sampleExam);
                    return;
                  }
                  const body = await fetchJson("/api/student/login", {
                    method: "POST",
                    body: JSON.stringify({ loginId }),
                  });
                  setStudent(body.student as { id: number; name: string; school: string });
                  await onSessionChange();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "로그인하지 못했습니다.");
                } finally {
                  setLoginBusy(false);
                }
              }}
            >
              <div className="field">
                <label htmlFor="login-id">아이디</label>
                <input id="login-id" value={loginId} disabled={loginBusy} onChange={(e) => setLoginId(e.target.value)} placeholder="예: minju01" autoComplete="username" />
              </div>
              {error && <div className="warn" role="alert">{error}</div>}
              <button className="full-btn" type="submit" disabled={loginBusy}>{loginBusy ? "확인 중…" : "로그인"}</button>
            </form>
            <p className="login-hint">아이디를 잊었으면 선생님께 확인하세요.</p>
            {!live && (
              <p className="login-hint">샘플 모드라 아무 값이나 넣어도 답안 화면으로 넘어가요.<br />실제 데이터에서는 등록된 학생 아이디가 필요해요.</p>
            )}
          </>
        ) : result && exam ? (
          <>
            <div className="phone-top">
              <button aria-label="처음으로" onClick={() => { setResult(null); setExam(null); }}>‹</button>
              <h1>채점 결과</h1>
              <span style={{ width: 44 }} />
            </div>
            <div className="result">
              <div className="score">{result.score}점</div>
              <p style={{ color: "var(--muted)" }}>
                {result.maxScore}점 만점 · {exam.questions.length}문항 중 {result.details.filter((d) => d.isCorrect).length}문항 정답
                {result.needsReview ? " · 서답형은 선생님 확인 후 확정돼요" : ""}
              </p>
            </div>
            {result.needsReview && (
              <div className="notice" role="status" aria-live="polite">서술형 답안은 선생님 확인 후 점수가 반영돼요. 지금 점수는 객관식 기준이에요.</div>
            )}
            {result.details.some((d) => !d.isCorrect) && (
              <div className="wrong-list">
                <h2>틀린 문항</h2>
                {result.details.filter((d) => !d.isCorrect).map((d, i) => (
                  <div className="list-row" key={i}>
                    <div>
                      <b>{d.label}번{d.qtype ? ` · ${d.qtype}` : ""}{d.kind === "서답형" ? " · 서술형" : ""}</b>
                      <div className="meta">
                        내 답: {d.myAnswer ? (d.kind === "객관식" ? formatObjectiveSelections(d.myAnswer) : d.myAnswer) : "(무답)"}
                        {d.needsReview ? " · 선생님 확인 대기" : ""}
                      </div>
                    </div>
                  </div>
                ))}
                <p className="empty-note">틀린 문항은 종이 시험지와 함께 복습해 보세요.</p>
              </div>
            )}
            <div className="result-grid">
              {result.details.map((d, i) => (
                <span key={i} className={`result-chip ${d.needsReview ? "blank" : d.isCorrect ? "ok" : "no"}`}>{d.label}</span>
              ))}
            </div>
            <button className="full-btn" onClick={() => { setResult(null); setExam(null); }}>
              {live ? "회차 목록으로" : "선생님 화면으로 돌아가기"}
            </button>
            {!live && (
              <button className="ghost-btn full-ghost" onClick={onBack}>선생님 화면으로</button>
            )}
          </>
        ) : exam && exam.sections.length > 0 && !sectionId ? (
          <>
            <div className="phone-top">
              <button aria-label="회차 목록으로" onClick={() => { setExam(null); setBaseExam(null); }}>‹</button>
              <span className="phone-title">DAY 선택</span>
              <span style={{ width: 44 }} />
            </div>
            <div className="exam-heading">
              <small>{exam.school ? `${exam.school} · ` : ""}{exam.title}</small>
              <h1>오늘 할 DAY를 선택하세요</h1>
            </div>
            <p className="meta">문제는 종이 자료를 보세요. ENGRAM은 이전 DAY를 제출하면 다음 DAY가 열려요.</p>
            {exam.sections.map((section) => {
              const d = deadlineInfo(section.deadlineAt);
              const disabled = !section.isOpen && !section.submission;
              return (
                <button
                  key={section.id}
                  className="exam-pick"
                  disabled={disabled}
                  onClick={() => startExam(exam, section)}
                >
                  <span>
                    <b>{section.name}</b>
                    <small>
                      {section.startNumber}~{section.endNumber}번 · {section.questions.length}문항
                      {section.submission
                        ? ` · ${formatSubmittedAt(section.submission.submittedAt)} 제출 · ${section.submission.score}/${section.submission.maxScore}점`
                        : ""}
                      {section.isOpen ? ` · ${homeworkDeadline(section.deadlineAt)}` : ` · ${section.closedReason}`}
                      {d?.overdue && section.isOpen ? " · 마감 지남" : ""}
                    </small>
                  </span>
                  <span className={`status ${section.submission ? "done" : ""}`}>
                    {section.submission
                      ? section.submission.editable ? "답안 확인·수정" : "답안 확인"
                      : section.isCurrent && section.isOpen ? "숙제 하기"
                      : section.sequentialLocked ? "잠김"
                      : section.isOpen ? "답안 입력" : "닫힘"}
                  </span>
                </button>
              );
            })}
          </>
        ) : exam ? (
          <>
            <div className="phone-top exam-top">
              <button aria-label="회차 목록으로" onClick={() => { if (baseExam && baseExam.sections.length > 0) { setExam(baseExam); setSectionId(null); } else setExam(null); }}>‹</button>
              <span />
            </div>
            <div className="exam-heading omr-heading">
              <div className="omr-heading-text">
                <small>{exam.school ? `${exam.school} · ` : ""}{exam.title}</small>
                <h1>{readOnly ? "내 답안 확인" : exam.submission ? "답안 수정" : "답안 입력"}</h1>
              </div>
              <div className="omr-count" aria-label={`답한 문항 ${answeredCount}개, 전체 ${exam.questions.length}개`}>
                <b>{answeredCount}</b><span>/{exam.questions.length}</span>
              </div>
            </div>
            {(() => { const d = deadlineInfo(exam.deadlineAt); return d && exam.isOpen ? (
              <div className={d.urgent || d.overdue ? "warn" : "notice"} role="status" aria-live="polite">{d.label}{d.urgent ? " · 마감 임박이에요" : ""}</div>
            ) : null; })()}
            {draftNotice && !readOnly && <div className="notice" role="status" aria-live="polite">{draftNotice}</div>}
            {!readOnly && <p className="meta">입력한 답은 이 기기에 자동 임시저장돼요. 새로고침해도 이어서 입력할 수 있어요.</p>}
            {exam.submission && (
              <div className="notice" role="status" aria-live="polite">
                {formatSubmittedAt(exam.submission.submittedAt)} 제출 · {exam.submission.score}/{exam.submission.maxScore}점
                {exam.submission.needsReview ? " · 서술형 확인 대기" : ""}
                {readOnly ? ` · ${exam.submission.editBlockedReason}` : " · 회차가 열려 있는 동안 수정할 수 있어요."}
              </div>
            )}
            {exam.submission && exam.submission.details.some((d) => !d.isCorrect) && (
              <div className="wrong-list">
                <h2>틀린 문항</h2>
                {exam.submission.details.filter((d) => !d.isCorrect).map((d) => (
                  <div className="list-row" key={d.questionId}>
                    <div>
                      <b>{d.label}번 · {d.qtype}{d.kind === "서답형" ? " · 서술형" : ""}</b>
                      <div className="meta">
                        내 답: {d.myAnswer ? (d.kind === "객관식" ? formatObjectiveSelections(d.myAnswer) : d.myAnswer) : "(무답)"}
                        {d.needsReview ? " · 선생님 확인 대기" : ""}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="omr-progress" aria-hidden="true">
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${exam.questions.length ? (answeredCount / exam.questions.length) * 100 : 0}%` }} />
              </div>
              <span>{answeredCount === exam.questions.length ? "모두 답했어요" : `${exam.questions.length - answeredCount}문항 남았어요`}</span>
            </div>
            {selectionNotice && <div className="warn" role="alert">{selectionNotice}</div>}
            <div className="omr-sheet" aria-label="OMR 답안지">
              <div className="omr-head">
                <span>문항</span>
                <span>①</span><span>②</span><span>③</span><span>④</span><span>⑤</span>
                <span>상태</span>
              </div>
              {exam.questions.filter((q) => q.kind !== "서답형").map((q) => {
                const required = Math.max(1, q.answerCount || 1);
                const selected = objectiveSelections(answers[q.id]);
                const complete = isQuestionComplete(q, answers);
                const missing = confirming && !complete;
                return (
                  <div key={q.id} id={`question-${q.id}`} tabIndex={-1} className={`omr-row ${complete ? "complete" : ""} ${missing ? "missing" : ""}`}>
                    <div className="omr-number">
                      <b>{q.label}</b>
                      {required > 1 && <small>{required}개 선택</small>}
                    </div>
                    {[1, 2, 3, 4, 5].map((n) => {
                      const isSelected = selected.includes(n);
                      return (
                        <button
                          key={n}
                          type="button"
                          disabled={readOnly || submitBusy}
                          aria-pressed={isSelected}
                          aria-label={`${q.label}번 ${n}번 선택지${required > 1 ? `, 정답 ${required}개 중 ${selected.length}개 선택됨` : ""}`}
                          className={`omr-bubble ${isSelected ? "selected" : ""}`}
                          onClick={() => {
                            let nextSelected: number[];
                            if (required === 1) {
                              nextSelected = isSelected ? [] : [n];
                            } else if (isSelected) {
                              nextSelected = selected.filter((value) => value !== n);
                            } else if (selected.length >= required) {
                              setSelectionNotice(`${q.label}번은 이미 ${required}개를 골랐어요. 바꾸려면 먼저 고른 답 하나를 눌러 해제하세요.`);
                              return;
                            } else {
                              nextSelected = [...selected, n].sort((a, b) => a - b);
                            }
                            setAnswers((prev) => ({ ...prev, [q.id]: nextSelected.join("") }));
                            setConfirming(false);
                            setSelectionNotice("");
                          }}
                        >
                          <span>{n}</span>
                        </button>
                      );
                    })}
                    <div className={`omr-state ${complete ? "done" : missing ? "missing" : ""}`}>
                      {complete ? "✓" : selected.length > 0 ? `${selected.length}/${required}` : missing ? "!" : "·"}
                    </div>
                  </div>
                );
              })}
            </div>
            {exam.questions.some((q) => q.kind === "서답형") && (
              <div className="written-section">
                <h2>서술형 답안</h2>
                {exam.questions.filter((q) => q.kind === "서답형").map((q) => (
                  <label key={q.id} className={`written-row ${confirming && !isQuestionComplete(q, answers) ? "missing" : ""}`}>
                    <span>{q.label}번 · {q.points}점{confirming && !isQuestionComplete(q, answers) ? " · 미입력" : ""}</span>
                    <textarea
                      id={`question-${q.id}`}
                      className="written-input"
                      rows={4}
                      readOnly={readOnly}
                      disabled={submitBusy}
                      value={answers[q.id] ?? ""}
                      onChange={(e) => {
                        setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }));
                        setConfirming(false);
                        setSelectionNotice("");
                      }}
                      placeholder="여기에 답을 써 주세요. 철자와 띄어쓰기를 확인하세요."
                    />
                  </label>
                ))}
                <p className="written-note">서술형은 제출 후 선생님이 확인해서 점수를 반영해요. 바로 채점되지 않을 수 있어요.</p>
              </div>
            )}
            <div className="submit-dock">
              {error && <div className="warn" role="alert">{error}</div>}
              {unanswered > 0 && confirming && (
                <div className="warn" role="alert">
                  <span className="warn-icon">!</span> 미입력 문항: {exam.questions.filter((q) => !isQuestionComplete(q, answers)).map((q) => `${q.label}번`).join(", ")}
                  <button
                    type="button"
                    className="warn-jump"
                    disabled={submitBusy}
                    onClick={() => {
                      const first = exam.questions.find((q) => !isQuestionComplete(q, answers));
                      if (first) jumpToQuestion(first);
                    }}
                  >
                    첫 미응답으로 이동
                  </button>
                </div>
              )}
              {readOnly ? (
                <button className="full-btn" onClick={() => { setExam(null); setExams(null); }}>회차 목록으로</button>
              ) : (
                <div className="submit-row">
                  <div className="submit-summary">
                    <b>{answeredCount}/{exam.questions.length}</b>
                    <span>{unanswered > 0 ? `${unanswered}문항 남음` : "제출 준비 완료"}</span>
                  </div>
                  <button className="full-btn" type="button" onClick={submit} disabled={submitBusy} aria-live="polite">
                    {submitBusy ? "제출 중…" : confirming && unanswered > 0 ? "그래도 제출" : exam.submission ? "수정 제출" : "제출하기"}
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="phone-top">
              <button aria-label="선생님 화면으로" onClick={onBack}>‹</button>
              <h1>{student?.name}님</h1>
              <span style={{ width: 44 }} />
            </div>
            <p className="meta" style={{ marginTop: 14 }}>풀 회차를 선택하세요. 문제는 종이 시험지를 보세요.</p>
            {exams && exams.some((e) => e.isOpen) && (() => {
              const candidates = [...exams]
                .sort((a, b) => compareEngramTitles(a.title, b.title))
                .filter((e) => e.isOpen)
                .flatMap((e) =>
                  e.sections.length > 0
                    ? [...e.sections]
                        .sort((a, b) => a.startNumber - b.startNumber)
                        .map((section) => ({
                          key: `${e.id}-${section.id}`,
                          title: `${e.title} ${section.name}`,
                          deadlineAt: section.deadlineAt,
                          submitted: Boolean(section.submission),
                          submission: section.submission,
                          isCurrentSequential: section.isCurrent,
                          sequentialLocked: section.sequentialLocked || !section.isOpen,
                          open: () => startExam(e, section),
                        }))
                    : [{
                        key: String(e.id),
                        title: e.title,
                        deadlineAt: e.deadlineAt,
                        submitted: Boolean(e.submission),
                        submission: e.submission,
                        isCurrentSequential: false,
                        sequentialLocked: false,
                        open: () => startExam(e),
                      }],
                );
              const homework = selectCurrentHomework(candidates);
              const remaining = homework.filter((e) => !e.submitted);
              return (
                <section className={`homework-card student-homework ${remaining.length > 0 ? "has-remaining" : ""}`}>
                  <div className="homework-head">
                    <h2>숙제 현황</h2>
                    <span className={`tag ${remaining.length > 0 ? "amber" : "green"}`}>
                      {remaining.length > 0 ? "지금 할 숙제 1개" : "숙제를 다 했어요"}
                    </span>
                  </div>
                  {homework.length === 0 ? (
                    <p className="meta homework-sub">진행 중인 숙제가 없어요.</p>
                  ) : remaining.length === 0 ? (
                    <p className="meta homework-sub">숙제를 제출했어요.</p>
                  ) : (
                    remaining.map((e) => (
                      <button key={e.key} className="homework-row homework-row-btn" onClick={e.open}>
                        <span>
                          <b>{e.title}</b>
                          <span className="meta homework-row-meta">{homeworkDeadline(e.deadlineAt)}</span>
                        </span>
                        <span className="homework-status todo">아직 안 함</span>
                      </button>
                    ))
                  )}
                </section>
              );
            })()}
            {error && <div className="warn" role="alert">{error}</div>}
            {!exams ? (
              <p className="empty-note" role="status" aria-live="polite">회차를 불러오는 중이에요…</p>
            ) : exams.length === 0 ? (
              <p className="empty-note">지금 풀 수 있는 회차가 없어요. 선생님이 회차를 열면 여기에 나타나요.</p>
            ) : (
              [...exams].sort((a, b) => compareEngramTitles(a.title, b.title)).map((e) => (
                <button
                  key={e.id}
                  className="exam-pick"
                  disabled={e.questions.length === 0}
                  onClick={() => startExam(e)}
                >
                  <span>
                    <b>{e.title}</b>
                    <small>
                      {e.school || "전체 학교"} · {e.questions.length}문항
                      {e.sections.length > 0
                        ? ` · DAY ${e.sections.filter((section) => section.submission).length}/${e.sections.length} 제출`
                        : ""}
                      {e.submission
                        ? ` · ${formatSubmittedAt(e.submission.submittedAt)} 제출 · ${e.submission.score}/${e.submission.maxScore}점${e.submission.needsReview ? " · 서술형 확인 중" : ""}`
                        : e.sections.some((section) => section.isCurrent && section.isOpen)
                          ? ""
                          : e.sections.some((section) => section.sequentialLocked)
                            ? " · 이전 DAY 제출 후 열림"
                            : e.isOpen ? "" : " · 마감"}
                      {e.isOpen ? ` · ${homeworkDeadline(e.deadlineAt)}` : ""}
                    </small>
                  </span>
                  <span className={`status ${e.alreadySubmitted ? "done" : ""}`}>
                    {e.submission
                      ? e.submission.editable ? "답안 확인·수정" : "답안 확인"
                      : e.sections.some((section) => section.isCurrent && section.isOpen)
                        ? "숙제 하기"
                        : e.sections.length > 0 && e.sections.every((section) => section.submission)
                          ? "완료"
                          : "DAY 보기"}
                  </span>
                </button>
              ))
            )}
            {stats && (
              <section className="card form-card" style={{ marginTop: 18 }}>
                <h2>내 내신 기록{stats.mode === "sample" ? " (샘플)" : ""}</h2>
                {stats.rounds.length === 0 ? (
                  <p className="empty-note">
                    아직 제출한 내신 회차가 없어요.
                    {stats.trainingRounds.length > 0
                      ? ` ENGRAM·훈련 기록 ${stats.trainingRounds.length}건${stats.trainingAverageRate !== null ? ` · 정답률 ${stats.trainingAverageRate}%` : ""}은 내신 평균과 따로 관리해요.`
                      : " 회차를 제출하면 점수 추이가 여기에 쌓여요."}
                  </p>
                ) : (
                  <>
                    <p className="meta">
                      내신 기록 {stats.rounds.length}건
                      {stats.averageRate !== null ? ` · 평균 정답률 ${stats.averageRate}%` : ""}
                      {stats.trainingRounds.length > 0 ? ` · ENGRAM·훈련 ${stats.trainingRounds.length}건${stats.trainingAverageRate !== null ? ` ${stats.trainingAverageRate}%` : ""} (내신 평균 제외)` : ""}
                      {stats.wrongTotal > 0 ? ` · 누적 오답 ${stats.wrongTotal}문항` : ""}
                    </p>
                    <LineChart data={stats.rounds.map((r) => r.rate)} />
                    {stats.wrongTypes.length > 0 && (
                      <>
                        <h3 style={{ marginTop: 14 }}>유형별 오답</h3>
                        {stats.wrongTypes.map((t) => (
                          <div className="type-bar" key={t.label}>
                            <span>{t.label}</span>
                            <span className="bar-track">
                              <span
                                className="bar-fill"
                                style={{
                                  display: "block",
                                  width: `${Math.round((t.count / Math.max(1, stats.wrongTypes[0].count)) * 100)}%`,
                                  background: "#f43f5e",
                                }}
                              />
                            </span>
                            <b>{t.count}문항</b>
                          </div>
                        ))}
                        <p className="empty-note">오답이 많은 유형부터 복습해 보세요. 틀린 문항은 각 회차 답안 확인에서 볼 수 있어요.</p>
                      </>
                    )}
                  </>
                )}
              </section>
            )}
            <button
              className="ghost-btn full-ghost"
              onClick={async () => {
                if (student) clearStudentDrafts(student.id);
                if (live) await fetchJson("/api/student/logout", { method: "POST" }).catch(() => undefined);
                setStudent(null);
                setStats(null);
                setExams(null);
                await onSessionChange();
              }}
            >
              로그아웃
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function RoleSelect({
  live,
  teacherAuthed,
  student,
  parent,
  onPick,
}: {
  live: boolean;
  teacherAuthed: boolean;
  student: { id: number; name: string; school: string } | null;
  parent: { id: number; name: string; school: string } | null;
  onPick: (mode: Mode) => void;
}) {
  const roles: { mode: Mode; title: string; desc: string; icon: string }[] = [
    {
      mode: "teacher",
      title: "선생님",
      desc: !live
        ? "샘플 대시보드 확인"
        : teacherAuthed
          ? "로그인됨 · 바로 입장"
          : "비밀번호 로그인 · 학생 관리",
      icon: "cap",
    },
    {
      mode: "student",
      title: "학생",
      desc: student ? `${student.name} 학생 로그인됨` : "아이디만으로 답안 입력",
      icon: "clipboard",
    },
    {
      mode: "parent",
      title: "학부모",
      desc: parent
        ? `${parent.name} 학생 리포트 바로 보기`
        : "자녀 아이디만으로 자녀 기록 조회",
      icon: "users",
    },
  ];
  return (
    <div className="student-shell">
      <div className="phone role-phone">
        <div className="login-hero">
          <div className="logo-mark"><Icon name="cap" size={26} /></div>
          <h1>ENGRAM</h1>
          <p>어떤 역할로 들어가실까요?</p>
        </div>
        <div className="role-list">
          {roles.map((role) => (
            <button key={role.mode} className="role-card" onClick={() => onPick(role.mode)}>
              <span className="role-icon"><Icon name={role.icon} size={24} /></span>
              <span className="role-text">
                <b>{role.title}</b>
                <small>{role.desc}</small>
              </span>
              <span className="role-arrow">›</span>
            </button>
          ))}
        </div>
        {!live && <p className="login-hint">샘플 모드예요. 실제 데이터 연결 후 실제 학생 기록이 표시됩니다.</p>}
      </div>
    </div>
  );
}

function ParentMode({
  live,
  initialParent,
  onBack,
  onSessionChange,
}: {
  live: boolean;
  initialParent: { id: number; name: string; school: string } | null;
  onBack: () => void;
  onSessionChange: () => Promise<unknown>;
}) {
  const [parent, setParent] = useState(initialParent);
  const [loginId, setLoginId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<ParentViewData | null>(null);
  const [copied, setCopied] = useState(false);
  const [showAllSubmissions, setShowAllSubmissions] = useState(false);
  const [parentTab, setParentTab] = useState<"progress" | "homework" | "results">("progress");

  const loadView = useCallback(async () => {
    const body = await fetchJson("/api/parent/me");
    setView(body.data as ParentViewData);
  }, []);

  useEffect(() => {
    if ((parent || !live) && !view) {
      // 샘플 모드에서는 로그인 폼을 거치지 않아도 예시 리포트를 바로 보여준다.
      if (live) {
        loadView().catch((err) => {
          if ((err as { status?: number })?.status === 401) {
            setParent(null);
            setError("로그인이 만료됐어요. 다시 로그인해주세요.");
            return;
          }
          setError(err instanceof Error ? err.message : "리포트를 불러오지 못했습니다.");
        });
      }
    }
  }, [live, parent, view, loadView]);

  if (!view) {
    return (
      <div className="student-shell">
        <div className="phone">
          <div className="phone-top">
            <button aria-label="역할 선택으로" onClick={onBack}>‹</button>
            <span />
          </div>
          <div className="login-hero">
            <div className="logo-mark"><Icon name="users" size={26} /></div>
            <h1>학부모 로그인</h1>
            <p>자녀 아이디만 입력하면 자녀 기록을 볼 수 있어요.</p>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError("");
              setBusy(true);
              try {
                if (!live) {
                  await loadView();
                  return;
                }
                const body = await fetchJson("/api/parent/login", {
                  method: "POST",
                  body: JSON.stringify({ loginId }),
                });
                setParent(body.student as { id: number; name: string; school: string });
                await onSessionChange();
                await loadView();
              } catch (err) {
                setError(err instanceof Error ? err.message : "로그인하지 못했습니다.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="field">
              <label htmlFor="parent-login-id">학생 아이디</label>
              <input
                id="parent-login-id"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="예: minju01"
                autoComplete="username"
                disabled={busy}
              />
            </div>
            {error && <div className="warn" role="alert">{error}</div>}
            <button className="full-btn" type="submit" disabled={busy}>{busy ? "확인 중…" : "자녀 리포트 보기"}</button>
          </form>
          <p className="login-hint">자녀 아이디를 잊었으면 선생님께 확인하세요.</p>
          {!live && (
            <p className="login-hint">샘플 모드라 아무 값이나 넣어도 예시 리포트로 넘어가요.<br />실제 데이터에서는 등록된 자녀 아이디가 필요해요.</p>
          )}
        </div>
      </div>
    );
  }

  const child = view.student;
  const latest = view.submissions[0];
  const latestRate = latest && latest.maxScore ? Math.round((latest.score / latest.maxScore) * 1000) / 10 : null;
  const latestEngram = view.submissions.find((s) => s.examTitle.includes("ENGRAM"));
  const latestEngramRate = latestEngram && latestEngram.maxScore
    ? Math.round((latestEngram.score / latestEngram.maxScore) * 100)
    : null;
  const level = child.engramProgress
    ? engramLevel({
        completedDays: child.engramProgress.completed,
        totalDays: child.engramProgress.total,
        accuracy: child.engramAccuracy,
        recentAccuracy: latestEngramRate,
        types: child.engramTypes,
      })
    : null;

  return (
    <div className="parent-shell">
      <div className="parent-wrap">
        <div className="parent-head">
          <button className="back-link" onClick={onBack}>‹ 역할 선택</button>
          <button
            className="ghost-btn"
            onClick={async () => {
              if (live) await fetchJson("/api/parent/logout", { method: "POST" }).catch(() => undefined);
              setParent(null);
              setView(null);
              await onSessionChange();
              onBack();
            }}
          >
            로그아웃
          </button>
        </div>
        {!live && (
          <div className="sample-banner">샘플 모드예요. 아래 수치는 화면 확인용 예시입니다.</div>
        )}
        <div className="parent-identity">
          <h1>{child.name} 학생</h1>
          <span className="meta">{child.school || "학교 미입력"}{child.grade ? ` · ${child.grade}` : ""}</span>
        </div>
        {(() => {
          const homework = selectCurrentHomework(
            [...view.openExams]
              .sort((a, b) => compareEngramTitles(a.title, b.title))
              .map((item) => ({
                ...item,
                isCurrentSequential: engramUnitFromTitle(item.title) !== null && !item.submitted,
              })),
          );
          const remaining = homework.filter((e) => !e.submitted).length;
          return (
            <section className={`card homework-card ${remaining > 0 ? "has-remaining" : ""}`}>
              <div className="homework-head">
                <h2>숙제 현황</h2>
                <span className={`tag ${homework.length === 0 ? "gray" : remaining > 0 ? "amber" : "green"}`}>
                  {homework.length === 0
                    ? "진행 중인 숙제 없음"
                    : remaining > 0
                      ? "지금 할 숙제 1개"
                      : "숙제를 다 했어요"}
                </span>
              </div>
              <p className="meta homework-sub">
                {homework.length === 0
                  ? "선생님이 새 회차를 열면 여기에 나타나요."
                  : remaining > 0
                    ? "숙제 하나만 보여줘요."
                    : "숙제를 제출했어요."}
              </p>
              {homework.map((e) => {
                const d = deadlineInfo(e.deadlineAt);
                return (
                  <div className="homework-row" key={`${e.examId}-${e.sectionId ?? "all"}`}>
                    <div>
                      <b>{e.title}</b>
                      <div className="meta">
                        {homeworkDeadline(e.deadlineAt)}
                        {e.submitted && e.submittedAt ? ` · ${formatSubmittedAt(e.submittedAt)} 제출` : ""}
                      </div>
                    </div>
                    <span className={`homework-status ${e.submitted ? "done" : d?.overdue ? "overdue" : "todo"}`}>
                      {e.submitted ? "제출 완료" : "아직 안 함"}
                    </span>
                  </div>
                );
              })}
            </section>
          );
        })()}

        <div className="parent-tabs" role="tablist" aria-label="학부모 메뉴">
          {([
            ["progress", "진도"],
            ["homework", "숙제"],
            ["results", "결과"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={parentTab === key}
              className={`parent-tab ${parentTab === key ? "active" : ""}`}
              onClick={() => setParentTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {parentTab === "progress" && (!child.engramProgress || child.engramProgress.total === 0 || !level) && (
          <section className="card parent-progress-card">
            <h2>{child.name} 학생 ENGRAM 진도 · 수준</h2>
            <p className="empty-note">
              아직 {child.name} 학생의 ENGRAM 진도 기록이 없어요. 첫 DAY를 제출하면 완료한 DAY와 유형별 수준이 여기에 표시돼요.
              지금 할 숙제는 위 숙제 현황에서 확인할 수 있어요.
            </p>
          </section>
        )}

        {parentTab === "progress" && child.engramProgress && child.engramProgress.total > 0 && level && (
          <section className="card parent-progress-card">
            <div className="parent-progress-head">
              <div>
                <h2>{child.name} 학생 ENGRAM 진도 · 수준</h2>
                <p className="meta">예상 내신 점수와 분리한 유형훈련 수준이에요.</p>
              </div>
              <span className="level-stage">{level.stage}{level.provisional ? " · 잠정" : ""}</span>
            </div>
            <div className="parent-progress-summary">
              <div>
                <small>완료</small>
                <b>{child.engramProgress.completed}<span>/{child.engramProgress.total} DAY</span></b>
              </div>
            </div>
            <div className="bar-track progress-track">
              <span className="bar-fill" style={{ display: "block", width: `${child.engramProgress.total ? Math.round((child.engramProgress.completed / child.engramProgress.total) * 100) : 0}%`, background: "var(--violet)" }} />
            </div>
            <div className="parent-rate-grid">
              <div>
                <small>최근 정답률</small>
                <b>{latestEngramRate !== null ? `${latestEngramRate}%` : "준비 중"}</b>
                <span>{latestEngram ? `${latestEngram.examTitle.replace("ENGRAM ", "")}${latestEngram.sectionName ? ` ${latestEngram.sectionName}` : ""}` : "첫 DAY 제출 후 표시"}</span>
              </div>
              <div>
                <small>누적 정답률</small>
                <b>{child.engramAccuracy !== null ? `${child.engramAccuracy}%` : "준비 중"}</b>
                <span>{level.description}</span>
              </div>
            </div>
            <div className="level-types">
              {level.types.map((t) => (
                <div className="level-type" key={t.label}>
                  <b>{t.label}</b>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${t.accuracy ?? 0}%`, background: t.accuracy !== null ? barColor(t.accuracy) : "#e5e8eb", display: "block" }} />
                  </span>
                  <span className="level-type-value">{t.accuracy !== null ? `${t.accuracy}%` : "시작 전"}</span>
                  <span className={`level-status ${t.status === "강함" ? "strong" : t.status === "보통" ? "normal" : t.status === "보완 필요" ? "weak" : "waiting"}`}>{t.status}</span>
                </div>
              ))}
            </div>
            {view.publishedSummary && (
              <div className="level-comment">
                <b>선생님 학습 코멘트</b>
                <p>{view.publishedSummary}</p>
              </div>
            )}
          </section>
        )}

        {parentTab === "results" && (
        <>
        <section className="banner parent-banner">
          <div className="banner-title">
            <h2><Icon name="users" size={20} /> {child.name} 학생 학습 리포트</h2>
            <span className="live-pill">{child.school || "학교 미입력"}{child.grade ? ` · ${child.grade}` : ""}</span>
          </div>
          <div className="banner-grid">
            <div className="banner-stat">
              <small>최근 점수</small>
              <b>{latest ? `${latest.score}점` : "기록 없음"}</b>
              <span>{latest ? `${latest.examTitle} · 정답률 ${latestRate}%` : "아직 제출한 회차가 없어요"}</span>
            </div>
            <div className="banner-stat">
              <small>내신 평균 정답률</small>
              <b>{child.accuracy !== null ? `${child.accuracy}%` : "기록 없음"}</b>
              <span>
                {child.trend !== null
                  ? `직전 회차 대비 ${child.trend > 0 ? "+" : ""}${child.trend}%p`
                  : `내신 기록 ${child.assessmentCount}건`}
              </span>
            </div>
            <div className="banner-stat">
              <small>예상 내신 점수</small>
              <b>{child.predicted !== null ? `${child.predicted}점` : "기록 없음"}</b>
              <span>{child.range ? `예상 범위 ${child.range[0]}~${child.range[1]}점 · 내신 기록 기준` : "내신 기록이 쌓이면 계산돼요"}</span>
            </div>
          </div>
        </section>

        <div className="chart-grid">
          <section className="card chart-card">
            <ScoreTrendPanel studentName={child.name} history={child.scoreHistory} showClassAverage={false} />
          </section>
          <section className="card chart-card">
            <h2>내신 유형별 약점</h2>
            {child.types.length === 0 ? (
              <p className="empty-note">아직 내신 오답 기록이 없어요.</p>
            ) : (
              <>
                {child.types.map((t) => (
                  <div className="type-bar" key={t.label}>
                    <span>{t.label}</span>
                    <span className="bar-track with-target">
                      <span className="bar-fill" style={{ width: `${t.value}%`, background: barColor(t.value), display: "block" }} />
                    </span>
                    <b>{t.value}%</b>
                  </div>
                ))}
                {child.weak.length > 0 && (
                  <div className="chips">
                    {child.weak.map((w, wi) => <span className={`chip ${wi === 0 ? "chip-strong" : "chip-mild"}`} key={w}>취약 · {w}</span>)}
                  </div>
                )}
                <p className="empty-note">내신 누적 오답 {child.wrongTotal}문항 기준 추정이에요. ENGRAM은 제외됩니다.</p>
              </>
            )}
          </section>
        </div>

        </>
        )}

        {parentTab === "homework" && (
        <section className="card list-card">
          <h2 className="parent-section-title">최근 제출 회차</h2>
          {view.submissions.length === 0 ? (
            <p className="empty-note">아직 제출한 회차가 없어요.</p>
          ) : (
            (showAllSubmissions ? view.submissions : view.submissions.slice(0, 10)).map((s) => (
              <div className="list-row" key={s.id}>
                <div>
                  <b>{s.examTitle}{s.sectionName && !s.examTitle.includes(s.sectionName) ? ` ${s.sectionName}` : ""}</b>
                  <div className="meta">
                    {s.submittedAt ? formatSubmittedAt(s.submittedAt) : "샘플 기록"}
                    {s.needsReview ? " · 서답형 확인 중" : ""}
                  </div>
                </div>
                <span className="dash-score">
                  <b>{s.score}/{s.maxScore}점</b>
                  <small>정답률 {s.maxScore ? Math.round((s.score / s.maxScore) * 1000) / 10 : 0}%</small>
                </span>
              </div>
            ))
          )}
          {view.submissions.length > 10 && (
            <button className="ghost-btn full-ghost" onClick={() => setShowAllSubmissions((v) => !v)}>
              {showAllSubmissions
                ? "최근 10건만 보기"
                : `전체 ${view.submissions.length}건 보기 (더보기)`}
            </button>
          )}
        </section>

        )}

        {parentTab === "results" && (
        <>
        <section className="card list-card">
          <h2 className="parent-section-title">DAY별 정답률 추이</h2>
          {(() => {
            const engramSubs = view.submissions.filter((sub) => sub.examTitle.includes("ENGRAM")).slice().reverse();
            if (engramSubs.length === 0) return <p className="empty-note">첫 DAY를 제출하면 추이가 표시돼요.</p>;
            return (
              <div className="day-trend">
                {engramSubs.map((sub) => {
                  const rate = sub.maxScore ? Math.round((sub.score / sub.maxScore) * 100) : 0;
                  return (
                    <div className="day-trend-col" key={sub.id}>
                      <b>{rate}%</b>
                      <span className="day-trend-bar" style={{ height: `${Math.max(rate, 4)}%`, background: barColor(rate) }} />
                      <small>{sub.sectionName || sub.examTitle.replace("ENGRAM ", "")}</small>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </section>

        <section className="card list-card">
          <h2 className="parent-section-title">오답노트</h2>
          {view.wrongsByType.length === 0 ? (
            <p className="empty-note">아직 틀린 문항이 없어요.</p>
          ) : (
            view.wrongsByType.map((group) => (
              <div className="wrong-group" key={group.type}>
                <b>{group.type} <span className="meta">{group.items.length}문항</span></b>
                <div className="chips">
                  {group.items.map((item, i) => <span className="chip chip-mild" key={`${item}-${i}`}>{item}</span>)}
                </div>
              </div>
            ))
          )}
          <p className="empty-note">틀린 문항 번호만 표시해요. 정답은 수업에서 확인합니다.</p>
        </section>

        <section className="card form-card">
          <div className="detail-head">
            <h2>선생님 리포트</h2>
            <span>
              <button
                className="ghost-btn"
                onClick={async () => {
                  await navigator.clipboard.writeText(view.report);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                리포트 복사
              </button>
              {copied && <span className="copied" role="status" aria-live="polite">복사됐어요</span>}
            </span>
          </div>
          <pre className="analysis-text">{view.report}</pre>
        </section>
        </>
        )}
      </div>
    </div>
  );
}
