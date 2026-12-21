import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase 연동 자리 (1차에서는 샘플 데이터로 동작).
 *
 * 다음 단계에서 실제 DB를 연결할 때:
 * - 브라우저에서 읽을 데이터는 NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 사용
 * - 기존 스키마는 RLS가 켜져 있고 anon 정책이 없으므로, 학생 실명 데이터는
 *   서버 라우트(app/api/...)에서 SUPABASE_SERVICE_ROLE_KEY로만 접근해야 합니다.
 * - service_role 키를 클라이언트 코드에 넣으면 안 됩니다.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && anonKey);

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) client = createClient(url!, anonKey!);
  return client;
}
