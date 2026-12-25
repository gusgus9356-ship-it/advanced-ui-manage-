import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * 쿠키 세션: HMAC-SHA256 서명 토큰.
 * 서명 키는 SESSION_SECRET(선택) → TEACHER_PASSWORD 순으로 쓴다.
 * 학생 비밀번호 검증은 Streamlit 앱(services/student_auth.py)과 동일한
 * PBKDF2-HMAC-SHA256 형식: pbkdf2_sha256$<iterations>$<salt_b64>$<digest_b64>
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

// ---------------------------------------------------------------------
// 학생 비밀번호 (Streamlit 앱과 동일 형식)
// ---------------------------------------------------------------------
const PASSWORD_SCHEME = "pbkdf2_sha256";
const PASSWORD_ITERATIONS = 600_000;
const DUMMY_HASH =
  "pbkdf2_sha256$600000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

function pbkdf2Async(password: string, salt: Buffer, iterations: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    pbkdf2(password, salt, iterations, keylen, "sha256", (err, derived) =>
      err ? reject(err) : resolve(derived),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (!password || password.length < 6 || password.length > 128) {
    throw new Error("비밀번호는 6~128자로 정해주세요.");
  }
  const salt = randomBytes(16);
  const digest = await pbkdf2Async(password, salt, PASSWORD_ITERATIONS, 32);
  return [PASSWORD_SCHEME, String(PASSWORD_ITERATIONS), salt.toString("base64"), digest.toString("base64")].join("$");
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  try {
    const [scheme, iterationsText, saltText, digestText] = (storedHash || "").split("$");
    if (scheme !== PASSWORD_SCHEME) return false;
    const iterations = Number(iterationsText);
    if (!Number.isInteger(iterations) || iterations <= 0 || iterations > 2_000_000) return false;
    const salt = Buffer.from(saltText, "base64");
    const expected = Buffer.from(digestText, "base64");
    if (expected.length === 0) return false;
    const actual = await pbkdf2Async(password ?? "", salt, iterations, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** 아이디가 없거나 비밀번호가 없을 때도 비슷한 시간을 쓰기 위한 더미 검증 */
export async function dummyVerify(password: string): Promise<void> {
  await verifyPassword(password ?? "", DUMMY_HASH);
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

export function generateTemporaryPassword(length = 10): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

// ---------------------------------------------------------------------
// 학부모 코드: 선생님이 학생별로 발급하는 XXXX-XXXX 코드.
// DB에는 학생 비밀번호와 같은 PBKDF2 해시만 저장한다(students.parent_code_hash).
// ---------------------------------------------------------------------
export function generateParentCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 헷갈리는 I·O·0·1 제외
  const bytes = randomBytes(8);
  const raw = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** 입력한 학부모 코드를 해시 비교용으로 정규화 (하이픈·공백·소문자 허용) */
export function normalizeParentCode(code: string): string {
  return (code ?? "").replace(/[\s-]/g, "").toUpperCase();
}
