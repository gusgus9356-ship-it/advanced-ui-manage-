import { createHash } from "node:crypto";
import { getServiceClient, isLiveConfigured } from "./supabase";

/**
 * 로그인 실패 시도 제한.
 * - 아이디 단위 키(IP+역할+아이디): 15분 안에 10회 실패하면 차단.
 * - IP 단위 키(역할+IP): 15분 안에 30회 실패하면 차단.
 *   아이디를 바꿔가며 존재하는 아이디를 열거하는 공격을 막기 위한 병행 제한이다.
 * - schema_v8의 login_attempts 테이블이 있으면 DB에 기록해 인스턴스가 바뀌어도 유지되고,
 *   없으면 메모리로만 동작한다.
 * - 키는 해시로 저장해 아이디/IP 원문이 남지 않는다.
 * - 성공 시 아이디 단위 기록만 지운다. IP 단위 기록까지 지우면 성공 한 번으로
 *   열거 시도가 리셋되므로 IP 기록은 시간 경과로만 사라진다.
 */

export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LIMIT_MAX_FAILURES = 10;
export const RATE_LIMIT_IP_MAX_FAILURES = 30;

export function isLocked(
  failureTimes: number[],
  now: number,
  maxFailures: number = RATE_LIMIT_MAX_FAILURES,
): boolean {
  const recent = failureTimes.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  return recent.length >= maxFailures;
}

const memoryFailures = new Map<string, number[]>();

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function requestIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export function loginRateKey(request: Request, role: string, identifier: string): string {
  return hashKey(`${role}:${requestIp(request)}:${identifier.toLowerCase()}`);
}

/** 역할+IP 단위 키. 아이디를 바꿔도 같은 IP의 실패가 누적된다. */
export function ipRateKey(request: Request, role: string): string {
  return hashKey(`${role}:${requestIp(request)}:*`);
}

export interface RateLimitCheck {
  key: string;
  maxFailures: number;
}

/** 로그인 라우트 공통 검사 묶음: 아이디 단위 10회 + IP 단위 30회. */
export function loginRateChecks(
  request: Request,
  role: string,
  identifier: string,
): { idKey: string; ipKey: string; checks: RateLimitCheck[] } {
  const idKey = loginRateKey(request, role, identifier);
  const ipKey = ipRateKey(request, role);
  return {
    idKey,
    ipKey,
    checks: [
      { key: idKey, maxFailures: RATE_LIMIT_MAX_FAILURES },
      { key: ipKey, maxFailures: RATE_LIMIT_IP_MAX_FAILURES },
    ],
  };
}

/** 차단 중이면 true. DB 조회 실패 시 메모리 기록으로 판단한다. */
export async function isLoginBlocked(
  key: string,
  maxFailures: number = RATE_LIMIT_MAX_FAILURES,
): Promise<boolean> {
  const now = Date.now();
  if (isLiveConfigured()) {
    try {
      const since = new Date(now - RATE_LIMIT_WINDOW_MS).toISOString();
      const { data, error } = await getServiceClient()
        .from("login_attempts")
        .select("created_at")
        .eq("attempt_key", key)
        .gte("created_at", since)
        .limit(maxFailures);
      if (!error && data) {
        return data.length >= maxFailures;
      }
    } catch {
      // 테이블이 없으면 메모리로 폴백
    }
  }
  return isLocked(memoryFailures.get(key) ?? [], now, maxFailures);
}

export async function isAnyLoginBlocked(checks: RateLimitCheck[]): Promise<boolean> {
  for (const check of checks) {
    if (await isLoginBlocked(check.key, check.maxFailures)) return true;
  }
  return false;
}

export async function recordLoginFailure(key: string | string[]): Promise<void> {
  const keys = Array.isArray(key) ? key : [key];
  const now = Date.now();
  for (const item of keys) {
    const list = (memoryFailures.get(item) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    list.push(now);
    memoryFailures.set(item, list);
  }
  if (isLiveConfigured()) {
    try {
      await getServiceClient()
        .from("login_attempts")
        .insert(keys.map((item) => ({ attempt_key: item })));
    } catch {
      // 테이블이 없으면 메모리 기록만으로 동작
    }
  }
}

export async function clearLoginFailures(key: string | string[]): Promise<void> {
  const keys = Array.isArray(key) ? key : [key];
  for (const item of keys) memoryFailures.delete(item);
  if (isLiveConfigured()) {
    try {
      await getServiceClient().from("login_attempts").delete().in("attempt_key", keys);
    } catch {
      // 무시
    }
  }
}

export const LOGIN_BLOCKED_MESSAGE =
  "로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해주세요.";
