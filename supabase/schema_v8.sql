-- 학생관리앱 개선 (schema_v8)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- schema_v4~v7을 아직 실행하지 않았어도 이 파일 하나로 모두 적용됩니다.
-- 여러 번 실행해도 안전합니다(idempotent).

-- 학부모 코드 저장 칸 (v4)
alter table public.students
    add column if not exists parent_code_hash text not null default '';

-- 학생 본인 비밀번호 설정 강제 플래그 (v5)
alter table public.students
    add column if not exists must_change_password boolean not null default true;

-- 회차 마감일 (v6)
alter table public.exams
    add column if not exists deadline_at timestamptz;

-- 서답형 채점 기준 (v7)
alter table public.exam_questions
    add column if not exists rubric text not null default '';

create index if not exists idx_exams_source_file_hash
    on public.exams (source_file, source_hash)
    where source_file <> '' and source_hash <> '';

-- 회차 휴지통: 삭제하면 deleted_at이 찍히고, 복원하면 null로 돌아갑니다.
alter table public.exams
    add column if not exists deleted_at timestamptz;

create index if not exists idx_exams_deleted_at
    on public.exams (deleted_at)
    where deleted_at is not null;

-- 로그인 실패 시도 제한 기록 (키는 해시만 저장, 원문 아이디/IP 없음)
create table if not exists public.login_attempts (
    id bigint generated always as identity primary key,
    attempt_key text not null,
    created_at timestamptz not null default now()
);

create index if not exists idx_login_attempts_key_time
    on public.login_attempts (attempt_key, created_at desc);

alter table public.login_attempts enable row level security;
