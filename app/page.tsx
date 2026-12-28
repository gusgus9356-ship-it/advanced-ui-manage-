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

function KpiMiniChart({ values, kind }: { values: number[]; kind: "bars" | "line" }) {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return null;
  if (kind === "bars") {
    const max = Math.max(...clean, 1);
    const shown = clean.slice(0, 6);
    const bw = 64 / shown.length;
    return (
      <svg className="kpi-chart" viewBox="0 0 64 36" aria-hidden="true">
        {shown.map((v, i) => {
          const h = Math.max(3, (v / max) * 30);
          return <rect key={i} x={i * bw + 2} y={34 - h} width={Math.max(4, bw - 5)} height={h} rx="2.5" fill={v === max ? "#333d4d" : "#d7dde5"} />;
        })}
      </svg>
    );
  }
  if (clean.length < 2) return null;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const points = clean.map((v, i) => `${2 + (i / (clean.length - 1)) * 60},${30 - ((v - min) / Math.max(1, max - min)) * 24}`).join(" ");
  const rising = clean[clean.length - 1] >= clean[0];
  const color = rising ? "#10b981" : "#e11d48";
  return (
    <svg className="kpi-chart" viewBox="0 0 64 36" aria-hidden="true">
      <polyline points={points} fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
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
          <h3>회차 평가 점수</h3>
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
                <text x={padL - 8} y={y(v) + 4} fontSize="11" fill="#8b95a1" textAnchor="end">{v}</text>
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
                <text x={x(i)} y={h - 10} fontSize="11" fill="#8b95a1" textAnchor="middle">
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
  // KPI 미니 차트용 실제 데이터 (학교별 학생 수 / 회차별 평균 정답률 / 학생별 오답·예상점수)
  const schoolCounts = schoolNames.map((name) => students.filter((st) => (st.school || "학교 미입력") === name).length);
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
            <p>{loadError || "불러오는 중이에요…"}</p>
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
          <button className={`icon-btn ${pendingCount > 0 ? "has-dot" : ""}`} aria-label="채점 확인 대기 보기" onClick={() => setView("exams")}><Icon name="bell" size={18} /></button>
          <button className="new-exam-btn" onClick={() => setView("exams")}>새 회차</button>
        </div>
      </header>

      <main className="main">
        {!live && (
          <div className="sample-banner">
            샘플 모드예요. 아래 수치는 화면 확인용 예시이며, Vercel 환경변수
            ({session.missingEnv.join(", ") || "등록 필요"})를 등록하면 실제 Supabase 데이터로 바뀝니다.
          </div>
        )}
        {notice && <div className="notice">{notice}</div>}
        {loadError && <div className="notice error">{loadError}</div>}
        {!data ? (
          <p className="empty-note">데이터를 불러오는 중이에요…</p>
        ) : (
          <>
            {view === "dashboard" && (
              <div className="dash-layout">
                <div className="dash-main">
                  <div className="dash-top-row">
                    <section className="card todo-card">
                      <div className="card-head">
                        <h3>오늘 할 일</h3>
                        <span className="live-pill">1분마다 자동 갱신</span>
                      </div>
                      <button className="todo-row" onClick={() => setView("exams")}>
                        <span className={`todo-check ${pendingCount === 0 ? "done" : ""}`} aria-hidden="true" />
                        <span className="todo-label">서술형 채점 확인</span>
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
                        <span className="todo-label">약점 클리닉 배정</span>
                        <b>{careStudents.length}명</b>
                      </button>
                      <button className="todo-row" onClick={() => setView("exams")}>
                        <span className={`todo-check ${missingTotal === 0 ? "done" : ""}`} aria-hidden="true" />
                        <span className="todo-label">미제출 확인</span>
                        <b>{missingTotal}건</b>
                      </button>
                    </section>
                    <button className="card stat-card" onClick={() => setView("exams")}>
                      <small>채점 대기</small>
                      <b>{pendingCount}건</b>
                      <span>{pendingCount > 0 ? "서답형 확인이 필요해요" : "처리할 항목이 없어요"}</span>
                    </button>
                    <button className="card stat-card" onClick={() => setView("overview")}>
                      <small>집중 케어{careStudents.length > 0 && <span className="care-dot" aria-hidden="true" />}</small>
                      <b>{careStudents.length}명</b>
                      <span>{careStudents.length > 0 ? `${careStudents[0].name} 학생부터 확인` : "집중 관리 대상이 없어요"}</span>
                    </button>
                  </div>

                  <section className="card chart-card dash-section">
                    <h3>제출 현황</h3>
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
                    <h3>학생 현황</h3>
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
                    <h3>최근 제출 목록</h3>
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
            )}


            {view === "overview" && (
              <>
                <div className="page-head">
                  <div>
                    <h1 className="page-title">학습 현황</h1>
                    <p className="page-subtitle">영어 내신 시험 관리 현황</p>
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


                <section className="card textbook-card" aria-label="사용 교재 ENGRAM">
                  <div className="textbook-book" aria-hidden="true">
                    <div className="textbook-spine" />
                    <img src="data:image/jpeg;base64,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" alt="ENGRAM THE TRACE 표지" />
                    <div className="textbook-pages" />
                  </div>
                  <div className="textbook-info">
                    <small>사용 교재</small>
                    <h3>ENGRAM</h3>
                    <p>예비 고2 · 1등급 목표 · 네 유형 × 60문항 = 240문항</p>
                    <div className="textbook-units">
                      <span>UNIT 01 함축</span><span>UNIT 02 순서</span><span>UNIT 03 삽입</span><span>UNIT 04 빈칸</span>
                    </div>
                  </div>
                </section>

                <section className="kpi-row">
                  <div className="card kpi">
                    <div className="kpi-top"><small>전체 학생</small><KpiMiniChart kind="bars" values={schoolCounts} /></div>
                    <b>{filtered.length}명</b>
                    <div className="sub"><span className="up">{school === "전체" ? "3개 학교" : school}</span> 현재 관리 중</div>
                  </div>
                  <div className="card kpi">
                    <div className="kpi-top"><small>내신 평균 정답률</small><KpiMiniChart kind="line" values={roundAverages} /></div>
                    <b>{avgAccuracy === null ? "—" : `${avgAccuracy}%`}</b>
                    <div className="sub">{avgAccuracy === null ? "아직 기록 없음" : <>기록 있는 학생 <span className="up">{withAccuracy.length}명</span> 평균</>}</div>
                  </div>
                  <div className="card kpi">
                    <div className="kpi-top"><small>누적 오답</small><KpiMiniChart kind="bars" values={filtered.map((st) => st.wrongTotal)} /></div>
                    <b>{wrongTotal}개</b>
                    <div className="sub">{filtered.length ? <>학생당 평균 <span className="down">{Math.round(wrongTotal / filtered.length)}개</span></> : "전체 누적"}</div>
                  </div>
                  <div className="card kpi">
                    <div className="kpi-top"><small>예상 내신</small><KpiMiniChart kind="bars" values={withPredicted.map((st) => st.predicted ?? 0)} /></div>
                    <b>{avgPredicted === null ? "—" : `${avgPredicted}점`}</b>
                    <div className="sub">{avgPredicted === null ? "아직 기록 없음" : <>평균 예상 <span className="up">환산점수</span></>}</div>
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
                        <h3><span className="dot" style={{ background: schoolDot[sc] ?? "#9a9ab0" }} />{sc} <span>{group.length}명</span></h3>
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
                      <h3>학교별 평균</h3>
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
                        <h3>전체 유형별 정답률 (약한 순)</h3>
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
                        <h3>정답률 구간 분포</h3>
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
                      <h3>학생별 상세 보기</h3>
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
                  <select className="select" value={selected.id} onChange={(e) => setSelectedId(Number(e.target.value))}>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} · {s.school || "학교 미입력"}{s.grade ? ` · ${s.grade}` : ""}</option>
                    ))}
                  </select>
                  <span>
                    <button className="primary-btn" onClick={copyReport}>▤ 학부모 리포트 복사</button>
                    {copied && <span className="copied">복사됐어요</span>}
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
                    <h3>내신 유형별 정답률 (실제 제출 기준)</h3>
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
                  <h3>최근 오답 내역</h3>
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
                          ? "Supabase 실제 데이터로 동작 중이에요. 서버 라우트에서만 service key로 접근합니다."
                          : `샘플 모드예요. Vercel 환경변수 ${session.missingEnv.join(", ")} 등록 후 재배포하면 실제 데이터로 바뀝니다.`}
                      </div>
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
                    <div><b>AI 오답 분석</b><div className="meta">ANTHROPIC_API_KEY를 Vercel 환경변수에 넣으면 활성화돼요.</div></div>
                    <span className={`status ${session.aiConfigured ? "done" : ""}`}>{session.aiConfigured ? "연결됨" : "키 없음"}</span>
                  </div>
                  <div className="list-row">
                    <div><b>텔레그램 제출 알림</b><div className="meta">학생이 답안을 제출하면 텔레그램 봇으로 알려요. TELEGRAM_BOT_TOKEN과 TELEGRAM_CHAT_ID를 Vercel 환경변수에 넣으면 활성화돼요.</div></div>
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
          {error && <div className="warn">{error}</div>}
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
      <h3>AI 약점 분석</h3>
      <p className="meta">
        버튼을 눌렀을 때만 분석해요. 같은 데이터면 저장된 결과를 먼저 보여주고, 이름·학교·아이디는 외부 AI에 보내지 않아요.
        학부모 공개 중인 분석이 있으면 재생성한 새 분석이 학부모 코멘트와 리포트를 자동으로 교체해요.
        {!aiConfigured && " 현재 ANTHROPIC_API_KEY가 없어 통계 기반 분석으로 표시돼요."}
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
      {error && <div className="warn">{error}</div>}
      {result && (
        <>
          <p className={`analysis-publish-status ${result.published ? "published" : ""}`}>
            {result.published ? "학부모 화면에 공개 중입니다. 재생성하면 새 코멘트와 리포트로 교체됩니다." : "아직 학부모 화면에 공개되지 않았습니다."}
          </p>
          <p className="meta">
            {result.source === "ai" ? "AI 분석" : "통계 기반 분석"}
            {result.cached ? " · 저장된 결과" : ""}
            {result.fallbackReason ? ` · ${result.fallbackReason}` : ""}
            {result.storageNote ? ` · ${result.storageNote}` : ""}
          </p>
          <pre className="analysis-text">{formatWeaknessAnalysis(result.analysis)}</pre>
          <h4 style={{ margin: "18px 0 8px" }}>학부모 리포트</h4>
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
              setNotice("샘플 모드에서는 학생을 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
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
          <h3>학생 로그인 QR</h3>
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
                    setNotice("샘플 모드에서는 학생을 삭제할 수 없습니다. 환경변수를 먼저 등록하세요.");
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
            setNotice("샘플 모드에서는 학생을 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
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
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="새 학생 이름" />
        <select value={newSchool} onChange={(e) => setNewSchool(e.target.value)}>
          <option>대명여고</option><option>금정여고</option><option>용인고</option>
        </select>
        <input value={newGrade} onChange={(e) => setNewGrade(e.target.value)} placeholder="학년" style={{ width: 90 }} />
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
        <h3>verified 파일 자동 등록</h3>
        <p className="meta">
          파이프라인이 만든 verified 파일을 고르면 문항 수와 상관없이 정답·유형·문항별 배점을 읽어요.
          서답형 소문항은 따로 나눠 입력받습니다. 파이프라인 자동 동기화가 켜지면 이 과정도 자동으로 됩니다.
        </p>
        <div className="form-grid">
          <input
            type="file"
            accept=".md,text/markdown,text/plain"
            aria-label="verified markdown 파일"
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
          <select value={examSchool} onChange={(e) => setExamSchool(e.target.value)} aria-label="자동 등록 대상 학교">
            <option>대명여고</option><option>금정여고</option><option>용인고</option><option value="">전체 학교</option>
          </select>
        </div>
        {importPreview && (
          <p className="meta" style={{ margin: "12px 0 0" }}>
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
                          (body.rubricSaved === false ? " 채점 기준 저장은 schema_v8.sql 실행 후부터 됩니다." : ""),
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
        <h3>회차 등록 (정답표)</h3>
        <p className="meta">종이 시험지를 나눠주고 학생은 로그인해서 답만 입력해요. 정답은 24135…처럼 이어서 입력하세요. 이 빠른 입력은 문항마다 정답 1개만 지원해요. 복수 정답 문항은 verified 파일로 등록하세요.</p>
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
              setNotice("샘플 모드에서는 회차를 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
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
                    ? " 단, 마감일은 아직 저장할 수 없어요. Supabase에서 schema_v6.sql을 실행해주세요."
                    : ""),
              );
              await onChanged();
            } catch (err) {
              setNotice(err instanceof Error ? err.message : "등록하지 못했습니다.");
            }
          }}
        >
          <div className="form-grid">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="회차 제목 (예: 기말 1회차)" />
            <select value={examSchool} onChange={(e) => setExamSchool(e.target.value)}>
              <option>대명여고</option><option>금정여고</option><option>용인고</option><option value="">전체 학교</option>
            </select>
            <input value={answerString} onChange={(e) => setAnswerString(e.target.value)} placeholder="객관식 정답 빠른 입력 · 문항당 1개 (예: 24135…)" />
            <input value={qtypes} onChange={(e) => setQtypes(e.target.value)} placeholder="유형 목록 쉼표 구분 (예: 빈칸,어법,삽입…)" />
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
            <textarea
              className="form-textarea"
              value={writtenAnswers}
              onChange={(e) => setWrittenAnswers(e.target.value)}
              placeholder="서답형 모범답안을 한 줄에 하나씩 입력하세요"
              rows={Math.min(12, Math.max(3, writtenCount))}
            />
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
                      `「${exam.title}」 회차를 삭제할까요?\n\n제출 ${exam.submittedCount}건이 연결돼 있어요. 삭제 전 설정 화면에서 백업 내보내기를 해두는 걸 권해요.\nschema_v8 실행 후에는 휴지통으로 이동해 복원할 수 있고, 실행 전에는 제출 기록까지 영구 삭제돼요.`,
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
              <b>DAY 섹션{exam.title.startsWith("ENGRAM UNIT") ? " · 순차 해금 마스터 스위치" : ""}</b>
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
                              setNotice(section.isOpen ? `${section.name} 마스터를 닫았어요.` : `${section.name} 마스터를 열었어요. ENGRAM은 이전 DAY를 제출한 학생에게만 순서대로 열려요.`);
                              await onChanged();
                            } catch (err) {
                              setNotice(err instanceof Error ? err.message : "변경하지 못했습니다.");
                            } finally {
                              setExamBusy(false);
                            }
                          }}
                        >
                          {section.isOpen ? "마스터 닫기" : "마스터 열기"}
                        </button>
                      </>
                    )}
                    <span className={`status ${section.isOpen ? "" : "done"}`}>{section.isOpen ? "마스터 열림" : "마스터 닫힘"}</span>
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
          <h3>서답형 채점 확인 대기 ({pending.length}건)</h3>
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
          <h3>최근 제출 · AI 약점 분석</h3>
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
          {!data.aiConfigured && <p className="empty-note">ANTHROPIC_API_KEY가 없으면 통계 기반 약점 분석으로 표시돼요.</p>}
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
  const [current, setCurrent] = useState(0);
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
    setCurrent(0);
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


  const submit = async () => {
    if (!exam) return;
    const incompleteMultiIndex = exam.questions.findIndex((q) => {
      if (q.kind === "서답형" || (q.answerCount || 1) <= 1) return false;
      const selectedCount = objectiveSelections(answers[q.id]).length;
      return selectedCount > 0 && selectedCount !== q.answerCount;
    });
    if (incompleteMultiIndex !== -1) {
      const q = exam.questions[incompleteMultiIndex];
      const selectedCount = objectiveSelections(answers[q.id]).length;
      setCurrent(incompleteMultiIndex);
      setConfirming(false);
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
                setError("");
                if (!live) {
                  setStudent({ id: 0, name: "샘플 학생", school: "" });
                  startExam(sampleExam);
                  return;
                }
                try {
                  const body = await fetchJson("/api/student/login", {
                    method: "POST",
                    body: JSON.stringify({ loginId }),
                  });
                  setStudent(body.student as { id: number; name: string; school: string });
                  await onSessionChange();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "로그인하지 못했습니다.");
                }
              }}
            >
              <div className="field">
                <label htmlFor="login-id">아이디</label>
                <input id="login-id" value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="예: minju01" autoComplete="username" />
              </div>
              {error && <div className="warn">{error}</div>}
              <button className="full-btn" type="submit">로그인</button>
            </form>
            <p className="login-hint">아이디를 잊었으면 선생님께 확인하세요.</p>
            {!live && (
              <p className="login-hint">샘플 모드라 아무 값이나 넣어도 답안 화면으로 넘어가요.<br />환경변수를 등록하면 실제 학생 계정으로 인증합니다.</p>
            )}
          </>
        ) : result && exam ? (
          <>
            <div className="phone-top">
              <button aria-label="처음으로" onClick={() => { setResult(null); setExam(null); }}>‹</button>
              <h1>채점 결과</h1>
              <span style={{ width: 28 }} />
            </div>
            <div className="result">
              <div className="score">{result.score}점</div>
              <p style={{ color: "var(--muted)" }}>
                {result.maxScore}점 만점 · {exam.questions.length}문항 중 {result.details.filter((d) => d.isCorrect).length}문항 정답
                {result.needsReview ? " · 서답형은 선생님 확인 후 확정돼요" : ""}
              </p>
            </div>
            {result.needsReview && (
              <div className="notice">서술형 답안은 선생님 확인 후 점수가 반영돼요. 지금 점수는 객관식 기준이에요.</div>
            )}
            {result.details.some((d) => !d.isCorrect) && (
              <div className="wrong-list">
                <h3>틀린 문항</h3>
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
              <h1>DAY 선택</h1>
              <span style={{ width: 28 }} />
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
              <div className={d.urgent || d.overdue ? "warn" : "notice"}>{d.label}{d.urgent ? " · 마감 임박이에요" : ""}</div>
            ) : null; })()}
            {draftNotice && !readOnly && <div className="notice">{draftNotice}</div>}
            {!readOnly && <p className="meta">입력한 답은 이 기기에 자동 임시저장돼요. 새로고침해도 이어서 입력할 수 있어요.</p>}
            {exam.submission && (
              <div className="notice">
                {formatSubmittedAt(exam.submission.submittedAt)} 제출 · {exam.submission.score}/{exam.submission.maxScore}점
                {exam.submission.needsReview ? " · 서술형 확인 대기" : ""}
                {readOnly ? ` · ${exam.submission.editBlockedReason}` : " · 회차가 열려 있는 동안 수정할 수 있어요."}
              </div>
            )}
            {exam.submission && exam.submission.details.some((d) => !d.isCorrect) && (
              <div className="wrong-list">
                <h3>틀린 문항</h3>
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
            {selectionNotice && <div className="warn">{selectionNotice}</div>}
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
                  <div key={q.id} className={`omr-row ${complete ? "complete" : ""} ${missing ? "missing" : ""}`}>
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
                          disabled={readOnly}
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
                <h3>서술형 답안</h3>
                {exam.questions.filter((q) => q.kind === "서답형").map((q) => (
                  <label key={q.id} className={`written-row ${confirming && !isQuestionComplete(q, answers) ? "missing" : ""}`}>
                    <span>{q.label}번 · {q.points}점{confirming && !isQuestionComplete(q, answers) ? " · 미입력" : ""}</span>
                    <textarea
                      className="written-input"
                      rows={4}
                      readOnly={readOnly}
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
              {error && <div className="warn">{error}</div>}
              {unanswered > 0 && confirming && (
                <div className="warn">
                  <span className="warn-icon">!</span> 미입력 문항: {exam.questions.filter((q) => !isQuestionComplete(q, answers)).map((q) => `${q.label}번`).join(", ")}
                  <button
                    className="warn-jump"
                    onClick={() => {
                      const first = exam.questions.findIndex((q) => !isQuestionComplete(q, answers));
                      if (first !== -1) setCurrent(first);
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
                  <button className="full-btn" onClick={submit}>
                    {confirming && unanswered > 0 ? "그래도 제출" : exam.submission ? "수정 제출" : "제출하기"}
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
              <span style={{ width: 28 }} />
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
                    <h3>숙제 현황</h3>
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
            {error && <div className="warn">{error}</div>}
            {!exams ? (
              <p className="empty-note">회차를 불러오는 중이에요…</p>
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
                <h3>내 내신 기록{stats.mode === "sample" ? " (샘플)" : ""}</h3>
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
        {!live && <p className="login-hint">샘플 모드예요. 실제 데이터는 환경변수 등록 후 연결됩니다.</p>}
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
              />
            </div>
            {error && <div className="warn">{error}</div>}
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
                <h3>숙제 현황</h3>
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

        {parentTab === "progress" && child.engramProgress && level && (
          <section className="card parent-progress-card">
            <div className="parent-progress-head">
              <div>
                <h3>ENGRAM 진도 · 수준</h3>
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
            <h3>내신 유형별 약점</h3>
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
          <h3 className="parent-section-title">최근 제출 회차</h3>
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
          <h3 className="parent-section-title">DAY별 정답률 추이</h3>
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
          <h3 className="parent-section-title">오답노트</h3>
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
            <h3>선생님 리포트</h3>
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
              {copied && <span className="copied">복사됐어요</span>}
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
