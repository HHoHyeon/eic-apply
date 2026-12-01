-- =====================================================================
-- 005. 제주 캠프 모집의 신청 항목을 기존 지원신청서(apply-2026)와 똑같이 맞춤
--   - 신청 항목(fields)·평가 기준(rubric)·동점자 기준·AI 평가 지침을 apply-2026 에서 그대로 복사
--   - 공고·일정·장소·상태는 건드리지 않음
--   - 이미 접수된 신청서가 있으면 바꾸지 않음(안전장치)
-- =====================================================================

update public.forms c
   set fields          = s.fields,
       rubric          = s.rubric,
       tiebreak        = s.tiebreak,
       ai_instructions = s.ai_instructions
  from public.forms s
 where c.slug = 'jeju-smartfactory-camp'
   and s.slug = 'apply-2026'
   and not exists (select 1 from public.submissions x where x.form_id = c.id);

-- 확인: 같음 = true 이면 완료
select c.slug, c.fields = s.fields as 신청항목_같음, jsonb_array_length(c.fields) as 항목수
  from public.forms c, public.forms s
 where c.slug = 'jeju-smartfactory-camp' and s.slug = 'apply-2026';
