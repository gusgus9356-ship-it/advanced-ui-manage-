# EduDash · 학생 관리 (Next.js)

Streamlit 학생 관리 앱(`~/student-manager`)의 Next.js 버전 1차 구축본입니다.
디자인은 나노바나나 시안 4종(학습 현황 / 내신 점수 예측 / 학생 상세 분석 / 모바일 답안)을 기준으로 했습니다.

## 현재 상태 (1차)

- 선생님 화면: 학습 현황(오늘 할 일 배너, KPI, 학생 카드), 내신 점수 예측(학교별 그룹),
  학생 상세 분석(추이 차트, 유형별 정답률, 최근 오답, 리포트 복사), 학생 관리, 과제·시험, 설정
- 학생 화면: 로그인 화면 + 모바일 답안 입력(문항 그리드, 진행률, 미답 경고, 제출 시 채점 결과)
- 실제 학생 8명(대명여고 서새봄·현나연, 금정여고 연현정·김민주·박지혜, 용인고 김기호·김세현·김경호)
  샘플 데이터로 동작합니다. 점수·기록은 화면 확인용 예시 수치입니다.
- Supabase 연동은 환경변수 자리(`lib/supabase.ts`, `.env.example`)만 마련했고,
  키가 없으면 샘플 데이터로 동작합니다. 실제 DB 연결·학생 인증·제출 저장은 다음 단계입니다.

## 로컬 실행

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # 프로덕션 빌드 확인
```

## Vercel 배포 방법

Next.js 자체는 무료(오픈소스)이고, Vercel Hobby 플랜도 개인용은 무료입니다.

1. 이 폴더를 GitHub 저장소로 올립니다. (아직 로컬 git 커밋까지만 되어 있음)
   - GitHub에서 새 저장소 생성 → `git remote add origin <저장소 URL>` → `git push -u origin main`
2. [vercel.com](https://vercel.com) 가입(GitHub 계정으로 로그인 가능) → **Add New → Project**
3. 방금 올린 저장소를 Import → Framework가 Next.js로 자동 감지되는지 확인 → **Deploy**
4. 배포가 끝나면 `https://<프로젝트명>.vercel.app` 주소가 생깁니다.
   이후 GitHub에 push할 때마다 자동 재배포됩니다.

### 환경변수 (Vercel 프로젝트 → Settings → Environment Variables)

| 변수 | 용도 | 비고 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase 프로젝트 URL | 브라우저 노출 OK |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase publishable/anon 키 | 브라우저 노출 OK |
| `SUPABASE_SERVICE_ROLE_KEY` | 서버 전용 secret 키 | **절대 `NEXT_PUBLIC_` 접두사 금지**, 서버 라우트에서만 사용 |
| `ANTHROPIC_API_KEY` | AI 오답 분석 | 서버 전용 |

주의: 기존 Supabase 스키마는 RLS가 켜져 있고 anon 정책이 없어서, 학생 실명 데이터는
브라우저에서 직접 읽을 수 없습니다. 실제 DB 연결 단계에서는 서버 라우트(`app/api/...`)를
거쳐 service_role 키로 접근하는 구조로 붙여야 합니다. 키 값은 채팅으로 주고받지 말고
Vercel/Supabase 화면에만 입력하세요.

## 다음 단계

1. GitHub 저장소 생성 + Vercel 연결 (사용자 계정 필요)
2. Supabase 실제 연결: 학생/회차/제출 조회·저장, 학생 로그인 인증
3. verified 문제 파일 동기화, Claude 오답 분석, 학부모 리포트, 오답 재출제 이식
