-- 학생관리앱 백엔드 검수 수정 (schema_v11)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- 여러 번 실행해도 안전합니다(idempotent).
-- 실행 전에도 앱은 동작합니다: 제출 횟수 제한과 session_version 강제 만료만
-- 켜지지 않고, 나머지 수정(아이디 fingerprint 세션 무효화 등)은 코드만으로 적용됩니다.
--
-- 주의: 중복 데이터가 있으면 해당 unique 인덱스는 만들지 않고 NOTICE만 남깁니다.
-- 실행 후 NOTICE가 보이면 아래 주석의 중복 확인 쿼리로 원인을 정리한 뒤 다시 실행하세요.

-- 1) 세션 강제 만료용 버전. 로그인 아이디가 바뀌면 트리거가 값을 올려
--    기존 학생·학부모 쿠키가 무효가 됩니다.
alter table public.students
    add column if not exists session_version integer not null default 0;

create or replace function public.bump_student_session_version()
returns trigger
language plpgsql
as $$
begin
    if new.login_id is distinct from old.login_id then
        new.session_version := coalesce(old.session_version, 0) + 1;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_bump_student_session_version on public.students;
create trigger trg_bump_student_session_version
    before update of login_id on public.students
    for each row
    execute function public.bump_student_session_version();

-- 2) 로그인 아이디 소문자 정규화 + 대소문자 무시 중복 방지.
--    아이디만으로 로그인하므로 login_id는 자격증명과 같습니다.
update public.students
set login_id = lower(trim(login_id))
where login_id is not null
  and login_id <> lower(trim(login_id));

do $$
begin
    if exists (
        select 1
        from public.students
        where login_id is not null and login_id <> ''
        group by lower(login_id)
        having count(*) > 1
    ) then
        raise notice 'login_id 중복이 있어 unique 인덱스를 만들지 않았습니다. 중복 확인: select lower(login_id), count(*) from public.students where login_id <> '''' group by 1 having count(*) > 1;';
    else
        create unique index if not exists idx_students_login_id_lower
            on public.students (lower(login_id))
            where login_id is not null and login_id <> '';
    end if;

    if not exists (
        select 1 from pg_constraint
        where conname = 'students_login_id_lowercase'
          and conrelid = 'public.students'::regclass
    ) then
        alter table public.students
            add constraint students_login_id_lowercase
            check (login_id is null or login_id = lower(login_id));
    end if;
end $$;

-- schema_v9를 실행하지 않은 환경을 위한 섹션 연결 컬럼 보장
-- (exam_sections 테이블이 없으면 section_id는 단순 bigint로 둡니다.)
do $$
begin
    if not exists (
        select 1 from information_schema.columns
        where table_schema = 'public'
          and table_name = 'submissions'
          and column_name = 'section_id'
    ) then
        if to_regclass('public.exam_sections') is not null then
            alter table public.submissions
                add column section_id bigint
                    references public.exam_sections(id) on delete set null;
        else
            alter table public.submissions
                add column section_id bigint;
        end if;
    end if;
end $$;

-- 3) 제출 횟수. 회차(DAY 섹션)당 총 3회(최초+수정 2회) 제한에 씁니다.
--    기존 제출 행은 실제 과거 횟수와 무관하게 1로 시작합니다.
alter table public.submissions
    add column if not exists submit_count integer not null default 1;

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'submissions_submit_count_positive'
          and conrelid = 'public.submissions'::regclass
    ) then
        alter table public.submissions
            add constraint submissions_submit_count_positive
            check (submit_count >= 1);
    end if;
end $$;

-- 4) 같은 학생이 같은 회차/섹션에 제출 행을 두 개 만들지 못하게 막습니다.
--    섹션 제출 unique는 schema_v9에도 있지만, 실행되지 않은 환경을 위해 다시 둡니다.
do $$
begin
    if exists (
        select 1
        from public.submissions
        where section_id is null
        group by exam_id, student_id
        having count(*) > 1
    ) then
        raise notice '섹션 없는 중복 제출이 있어 unique 인덱스를 만들지 않았습니다. 중복 확인: select exam_id, student_id, count(*) from public.submissions where section_id is null group by 1, 2 having count(*) > 1;';
    else
        create unique index if not exists idx_submissions_exam_student_no_section
            on public.submissions (exam_id, student_id)
            where section_id is null;
    end if;

    if exists (
        select 1
        from public.submissions
        where section_id is not null
        group by exam_id, student_id, section_id
        having count(*) > 1
    ) then
        raise notice '섹션 중복 제출이 있어 unique 인덱스를 만들지 않았습니다. 중복 확인: select exam_id, student_id, section_id, count(*) from public.submissions where section_id is not null group by 1, 2, 3 having count(*) > 1;';
    else
        create unique index if not exists idx_submissions_exam_student_section
            on public.submissions (exam_id, student_id, section_id)
            where section_id is not null;
    end if;

    -- 답안 upsert(삭제 없이 덮어쓰기)에 필요한 unique 인덱스
    if exists (
        select 1
        from public.submission_answers
        group by submission_id, question_id
        having count(*) > 1
    ) then
        raise notice '중복 답안이 있어 unique 인덱스를 만들지 않았습니다. 중복 확인: select submission_id, question_id, count(*) from public.submission_answers group by 1, 2 having count(*) > 1;';
    else
        create unique index if not exists idx_submission_answers_submission_question
            on public.submission_answers (submission_id, question_id);
    end if;
end $$;

create index if not exists idx_submissions_student_exam
    on public.submissions (student_id, exam_id);
