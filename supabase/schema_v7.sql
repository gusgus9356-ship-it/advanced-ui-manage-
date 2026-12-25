-- verified 파일 자동 동기화 + 서답형 채점 기준 저장 (schema_v7)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- 실행 전에도 자동 동기화는 동작하지만, 서답형 채점 기준(rubric)은 저장되지 않습니다.

alter table public.exam_questions
    add column if not exists rubric text not null default '';

create index if not exists idx_exams_source_file_hash
    on public.exams (source_file, source_hash)
    where source_file <> '' and source_hash <> '';
