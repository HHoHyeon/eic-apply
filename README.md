# 공학기술교육혁신센터 홈페이지 · 신청 접수 사이트

센터 메인 화면(학생 활동 사진, 프로그램 참여신청·대회 신청 탭)과 「2026학년도 창의융합형공학인재양성지원사업 프로그램 지원신청서」(HWP) 웹 접수, 계획안 기반 모집 공고 자동 생성을 제공합니다.
Google Apps Script 없이 **Supabase(무료: DB·파일·로그인·AI 함수) + 정적 호스팅(무료: Netlify 등)** 으로 동작합니다.

## 1. 기능

| 구분 | 기능 |
|---|---|
| 메인 화면 (`index.html`) | 학생 활동 사진 슬라이드·갤러리, **프로그램 참여신청 / 대회 신청 탭**(모집 인원·활동 기간·장소·마감 D-day 표시), 접수 확인 |
| 신청 화면 (`apply.html`) | 신청서 작성(HWP 항목 기반), 서명(직접 그리기 또는 서명 이미지 업로드), 파일 첨부(10MB/개, 최대 10개), 필수항목·형식 검증, 작성 중 자동 임시저장, 접수번호 발급, 접수 확인(접수번호+성명) |
| 관리자 (`admin.html`) | 접수 현황(검색·상태 필터·정렬·학번 중복 표시), 상세 보기, 상태 관리(접수/검토중/선발/미선발/보류), CSV(엑셀) 다운로드, 원본 양식 형태 출력(PDF 저장) |
| 계획안 → 공고 | 관리자가 계획안(HWP·HWPX·DOCX·PDF·TXT)을 올리면 제목·목적·기간·장소·대상·비용·준비물·문의·**세부 일정표**를 읽어 공고 초안 작성 → 모집 인원(직접 입력)·접수 기간 확인 후 **공고 게시** 한 번에 메인 화면에 등록. 문서 해석은 브라우저에서 처리하고, Supabase 배포 시 AI가 학생용 문구로 다듬음(실패 시 규칙 기반). 주관기관 제출 절차(제출처·서류)는 공고에서 자동 제외 |
| 메인 화면 관리 | 대표·소개 문구, 하단 연락처, 활동 사진 추가·삭제·순서·설명(자동 축소 저장) |
| 양식 편집 | 프로그램/대회 구분, 모집(회차) 여러 개 운영, 항목 추가·삭제·순서변경·필수 지정·도움말·선택지·글자수 제한, 접수기간·공개 상태 설정 |
| AI 평가 | 평가 기준(항목·배점·평가내용) 편집 → AI가 항목별 점수·근거·종합의견 작성 → **관리자가 항목별 점수 직접 수정**(수정 점수가 우선 반영), 미평가 건 일괄 평가 |
| 선발 | 「2026 참가학생 선발 평가 기준」 기본 적용: 직전학기 성적 20(관리자 수기 입력)·프로그램 적합성 30·지원동기 20·활용계획 30점. 총점순 자동 순위, 동점 시 활용계획 > 프로그램 적합성 > 지원동기 > 직전학기 성적 순 비교, **순위대로 선발 처리**(선발 인원 2명, 점수 미입력·경계 동점 시 자동 처리 중단) |

## 2. 파일 구성

```
index.html, apply.html, admin.html   메인 / 신청 / 관리자 화면
css/style.css
js/config.js                  ★ Supabase 주소·키 입력 (비우면 데모 모드)
js/defaults.js                기본 신청서·대회 예시 양식·평가기준·메인 화면 기본값
js/docparse.js                계획안 문서(HWP·HWPX·DOCX·PDF) 읽기
js/notice.js                  계획안 → 공고 변환, 공고 화면
js/api.js, home.js, apply.js, admin.js, common.js
supabase/schema.sql           ★ DB·보안·저장소 설정 (SQL Editor에서 실행)
supabase/functions/ai-assist/index.ts   ★ AI 서버 함수(신청서 평가 + 계획안 공고 정리)
```

## 3. 먼저 미리보기 (데모 모드)

`js/config.js`의 두 값이 비어 있으면 데모 모드입니다. 데이터는 그 브라우저에만 저장되고, 관리자 비밀번호는 `demo`, AI 점수는 글자 수 기반 모의 점수입니다.
폴더에서 `python -m http.server 8000` 실행 후 `http://localhost:8000` 접속 (파일을 더블클릭해 열면 동작하지 않습니다).

## 4. 배포 (약 20~30분)

### 4-1. Supabase 프로젝트 만들기
1. https://supabase.com 가입 → **New project** (Region: Northeast Asia (Seoul) 권장, DB 비밀번호 보관).
2. **SQL Editor** → `supabase/schema.sql` 전체 붙여넣기 → **Run**.
3. **Authentication → Users → Add user → Create new user**: 관리자 이메일·비밀번호 입력, *Auto Confirm User* 체크.
4. SQL Editor에서 관리자 등록:
   ```sql
   insert into public.admins(email) values ('관리자이메일@mjc.ac.kr');
   ```
   관리자를 더 추가할 때도 3~4번을 반복합니다.
5. **Authentication → Sign In / Providers**에서 *Allow new users to sign up* 끄기 (외부인 가입 차단 — 가입하더라도 admins 목록에 없으면 데이터 접근 불가).

### 4-2. AI 평가 함수 배포
1. AI API 키 발급 (무료로 시작하려면 Google AI Studio의 **Gemini API 키**).
2. Supabase **Edge Functions → Deploy a new function → Via Editor** → 함수 이름 `ai-assist` → `supabase/functions/ai-assist/index.ts` 내용 붙여넣기 → Deploy.
3. **Edge Functions → Secrets**에 추가:
   | 이름 | 값 |
   |---|---|
   | `AI_PROVIDER` | `gemini` (또는 `openai`, `anthropic`) |
   | `AI_API_KEY` | 발급받은 키 |
   | `AI_MODEL` | (선택) 미지정 시 gemini-flash-latest / gpt-4o-mini / claude-haiku-4-5 |

   CLI를 쓰는 경우: `supabase functions deploy ai-assist` / `supabase secrets set AI_API_KEY=...`

### 4-3. 사이트 설정·업로드
1. Supabase **Project Settings → API**에서 `Project URL`과 `anon public` 키를 복사해 `js/config.js`에 입력.
   (anon 키는 공개용 키입니다. **service_role 키는 절대 넣지 마세요.**)
2. 정적 호스팅에 폴더 업로드 — 가장 간단한 방법: https://app.netlify.com/drop 에 이 폴더(`supabase` 폴더 제외 가능)를 끌어다 놓기 → 주소 발급. 발급 주소가 곧 센터 메인 화면입니다.
   대안: Cloudflare Pages, Vercel, GitHub Pages (모두 무료, 빌드 과정 없음).
3. `https://발급주소/admin.html` 로그인 → **양식 편집**에서 내용 확인 → 상태를 **접수중**으로 저장 → **신청 링크 복사**로 학생에게 안내.

## 5. 운영 시 유의사항 (반드시 확인)

- **개인정보 동의서 문구**: 보유 기간은 '사업 종료 후 5년'으로 설정되어 있습니다. 수집 항목·목적이 학교 개인정보 처리 기준과 맞는지 **양식 편집 → 개인정보 수집·이용 동의**에서 확인하세요.
- **AI 평가는 보조 자료**입니다. 최종 선발은 관리자가 점수를 검토·수정해 결정하세요. AI에는 "AI 평가 포함"이 체크된 항목(기본: 연계프로그램 참여 내용·지원동기·활용계획)만 전송되며 성명·학번·연락처·첨부파일은 전송되지 않습니다.
- **Gemini 무료 등급**은 입력 내용이 Google의 제품 개선에 사용될 수 있습니다. 학생 작성 내용을 외부 학습에 쓰이지 않게 하려면 유료 등급(결제 연결) 또는 다른 유료 API를 사용하세요. 무료 등급은 분당 호출 수 제한이 있어 일괄 평가 시 건당 수 초가 걸립니다.
- **Supabase 무료 플랜 제한**: DB 500MB, 파일 1GB, 프로젝트 2개. 1주일간 사용이 거의 없으면 프로젝트가 **자동 일시정지**되므로, 모집을 오래 쉬었다면 공고 전에 Supabase 대시보드에서 프로젝트를 재개(Restore)하고 신청 페이지가 열리는지 확인하세요. 사진 첨부가 많으면 1GB에 도달할 수 있으니 지난 모집은 CSV·출력본 보관 후 삭제를 권장합니다.
- **계획안 공고**: 계획안의 '모집기간'은 보통 주관기관 제출 마감이므로 접수 마감 칸에 참고로만 채워집니다. 학내 선발 일정에 맞게 고친 뒤 게시하세요(이미 지난 날짜로는 게시되지 않습니다). 스캔 이미지로 된 PDF는 글자를 읽지 못합니다.
- **활동 사진**: 학생 얼굴이 나온 사진은 게시 동의를 받은 사진만 올리세요. 처음에는 '예시 이미지'가 표시되므로 관리자 화면 → 메인 화면에서 실제 사진으로 교체하세요.
- **백업**: 무료 플랜은 자동 백업이 없습니다. 모집 종료 후 CSV 다운로드와 양식 출력(PDF)으로 보관하세요.

## 6. 자주 바꾸는 설정

- 항목 키 `name`(성명)은 접수 확인, `student_id`(학번)는 중복 표시에 사용되므로 유지하세요.
- 첨부 허용 형식·용량: `supabase/schema.sql`의 `storage.buckets` 부분(기본 10MB, 이미지·PDF·HWP·오피스·ZIP).
- 선발 결과를 학생이 '접수 확인'에서 보게 하려면 양식 편집 → "선발 결과(상태) 공개" 체크.
