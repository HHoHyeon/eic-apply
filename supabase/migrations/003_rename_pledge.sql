-- =====================================================================
-- 003. 「결과보고서 제출 서약」 항목 이름을 「주의 및 제출 사항 확인」으로 변경
--   - 이미 만든 모집(양식)과 이미 들어온 신청서(출력용 항목 사본) 모두 바꿈
--   - 출력 시 확인 여부만 표시(box) 설정도 함께 켬
--   - 동의 문구(본문)는 바꾸지 않음
--   여러 번 실행해도 안전합니다.
-- =====================================================================

update public.forms
   set fields = (
     select jsonb_agg(
              case when e ->> 'type' = 'agree' and e ->> 'label' = '결과보고서 제출 서약'
                   then e || '{"label":"주의 및 제출 사항 확인","box":true}'::jsonb
                   else e end
              order by t.ord)
       from jsonb_array_elements(fields) with ordinality as t(e, ord))
 where fields @> '[{"type":"agree","label":"결과보고서 제출 서약"}]';

update public.submissions
   set fields_snapshot = (
     select jsonb_agg(
              case when e ->> 'type' = 'agree' and e ->> 'label' = '결과보고서 제출 서약'
                   then e || '{"label":"주의 및 제출 사항 확인","box":true}'::jsonb
                   else e end
              order by t.ord)
       from jsonb_array_elements(fields_snapshot) with ordinality as t(e, ord))
 where fields_snapshot @> '[{"type":"agree","label":"결과보고서 제출 서약"}]';

-- 확인: 0 이 나오면 모두 바뀐 것
select (select count(*) from public.forms       where fields          @> '[{"label":"결과보고서 제출 서약"}]') as 남은_모집,
       (select count(*) from public.submissions where fields_snapshot @> '[{"label":"결과보고서 제출 서약"}]') as 남은_신청서;
