-- 학생관리앱 DAY 섹션 (schema_v9)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- 여러 번 실행해도 안전합니다(idempotent).
-- 실행 전에도 기존 회차는 그대로 동작하고, DAY 섹션 기능만 켜지지 않습니다.

-- 회차 안 섹션 (예: ENGRAM 함축 UNIT, DAY 01 = 1~10번)
create table if not exists public.exam_sections (
    id           bigint generated always as identity primary key,
    exam_id      bigint not null references public.exams(id) on delete cascade,
    name         text not null,
    start_number integer not null,
    end_number   integer not null,
    is_open      boolean not null default false,
    deadline_at  timestamptz,
    sort_order   integer not null default 0,
    created_at   timestamptz not null default now(),
    unique (exam_id, name),
    check (start_number >= 1),
    check (end_number >= start_number)
);

create index if not exists idx_exam_sections_exam
    on public.exam_sections (exam_id, sort_order, start_number);

-- 섹션 단위 제출 연결. 섹션 없는 기존 제출은 null 그대로 둡니다.
alter table public.submissions
    add column if not exists section_id bigint
        references public.exam_sections(id) on delete set null;

create index if not exists idx_submissions_section
    on public.submissions (section_id, student_id)
    where section_id is not null;

-- 같은 학생이 같은 섹션을 두 번 제출 행으로 만들지 않게 막습니다.
create unique index if not exists idx_submissions_exam_student_section
    on public.submissions (exam_id, student_id, section_id)
    where section_id is not null;

alter table public.exam_sections enable row level security;

revoke all on public.exam_sections from anon, authenticated;
grant all on public.exam_sections to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 학생별 AI 약점 분석 캐시 (선생님 전용 원문, 학부모 요약은 공개한 경우만 노출)
create table if not exists public.student_weakness_analyses (
    id             bigint generated always as identity primary key,
    student_id     bigint not null references public.students(id) on delete cascade,
    exam_id        bigint references public.exams(id) on delete set null,
    section_id     bigint references public.exam_sections(id) on delete set null,
    scope_key      text not null,
    data_hash      text not null,
    content        jsonb not null,
    parent_summary text not null default '',
    published      boolean not null default false,
    source         text not null default 'stats',
    model          text,
    created_at     timestamptz not null default now()
);

create index if not exists idx_weakness_analyses_student_scope
    on public.student_weakness_analyses (student_id, scope_key, data_hash, created_at desc);

alter table public.student_weakness_analyses enable row level security;
revoke all on public.student_weakness_analyses from anon, authenticated;
grant all on public.student_weakness_analyses to service_role;
