-- =====================================================================
-- 007. 학번(10자리) 검사 + 학번·성명·수정 비밀번호로 본인 신청서 찾기
--   Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전합니다.
--   - 제출·수정 시 학번은 숫자 10자리만 허용 (이미 접수된 신청서는 그대로)
--   - 접수 확인·수정: 접수번호 대신 학번 + 성명 + 수정 비밀번호로 조회
--     같은 학생이 여러 모집에 신청했으면 비밀번호가 맞는 신청서를 모두 보여 줌
--     비밀번호를 5번 틀리면 15분 잠금 (신청서별)
--   - 신청서 항목의 학번 안내 문구를 '숫자 10자리'로 바꿈
-- =====================================================================

create or replace function public._clean_application(p_form public.forms, p_data jsonb)
returns jsonb
language plpgsql stable
set search_path = public
as $$
declare
  fld     jsonb;
  v       jsonb;
  x       jsonb;
  v_clean jsonb := '{}'::jsonb;
  v_pref  text := p_form.id::text || '/';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception '제출 데이터 형식이 올바르지 않습니다.' using errcode = 'P0001';
  end if;
  if length(p_data::text) > 200000 then
    raise exception '제출 내용이 너무 깁니다.' using errcode = 'P0001';
  end if;

  for fld in select * from jsonb_array_elements(p_form.fields) loop
    continue when fld ->> 'type' = 'section';
    v := p_data -> (fld ->> 'id');
    -- 첨부·서명은 이 모집 폴더에 올린 파일만 인정
    if v is not null and fld ->> 'type' = 'file' and jsonb_typeof(v) = 'array' then
      for x in select * from jsonb_array_elements(v) loop
        if coalesce(x ->> 'path', '') not like v_pref || '%' then
          raise exception '첨부파일 정보가 올바르지 않습니다.' using errcode = 'P0001';
        end if;
      end loop;
    end if;
    if v is not null and fld ->> 'type' = 'signature' and jsonb_typeof(v) = 'object'
       and coalesce(v ->> 'path', '') not like v_pref || '%' then
      raise exception '서명 정보가 올바르지 않습니다.' using errcode = 'P0001';
    end if;
    -- 학번: 숫자 10자리만
    if fld ->> 'id' = 'student_id' and v is not null and v <> 'null'::jsonb
       and btrim(v #>> '{}') <> '' and (v #>> '{}') !~ '^[0-9]{10}$' then
       raise exception '학번은 숫자 10자리로 입력하세요.' using errcode = 'P0001';
    end if;
    if v is not null then
      v_clean := v_clean || jsonb_build_object(fld ->> 'id', v);
    end if;
    if coalesce((fld ->> 'required')::boolean, false) then
      if v is null
         or v = 'null'::jsonb
         or (jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '')
         or (jsonb_typeof(v) = 'array'  and jsonb_array_length(v) = 0)
         or (jsonb_typeof(v) = 'boolean' and v = 'false'::jsonb) then
        raise exception '필수 항목이 비어 있습니다: %', fld ->> 'label' using errcode = 'P0001';
      end if;
    end if;
  end loop;
  return v_clean;
end $$;

create or replace function public.find_my_submissions(p_student_id text, p_name text, p_pin text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  s        record;
  v_found  jsonb := '[]'::jsonb;
  v_cand   integer := 0;
  v_locked integer := 0;
  v_nopin  integer := 0;
begin
  if coalesce(btrim(p_student_id), '') = '' or coalesce(btrim(p_name), '') = '' or coalesce(p_pin, '') = '' then
    return jsonb_build_object('ok', false, 'error', '학번·성명·수정 비밀번호를 모두 입력하세요.');
  end if;
  for s in
    select x.id, x.receipt_no, x.edit_hash, x.pin_locked_until, x.created_at, x.status, f.title, f.show_result
      from public.submissions x join public.forms f on f.id = x.form_id
     where btrim(coalesce(x.data ->> 'student_id', '')) = btrim(p_student_id)
       and btrim(coalesce(x.data ->> 'name', '')) = btrim(p_name)
     order by x.created_at desc
  loop
    v_cand := v_cand + 1;
    if s.edit_hash is null then v_nopin := v_nopin + 1; continue; end if;
    if s.pin_locked_until is not null and s.pin_locked_until > now() then v_locked := v_locked + 1; continue; end if;
    if crypt(p_pin, s.edit_hash) = s.edit_hash then
      update public.submissions set pin_fail = 0 where id = s.id and pin_fail <> 0;
      v_found := v_found || jsonb_build_array(jsonb_build_object(
        'receipt_no', s.receipt_no, 'form_title', s.title, 'created_at', s.created_at,
        'status', case when s.show_result then s.status else 'submitted' end));
    else
      update public.submissions
         set pin_fail = case when pin_fail + 1 >= 5 then 0 else pin_fail + 1 end,
             pin_locked_until = case when pin_fail + 1 >= 5 then now() + interval '15 minutes' else pin_locked_until end
       where id = s.id;
    end if;
  end loop;
  if jsonb_array_length(v_found) > 0 then
    return jsonb_build_object('ok', true, 'items', v_found);
  end if;
  if v_locked > 0 then
    return jsonb_build_object('ok', false, 'error', '비밀번호를 여러 번 틀려 잠시 잠겼습니다. 15분 뒤 다시 시도하세요.');
  end if;
  if v_cand > 0 and v_cand = v_nopin then
    return jsonb_build_object('ok', false, 'error', '수정 비밀번호 없이 접수된 신청서입니다. 담당자에게 문의하세요.');
  end if;
  return jsonb_build_object('ok', false, 'error', '학번·성명·수정 비밀번호가 일치하는 신청서가 없습니다.');
end $$;

revoke all on function public._clean_application(public.forms, jsonb) from public, anon, authenticated;
revoke all on function public.find_my_submissions(text, text, text) from public;
grant execute on function public.find_my_submissions(text, text, text) to anon, authenticated;

-- 학번 항목 안내 문구 변경 (모든 모집)
update public.forms
   set fields = (
     select jsonb_agg(case when e ->> 'id' = 'student_id'
                           then e || '{"placeholder":"숫자 10자리 (예: 2026000001)","maxLength":10}'::jsonb
                           else e end order by t.ord)
       from jsonb_array_elements(fields) with ordinality as t(e, ord))
 where fields @> '[{"id":"student_id"}]';

select count(*) as 학번항목_모집수 from public.forms where fields @> '[{"id":"student_id","maxLength":10}]';
