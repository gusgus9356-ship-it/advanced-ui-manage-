-- 회차 마감일 (학부모/학생 화면 마감 임박 표시용)
alter table public.exams
    add column if not exists deadline_at timestamptz;
