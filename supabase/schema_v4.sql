-- 학부모 코드 저장 칸 추가 (schema_v4)
-- Supabase 대시보드 > SQL Editor에서 한 번만 실행하세요. 기존 데이터는 지워지지 않습니다.
-- 학부모 코드는 학생 비밀번호와 같은 PBKDF2 해시로만 저장됩니다.

alter table public.students
    add column if not exists parent_code_hash text not null default '';
