/**
 * 클라이언트에서 쓰는 공개 설정만 둔다.
 * 실제 데이터 접근은 app/api 서버 라우트에서 lib/server/supabase.ts의
 * service_role 키로만 하며, 그 키는 브라우저에 노출되지 않는다.
 */
export const isSupabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);
