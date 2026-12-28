import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getServiceClient, isLiveConfigured } from "./supabase";

/**
 * 쿠키 세션: HMAC-SHA256 서명 토큰.
 * 서명 키는 SESSION_SECRET(선택) → TEACHER_PASSWORD 순으로 쓴다.
 * 학생·학부모는 아이디만으로 로그인한다.
 *
 * 세션 무효화:
 * - 토큰에 발급시각(iat)과 fingerprint(fp)를 넣는다.
 *   학생·학부모 fp는 로그인 아이디 해시라, 아이디를 바꾸면 기존 세션이 끊긴다.
 *   선생님 fp는 비밀번호 해시라, 비밀번호를 바꾸면 기존 세션이 끊긴다.
 * - schema_v11의 students.session_version이 있으면 토큰의 sv와 대조한다.
 *   아이디 변경 시 트리거가 session_version을 올려 강제 로그아웃시킬 수 있다.
 * - fp/iat가 없는 구 토큰은 무효로 본다(배포 시 한 번 다시 로그인해야 한다).
 */

export const TEACHER_COOKIE = "edudash_teacher";
export const STUDENT_COOKIE = "edudash_student";
export const PARENT_COOKIE = "edudash_parent";
const MAX_AGE = 60 * 60 * 24 * 7; // 7일

interface SessionPayload {
  role: "teacher" | "student" | "parent";
  studentId?: number;
  /** 발급시각(초) */
  iat: number;
  exp: number;
  /** 로그인 아이디(학생·학부모) 또는 비밀번호(선생님) 해시 */
  fp: string;
  /** students.session_version (schema_v11 실행 후에만 채워진다) */
  sv?: number;
}

function signingSecret(): string {
  return process.env.SESSION_SECRET || process.env.TEACHER_PASSWORD || "";
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function fingerprint(kind: string, value: string): string {
  return createHmac("sha256", signingSecret()).update(`${kind}:${value}`).digest("hex").slice(0, 32);
}

/** 학생·학부모 세션 fingerprint. 저장값 대소문자와 무관하게 정규화해서 비교한다. */
export function loginIdFingerprint(loginId: string): string {
  return fingerprint("login", normalizeLoginId(loginId));
}

function teacherFingerprint(): string {
  return fingerprint("teacher", process.env.TEACHER_PASSWORD ?? "");
}

export interface CreateSessionInput {
  role: "teacher" | "student" | "parent";
  studentId?: number;
  /** 학생·학부모 로그인 시 현재 로그인 아이디. fp 계산에 쓴다. */
  loginId?: string;
  /** students.session_version (조회할 수 있을 때만) */
  sessionVersion?: number | null;
}

export function createSessionToken(input: CreateSessionInput): string {
  const now = Math.floor(Date.now() / 1000);
  const body: SessionPayload = {
    role: input.role,
    studentId: input.studentId,
    iat: now,
    exp: now + MAX_AGE,
    fp:
      input.role === "teacher"
        ? teacherFingerprint()
        : loginIdFingerprint(input.loginId ?? ""),
    ...(typeof input.sessionVersion === "number" ? { sv: input.sessionVersion } : {}),
  };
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
    const now = Math.floor(Date.now() / 1000);
    if (payload.role !== role || payload.exp < now) return null;
    // 구 토큰(iat/fp 없음)과 미래 발급 토큰은 무효
    if (!payload.iat || !payload.fp || payload.iat > now + 300) return null;
    if (role === "teacher" && payload.fp !== teacherFingerprint()) return null;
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

/**
 * 학생·학부모 세션을 DB의 현재 로그인 아이디/session_version과 대조한다.
 * 아이디가 바뀌었거나 학생이 삭제됐으면 null이라 기존 쿠키가 무효가 된다.
 * 매 요청 학생 행 1건을 조회한다(세션을 쓰는 라우트에서만).
 */
async function verifiedStudentId(
  cookieName: string,
  role: "student" | "parent",
): Promise<number | null> {
  const store = await cookies();
  const payload = verifySessionToken(store.get(cookieName)?.value, role);
  if (!payload?.studentId) return null;
  if (!isLiveConfigured()) return null;
  const db = getServiceClient();
  let query = await db
    .from("students")
    .select("id,login_id,session_version")
    .eq("id", payload.studentId)
    .maybeSingle();
  let hasSessionVersion = true;
  if (query.error && query.error.message.includes("session_version")) {
    // schema_v11 실행 전: fingerprint 대조만으로 무효화한다.
    hasSessionVersion = false;
    query = (await db
      .from("students")
      .select("id,login_id")
      .eq("id", payload.studentId)
      .maybeSingle()) as typeof query;
  }
  if (query.error || !query.data) return null;
  const row = query.data as { login_id?: string | null; session_version?: number | null };
  if (!row.login_id || payload.fp !== loginIdFingerprint(String(row.login_id))) return null;
  if (hasSessionVersion && payload.sv !== Number(row.session_version ?? 0)) return null;
  return payload.studentId;
}

export async function studentSessionId(): Promise<number | null> {
  return verifiedStudentId(STUDENT_COOKIE, "student");
}

/** 학부모 세션에 묶인 자녀 학생 id. 학부모는 이 학생 1명만 조회할 수 있다. */
export async function parentSessionStudentId(): Promise<number | null> {
  return verifiedStudentId(PARENT_COOKIE, "parent");
}

/** 선생님 비밀번호 상수 시간 비교 */
export function checkTeacherPassword(password: string): boolean {
  const expected = process.env.TEACHER_PASSWORD ?? "";
  if (!expected) return false;
  const a = createHmac("sha256", "edudash").update(password ?? "").digest();
  const b = createHmac("sha256", "edudash").update(expected).digest();
  return timingSafeEqual(a, b);
}

function checkSecret(secret: string | null, expected: string, label: string): boolean {
  if (!expected || !secret) return false;
  const a = createHmac("sha256", label).update(secret).digest();
  const b = createHmac("sha256", label).update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * english-exam-bot 자동 동기화 전용 비밀값 비교.
 * Vercel 환경변수 PIPELINE_SYNC_SECRET과 파이프라인 로컬 비밀 파일이 같아야 한다.
 */
export function checkPipelineSyncSecret(secret: string | null): boolean {
  return checkSecret(secret, process.env.PIPELINE_SYNC_SECRET ?? "", "edudash-pipeline-sync");
}

/**
 * pipeline/ops 전용 비밀값. PIPELINE_OPS_SECRET을 설정하면 ops는 그 값으로만
 * 열리고 동기화 비밀값으로는 열리지 않는다(권한 분리). 설정 전에는 기존
 * PIPELINE_SYNC_SECRET으로 폴백해 운영이 끊기지 않는다.
 */
export function checkPipelineOpsSecret(secret: string | null): boolean {
  const expected = process.env.PIPELINE_OPS_SECRET || process.env.PIPELINE_SYNC_SECRET || "";
  return checkSecret(secret, expected, "edudash-pipeline-sync");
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

/**
 * 자동 발급 아이디. student{번호}처럼 예측 가능하면 아이디만으로 로그인하는
 * 구조에서 남의 계정을 열 수 있으므로 무작위 접미사를 붙인다.
 */
export function generateLoginId(studentId?: number): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // 헷갈리는 글자 제외
  const bytes = randomBytes(8);
  const suffix = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return studentId ? `student${studentId}-${suffix}` : `student-${suffix}`;
}

/** LIKE/ILIKE 패턴에서 와일드카드가 되지 않게 이스케이프한다. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export interface StudentLoginRow {
  id: number;
  name?: string;
  school?: string;
  login_id?: string | null;
  notes?: string | null;
  session_version?: number | null;
  [key: string]: unknown;
}

/**
 * 로그인 아이디로 학생을 찾는다.
 * 발급 경로는 전부 소문자로 저장하므로 eq가 기본이고, 대문자가 섞인 옛 데이터만
 * 이스케이프한 ilike(와일드카드 없는 대소문자 무시 정확 일치)로 폴백한다.
 * 정규화 기준 중복이 있으면 어느 계정인지 특정할 수 없어 오류로 돌려준다.
 */
export async function findStudentByLoginId(
  loginId: string,
  columns = "id,name,school,login_id",
): Promise<{ student: StudentLoginRow | null; error: string | null }> {
  const normalized = normalizeLoginId(loginId);
  if (!normalized) return { student: null, error: null };
  const db = getServiceClient();
  const cols = columns.includes("login_id") ? columns : `${columns},login_id`;
  const exact = await db.from("students").select(cols).eq("login_id", normalized).limit(2);
  if (exact.error) return { student: null, error: exact.error.message };
  let rows = (exact.data ?? []) as unknown as StudentLoginRow[];
  if (rows.length === 0) {
    const fallback = await db
      .from("students")
      .select(cols)
      .ilike("login_id", escapeLikePattern(normalized))
      .limit(2);
    if (fallback.error) return { student: null, error: fallback.error.message };
    rows = ((fallback.data ?? []) as unknown as StudentLoginRow[]).filter(
      (row) => normalizeLoginId(String(row.login_id ?? "")) === normalized,
    );
  }
  if (rows.length > 1) {
    return { student: null, error: "같은 로그인 아이디가 중복 등록돼 있어요. 선생님께 문의해주세요." };
  }
  return { student: rows[0] ?? null, error: null };
}

/** 로그인 토큰에 넣을 session_version. 컬럼이 없으면(schema_v11 전) null. */
export async function studentSessionVersion(studentId: number): Promise<number | null> {
  const { data, error } = await getServiceClient()
    .from("students")
    .select("session_version")
    .eq("id", studentId)
    .maybeSingle();
  if (error || !data) return null;
  return Number((data as { session_version?: number | null }).session_version ?? 0);
}
