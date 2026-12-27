-- 학생관리앱 문항 메타데이터 (schema_v10)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- 여러 번 실행해도 안전합니다(idempotent).
-- 실행 전에도 기존 회차와 AI 분석은 동작합니다. ENGRAM 기본 메타데이터는 앱 코드에서 보완합니다.

alter table public.exam_questions
    add column if not exists metadata jsonb not null default '{}'::jsonb;

create index if not exists idx_exam_questions_metadata
    on public.exam_questions using gin (metadata);
