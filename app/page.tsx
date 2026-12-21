"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { answerKey, schools } from "@/lib/data";
import type { DashboardData, StudentExam, StudentSummary } from "@/lib/types";

type View = "dashboard" | "students" | "exams" | "prediction" | "detail" | "settings";
type Mode = "teacher" | "student";

interface SessionInfo {
  mode: "sample" | "live";
  missingEnv: string[];
  teacherAuthed: boolean;
  student: { id: number; name: string; school: string } | null;
  aiConfigured: boolean;
}

const nav: { key: View; label: string; icon: string }[] = [
  { key: "dashboard", label: "대시보드", icon: "⌂" },
  { key: "dashboard", label: "학습 현황", icon: "↗" },
  { key: "students", label: "학생 관리", icon: "◎" },
  { key: "exams", label: "과제 · 시험", icon: "▤" },
  { key: "prediction", label: "내신 점수 예측", icon: "↗" },
  { key: "detail", label: "성적 통계", icon: "▥" },
  { key: "settings", label: "설정", icon: "⚙" },
];

const schoolDot: Record<string, string> = {
  대명여고: "#4f46e5",
  금정여고: "#0f9d63",
  용인고: "#f59e0b",
};

async function fetchJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || body.ok === false) {
    throw new Error(String(body.message ?? `요청 실패 (${res.status})`));
  }
  return body;
}

function initials(name: string) {
  return name.slice(1) || name;
}

function Sparkline({ data, danger }: { data: number[]; danger?: boolean }) {
  if (data.length < 2) return <span className="empty-note">추이 기록 부족</span>;
  const min = Math.min(...data) - 3;
  const max = Math.max(...data) + 3;
  const points = data
    .map((v, i) => `${(i / (data.length - 1)) * 86},${30 - ((v - min) / Math.max(1, max - min)) * 26}`)
    .join(" ");
  const color = danger ? "#e11d48" : "#0f9d63";
  return (
    <svg width="88" height="34" viewBox="0 0 88 34" aria-hidden="true">
      <polyline points={`${points} 86,34 0,34`} fill={color} opacity="0.1" stroke="none" />
      <polyline points={points} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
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
          <polygon points={`${line} ${w - pad},${h - 28} ${pad},${h - 28}`} fill="#4f46e5" opacity="0.1" />
          <polyline points={line} fill="none" stroke="#4f46e5" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {points.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="4.5" fill="#fff" stroke="#4f46e5" strokeWidth="2.5" />
          <text x={x} y={h - 8} fontSize="11" fill="#9a9ab0" textAnchor="middle">{i + 1}회</text>
        </g>
      ))}
    </svg>
  );
}

function barColor(value: number) {
  if (value >= 75) return "#10b981";
  if (value >= 60) return "#f59e0b";
  return "#f43f5e";
}

export default function Home() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState<Mode>("teacher");
  const [view, setView] = useState<View>("dashboard");
  const [navLabel, setNavLabel] = useState("학습 현황");
  const [school, setSchool] = useState<(typeof schools)[number]>("전체");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");

  const live = session?.mode === "live";
  const teacherReady = Boolean(session && (!live || session.teacherAuthed));

  const loadSession = useCallback(async () => {
    const body = await fetchJson("/api/session");
    setSession(body as unknown as SessionInfo);
    return body as unknown as SessionInfo;
  }, []);

  const loadDashboard = useCallback(async () => {
    const body = await fetchJson("/api/teacher/dashboard");
    const next = body.data as DashboardData;
    setData(next);
    setSelectedId((prev) => prev ?? next.students[0]?.id ?? null);
  }, []);

  useEffect(() => {
    loadSession().catch((err) => setLoadError(err instanceof Error ? err.message : "세션을 불러오지 못했습니다."));
  }, [loadSession]);

  useEffect(() => {
    if (teacherReady && !data) {
      loadDashboard().catch((err) => setLoadError(err instanceof Error ? err.message : "데이터를 불러오지 못했습니다."));
    }
  }, [teacherReady, data, loadDashboard]);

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

  if (!session) {
    return (
      <div className="student-shell">
        <div className="phone">
          <div className="login-hero">
            <div className="logo-mark">▣</div>
            <h1>EduDash</h1>
            <p>{loadError || "불러오는 중이에요…"}</p>
          </div>
        </div>
      </div>
    );
  }

  if (mode === "student") {
    return (
      <StudentMode
        live={live}
        initialStudent={session.student}
        onBack={() => setMode("teacher")}
        onSessionChange={loadSession}
      />
    );
  }

  if (live && !session.teacherAuthed) {
    return (
      <TeacherLogin
        onDone={async () => {
          await loadSession();
        }}
        onStudentMode={() => setMode("student")}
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
      <aside className="sidebar">
        <div className="logo">
          <span className="logo-mark">▣</span> EduDash
        </div>
        {nav.map((item, i) => (
          <button
            key={`${item.label}-${i}`}
            className={`nav-item ${navLabel === item.label ? "active" : ""}`}
            onClick={() => { setView(item.key); setNavLabel(item.label); }}
          >
            <span className="nav-icon">{item.icon}</span>
            {item.label}
          </button>
        ))}
        <div className="sidebar-foot">
          <div className="teacher">
            <span className="avatar" style={{ background: "#e0e7ff", width: 38, height: 38, flexBasis: 38 }}>선</span>
            <span>
              Teacher
              <small>영어 내신 관리</small>
            </span>
          </div>
          <button className="student-mode-btn" onClick={() => setMode("student")}>
            학생 화면 보기
          </button>
        </div>
      </aside>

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
              <>
                <div className="eyebrow">Teacher Dashboard</div>
                <h1 className="page-title">학습 현황</h1>
                <div className="head-row">
                  <div className="pills">
                    {schools.map((s) => (
                      <button key={s} className={`pill ${school === s ? "active" : ""}`} onClick={() => setSchool(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                  <div className="refresh">
                    <button aria-label="새로고침" onClick={() => refresh().catch((e) => setNotice(String(e.message ?? e)))}>⟳</button>
                    {live ? "실제 데이터" : "샘플 데이터"}
                  </div>
                </div>

                <section className="banner">
                  <h2>오늘 할 일</h2>
                  <div className="banner-grid">
                    <div className="banner-stat"><small>채점 확인 대기</small><b>{data.banner.pending}건</b></div>
                    <div className="banner-stat"><small>집중 케어 학생</small><b>{data.banner.care}명</b></div>
                    <div className="banner-stat"><small>최근 7일 제출</small><b>{data.banner.recent}건</b></div>
                    <button className="banner-go" onClick={() => setView("exams")}>바로 가기 →</button>
                  </div>
                </section>

                <section className="kpi-row">
                  <div className="card kpi"><small>전체 학생 수</small><b>{filtered.length}명</b><div className="sub">현재 관리 중</div></div>
                  <div className="card kpi"><small>평균 정답률</small><b>{avgAccuracy === null ? "—" : `${avgAccuracy}%`}</b><div className="sub">{avgAccuracy === null ? "아직 기록 없음" : `기록 있는 학생 ${withAccuracy.length}명 평균`}</div></div>
                  <div className="card kpi"><small>누적 오답 문항</small><b>{wrongTotal}개</b><div className="sub">전체 누적</div></div>
                  <div className="card kpi"><small>예상 시험 점수</small><b>{avgPredicted === null ? "—" : `${avgPredicted}점`}</b><div className="sub">{avgPredicted === null ? "아직 기록 없음" : "평균 예상 환산점수"}</div></div>
                </section>

                {filtered.length === 0 ? (
                  <p className="empty-note">등록된 학생이 없어요. 학생 관리에서 추가하세요.</p>
                ) : (
                  <section className="student-grid">
                    {[...filtered]
                      .sort((a, b) => (a.predicted ?? 999) - (b.predicted ?? 999))
                      .map((s) => (
                        <button
                          key={s.id}
                          className={`card student-card ${s.care ? "care" : ""}`}
                          onClick={() => { setSelectedId(s.id); setView("detail"); }}
                        >
                          {s.care && <span className="care-badge">집중 케어</span>}
                          <div className="who">
                            <span className="avatar" style={{ background: s.color }}>{initials(s.name)}</span>
                            <span>
                              <b>{s.name}</b>
                              <small><span className="dot" style={{ background: schoolDot[s.school] ?? "#9a9ab0" }} />{s.school || "학교 미입력"}{s.grade ? ` · ${s.grade}` : ""}</small>
                            </span>
                          </div>
                          <div className="big-acc">
                            <span>
                              <b>{s.accuracy === null ? "—" : `${s.accuracy}%`}</b>
                              {s.trend !== null && (
                                <span className={`trend ${s.trend >= 0 ? "up" : "down"}`}>
                                  {s.trend >= 0 ? "↗" : "↘"} {s.trend >= 0 ? "+" : ""}{s.trend}%p
                                </span>
                              )}
                            </span>
                            <Sparkline data={s.spark} danger={s.care} />
                          </div>
                          <div className="chips">
                            {s.weak.length > 0
                              ? s.weak.map((w) => <span className="chip" key={w}>{w}</span>)
                              : <span className="empty-note">오답 기록 없음</span>}
                          </div>
                          <div className="predicted-line">
                            {s.predicted === null ? "예상 점수 — (기록 없음)" : <>예상 점수 <b>{s.predicted}점</b></>}
                          </div>
                        </button>
                      ))}
                  </section>
                )}
              </>
            )}

            {view === "prediction" && (
              <>
                <div className="eyebrow">Teacher Dashboard / Score Prediction</div>
                <h1 className="page-title">내신 점수 예측</h1>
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
                                  <span className="avatar" style={{ background: s.color }}>{initials(s.name)}</span>
                                  <span><b>{s.name}</b><small>{s.grade || "학년 미입력"}</small></span>
                                </div>
                                <div className="pred-score">
                                  {s.predicted === null || !s.range ? (
                                    <span>기록 없음</span>
                                  ) : (
                                    <>
                                      <b style={{ color: s.predicted >= 80 ? "var(--green)" : s.predicted >= 70 ? "var(--amber)" : "var(--red)" }}>
                                        {s.predicted}<small>/100</small>
                                      </b>
                                      <span>예상 범위 {s.range[0]}~{s.range[1]}점</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              {s.types.length === 0 ? (
                                <p className="empty-note">유형별 기록이 아직 없어요.</p>
                              ) : (
                                s.types.map((t) => (
                                  <div className="bar-row" key={t.label}>
                                    <span>{t.label}</span>
                                    <span className="bar-track"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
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

            {view === "detail" && selected && (
              <>
                <div className="eyebrow">Teacher Dashboard / Student Analytics</div>
                <h1 className="page-title">학생 상세 분석</h1>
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
                  <div className="card kpi"><small>평균 정답률</small><b>{selected.accuracy === null ? "—" : `${selected.accuracy}%`}{selected.trend !== null && <span className={`trend ${selected.trend >= 0 ? "up" : "down"}`}>{selected.trend >= 0 ? "+" : ""}{selected.trend}%p</span>}</b><div className="sub">{selected.accuracy === null ? "아직 기록 없음" : "지난 회차 대비"}</div></div>
                  <div className="card kpi"><small>완료 회차</small><b>{selected.assessmentCount}회</b><div className="sub">누적 기록</div></div>
                  <div className="card kpi"><small>누적 오답</small><b>{selected.wrongTotal}문항</b><div className="sub">전체 누적</div></div>
                </section>
                <section className="chart-grid">
                  <div className="card chart-card">
                    <h3>회차별 정답률 추이</h3>
                    <LineChart data={selected.rounds} />
                  </div>
                  <div className="card chart-card">
                    <h3>유형별 정답률 (오답 비중 추정)</h3>
                    {selected.types.length === 0 ? (
                      <p className="empty-note">유형별 기록이 아직 없어요.</p>
                    ) : (
                      selected.types.map((t) => (
                        <div className="type-bar" key={t.label}>
                          <span>{t.label}</span>
                          <span className="bar-track"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
                          <b style={{ color: barColor(t.value), textAlign: "right" }}>{t.value}%</b>
                        </div>
                      ))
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
                <section className="card table-card">
                  <h3>최근 오답 분석</h3>
                  {data.analyses[selected.id] ? (
                    <pre className="analysis-text">{data.analyses[selected.id]}</pre>
                  ) : (
                    <p className="empty-note">
                      아직 분석이 없어요. 과제·시험 화면의 최근 제출에서 오답 분석을 실행하세요.
                      {!data.aiConfigured && " (ANTHROPIC_API_KEY 등록 필요)"}
                    </p>
                  )}
                </section>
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
                <div className="eyebrow">Teacher Dashboard / Settings</div>
                <h1 className="page-title">설정</h1>
                <section className="card list-card">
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
                    <div><b>학생 로그인</b><div className="meta">학생 관리 화면에서 아이디 발급·비밀번호 초기화를 해요.</div></div>
                    <span className={`status ${live ? "done" : ""}`}>{live ? "사용 가능" : "샘플 모드"}</span>
                  </div>
                  <div className="list-row">
                    <div><b>AI 오답 분석</b><div className="meta">ANTHROPIC_API_KEY를 Vercel 환경변수에 넣으면 활성화돼요.</div></div>
                    <span className={`status ${session.aiConfigured ? "done" : ""}`}>{session.aiConfigured ? "연결됨" : "키 없음"}</span>
                  </div>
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

function TeacherLogin({ onDone, onStudentMode }: { onDone: () => Promise<void>; onStudentMode: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="student-shell">
      <div className="phone">
        <div className="login-hero">
          <div className="logo-mark">▣</div>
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
        <button className="ghost-btn full-ghost" onClick={onStudentMode}>학생 화면으로 가기</button>
      </div>
    </div>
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
  const [issued, setIssued] = useState<Record<number, string>>({});
  const [seeding, setSeeding] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  return (
    <>
      <div className="eyebrow">Teacher Dashboard / Students</div>
      <h1 className="page-title">학생 관리</h1>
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
      <section className="card list-card">
        {students.length === 0 && <p className="empty-note">등록된 학생이 없어요.</p>}
        {students.map((s) => (
          <div className="list-row" key={s.id}>
            <div className="who">
              <span className="avatar" style={{ background: s.color }}>{initials(s.name)}</span>
              <span>
                <b>{s.name}</b>
                <span className="meta" style={{ display: "block" }}>
                  {s.school || "학교 미입력"}{s.grade ? ` · ${s.grade}` : ""} · 로그인 아이디 {s.loginId || "미발급"}
                  {s.accuracy !== null ? ` · 정답률 ${s.accuracy}%` : " · 기록 없음"}
                </span>
                {issued[s.id] && <span className="issued">임시 비밀번호: {issued[s.id]} (지금만 표시돼요)</span>}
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
                        setIssued((prev) => ({ ...prev, [s.id]: String(body.temporaryPassword) }));
                        setNotice(`${s.name} 로그인 계정을 발급했어요.`);
                        await onChanged();
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : "발급하지 못했습니다.");
                      }
                    }}
                  >
                    {s.hasPassword ? "비밀번호 초기화" : "로그인 발급"}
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
  const [writtenAnswers, setWrittenAnswers] = useState("");
  const [analysisBusy, setAnalysisBusy] = useState<number | null>(null);
  const [analysisResult, setAnalysisResult] = useState<Record<number, string>>({});

  const pending = data.submissions.filter((s) => s.needsReview);

  return (
    <>
      <div className="eyebrow">Teacher Dashboard / Exams</div>
      <h1 className="page-title">과제 · 시험</h1>

      <section className="card form-card">
        <h3>회차 등록 (정답표)</h3>
        <p className="meta">종이 시험지를 나눠주고 학생은 로그인해서 답만 입력해요. 정답은 24135…처럼 이어서 입력하세요.</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!live) {
              setNotice("샘플 모드에서는 회차를 저장할 수 없습니다. 환경변수를 먼저 등록하세요.");
              return;
            }
            try {
              const body = await fetchJson("/api/teacher/exams", {
                method: "POST",
                body: JSON.stringify({ title, school: examSchool, answerString, qtypes, writtenCount, writtenAnswers }),
              });
              setTitle("");
              setAnswerString("");
              setQtypes("");
              setWrittenCount(0);
              setWrittenAnswers("");
              setNotice(`회차를 등록했어요 (${body.questionCount}문항).`);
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
            <input value={answerString} onChange={(e) => setAnswerString(e.target.value)} placeholder="객관식 정답 빠른 입력 (예: 24135…)" />
            <input value={qtypes} onChange={(e) => setQtypes(e.target.value)} placeholder="유형 목록 쉼표 구분 (예: 빈칸,어법,삽입…)" />
            <label className="inline-label">
              서답형 개수
              <input type="number" min={0} max={20} value={writtenCount} onChange={(e) => setWrittenCount(Number(e.target.value))} style={{ width: 80 }} />
            </label>
          </div>
          {writtenCount > 0 && (
            <textarea
              className="form-textarea"
              value={writtenAnswers}
              onChange={(e) => setWrittenAnswers(e.target.value)}
              placeholder="서답형 모범답안을 한 줄에 하나씩 입력하세요"
              rows={writtenCount}
            />
          )}
          <button className="primary-btn" type="submit" style={{ marginTop: 14 }}>회차 등록</button>
        </form>
      </section>

      <section className="card list-card">
        {data.exams.length === 0 && <p className="empty-note">등록된 회차가 없어요.</p>}
        {data.exams.map((exam) => (
          <div className="list-row" key={exam.id}>
            <div>
              <b>{exam.title}</b>
              <div className="meta">{exam.school || "전체 학교"} · {exam.questionCount}문항 · 제출 {exam.submittedCount}/{exam.totalStudents}명</div>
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
              <button className="ghost-btn" onClick={onStudentMode}>학생 화면</button>
            </span>
          </div>
        ))}
      </section>

      {live && pending.length > 0 && (
        <section className="card form-card">
          <h3>서답형 채점 확인 대기 ({pending.length}건)</h3>
          {pending.map((sub) => (
            <div key={sub.id} className="pending-block">
              <b>{sub.studentName}</b> · {sub.examTitle} · 현재 {sub.score}/{sub.maxScore}점
              {sub.pendingAnswers.map((a) => (
                <div key={a.id} className="pending-row">
                  <span>
                    서답{a.label.replace("서답", "")} · 학생 답 “{a.answer || "(무답)"}” · 모범답안 “{a.correctAnswer || "(없음)"}” ({a.points}점)
                  </span>
                  <span style={{ display: "flex", gap: 8 }}>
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
                        {correct ? "정답 인정" : "불인정"}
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
          <h3>최근 제출 · 오답 분석</h3>
          {data.submissions.length === 0 && <p className="empty-note">아직 제출이 없어요.</p>}
          {data.submissions.slice(0, 10).map((sub) => (
            <div key={sub.id} className="pending-block">
              <div className="pending-row">
                <span>
                  <b>{sub.studentName}</b> · {sub.examTitle} · {sub.score}/{sub.maxScore}점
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
                        body: JSON.stringify({ submissionId: sub.id }),
                      });
                      setAnalysisResult((prev) => ({ ...prev, [sub.id]: String(body.content ?? "") }));
                      await onChanged();
                    } catch (err) {
                      setNotice(err instanceof Error ? err.message : "분석하지 못했습니다.");
                    } finally {
                      setAnalysisBusy(null);
                    }
                  }}
                >
                  {analysisBusy === sub.id ? "분석 중…" : "Claude 오답 분석"}
                </button>
              </div>
              {analysisResult[sub.id] && <pre className="analysis-text">{analysisResult[sub.id]}</pre>}
            </div>
          ))}
          {!data.aiConfigured && <p className="empty-note">ANTHROPIC_API_KEY가 없으면 분석 대신 안내가 표시돼요.</p>}
        </section>
      )}
    </>
  );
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
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [exams, setExams] = useState<StudentExam[] | null>(null);
  const [exam, setExam] = useState<StudentExam | null>(null);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [current, setCurrent] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<null | {
    score: number;
    maxScore: number;
    needsReview: boolean;
    details: { label: string; isCorrect: boolean; needsReview: boolean }[];
  }>(null);

  const sampleExam: StudentExam = useMemo(
    () => ({
      id: 0,
      title: "기말 대비 실전모의고사 (샘플)",
      school: "",
      alreadySubmitted: false,
      questions: answerKey.map((_, i) => ({
        id: i + 1,
        number: i + 1,
        label: String(i + 1),
        kind: "객관식",
        qtype: "기타",
        points: 3,
      })),
    }),
    [],
  );

  const loadExams = useCallback(async () => {
    const body = await fetchJson("/api/student/exams");
    setExams(body.exams as StudentExam[]);
  }, []);

  useEffect(() => {
    if (live && student && !exams && !exam) {
      loadExams().catch((err) => setError(err instanceof Error ? err.message : "회차를 불러오지 못했습니다."));
    }
  }, [live, student, exams, exam, loadExams]);

  const startExam = (next: StudentExam) => {
    setExam(next);
    setAnswers({});
    setCurrent(0);
    setConfirming(false);
    setResult(null);
    setError("");
  };

  const answeredCount = exam
    ? exam.questions.filter((q) => String(answers[q.id] ?? "").trim() !== "").length
    : 0;
  const unanswered = exam ? exam.questions.length - answeredCount : 0;

  const submit = async () => {
    if (!exam) return;
    if (unanswered > 0 && !confirming) {
      setConfirming(true);
      return;
    }
    setError("");
    try {
      if (!live) {
        const details = exam.questions.map((q, i) => ({
          label: q.label,
          isCorrect: Number(answers[q.id]) === answerKey[i],
          needsReview: false,
        }));
        const correct = details.filter((d) => d.isCorrect).length;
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
        body: JSON.stringify({ examId: exam.id, answers }),
      });
      setResult({
        score: Number(body.score),
        maxScore: Number(body.maxScore),
        needsReview: Boolean(body.needsReview),
        details: body.details as { label: string; isCorrect: boolean; needsReview: boolean }[],
      });
      setExams(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "제출하지 못했습니다.");
    }
  };

  return (
    <div className="student-shell">
      <div className="phone">
        {!student && !exam ? (
          <>
            <div className="phone-top">
              <button aria-label="선생님 화면으로" onClick={onBack}>‹</button>
              <span />
            </div>
            <div className="login-hero">
              <div className="logo-mark">▣</div>
              <h1>학생 로그인</h1>
              <p>선생님께 받은 아이디와 비밀번호로 로그인하세요.</p>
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
                    body: JSON.stringify({ loginId, password }),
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
              <div className="field">
                <label htmlFor="login-pw">비밀번호</label>
                <input id="login-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="비밀번호" autoComplete="current-password" />
              </div>
              {error && <div className="warn">{error}</div>}
              <button className="full-btn" type="submit">로그인</button>
            </form>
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
        ) : exam ? (
          <>
            <div className="phone-top">
              <button aria-label="회차 목록으로" onClick={() => setExam(null)}>‹</button>
              <h1>{exam.title}</h1>
              <span style={{ width: 28 }} />
            </div>
            <div className="progress-head">
              <span>응답 진행률</span>
              <span><b>{answeredCount}</b> / {exam.questions.length}</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${exam.questions.length ? (answeredCount / exam.questions.length) * 100 : 0}%` }} />
            </div>
            <div className="q-grid">
              {exam.questions.map((q, i) => (
                <button
                  key={q.id}
                  className={`q-chip ${String(answers[q.id] ?? "").trim() !== "" ? "answered" : ""} ${current === i ? "current" : ""}`}
                  onClick={() => setCurrent(i)}
                >
                  {q.label}
                </button>
              ))}
            </div>
            {exam.questions[current] && (
              <div className="q-card">
                <h2>{exam.questions[current].label}번</h2>
                <p>
                  {exam.questions[current].kind === "서답형" ? "답을 입력하세요" : "답안을 선택해주세요"}
                  {" · "}{exam.questions[current].points}점
                </p>
                {exam.questions[current].kind === "서답형" ? (
                  <input
                    className="written-input"
                    value={answers[exam.questions[current].id] ?? ""}
                    onChange={(e) => {
                      const qid = exam.questions[current].id;
                      setAnswers((prev) => ({ ...prev, [qid]: e.target.value }));
                      setConfirming(false);
                    }}
                    placeholder="서답형 답 입력"
                  />
                ) : (
                  [1, 2, 3, 4, 5].map((n) => {
                    const q = exam.questions[current];
                    return (
                      <button
                        key={n}
                        className={`option ${answers[q.id] === String(n) ? "selected" : ""}`}
                        onClick={() => {
                          const nextAnswers = { ...answers, [q.id]: String(n) };
                          setAnswers(nextAnswers);
                          setConfirming(false);
                          const next = exam.questions.findIndex(
                            (qq, i) => i > current && String(nextAnswers[qq.id] ?? "").trim() === "",
                          );
                          if (next !== -1) setCurrent(next);
                          else if (current < exam.questions.length - 1) setCurrent(current + 1);
                        }}
                      >
                        <span>{"①②③④⑤"[n - 1]}</span>
                        <span className="radio" />
                      </button>
                    );
                  })
                )}
              </div>
            )}
            {error && <div className="warn">{error}</div>}
            {unanswered > 0 && <div className="warn">⚠ 미응답 문항이 {unanswered}개 남아있습니다.</div>}
            <button className="full-btn" onClick={submit}>
              {confirming && unanswered > 0 ? "그래도 제출하기" : "제출하기"}
            </button>
          </>
        ) : (
          <>
            <div className="phone-top">
              <button aria-label="선생님 화면으로" onClick={onBack}>‹</button>
              <h1>{student?.name}님</h1>
              <span style={{ width: 28 }} />
            </div>
            <p className="meta" style={{ marginTop: 14 }}>풀 회차를 선택하세요. 문제는 종이 시험지를 보세요.</p>
            {error && <div className="warn">{error}</div>}
            {!exams ? (
              <p className="empty-note">회차를 불러오는 중이에요…</p>
            ) : exams.length === 0 ? (
              <p className="empty-note">열린 회차가 없어요.</p>
            ) : (
              exams.map((e) => (
                <button
                  key={e.id}
                  className="exam-pick"
                  disabled={e.alreadySubmitted || e.questions.length === 0}
                  onClick={() => startExam(e)}
                >
                  <span>
                    <b>{e.title}</b>
                    <small>{e.school || "전체 학교"} · {e.questions.length}문항</small>
                  </span>
                  <span className={`status ${e.alreadySubmitted ? "done" : ""}`}>
                    {e.alreadySubmitted ? "제출 완료" : "답안 입력"}
                  </span>
                </button>
              ))
            )}
            <button
              className="ghost-btn full-ghost"
              onClick={async () => {
                if (live) await fetchJson("/api/student/logout", { method: "POST" }).catch(() => undefined);
                setStudent(null);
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
