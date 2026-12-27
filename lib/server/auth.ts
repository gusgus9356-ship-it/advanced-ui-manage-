import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * 쿠키 세션: HMAC-SHA256 서명 토큰.
 * 서명 키는 SESSION_SECRET(선택) → TEACHER_PASSWORD 순으로 쓴다.
 * 학생·학부모는 아이디만으로 로그인한다.
 */

export const TEACHER_COOKIE = "edudash_teacher";
export const STUDENT_COOKIE = "edudash_student";
export const PARENT_COOKIE = "edudash_parent";
const MAX_AGE = 60 * 60 * 24 * 7; // 7일

interface SessionPayload {
  role: "teacher" | "student" | "parent";
  studentId?: number;
  exp: number;
}

function signingSecret(): string {
  return process.env.SESSION_SECRET || process.env.TEACHER_PASSWORD || "";
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function createSessionToken(payload: Omit<SessionPayload, "exp">): string {
  const body: SessionPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + MAX_AGE };
  const encoded = b64url(Buffer.from(JSON.stringify(body), "utf8"));
  const sig = createHmac("sha256", signingSecret()).update(encoded).digest();
  return `${encoded}.${b64url(sig)}`;
}

export function verifySessionToken(
  token: string | undefined,
  role: "teacher" | "student" | "parent",
): SessionPayload | null {
  if (!token || !signingSecret()) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const expected = createHmac("sha256", signingSecret()).update(encoded).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (payload.role !== role || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function setSessionCookie(name: string, token: string): Promise<void> {
  const store = await cookies();
  store.set(name, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function clearSessionCookie(name: string): Promise<void> {
  const store = await cookies();
  store.set(name, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

export async function teacherSession(): Promise<boolean> {
  const store = await cookies();
  return verifySessionToken(store.get(TEACHER_COOKIE)?.value, "teacher") !== null;
}

export async function studentSessionId(): Promise<number | null> {
  const store = await cookies();
  const payload = verifySessionToken(store.get(STUDENT_COOKIE)?.value, "student");
  return payload?.studentId ?? null;
}

/** 학부모 세션에 묶인 자녀 학생 id. 학부모는 이 학생 1명만 조회할 수 있다. */
export async function parentSessionStudentId(): Promise<number | null> {
  const store = await cookies();
  const payload = verifySessionToken(store.get(PARENT_COOKIE)?.value, "parent");
  return payload?.studentId ?? null;
}

/** 선생님 비밀번호 상수 시간 비교 */
export function checkTeacherPassword(password: string): boolean {
  const expected = process.env.TEACHER_PASSWORD ?? "";
  if (!expected) return false;
  const a = createHmac("sha256", "edudash").update(password ?? "").digest();
  const b = createHmac("sha256", "edudash").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * english-exam-bot 자동 동기화 전용 비밀값 비교.
 * Vercel 환경변수 PIPELINE_SYNC_SECRET과 파이프라인 로컬 비밀 파일이 같아야 한다.
 */
export function checkPipelineSyncSecret(secret: string | null): boolean {
  const expected = process.env.PIPELINE_SYNC_SECRET ?? "";
  if (!expected || !secret) return false;
  const a = createHmac("sha256", "edudash-pipeline-sync").update(secret).digest();
  const b = createHmac("sha256", "edudash-pipeline-sync").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function normalizeLoginId(loginId: string): string {
  return (loginId ?? "").trim().toLowerCase();
}

export function validateLoginId(loginId: string): string {
  const normalized = normalizeLoginId(loginId);
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(normalized)) {
    throw new Error("로그인 아이디는 영문 소문자·숫자·점·밑줄·하이픈으로 3~30자여야 하고 영문/숫자로 시작해야 해요.");
  }
  return normalized;
}

