-- 학생 본인 비밀번호 설정 (schema_v5)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- 선생님이 임시 비밀번호를 발급하면 true가 되고, 학생이 본인 비밀번호로 바꾸면 false가 됩니다.
-- 기본값 true라서, 이미 발급받은 학생도 다음 로그인 때 본인 비밀번호로 바꾸게 됩니다.

alter table public.students
    add column if not exists must_change_password boolean not null default true;
