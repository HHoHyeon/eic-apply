// 데이터 계층: Supabase(실서비스) 또는 데모(localStorage) 백엔드
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { defaultForm, contestForm, defaultSite, samplePhoto } from './defaults.js';

export const MODE = SUPABASE_URL && SUPABASE_ANON_KEY ? 'supabase' : 'demo';

function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
}

// 첨부 허용 확장자 (supabase/schema.sql 의 attachments_public_insert 정책과 같게 유지)
const ATTACH_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'hwp', 'hwpx', 'doc', 'docx', 'ppt', 'pptx', 'zip'];
function checkAttachExt(name) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!ATTACH_EXTS.includes(ext)) {
    throw new Error(`${name}: 첨부할 수 없는 파일 형식입니다. (가능: ${ATTACH_EXTS.join(', ')})`);
  }
}

function safeName(name) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : 'bin';
  return `${uid()}.${ext || 'bin'}`;
}

// ---------------------------------------------------------------------
// Supabase backend
// ---------------------------------------------------------------------
let _sb = null;
async function sb() {
  if (_sb) return _sb;
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  _sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true } });
  return _sb;
}

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

const supabaseApi = {
  async listPublicForms() {
    const c = await sb();
    return check(await c.from('forms').select('*').in('status', ['open', 'closed']).order('created_at', { ascending: false }));
  },
  async getFormBySlug(slug) {
    const c = await sb();
    const rows = check(await c.from('forms').select('*').eq('slug', slug).limit(1));
    return rows[0] || null;
  },
  async uploadFile(formId, file, originalName) {
    const c = await sb();
    const name = originalName || file.name || 'file';
    checkAttachExt(name);
    const path = `${formId}/${uid()}/${safeName(name)}`;
    check(await c.storage.from('attachments').upload(path, file, {
      contentType: file.type || 'application/octet-stream', upsert: false,
    }));
    return { path, name, size: file.size, type: file.type || '' };
  },
  async submit(formId, data) {
    const c = await sb();
    const rows = check(await c.rpc('submit_application', { p_form_id: formId, p_data: data }));
    return Array.isArray(rows) ? rows[0] : rows;
  },
  async checkSubmission(receiptNo, name) {
    const c = await sb();
    const rows = check(await c.rpc('check_submission', { p_receipt_no: receiptNo, p_name: name }));
    return rows[0] || null;
  },

  async getSite() {
    const c = await sb();
    const rows = check(await c.from('site_settings').select('data').eq('id', 1).limit(1));
    return { ...defaultSite(), ...((rows[0] && rows[0].data) || {}) };
  },
  // ---- 관리자 ----
  async signIn(email, password) {
    const c = await sb();
    check(await c.auth.signInWithPassword({ email, password }));
    if (!(await this.isAdmin())) {
      await c.auth.signOut();
      throw new Error('관리자로 등록되지 않은 계정입니다. admins 테이블에 이메일을 추가하세요.');
    }
  },
  async signOut() { (await sb()).auth.signOut(); },
  async getSession() {
    const c = await sb();
    const { data } = await c.auth.getSession();
    return data.session ? { email: data.session.user.email } : null;
  },
  async isAdmin() {
    const c = await sb();
    return !!check(await c.rpc('is_admin'));
  },
  async listForms() {
    const c = await sb();
    return check(await c.from('forms').select('*').order('created_at', { ascending: false }));
  },
  async saveForm(form) {
    const c = await sb();
    const row = { ...form };
    delete row.created_at; delete row.updated_at;
    if (row.id) {
      const id = row.id; delete row.id;
      return check(await c.from('forms').update(row).eq('id', id).select().single());
    }
    delete row.id;
    return check(await c.from('forms').insert(row).select().single());
  },
  async saveSite(data) {
    const c = await sb();
    check(await c.from('site_settings').update({ data, updated_at: new Date().toISOString() }).eq('id', 1).select());
    return data;
  },
  async uploadSitePhoto(blob) {
    const c = await sb();
    const path = `photos/${uid()}.${blob.type === 'image/png' ? 'png' : 'jpg'}`;
    check(await c.storage.from('site').upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false }));
    return path;
  },
  async removeSitePhoto(path) {
    if (!path || path.startsWith('sample:')) return;
    const c = await sb();
    await c.storage.from('site').remove([path]);
  },
  async deleteForm(id) {
    const c = await sb();
    const subs = await this.listSubmissions(id);
    for (const s of subs) await this.removeFiles(s);
    check(await c.from('forms').delete().eq('id', id));
  },
  async listSubmissions(formId) {
    const c = await sb();
    return check(await c.from('submissions').select('*').eq('form_id', formId).order('created_at', { ascending: false }));
  },
  async updateSubmission(id, patch) {
    const c = await sb();
    return check(await c.from('submissions').update(patch).eq('id', id).select().single());
  },
  async removeFiles(sub) {
    const paths = collectPaths(sub);
    if (paths.length) {
      const c = await sb();
      await c.storage.from('attachments').remove(paths);
    }
  },
  async deleteSubmission(sub) {
    const c = await sb();
    await this.removeFiles(sub);
    check(await c.from('submissions').delete().eq('id', sub.id));
  },
  async fileUrl(path) {
    const c = await sb();
    const d = check(await c.storage.from('attachments').createSignedUrl(path, 60 * 10));
    return d.signedUrl;
  },
  async aiEvaluate(submissionId) {
    const c = await sb();
    const { data, error } = await c.functions.invoke('ai-assist', { body: { task: 'evaluate', submission_id: submissionId } });
    if (error) {
      let msg = error.message;
      try { const b = await error.context.json(); if (b && b.error) msg = b.error; } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data.submission;
  },
  async aiNotice(text) {
    const c = await sb();
    const { data, error } = await c.functions.invoke('ai-assist', { body: { task: 'notice', text } });
    if (error) {
      let msg = error.message;
      try { const b = await error.context.json(); if (b && b.error) msg = b.error; } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data.notice;
  },
  async uploadNoticeFile(file) {
    const c = await sb();
    const path = `notices/${uid()}/${safeName(file.name || 'plan')}`;
    check(await c.storage.from('site').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false }));
    return { path, name: file.name || 'plan' };
  },
};

export function collectPaths(sub) {
  const paths = [];
  const snap = sub.fields_snapshot || [];
  for (const f of snap) {
    const v = sub.data ? sub.data[f.id] : null;
    if (f.type === 'file' && Array.isArray(v)) v.forEach((x) => x && x.path && paths.push(x.path));
    if (f.type === 'signature' && v && v.path) paths.push(v.path);
  }
  return paths;
}

// ---------------------------------------------------------------------
// Demo backend (localStorage) - 배포 전 미리보기용
// ---------------------------------------------------------------------
const mem = {};
const store = {
  get(k, d) {
    try { const v = localStorage.getItem('eicdemo:' + k); return v ? JSON.parse(v) : d; }
    catch (_) { return k in mem ? mem[k] : d; }
  },
  set(k, v) {
    try { localStorage.setItem('eicdemo:' + k, JSON.stringify(v)); }
    catch (_) { mem[k] = v; }
  },
  del(k) { try { localStorage.removeItem('eicdemo:' + k); } catch (_) { delete mem[k]; } },
};

// 데모 데이터 버전: 양식 기본값을 바꾸면 올려서 이전 미리보기 데이터를 새 양식으로 교체
const DEMO_VERSION = '2026-12-01-r5';

function sampleSubs(f) {
  const now = Date.now();
  const mk = (i, d, gpa) => ({
    id: uid(), form_id: f.id, receipt_no: `예시-${String(i).padStart(3, '0')}`,
    data: { gender: i % 2 ? '남' : '여', note: '본과정, 2학년', privacy: true, pledge: true, ...d },
    fields_snapshot: f.fields, status: 'submitted', ai_eval: null,
    admin_scores: gpa === null ? {} : { r_gpa: gpa }, admin_comment: '', total_score: null,
    created_at: new Date(now - i * 3600e3).toISOString(), updated_at: new Date(now - i * 3600e3).toISOString(),
  });
  return [
    mk(1, { name: '예시학생A', dept: '전기전자공학과', student_id: '20240001', phone: '010-0000-0001', email: 'a@example.com',
      linked: '캡스톤디자인 수업에서 스마트팜 환경센서 모듈을 설계하고, 교내 작품전시회에서 장려상을 받았습니다. 아두이노와 라즈베리파이를 활용한 데이터 수집 경험이 있습니다.',
      motive: '임베디드 시스템 분야로 취업하고 싶어 실무 중심 교육이 필요하다고 느꼈습니다. 센서 데이터 처리 역량을 더 키우고자 지원합니다.',
      plan: '프로그램에서 배운 IoT 통신 기술을 졸업작품에 적용해 원격 모니터링 기능을 추가하고, 결과를 공모전에 출품할 예정입니다.' }, 18),
    mk(2, { name: '예시학생B', dept: '기계공학과', student_id: '20240002', phone: '010-0000-0002', email: 'b@example.com',
      linked: '창업동아리에서 3D프린터를 활용한 보조기구 시제품을 제작했습니다.',
      motive: '제품 설계 역량을 높이고 싶습니다.',
      plan: '시제품을 개선하겠습니다.' }, 16),
    mk(3, { name: '예시학생C', dept: '컴퓨터공학과', student_id: '20240003', phone: '010-0000-0003', email: 'c@example.com',
      linked: '교과 프로젝트로 웹 기반 출결 관리 시스템을 팀으로 개발했고 백엔드 API를 맡았습니다. 학과 해커톤에 참가해 본선에 진출했습니다.',
      motive: 'AI 서비스 개발 과정을 직접 경험해 보고 싶고, 팀 프로젝트에서 부족했던 배포·운영 경험을 쌓고자 지원합니다.',
      plan: '참여 후 학습한 내용을 바탕으로 학과 공지 요약 챗봇을 개발해 학생들이 사용할 수 있도록 배포할 예정입니다. 개발 과정은 결과보고서로 공유하겠습니다.' }, null),
    mk(4, { name: '예시학생D', dept: '전기전자공학과', student_id: '20240004', phone: '010-0000-0004', email: 'd@example.com',
      linked: '전공 실습에서 PLC 제어 실습을 수행했습니다.',
      motive: '자동화 분야에 관심이 있어 지원합니다. 현장 장비를 직접 다뤄 보고 싶습니다.',
      plan: '관련 자격증 취득에 활용하고, 졸업 후 자동화 설비 기업 취업을 준비하겠습니다.' }, 15),
  ];
}

export function resetDemo() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith('eicdemo:') || k.startsWith('eic-draft:')).forEach((k) => localStorage.removeItem(k));
  } catch (_) { /* ignore */ }
  Object.keys(mem).forEach((k) => delete mem[k]);
}

function demoForms() {
  let forms = store.get('forms', null);
  if (!forms || store.get('ver', '') !== DEMO_VERSION) {
    const keepSession = store.get('session', null);
    resetDemo();
    const now = new Date().toISOString();
    forms = [
      { ...defaultForm(), id: uid(), created_at: now, updated_at: now },
      { ...contestForm(), id: uid(), created_at: now, updated_at: now },
    ];
    store.set('forms', forms);
    store.set('subs', sampleSubs(forms[0]));
    store.set('ver', DEMO_VERSION);
    if (keepSession) store.set('session', keepSession);
  }
  return forms;
}

function calcTotal(rubric, ai, admin) {
  let sum = 0, n = 0;
  for (const r of rubric || []) {
    let v = admin && admin[r.id] !== undefined && admin[r.id] !== '' && admin[r.id] !== null ? Number(admin[r.id]) : null;
    if (v === null && ai && Array.isArray(ai.scores)) {
      const s = ai.scores.find((x) => x.id === r.id);
      if (s && s.score !== null && s.score !== undefined) v = Number(s.score);
    }
    if (v !== null && !Number.isNaN(v)) { sum += v; n++; }
  }
  return n ? sum : null;
}

function isEmpty(v) {
  return v === undefined || v === null || v === false ||
    (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
}

const demoApi = {
  async listPublicForms() { return demoForms().filter((f) => f.status !== 'draft'); },
  async getFormBySlug(slug) { return demoForms().find((f) => f.slug === slug) || null; },
  async getSite() { demoForms(); return { ...defaultSite(), ...(store.get('site', null) || {}) }; },
  async saveSite(data) { store.set('site', data); return data; },
  async uploadSitePhoto(blob) {
    const path = 'demo-photo/' + uid();
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
    store.set('file:' + path, dataUrl);
    return path;
  },
  async removeSitePhoto(path) { if (path && !path.startsWith('sample:')) store.del('file:' + path); },
  async aiNotice() { return null; }, // 데모: 규칙 기반 추출만 사용
  async uploadNoticeFile(file) {
    const path = 'demo-notice/' + uid();
    if (file.size > 3 * 1024 * 1024) return null; // 데모 저장공간 보호
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    store.set('file:' + path, dataUrl);
    return { path, name: file.name || 'plan' };
  },
  async uploadFile(formId, file, originalName) {
    const name = originalName || file.name || 'file';
    const path = `${formId}/${uid()}/${safeName(name)}`;
    if (file.size > 10 * 1024 * 1024) throw new Error(`${name}: 10MB를 초과합니다.`);
    const dataUrl = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file);
    });
    store.set('file:' + path, dataUrl);
    return { path, name, size: file.size, type: file.type || '' };
  },
  async submit(formId, data) {
    const f = demoForms().find((x) => x.id === formId);
    if (!f || f.status !== 'open') throw new Error('접수 중인 모집이 아닙니다.');
    const now = new Date();
    if (f.open_at && now < new Date(f.open_at)) throw new Error('접수 시작 전입니다.');
    if (f.close_at && now > new Date(f.close_at)) throw new Error('접수가 마감되었습니다.');
    const clean = {};
    for (const fld of f.fields) {
      if (fld.type === 'section') continue;
      if (data[fld.id] !== undefined) clean[fld.id] = data[fld.id];
      if (fld.required && isEmpty(data[fld.id])) throw new Error('필수 항목이 비어 있습니다: ' + fld.label);
    }
    const seq = store.get('seq', 0) + 1; store.set('seq', seq);
    const p = (n) => String(n).padStart(2, '0');
    const receipt_no = `${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}-${String(seq).padStart(5, '0')}`;
    const row = {
      id: uid(), form_id: f.id, receipt_no, data: clean, fields_snapshot: f.fields,
      status: 'submitted', ai_eval: null, admin_scores: {}, admin_comment: '', total_score: null,
      created_at: now.toISOString(), updated_at: now.toISOString(),
    };
    const subs = store.get('subs', []); subs.push(row); store.set('subs', subs);
    return { id: row.id, receipt_no };
  },
  async checkSubmission(receiptNo, name) {
    const s = store.get('subs', []).find((x) => x.receipt_no === receiptNo.trim() && String(x.data.name || '').trim() === name.trim());
    if (!s) return null;
    const f = demoForms().find((x) => x.id === s.form_id);
    return { form_title: f ? f.title : '', created_at: s.created_at, status: f && f.show_result ? s.status : 'submitted' };
  },
  async signIn(email, password) {
    if (password !== 'demo') throw new Error('데모 모드 비밀번호는 demo 입니다.');
    store.set('session', { email });
  },
  async signOut() { store.del('session'); },
  async getSession() { demoForms(); return store.get('session', null); },
  async isAdmin() { return !!store.get('session', null); },
  async listForms() { return demoForms().slice().sort((a, b) => b.created_at.localeCompare(a.created_at)); },
  async saveForm(form) {
    const forms = demoForms();
    if (forms.some((f) => f.slug === form.slug && f.id !== form.id)) throw new Error('이미 사용 중인 주소(slug)입니다.');
    const now = new Date().toISOString();
    let row;
    if (form.id) {
      const i = forms.findIndex((f) => f.id === form.id);
      row = { ...forms[i], ...form, updated_at: now }; forms[i] = row;
    } else {
      row = { ...form, id: uid(), created_at: now, updated_at: now }; forms.push(row);
    }
    store.set('forms', forms);
    // 평가기준 변경 시 총점 재계산
    const subs = store.get('subs', []).map((s) => s.form_id === row.id
      ? { ...s, total_score: calcTotal(row.rubric, s.ai_eval, s.admin_scores) } : s);
    store.set('subs', subs);
    return row;
  },
  async deleteForm(id) {
    for (const s of store.get('subs', []).filter((x) => x.form_id === id)) await this.removeFiles(s);
    store.set('forms', demoForms().filter((f) => f.id !== id));
    store.set('subs', store.get('subs', []).filter((s) => s.form_id !== id));
  },
  async listSubmissions(formId) {
    demoForms();
    return store.get('subs', []).filter((s) => s.form_id === formId).sort((a, b) => b.created_at.localeCompare(a.created_at));
  },
  async updateSubmission(id, patch) {
    const subs = store.get('subs', []);
    const i = subs.findIndex((s) => s.id === id);
    const row = { ...subs[i], ...patch, updated_at: new Date().toISOString() };
    const f = demoForms().find((x) => x.id === row.form_id);
    row.total_score = calcTotal(f ? f.rubric : [], row.ai_eval, row.admin_scores);
    subs[i] = row; store.set('subs', subs);
    return row;
  },
  async removeFiles(sub) { collectPaths(sub).forEach((p) => store.del('file:' + p)); },
  async deleteSubmission(sub) {
    await this.removeFiles(sub);
    store.set('subs', store.get('subs', []).filter((s) => s.id !== sub.id));
  },
  async fileUrl(path) { return store.get('file:' + path, ''); },
  async aiEvaluate(submissionId) {
    const s = store.get('subs', []).find((x) => x.id === submissionId);
    const f = demoForms().find((x) => x.id === s.form_id);
    const text = (f.fields || []).filter((x) => x.ai).map((x) => String(s.data[x.id] || '')).join(' ');
    const len = text.replace(/\s/g, '').length;
    const ratio = Math.min(0.95, 0.45 + len / 800);
    const scores = (f.rubric || []).filter((r) => !r.manual).map((r) => ({
      id: r.id, score: Math.round(Number(r.max) * ratio),
      comment: '[데모] 실제 AI 평가가 아닌 글자 수 기반 모의 점수입니다.',
    }));
    await new Promise((r) => setTimeout(r, 400));
    return this.updateSubmission(submissionId, {
      ai_eval: {
        scores, summary: `[데모] 평가 대상 글자 수 ${len}자 기준 모의 평가`,
        strengths: [], weaknesses: [], model: 'demo', evaluated_at: new Date().toISOString(),
      },
    });
  },
};

export const api = MODE === 'supabase' ? supabaseApi : demoApi;

// 메인 화면 사진 주소
export function photoUrl(path) {
  if (!path) return '';
  if (path.startsWith('sample:')) return samplePhoto(Number(path.slice(7)));
  if (MODE === 'supabase') return `${SUPABASE_URL}/storage/v1/object/public/site/${path.split('/').map(encodeURIComponent).join('/')}`;
  return store.get('file:' + path, '');
}
