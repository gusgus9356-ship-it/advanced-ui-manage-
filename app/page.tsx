"use client";

import { useMemo, useState } from "react";
import {
  answerKey,
  exams,
  recentWrongs,
  schools,
  students as seedStudents,
  type School,
  type Student,
} from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/supabase";

type View = "dashboard" | "students" | "exams" | "prediction" | "detail" | "settings";
type Mode = "teacher" | "login" | "answer";

const nav: { key: View; label: string; icon: string }[] = [
  { key: "dashboard", label: "대시보드", icon: "⌂" },
  { key: "dashboard", label: "학습 현황", icon: "↗" },
  { key: "students", label: "학생 관리", icon: "◎" },
  { key: "exams", label: "과제 · 시험", icon: "▤" },
  { key: "prediction", label: "내신 점수 예측", icon: "↗" },
  { key: "detail", label: "성적 통계", icon: "▥" },
  { key: "settings", label: "설정", icon: "⚙" },
];

const schoolDot: Record<School, string> = {
  대명여고: "#4f46e5",
  금정여고: "#0f9d63",
  용인고: "#f59e0b",
};

function initials(name: string) {
  return name.slice(1);
}

function Sparkline({ data, danger }: { data: number[]; danger?: boolean }) {
  const min = Math.min(...data) - 3;
  const max = Math.max(...data) + 3;
  const points = data
    .map((v, i) => `${(i / (data.length - 1)) * 86},${30 - ((v - min) / (max - min)) * 26}`)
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
  const w = 560;
  const h = 220;
  const pad = 34;
  const points = data.map((v, i) => [
    pad + (i / (data.length - 1)) * (w - pad * 2),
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
      <polygon points={`${line} ${w - pad},${h - 28} ${pad},${h - 28}`} fill="#4f46e5" opacity="0.1" />
      <polyline points={line} fill="none" stroke="#4f46e5" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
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
  const [mode, setMode] = useState<Mode>("teacher");
  const [view, setView] = useState<View>("dashboard");
  const [navLabel, setNavLabel] = useState("학습 현황");
  const [school, setSchool] = useState<(typeof schools)[number]>("전체");
  const [students, setStudents] = useState<Student[]>(seedStudents);
  const [selectedId, setSelectedId] = useState(4);
  const [copied, setCopied] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSchool, setNewSchool] = useState<School>("대명여고");

  const filtered = useMemo(
    () => (school === "전체" ? students : students.filter((s) => s.school === school)),
    [school, students],
  );
  const selected = students.find((s) => s.id === selectedId) ?? students[0];
  const avgAccuracy = Math.round(filtered.reduce((a, s) => a + s.accuracy, 0) / Math.max(filtered.length, 1));
  const avgPredicted = (filtered.reduce((a, s) => a + s.predicted, 0) / Math.max(filtered.length, 1)).toFixed(1);
  const wrongTotal = filtered.reduce((a, s) => a + s.wrongTotal, 0);
  const careCount = students.filter((s) => s.care).length;

  if (mode !== "teacher") {
    return <StudentMode mode={mode} setMode={setMode} />;
  }

  const copyReport = async () => {
    const text = `[${selected.name} 학습 리포트]\n학교: ${selected.school}\n평균 정답률: ${selected.accuracy}% (지난 회차 대비 ${selected.trend >= 0 ? "+" : ""}${selected.trend}%p)\n예상 내신 점수: ${selected.predicted}점 (예상 범위 ${selected.range[0]}~${selected.range[1]}점)\n취약 유형: ${selected.weak.join(", ")}\n누적 오답: ${selected.wrongTotal}문항`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* 클립보드 권한이 없으면 조용히 무시 */
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
          <button className="student-mode-btn" onClick={() => setMode("login")}>
            학생 화면 보기
          </button>
        </div>
      </aside>

      <main className="main">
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
                <button aria-label="새로고침" onClick={() => setSchool(school)}>⟳</button>
                마지막 업데이트: 방금 전
              </div>
            </div>

            <section className="banner">
              <h2>오늘 할 일</h2>
              <div className="banner-grid">
                <div className="banner-stat"><small>채점 대기</small><b>14건</b></div>
                <div className="banner-stat"><small>집중 케어 학생</small><b>{careCount}명</b></div>
                <div className="banner-stat"><small>최근 제출</small><b>28건</b></div>
                <button className="banner-go" onClick={() => setView("exams")}>바로 가기 →</button>
              </div>
            </section>

            <section className="kpi-row">
              <div className="card kpi"><small>전체 학생 수</small><b>{filtered.length}명</b><div className="sub">현재 관리 중</div></div>
              <div className="card kpi"><small>평균 정답률</small><b>{avgAccuracy}%</b><div className="sub">지난주 대비 <span className="up">+2.4%p</span></div></div>
              <div className="card kpi"><small>누적 오답 문항</small><b>{wrongTotal}개</b><div className="sub">최근 7일 누적</div></div>
              <div className="card kpi"><small>예상 시험 점수</small><b>{avgPredicted}점</b><div className="sub">평균 예상 환산점수</div></div>
            </section>

            <section className="student-grid">
              {[...filtered].sort((a, b) => a.predicted - b.predicted).map((s) => (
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
                      <small><span className="dot" style={{ background: schoolDot[s.school] }} />{s.school} · {s.grade}</small>
                    </span>
                  </div>
                  <div className="big-acc">
                    <span>
                      <b>{s.accuracy}%</b>
                      <span className={`trend ${s.trend >= 0 ? "up" : "down"}`}>
                        {s.trend >= 0 ? "↗" : "↘"} {s.trend >= 0 ? "+" : ""}{s.trend}%p
                      </span>
                    </span>
                    <Sparkline data={s.spark} danger={s.care} />
                  </div>
                  <div className="chips">
                    {s.weak.map((w) => <span className="chip" key={w}>{w}</span>)}
                  </div>
                  <div className="predicted-line">예상 점수 <b>{s.predicted}점</b></div>
                </button>
              ))}
            </section>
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
              <div className="refresh"><button aria-label="새로고침">⟳</button>마지막 업데이트: 방금 전</div>
            </div>
            {(["대명여고", "금정여고", "용인고"] as School[])
              .filter((sc) => school === "전체" || school === sc)
              .map((sc) => {
                const group = students.filter((s) => s.school === sc);
                return (
                  <section className="school-group" key={sc}>
                    <h3><span className="dot" style={{ background: schoolDot[sc] }} />{sc} <span>{group.length}명</span></h3>
                    <div className="pred-grid">
                      {group.map((s) => {
                        const weakest = [...s.types].sort((a, b) => a.value - b.value)[0];
                        const target = Math.min(95, weakest.value + 15);
                        const gain = Math.max(3, Math.round((target - weakest.value) / 2));
                        return (
                          <article className="card pred-card" key={s.id}>
                            <div className="pred-head">
                              <div className="who">
                                <span className="avatar" style={{ background: s.color }}>{initials(s.name)}</span>
                                <span><b>{s.name}</b><small>{s.grade}</small></span>
                              </div>
                              <div className="pred-score">
                                <b style={{ color: s.predicted >= 80 ? "var(--green)" : s.predicted >= 70 ? "var(--amber)" : "var(--red)" }}>
                                  {s.predicted}<small>/100</small>
                                </b>
                                <span>예상 범위 {s.range[0]}~{s.range[1]}점</span>
                              </div>
                            </div>
                            {s.types.map((t) => (
                              <div className="bar-row" key={t.label}>
                                <span>{t.label}</span>
                                <span className="bar-track"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
                                <b>{t.value}%</b>
                              </div>
                            ))}
                            <div className="boost">🎯 {weakest.label} {target}% 달성 시 +{gain}점 상승</div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
          </>
        )}

        {view === "detail" && (
          <>
            <div className="eyebrow">Teacher Dashboard / Student Analytics</div>
            <h1 className="page-title">학생 상세 분석</h1>
            <div className="detail-head">
              <select className="select" value={selectedId} onChange={(e) => setSelectedId(Number(e.target.value))}>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} · {s.school} · {s.grade}</option>
                ))}
              </select>
              <span>
                <button className="primary-btn" onClick={copyReport}>▤ 리포트 복사</button>
                {copied && <span className="copied">복사됐어요</span>}
              </span>
            </div>
            <section className="kpi-row three">
              <div className="card kpi"><small>평균 정답률</small><b>{selected.accuracy}% <span className={`trend ${selected.trend >= 0 ? "up" : "down"}`}>{selected.trend >= 0 ? "+" : ""}{selected.trend}%p</span></b><div className="sub">지난주 대비</div></div>
              <div className="card kpi"><small>완료 회차</small><b>{selected.rounds.length}회</b><div className="sub">전체 15회 중</div></div>
              <div className="card kpi"><small>누적 오답</small><b>{selected.wrongTotal}문항</b><div className="sub">최근 30일 기준</div></div>
            </section>
            <section className="chart-grid">
              <div className="card chart-card">
                <h3>회차별 정답률 추이</h3>
                <LineChart data={selected.rounds} />
              </div>
              <div className="card chart-card">
                <h3>유형별 정답률</h3>
                {[
                  { label: "주제", value: Math.min(96, selected.accuracy + 14) },
                  { label: "요약", value: Math.min(94, selected.accuracy + 8) },
                  { label: "순서", value: Math.min(92, selected.accuracy + 2) },
                  ...selected.types.slice().reverse(),
                ].map((t) => (
                  <div className="type-bar" key={t.label}>
                    <span>{t.label}</span>
                    <span className="bar-track"><span className="bar-fill" style={{ display: "block", width: `${t.value}%`, background: barColor(t.value) }} /></span>
                    <b style={{ color: barColor(t.value), textAlign: "right" }}>{t.value}%</b>
                  </div>
                ))}
              </div>
            </section>
            <section className="card table-card">
              <h3>최근 오답 내역</h3>
              <table>
                <thead><tr><th>유형</th><th>주제</th><th>문항 수</th><th>메모</th></tr></thead>
                <tbody>
                  {recentWrongs.map((r) => (
                    <tr key={r.type}>
                      <td><span className={`tag ${r.count >= 5 ? "red" : r.count >= 3 ? "amber" : "green"}`}>{r.type}</span></td>
                      <td>{r.topic}</td>
                      <td>{r.count}개</td>
                      <td>{r.memo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}

        {view === "students" && (
          <>
            <div className="eyebrow">Teacher Dashboard / Students</div>
            <h1 className="page-title">학생 관리</h1>
            <div className="pills">
              {schools.map((s) => (
                <button key={s} className={`pill ${school === s ? "active" : ""}`} onClick={() => setSchool(s)}>{s}</button>
              ))}
            </div>
            <section className="card list-card">
              {filtered.map((s) => (
                <div className="list-row" key={s.id}>
                  <div className="who">
                    <span className="avatar" style={{ background: s.color }}>{initials(s.name)}</span>
                    <span>
                      <b>{s.name}</b>
                      <span className="meta" style={{ display: "block" }}>{s.school} · {s.grade} · 로그인 아이디 {s.loginId}</span>
                    </span>
                  </div>
                  <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <span className="status">정답률 {s.accuracy}%</span>
                    <button className="ghost-btn" onClick={() => { setSelectedId(s.id); setView("detail"); }}>상세 보기</button>
                  </span>
                </div>
              ))}
            </section>
            <form
              className="add-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newName.trim()) return;
                setStudents((prev) => [
                  ...prev,
                  {
                    id: Math.max(...prev.map((s) => s.id)) + 1,
                    name: newName.trim(), school: newSchool, grade: "고1", accuracy: 0, trend: 0,
                    predicted: 0, range: [0, 0], weak: [], spark: [0, 0], types: [], rounds: [0],
                    wrongTotal: 0, loginId: "미발급", color: "#e0e7ff",
                  },
                ]);
                setNewName("");
              }}
            >
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="새 학생 이름" />
              <select value={newSchool} onChange={(e) => setNewSchool(e.target.value as School)}>
                <option>대명여고</option><option>금정여고</option><option>용인고</option>
              </select>
              <button className="primary-btn" type="submit">학생 추가</button>
            </form>
            <p className="sample-note">1차 버전은 샘플 데이터로 동작해요. Supabase를 연결하면 실제 학생·기록이 저장됩니다.</p>
          </>
        )}

        {view === "exams" && (
          <>
            <div className="eyebrow">Teacher Dashboard / Exams</div>
            <h1 className="page-title">과제 · 시험</h1>
            <section className="card list-card">
              {exams.map((exam) => (
                <div className="list-row" key={exam.id}>
                  <div>
                    <b>{exam.title}</b>
                    <div className="meta">{exam.school} · {exam.questions}문항 · 제출 {exam.submitted}/{exam.total}명</div>
                  </div>
                  <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <span className={`status ${exam.status === "채점 완료" ? "done" : ""}`}>{exam.status}</span>
                    <button className="ghost-btn" onClick={() => setMode("login")}>학생 화면</button>
                  </span>
                </div>
              ))}
            </section>
            <p className="sample-note">종이 시험지를 나눠주고 학생은 로그인해서 답만 입력하는 흐름이에요.</p>
          </>
        )}

        {view === "settings" && (
          <>
            <div className="eyebrow">Teacher Dashboard / Settings</div>
            <h1 className="page-title">설정</h1>
            <section className="card list-card">
              <div className="list-row">
                <div><b>데이터 연결</b><div className="meta">Supabase 환경변수가 있으면 실제 DB, 없으면 샘플 데이터로 동작해요.</div></div>
                <span className={`status ${isSupabaseConfigured ? "done" : ""}`}>{isSupabaseConfigured ? "연결됨" : "샘플 모드"}</span>
              </div>
              <div className="list-row">
                <div><b>학생 로그인</b><div className="meta">학생별 아이디/비밀번호 발급은 학생 관리 화면에서 해요. (DB 연결 단계에서 활성화)</div></div>
                <span className="status">준비 중</span>
              </div>
              <div className="list-row">
                <div><b>AI 오답 분석</b><div className="meta">ANTHROPIC_API_KEY를 서버 환경변수에 넣으면 활성화돼요.</div></div>
                <span className="status">준비 중</span>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function StudentMode({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [answers, setAnswers] = useState<(number | null)[]>(Array(answerKey.length).fill(null));
  const [current, setCurrent] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<null | { correct: number; score: number }>(null);

  const answered = answers.filter((a) => a !== null).length;
  const unanswered = answerKey.length - answered;

  const submit = () => {
    if (unanswered > 0 && !confirming) {
      setConfirming(true);
      return;
    }
    const correct = answers.filter((a, i) => a === answerKey[i]).length;
    setResult({ correct, score: Math.round((correct / answerKey.length) * 100) });
  };

  return (
    <div className="student-shell">
      <div className="phone">
        {mode === "login" ? (
          <>
            <div className="phone-top">
              <button aria-label="선생님 화면으로" onClick={() => setMode("teacher")}>‹</button>
              <span />
            </div>
            <div className="login-hero">
              <div className="logo-mark">▣</div>
              <h1>학생 로그인</h1>
              <p>선생님께 받은 아이디와 비밀번호로 로그인하세요.</p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMode("answer");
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
              <button className="full-btn" type="submit">로그인</button>
            </form>
            <p className="login-hint">1차 시안이라 아무 값이나 넣어도 답안 화면으로 넘어가요.<br />실제 인증은 Supabase 연결 단계에서 붙습니다.</p>
          </>
        ) : result ? (
          <>
            <div className="phone-top">
              <button aria-label="처음으로" onClick={() => { setResult(null); setAnswers(Array(answerKey.length).fill(null)); setConfirming(false); setMode("teacher"); }}>‹</button>
              <h1>채점 결과</h1>
              <span style={{ width: 28 }} />
            </div>
            <div className="result">
              <div className="score">{result.score}점</div>
              <p style={{ color: "var(--muted)" }}>{answerKey.length}문항 중 {result.correct}문항 정답</p>
            </div>
            <div className="result-grid">
              {answers.map((a, i) => (
                <span key={i} className={`result-chip ${a === null ? "blank" : a === answerKey[i] ? "ok" : "no"}`}>{i + 1}</span>
              ))}
            </div>
            <button className="full-btn" onClick={() => setMode("teacher")}>선생님 화면으로 돌아가기</button>
          </>
        ) : (
          <>
            <div className="phone-top">
              <button aria-label="로그인으로" onClick={() => setMode("login")}>‹</button>
              <h1>기말 대비 실전모의고사</h1>
              <span style={{ width: 28 }} />
            </div>
            <div className="progress-head">
              <span>응답 진행률</span>
              <span><b>{answered}</b> / {answerKey.length}</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${(answered / answerKey.length) * 100}%` }} />
            </div>
            <div className="q-grid">
              {answers.map((a, i) => (
                <button
                  key={i}
                  className={`q-chip ${a !== null ? "answered" : ""} ${current === i ? "current" : ""}`}
                  onClick={() => setCurrent(i)}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <div className="q-card">
              <h2>{current + 1}번</h2>
              <p>답안을 선택해주세요</p>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  className={`option ${answers[current] === n ? "selected" : ""}`}
                  onClick={() => {
                    setAnswers((prev) => prev.map((a, i) => (i === current ? n : a)));
                    setConfirming(false);
                    const next = answers.findIndex((a, i) => i > current && a === null);
                    if (next !== -1) setCurrent(next);
                    else if (current < answerKey.length - 1) setCurrent(current + 1);
                  }}
                >
                  <span>{"①②③④⑤"[n - 1]}</span>
                  <span className="radio" />
                </button>
              ))}
            </div>
            {unanswered > 0 && <div className="warn">⚠ 미응답 문항이 {unanswered}개 남아있습니다.</div>}
            <button className="full-btn" onClick={submit}>
              {confirming && unanswered > 0 ? "그래도 제출하기" : "제출하기"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
