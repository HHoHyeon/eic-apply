-- =====================================================================
-- 002. 학생 본인 신청서 조회·수정 (수정 비밀번호)
--   Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 Run 하세요.
--   여러 번 실행해도 안전합니다. (schema.sql 맨 아래에도 같은 내용이 들어 있습니다)
--
--   - 제출할 때 학생이 정한 "수정 비밀번호"를 암호화(bcrypt)해 저장
--   - 접수번호 + 성명 + 수정 비밀번호로 본인 신청서 조회
--   - 접수 기간 중이고 상태가 '접수'인 동안만 수정 가능 (검토 시작·마감 후 잠김)
--   - 비밀번호 5회 틀리면 15분 잠금
--   - 수정하면 AI 평가는 지워짐(관리자가 다시 평가), 관리자 수기 점수는 유지
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

alter table public.submissions add column if not exists edit_hash        text;
alter table public.submissions add column if not exists edit_count       integer not null default 0;
alter table public.submissions add column if not exists edited_at        timestamptz;
alter table public.submissions add column if not exists pin_fail         integer not null default 0;
alter table public.submissions add column if not exists pin_locked_until timestamptz;

-- 제출 데이터 정리·검증 (제출·수정 공용)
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

create or replace function public._form_open(p_form public.forms)
returns boolean language sql stable as $$
  select p_form.status = 'open'
     and (p_form.open_at  is null or now() >= p_form.open_at)
     and (p_form.close_at is null or now() <= p_form.close_at);
$$;

-- 제출 (수정 비밀번호 추가). 이전 2개 인자 버전은 지움
drop function if exists public.submit_application(uuid, jsonb);
create or replace function public.submit_application(p_form_id uuid, p_data jsonb, p_pin text default null)
returns table (id uuid, receipt_no text)
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  f      public.forms%rowtype;
  v_no   text;
  v_id   uuid;
  v_clean jsonb;
begin
  select * into f from public.forms where forms.id = p_form_id;
  if not found or f.status <> 'open' then
    raise exception '접수 중인 모집이 아닙니다.' using errcode = 'P0001';
  end if;
  if f.open_at is not null and now() < f.open_at then
    raise exception '접수 시작 전입니다.' using errcode = 'P0001';
  end if;
  if f.close_at is not null and now() > f.close_at then
    raise exception '접수가 마감되었습니다.' using errcode = 'P0001';
  end if;
  if p_pin is not null and (length(p_pin) < 6 or length(p_pin) > 30) then
    raise exception '수정 비밀번호는 6~30자로 정해 주세요.' using errcode = 'P0001';
  end if;

  v_clean := public._clean_application(f, p_data);

  v_no := to_char(now() at time zone 'Asia/Seoul', 'YYMMDD') || '-' ||
          lpad(nextval('public.receipt_seq')::text, 5, '0');

  insert into public.submissions (form_id, receipt_no, data, fields_snapshot, edit_hash)
  values (f.id, v_no, v_clean, f.fields,
          case when p_pin is null then null else crypt(p_pin, gen_salt('bf', 8)) end)
  returning submissions.id into v_id;

  return query select v_id, v_no;
end $$;

-- 본인 확인 (실패해도 예외를 내지 않고 실패 횟수를 기록해야 하므로 결과값으로 돌려줌)
create or replace function public._verify_owner(p_receipt_no text, p_name text, p_pin text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  s public.submissions%rowtype;
begin
  select * into s from public.submissions
   where receipt_no = btrim(coalesce(p_receipt_no, ''))
     and btrim(coalesce(data ->> 'name', '')) = btrim(coalesce(p_name, ''))
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', '접수번호·성명·수정 비밀번호가 일치하지 않습니다.');
  end if;
  if s.edit_hash is null then
    return jsonb_build_object('ok', false, 'error', '수정 비밀번호 없이 접수된 신청서입니다. 담당자에게 문의하세요.');
  end if;
  if s.pin_locked_until is not null and s.pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'error', '비밀번호를 여러 번 틀려 잠시 잠겼습니다. 15분 뒤 다시 시도하세요.');
  end if;
  if crypt(coalesce(p_pin, ''), s.edit_hash) <> s.edit_hash then
    update public.submissions
       set pin_fail = case when pin_fail + 1 >= 5 then 0 else pin_fail + 1 end,
           pin_locked_until = case when pin_fail + 1 >= 5 then now() + interval '15 minutes' else pin_locked_until end
     where id = s.id;
    return jsonb_build_object('ok', false, 'error', '접수번호·성명·수정 비밀번호가 일치하지 않습니다.');
  end if;
  if s.pin_fail <> 0 then
    update public.submissions set pin_fail = 0 where id = s.id;
  end if;
  return jsonb_build_object('ok', true, 'id', s.id);
end $$;

-- 본인 신청서 조회
create or replace function public.get_my_submission(p_receipt_no text, p_name text, p_pin text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v jsonb;
  s public.submissions%rowtype;
  f public.forms%rowtype;
  v_editable boolean;
  v_reason text := '';
begin
  v := public._verify_owner(p_receipt_no, p_name, p_pin);
  if not (v ->> 'ok')::boolean then return v; end if;
  select * into s from public.submissions where id = (v ->> 'id')::uuid;
  select * into f from public.forms where id = s.form_id;
  v_editable := public._form_open(f) and s.status = 'submitted';
  if not public._form_open(f) then v_reason := '접수 기간이 끝나 수정할 수 없습니다.';
  elsif s.status <> 'submitted' then v_reason := '담당자가 검토를 시작하여 수정할 수 없습니다.';
  end if;
  return jsonb_build_object(
    'ok', true,
    'receipt_no', s.receipt_no,
    'created_at', s.created_at,
    'edited_at', s.edited_at,
    'edit_count', s.edit_count,
    'status', case when f.show_result then s.status else 'submitted' end,
    'data', s.data,
    'fields', s.fields_snapshot,
    'editable', v_editable,
    'reason', v_reason,
    'form', jsonb_build_object(
      'id', f.id, 'slug', f.slug, 'title', f.title, 'status', f.status,
      'open_at', f.open_at, 'close_at', f.close_at, 'fields', f.fields,
      'addressee', f.addressee, 'footer_note', f.footer_note, 'category', f.category)
  );
end $$;

-- 본인 신청서 수정
create or replace function public.update_my_submission(p_receipt_no text, p_name text, p_pin text, p_data jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v jsonb;
  s public.submissions%rowtype;
  f public.forms%rowtype;
  v_clean jsonb;
begin
  v := public._verify_owner(p_receipt_no, p_name, p_pin);
  if not (v ->> 'ok')::boolean then return v; end if;
  select * into s from public.submissions where id = (v ->> 'id')::uuid for update;
  select * into f from public.forms where id = s.form_id;
  if not public._form_open(f) then
    return jsonb_build_object('ok', false, 'error', '접수 기간이 끝나 수정할 수 없습니다.');
  end if;
  if s.status <> 'submitted' then
    return jsonb_build_object('ok', false, 'error', '담당자가 검토를 시작하여 수정할 수 없습니다.');
  end if;
  v_clean := public._clean_application(f, p_data);
  update public.submissions
     set data = v_clean, fields_snapshot = f.fields, ai_eval = null,
         edit_count = edit_count + 1, edited_at = now()
   where id = s.id;
  return jsonb_build_object('ok', true, 'receipt_no', s.receipt_no);
end $$;

revoke all on function public._clean_application(public.forms, jsonb) from public, anon, authenticated;
revoke all on function public._form_open(public.forms) from public, anon, authenticated;
revoke all on function public._verify_owner(text, text, text) from public, anon, authenticated;
revoke all on function public.submit_application(uuid, jsonb, text) from public;
revoke all on function public.get_my_submission(text, text, text) from public;
revoke all on function public.update_my_submission(text, text, text, jsonb) from public;
grant execute on function public.submit_application(uuid, jsonb, text)          to anon, authenticated;
grant execute on function public.get_my_submission(text, text, text)            to anon, authenticated;
grant execute on function public.update_my_submission(text, text, text, jsonb)  to anon, authenticated;
