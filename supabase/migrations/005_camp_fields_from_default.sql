-- =====================================================================
-- 005. 제주 캠프 모집의 신청 항목을 기존 지원신청서와 똑같이 맞춤
--   - 원본: 캠프가 아닌 모집 중 기존 지원신청서 구조(연계프로그램 참여 내용 항목)가 있는 가장 최근 모집
--           (없으면 사이트 기본 지원신청서 양식)
--   - 신청 항목·평가 기준·동점자 기준·AI 평가 지침만 복사. 공고·일정·장소·상태는 그대로
--   - 캠프에 이미 접수된 신청서가 있으면 바꾸지 않음(안전장치)
-- =====================================================================

with src as (
  select title, fields, rubric, tiebreak, ai_instructions from public.forms
   where slug <> 'jeju-smartfactory-camp' and fields @> '[{"id":"linked"}]'
   order by updated_at desc limit 1
), dflt as (
  select '사이트 기본 양식'::text as title, $j$[{"id":"sec_applicant","type":"section","label":"지원자 정보","text":""},{"id":"name","type":"text","label":"성명","required":true,"width":"half","ai":false},{"id":"dept","type":"text","label":"학과","required":true,"width":"half","ai":true},{"id":"student_id","type":"text","label":"학번","required":true,"width":"half","ai":false,"placeholder":"숫자만 입력"},{"id":"phone","type":"tel","label":"연락처","required":true,"width":"half","ai":false,"placeholder":"010-0000-0000"},{"id":"gender","type":"radio","label":"성별","required":true,"width":"half","ai":false,"options":["남","여"]},{"id":"note","type":"text","label":"비고(과정·학년)","required":true,"width":"half","ai":false,"placeholder":"예) 본과정, 2학년"},{"id":"email","type":"email","label":"이메일","required":true,"width":"half","ai":false},{"id":"sec_content","type":"section","label":"지원 내용","text":""},{"id":"linked","type":"textarea","label":"연계프로그램 참여 내용","required":true,"ai":true,"maxLength":3000,"help":"예시) 캡스톤디자인 과제 참여내용, 창업동아리 아이템 개발 내용, 수상 및 전시 경험, 교과과정 내 지원 프로그램 관련내용 등"},{"id":"linked_files","type":"file","label":"연계프로그램 관련 첨부(사진 등)","required":false,"multiple":true,"ai":false,"help":"사진, 수상 증빙 등 (파일당 10MB 이하)"},{"id":"motive","type":"textarea","label":"지원동기","required":true,"ai":true,"maxLength":3000},{"id":"plan","type":"textarea","label":"활용계획","required":true,"ai":true,"maxLength":3000,"help":"예시) 프로그램 참여 후 학습 내용과 관련한 활용계획 기재 - '코딩을 활용하여 ○○ 프로그램을 개발할 예정이다', '창업아이디어 발표를 통해 창업아이템을 검증받아 사업화를 진행할 예정이다' 등"},{"id":"sec_agree","type":"section","label":"동의 및 서명","text":""},{"id":"privacy","type":"agree","label":"개인정보 수집·이용 동의","required":true,"ai":false,"text":"수집 항목: 성명, 학과, 학번, 연락처, 성별, 과정·학년, 이메일 등\n수집 목적: 프로그램 지원자 선발 및 운영, 결과 안내\n보유 기간: 사업 종료 후 5년\n위 개인정보 수집·이용에 동의하지 않을 수 있으나, 동의하지 않을 경우 지원이 제한됩니다."},{"id":"pledge","type":"agree","box":true,"label":"주의 및 제출 사항 확인","required":true,"ai":false,"text":"1. 선발 시 프로그램 종료 후 10일 이내에 결과보고서를 제출해야 합니다.\n2. 결과보고서를 기간 내에 제출하지 않을 경우 추후 프로그램 지원 대상자에서 제외됩니다."},{"id":"signature","type":"signature","label":"지원자 서명","required":true,"ai":false}]$j$::jsonb as fields, $j$[{"id":"r_gpa","name":"직전학기 성적","max":20,"manual":true,"description":"직전학기 성적(4.5점 만점 기준) - 관리자 수기 입력"},{"id":"r_fit","name":"프로그램 적합성","max":30,"description":"전공 및 보유 역량과 프로그램의 연관성, 참여 적합성"},{"id":"r_motive","name":"지원동기","max":20,"description":"지원 목적의 명확성, 참여 의지 및 적극성"},{"id":"r_plan","name":"활용계획","max":30,"description":"프로그램 참여 후 습득한 지식 및 기술의 활용 가능성, 계획의 구체성"}]$j$::jsonb as rubric,
         $j$["r_plan","r_fit","r_motive","r_gpa"]$j$::jsonb as tiebreak, $t$공학계열 전문대학 재학생 대상 프로그램 선발 평가입니다. 글의 분량보다 내용의 구체성과 사실성을 중시하고, 근거 없이 높은 점수를 주지 마세요.
- 프로그램 적합성: 학과(전공)와 연계프로그램 참여 내용을 근거로, 보유 역량이 프로그램과 얼마나 연관되는지 평가
- 지원동기: 지원동기 항목을 근거로 평가
- 활용계획: 활용계획 항목을 근거로 평가
- 기존 사업·프로그램 참여 횟수 자체는 평가에 반영하지 않음$t$::text as ai_instructions
), pick as (
  select * from src union all select * from dflt where not exists (select 1 from src) limit 1
)
update public.forms c
   set fields = p.fields, rubric = p.rubric, tiebreak = p.tiebreak, ai_instructions = p.ai_instructions
  from pick p
 where c.slug = 'jeju-smartfactory-camp'
   and not exists (select 1 from public.submissions x where x.form_id = c.id);

-- 확인: 항목 목록에 '연계프로그램 참여 내용'이 있고 '학년'·'스마트팩토리·자동화 관련 경험'이 없으면 완료
select c.slug,
       (select string_agg(e ->> 'label', ' / ' order by t.o) from jsonb_array_elements(c.fields) with ordinality t(e, o)) as 신청항목,
       (select count(*) from public.submissions x where x.form_id = c.id) as 접수건수
  from public.forms c where c.slug = 'jeju-smartfactory-camp';
