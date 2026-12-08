-- =====================================================================
-- 공학기술교육혁신센터 프로그램 신청 접수 시스템 - Supabase 스키마
-- Supabase 대시보드 > SQL Editor 에 전체를 붙여넣고 Run 하세요.
-- 여러 번 실행해도 안전하도록 작성되어 있습니다(IF NOT EXISTS / OR REPLACE).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. 관리자 목록 (이메일 기준)
-- ---------------------------------------------------------------------
create table if not exists public.admins (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------------------------------------------------------------------
-- 2. 모집(양식)
--   fields : 신청 항목 정의(JSON 배열) - 관리자 화면에서 편집
--   rubric : 평가 기준(JSON 배열) [{id, name, description, max, manual}]  manual=true 는 관리자 수기 입력(AI 제외)
-- ---------------------------------------------------------------------
create table if not exists public.forms (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  title           text not null,
  description     text not null default '',
  status          text not null default 'draft' check (status in ('draft','open','closed')),
  open_at         timestamptz,
  close_at        timestamptz,
  fields          jsonb not null default '[]'::jsonb,
  rubric          jsonb not null default '[]'::jsonb,
  ai_instructions text not null default '',
  addressee       text not null default '',
  footer_note     text not null default '',
  show_result     boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- 동점자 처리 순서(평가항목 id 배열)·선발 인원
alter table public.forms add column if not exists tiebreak     jsonb   not null default '[]'::jsonb;
alter table public.forms add column if not exists select_count integer not null default 0;
-- 모집 공고(계획안에서 자동 생성): 요약·개요·세부일정·유의사항·계획안 원문
alter table public.forms add column if not exists notice jsonb;
-- 구분: program(프로그램 참여신청) / contest(대회 신청)
alter table public.forms add column if not exists category text not null default 'program';
do $$ begin
  alter table public.forms add constraint forms_category_check check (category in ('program','contest'));
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- 메인 화면 설정(1행): 소개 문구, 활동 사진 목록 등
-- ---------------------------------------------------------------------
create table if not exists public.site_settings (
  id         integer primary key default 1 check (id = 1),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.site_settings(id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 3. 신청서
-- ---------------------------------------------------------------------
create sequence if not exists public.receipt_seq;

create table if not exists public.submissions (
  id              uuid primary key default gen_random_uuid(),
  form_id         uuid not null references public.forms(id) on delete cascade,
  receipt_no      text not null unique,
  data            jsonb not null default '{}'::jsonb,
  fields_snapshot jsonb not null default '[]'::jsonb,
  status          text not null default 'submitted'
                  check (status in ('submitted','reviewing','selected','rejected','hold')),
  ai_eval         jsonb,
  admin_scores    jsonb not null default '{}'::jsonb,
  admin_comment   text not null default '',
  total_score     numeric,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists submissions_form_idx on public.submissions(form_id, created_at desc);

-- 최종점수 = 항목별 (관리자 수정 점수 우선, 없으면 AI 점수)의 합
create or replace function public.calc_total(p_rubric jsonb, p_ai jsonb, p_admin jsonb)
returns numeric
language sql immutable
as $$
  with r as (
    select e ->> 'id' as id from jsonb_array_elements(coalesce(p_rubric,'[]'::jsonb)) e
  ), s as (
    select coalesce(
             nullif(p_admin ->> r.id, '')::numeric,
             (select nullif(x ->> 'score','')::numeric
                from jsonb_array_elements(coalesce(p_ai -> 'scores','[]'::jsonb)) x
               where x ->> 'id' = r.id limit 1)
           ) as v
    from r
  )
  select case when count(v) = 0 then null else sum(v) end from s;
$$;

create or replace function public.submissions_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_rubric jsonb;
begin
  select rubric into v_rubric from public.forms where id = new.form_id;
  new.total_score := public.calc_total(v_rubric, new.ai_eval, new.admin_scores);
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_submissions_before_write on public.submissions;
create trigger trg_submissions_before_write
before insert or update on public.submissions
for each row execute function public.submissions_before_write();

-- 평가 기준이 바뀌면 해당 모집의 최종점수를 다시 계산
create or replace function public.forms_after_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.rubric is distinct from old.rubric then
    update public.submissions set updated_at = now() where form_id = new.id;
  end if;
  return new;
end $$;

create or replace function public.forms_before_update()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists trg_forms_after_update on public.forms;
create trigger trg_forms_after_update
after update on public.forms
for each row execute function public.forms_after_update();

drop trigger if exists trg_forms_before_update on public.forms;
create trigger trg_forms_before_update
before update on public.forms
for each row execute function public.forms_before_update();

-- ---------------------------------------------------------------------
-- 4. 행 수준 보안(RLS)
--   - 누구나: 공개(접수중/마감) 양식 조회
--   - 신청서: 일반 사용자는 직접 조회/수정 불가, 제출은 submit_application() 으로만
--   - 관리자: 전체 권한
-- ---------------------------------------------------------------------
alter table public.admins      enable row level security;
alter table public.forms       enable row level security;
alter table public.submissions enable row level security;
alter table public.site_settings enable row level security;

drop policy if exists site_public_read on public.site_settings;
create policy site_public_read on public.site_settings
  for select to anon, authenticated using (true);

drop policy if exists site_admin_write on public.site_settings;
create policy site_admin_write on public.site_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists admins_admin_all on public.admins;
create policy admins_admin_all on public.admins
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists forms_public_read on public.forms;
create policy forms_public_read on public.forms
  for select to anon, authenticated using (status in ('open','closed'));

drop policy if exists forms_admin_all on public.forms;
create policy forms_admin_all on public.forms
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists submissions_admin_all on public.submissions;
create policy submissions_admin_all on public.submissions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 5. 제출 함수: submit_application() 은 맨 아래 "학생 본인 조회·수정" 부분에 있습니다.
-- ---------------------------------------------------------------------

-- 접수 확인 (접수번호 + 성명)
create or replace function public.check_submission(p_receipt_no text, p_name text)
returns table (form_title text, created_at timestamptz, status text)
language sql stable security definer
set search_path = public
as $$
  select f.title,
         s.created_at,
         case when f.show_result then s.status else 'submitted' end
    from public.submissions s
    join public.forms f on f.id = s.form_id
   where s.receipt_no = btrim(p_receipt_no)
     and btrim(coalesce(s.data ->> 'name','')) = btrim(p_name)
   limit 1;
$$;

revoke all on function public.check_submission(text, text) from public;
grant execute on function public.check_submission(text, text)   to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. 첨부파일 저장소 (비공개 버킷)
--   - 누구나 업로드만 가능(10MB, 이미지/PDF/HWP/오피스/ZIP), 단 접수 중인 모집 폴더에만
--   - 조회·삭제는 관리자만
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 10485760, array[
  'image/png','image/jpeg','image/gif','image/webp','application/pdf',
  'application/x-hwp','application/haansofthwp','application/vnd.hancom.hwp',
  'application/vnd.hancom.hwpx','application/hwp+zip',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip','application/x-zip-compressed','application/octet-stream'
])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists attachments_public_insert on storage.objects;
create policy attachments_public_insert on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'attachments'
    -- 허용 확장자만 (js/api.js 의 ATTACH_EXTS 와 같게 유지)
    and lower(storage.extension(name)) in
        ('png','jpg','jpeg','gif','webp','pdf','hwp','hwpx','doc','docx','ppt','pptx','zip')
    -- 첫 폴더(모집 id)가 지금 접수 중인 모집일 때만 업로드 허용
    and exists (
      select 1 from public.forms f
       where f.id::text = (storage.foldername(name))[1]
         and f.status = 'open'
         and (f.open_at  is null or now() >= f.open_at)
         and (f.close_at is null or now() <= f.close_at)
    )
  );

drop policy if exists attachments_admin_select on storage.objects;
create policy attachments_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'attachments' and public.is_admin());

drop policy if exists attachments_admin_delete on storage.objects;
create policy attachments_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'attachments' and public.is_admin());

-- 메인 화면 활동 사진·공고용 계획안 원문 (공개 버킷: 누구나 보기, 관리자만 업로드·삭제, 20MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site', 'site', true, 20971520, array[
  'image/png','image/jpeg','image/webp','image/gif','application/pdf',
  'application/x-hwp','application/haansofthwp','application/vnd.hancom.hwp',
  'application/vnd.hancom.hwpx','application/hwp+zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream','text/plain'
])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists site_admin_insert on storage.objects;
create policy site_admin_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'site' and public.is_admin());

drop policy if exists site_admin_select on storage.objects;
create policy site_admin_select on storage.objects
  for select to authenticated using (bucket_id = 'site' and public.is_admin());

drop policy if exists site_admin_delete on storage.objects;
create policy site_admin_delete on storage.objects
  for delete to authenticated using (bucket_id = 'site' and public.is_admin());

-- ---------------------------------------------------------------------
-- 7. 최초 관리자 등록 - 아래 이메일을 실제 관리자 이메일로 바꿔 실행하세요.
--    (Authentication > Users 에서 같은 이메일로 사용자를 먼저 만들어야 로그인됩니다)
-- ---------------------------------------------------------------------
-- insert into public.admins(email) values ('admin@example.ac.kr') on conflict do nothing;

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

-- 메인 화면 카드 표시 항목 (migrations/004 와 같음)
alter table public.forms add column if not exists activity_period text not null default '';
alter table public.forms add column if not exists location        text not null default '';
alter table public.forms add column if not exists period_note     text not null default '';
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
