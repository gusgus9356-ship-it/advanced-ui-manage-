import { createHash } from "node:crypto";
import { getServiceClient, isLiveConfigured } from "./supabase";

/**
 * 로그인 실패 시도 제한.
 * - 같은 키(IP+역할+아이디)에서 15분 안에 10회 실패하면 15분간 차단한다.
 * - schema_v8의 login_attempts 테이블이 있으면 DB에 기록해 인스턴스가 바뀌어도 유지되고,
 *   없으면 메모리로만 동작한다.
 * - 키는 해시로 저장해 아이디/IP 원문이 남지 않는다.
 */

export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LIMIT_MAX_FAILURES = 10;

export function isLocked(failureTimes: number[], now: number): boolean {
  const recent = failureTimes.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  return recent.length >= RATE_LIMIT_MAX_FAILURES;
}

const memoryFailures = new Map<string, number[]>();

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function loginRateKey(request: Request, role: string, identifier: string): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return hashKey(`${role}:${ip}:${identifier.toLowerCase()}`);
}

/** 차단 중이면 true. DB 조회 실패 시 메모리 기록으로 판단한다. */
export async function isLoginBlocked(key: string): Promise<boolean> {
  const now = Date.now();
  if (isLiveConfigured()) {
    try {
      const since = new Date(now - RATE_LIMIT_WINDOW_MS).toISOString();
      const { data, error } = await getServiceClient()
        .from("login_attempts")
        .select("created_at")
        .eq("attempt_key", key)
        .gte("created_at", since)
        .limit(RATE_LIMIT_MAX_FAILURES);
      if (!error && data) {
        return data.length >= RATE_LIMIT_MAX_FAILURES;
      }
    } catch {
      // 테이블이 없으면 메모리로 폴백
    }
  }
  return isLocked(memoryFailures.get(key) ?? [], now);
}

export async function recordLoginFailure(key: string): Promise<void> {
  const now = Date.now();
  const list = (memoryFailures.get(key) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  list.push(now);
  memoryFailures.set(key, list);
  if (isLiveConfigured()) {
    try {
      await getServiceClient().from("login_attempts").insert({ attempt_key: key });
    } catch {
      // 테이블이 없으면 메모리 기록만으로 동작
    }
  }
}

export async function clearLoginFailures(key: string): Promise<void> {
  memoryFailures.delete(key);
  if (isLiveConfigured()) {
    try {
      await getServiceClient().from("login_attempts").delete().eq("attempt_key", key);
    } catch {
      // 무시
    }
  }
}

export const LOGIN_BLOCKED_MESSAGE =
  "로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해주세요.";
