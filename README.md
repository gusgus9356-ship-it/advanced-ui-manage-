# EduDash · 학생 관리 (Next.js)

Streamlit 학생 관리 앱(`~/student-manager`)의 Next.js 버전입니다.
디자인은 나노바나나 시안 4종(학습 현황 / 내신 점수 예측 / 학생 상세 분석 / 모바일 답안)을 기준으로 했습니다.
배포: https://advanced-ui-manage.vercel.app/ (GitHub `gusgus9356-ship-it/advanced-ui-manage-` push 시 자동 재배포)

## 동작 방식

- **라이브 모드**: 아래 환경변수가 모두 등록되면 실제 Supabase 데이터로 동작합니다.
  - 선생님 로그인(`TEACHER_PASSWORD`) 전에는 대시보드 데이터 접근이 차단됩니다.
  - 학생 로그인: 기존 `students.login_id` / `password_hash`(PBKDF2, Streamlit 앱과 동일 형식) 검증.
    학생 관리 화면에서 아이디 발급·비밀번호 초기화가 가능하고, 임시 비밀번호는 한 번만 표시됩니다.
  - 대시보드 KPI·학생 카드·점수 예측·학생 상세는 `students` / `assessments` / `wrong_answers`
    실제 기록으로 계산합니다. 기록이 없으면 가짜 수치 대신 빈 상태로 표시합니다.
  - 회차 등록: 정답표 빠른 입력 문자열(예: `24135…`) + 유형 목록 + 서답형 개수로 `exams`/`exam_questions` 생성.
  - 학생 답안 제출: 서버에서 자동 채점해 `submissions` / `submission_answers` / `assessments` /
    `wrong_answers`에 저장합니다. 서답형 불일치는 선생님 확인 대기로 남고, 과제·시험 화면에서
    정답 인정/불인정을 반영할 수 있습니다.
  - 오답 분석: `ANTHROPIC_API_KEY`가 있으면 Claude 분석을 `wrong_analyses`에 저장하고,
    없으면 안내만 표시합니다(가짜 분석 저장 안 함).
  - 텔레그램 제출 알림: `TELEGRAM_BOT_TOKEN`과 `TELEGRAM_CHAT_ID`가 있으면 학생 답안
    제출 성공 직후 선생님 텔레그램으로 학생·회차·점수·서답 확인 대기 여부를 보냅니다.
    둘 중 하나라도 없으면 알림만 건너뛰고 제출은 그대로 동작합니다.
  - 학부모 리포트: 학생 상세 화면에서 카톡 복사 붙여넣기용 텍스트를 생성합니다.
  - 학부모 페이지: 진입 화면에서 선생님/학생/학부모 역할을 고릅니다. 선생님이 학생 관리에서
    학생별 학부모 코드(XXXX-XXXX)를 발급하면(한 번만 표시, DB에는 PBKDF2 해시만 저장),
    학부모는 학생 아이디 + 코드로 로그인해 자녀 1명의 최근 점수·정답률 추이·유형별 약점·
    최근 제출 회차·리포트만 봅니다. 다른 학생 데이터는 응답에 포함되지 않습니다.
    재발급하면 이전 코드는 무효가 되고, 코드 폐기도 가능합니다.
- **샘플 모드**: 환경변수가 하나라도 없으면 예시 수치로 화면만 보여주고, 저장은 하지 않습니다.
  화면 상단에 샘플 모드임이 표시됩니다.

보안: Supabase 접근은 전부 서버 라우트(`app/api/...`)에서 `SUPABASE_SERVICE_ROLE_KEY`로만 합니다.
기존 스키마는 RLS가 켜져 있고 anon 정책이 없어, 브라우저에서 직접 읽을 수 없습니다.
학생에게 내려가는 회차 정보에는 정답과 문항 본문이 포함되지 않습니다.

## Vercel 환경변수 등록 (순서)

Vercel 프로젝트 → **Settings → Environment Variables**에서 아래를 등록한 뒤
**Deployments → 최신 배포 → Redeploy** 하세요. 키 값은 채팅으로 주고받지 말고 각 사이트 화면에만 입력하세요.

| 순서 | 변수 | 값 | 비고 |
| --- | --- | --- | --- |
| 1 | `NEXT_PUBLIC_SUPABASE_URL` | `https://hsphuulektrcaexysgbo.supabase.co` | Supabase 대시보드 → Settings → API의 Project URL |
| 2 | `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret(service_role) 키 | **절대 `NEXT_PUBLIC_` 접두사 금지**. 노출됐던 옛 키는 삭제하고 새로 발급한 키를 넣으세요 |
| 3 | `TEACHER_PASSWORD` | 직접 정한 선생님 비밀번호 | 이 비밀번호로 대시보드에 로그인합니다 |
| 4 | `ANTHROPIC_API_KEY` | Anthropic API 키 | 오답 분석용. 크레딧이 있어야 동작합니다 |

선택 변수: `SESSION_SECRET`(세션 서명 키, 없으면 `TEACHER_PASSWORD` 사용),
`ANTHROPIC_MODEL`(기본값 `claude-sonnet-4-5`),
`TELEGRAM_BOT_TOKEN`·`TELEGRAM_CHAT_ID`(답안 제출 텔레그램 알림용. BotFather에서 봇을
만들고 봇에게 `/start`를 보낸 뒤 chat_id를 확인해 Vercel에만 입력하세요).

전제: Supabase 프로젝트에 전체 스키마(`~/student-manager/supabase/schema.sql`, v3 포함)가
실행돼 있어야 합니다. 학생 로그인 발급에는 `login_id`/`password_hash` 컬럼(schema_v3)이 필요합니다.
학부모 코드 발급에는 `parent_code_hash` 컬럼이 필요하니, 이 저장소의
`supabase/schema_v4.sql`을 Supabase SQL Editor에서 한 번 실행하세요.
실행 전에도 선생님/학생 화면은 그대로 동작하고, 학부모 코드 발급만 안내 메시지로 막힙니다.
학생 첫 로그인 비밀번호 강제 변경에는 `supabase/schema_v5.sql`(`must_change_password`),
회차 마감일 표시에는 `supabase/schema_v6.sql`(`exams.deadline_at`)을 실행하세요.
둘 다 실행 전에도 기존 기능은 동작하고, 해당 기능만 비활성/안내로 처리됩니다.

## 로컬 실행

```bash
npm install
cp .env.example .env.local   # 값을 채우면 라이브, 비우면 샘플 모드
npm run dev                  # http://localhost:3000
npm run build                # 프로덕션 빌드 확인
```

## 다음 단계

- verified 문제 파일 동기화, 오답 재출제 이식
- 학생 본인 기록 화면, 회차별 제출 현황 상세
