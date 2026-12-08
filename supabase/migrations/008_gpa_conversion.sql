-- =====================================================================
-- 008. '직전학기 성적' 평가 항목을 학점 환산 방식으로 전환 (모든 모집)
--   - 수기 입력 항목 중 id = 'r_gpa' 에 "학점 환산(4.5 만점)"을 켬
--     → 관리자가 학점을 입력하면 학점 ÷ 4.5 × 배점 으로 환산해 총점에 반영
--   - 이미 입력된 점수는 바꾸지 않음 (학점을 다시 입력하면 그때 환산됨)
--   여러 번 실행해도 안전합니다.
-- =====================================================================

update public.forms
   set rubric = (
     select jsonb_agg(case when e ->> 'id' = 'r_gpa' and coalesce((e ->> 'manual')::boolean, false)
                           then e || '{"gpa":true,"gpa_scale":4.5}'::jsonb
                           else e end order by t.ord)
       from jsonb_array_elements(rubric) with ordinality as t(e, ord))
 where rubric @> '[{"id":"r_gpa","manual":true}]';

select slug, title from public.forms where rubric @> '[{"id":"r_gpa","gpa":true}]' order by created_at;
