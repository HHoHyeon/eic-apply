import { api, MODE, resetDemo, photoUrl } from './api.js';
import { ORG_NAME } from './config.js';
import { FIELD_TYPES, STATUS_LABELS, CATEGORY_LABELS, defaultForm, contestForm, campForm, defaultSite } from './defaults.js';
import { parseDocument } from './docparse.js';
import { extractNotice, mergeNotice, noticeHtml, scheduleHtml } from './notice.js';
import {
  esc, nl2br, qs, qsa, fmtDateTime, fmtDateKo, mask, fmtSize, parseKoDateTime, fmtDateInput, fmtDateWk,
  valueText, formPeriodState, toast, modeBanner, ask,
} from './common.js';

const app = qs('#app');
qs('#org').textContent = ORG_NAME;
qs('#banner').innerHTML = modeBanner(MODE, 'admin');
qs('#demo-reset')?.addEventListener('click', async () => {
  if (await ask('데모 데이터(제출 내역·양식·메인 화면 수정)를 모두 지우고 처음 상태로 되돌릴까요?', { okText: '초기화' })) { resetDemo(); location.reload(); }
});

const S = {
  forms: [],
  formId: null,
  draft: null,        // 편집 중인 양식 사본
  dirty: false,
  subs: [],
  tab: 'subs',
  filter: { q: '', status: '' },
  sort: { key: 'rank', dir: 1 },
  batchRunning: false,
  badDates: new Set(),  // 알아볼 수 없는 날짜가 입력된 칸 id
};

const TEXTLIKE = ['text', 'textarea', 'email', 'tel', 'number', 'date', 'select', 'radio', 'checkbox'];

boot();

async function boot() {
  try {
    const sess = await api.getSession();
    if (sess && (await api.isAdmin())) return start(sess);
  } catch (e) { console.error(e); }
  renderLogin();
}

function renderLogin(msg = '') {
  qs('#who').textContent = '';
  qs('#btn-logout').hidden = true;
  app.innerHTML = `<div class="card login">
    <h1>관리자 로그인</h1>
    ${MODE === 'demo' ? '<p class="small muted">데모 모드: 아무 이메일 / 비밀번호 <b>demo</b></p>' : ''}
    <form id="login" class="fgrid" style="grid-template-columns:1fr">
      <div class="field"><label class="lbl" for="l-email">이메일</label><input id="l-email" type="email" autocomplete="username" required></div>
      <div class="field"><label class="lbl" for="l-pw">비밀번호</label><input id="l-pw" type="password" autocomplete="current-password" required></div>
      ${msg ? `<p style="color:var(--danger);margin:0">${esc(msg)}</p>` : ''}
      <div><button class="btn" type="submit" style="width:100%;justify-content:center">로그인</button></div>
    </form></div>`;
  qs('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = qs('#login button'); btn.disabled = true;
    try {
      await api.signIn(qs('#l-email').value.trim(), qs('#l-pw').value);
      start(await api.getSession());
    } catch (err) { renderLogin(err.message); }
  });
}

async function start(sess) {
  qs('#who').textContent = sess.email;
  const lo = qs('#btn-logout');
  lo.hidden = false;
  lo.onclick = async () => { await api.signOut(); location.reload(); };
  window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  await loadForms();
}

async function loadForms(selectId) {
  S.forms = await api.listForms();
  if (!S.forms.length) {
    const f = await api.saveForm({ ...defaultForm(), status: 'draft' });
    S.forms = [f];
    toast('기본 신청서 양식을 만들었습니다. 내용 확인 후 상태를 "접수중"으로 바꾸세요.');
  }
  const keep = selectId || S.formId;
  S.formId = S.forms.some((f) => f.id === keep) ? keep : S.forms[0].id;
  await selectForm(S.formId);
}

async function selectForm(id) {
  S.formId = id;
  S.draft = JSON.parse(JSON.stringify(S.forms.find((f) => f.id === id)));
  S.dirty = false;
  S.subs = await api.listSubmissions(id);
  render();
}

function current() { return S.forms.find((f) => f.id === S.formId); }

function render() {
  const f = current();
  const st = formPeriodState(f);
  const global = S.tab === 'plan' || S.tab === 'site';
  app.innerHTML = `
    <div class="toolbar">
      <select id="sel-form" aria-label="모집 선택" style="min-width:320px">${S.forms.map((x) =>
        `<option value="${esc(x.id)}" ${x.id === S.formId ? 'selected' : ''}>[${esc(x.category === 'contest' ? '대회' : '프로그램')}] ${esc(x.title)}</option>`).join('')}</select>
      <span class="pill ${st.open ? '' : 'closed'}">${esc(st.label)}</span>
      <a class="btn ghost sm" href="apply.html?f=${encodeURIComponent(f.slug)}" target="_blank" rel="noopener">신청 페이지 열기</a>
      <button class="btn ghost sm" id="btn-copylink">신청 링크 복사</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn ghost sm" id="btn-new">새 모집</button>
      <button class="btn ghost sm" id="btn-dup">현재 모집 복제</button>
    </div>
    <div class="tabs">
      <button data-tab="subs" class="${S.tab === 'subs' ? 'active' : ''}">접수 현황 (${S.subs.length})</button>
      <button data-tab="builder" class="${S.tab === 'builder' ? 'active' : ''}">양식·공고 편집</button>
      <button data-tab="rubric" class="${S.tab === 'rubric' ? 'active' : ''}">평가 기준·AI</button>
      <span class="tab-sep"></span>
      <button data-tab="plan" class="${S.tab === 'plan' ? 'active' : ''}">＋ 계획안으로 공고 만들기</button>
      <button data-tab="site" class="${S.tab === 'site' ? 'active' : ''}">메인 화면</button>
    </div>
    ${global ? '' : ''}
    <div id="tab-body"></div>`;
  qs('#sel-form').addEventListener('change', async (e) => {
    const to = e.target.value; e.target.value = S.formId;
    if (S.dirty && !(await ask('저장하지 않은 변경사항이 있습니다. 이동할까요?'))) return;
    e.target.value = to;
    if (global) S.tab = 'subs';
    selectForm(to);
  });
  qs('#btn-copylink').addEventListener('click', async () => {
    const url = new URL(`apply.html?f=${encodeURIComponent(f.slug)}`, location.href).href;
    try { await navigator.clipboard.writeText(url); toast('복사했습니다: ' + url, 'ok'); }
    catch (_) { await ask('아래 링크를 복사하세요', { input: url }); }
  });
  qs('#btn-new').addEventListener('click', () => createForm(null));
  qs('#btn-dup').addEventListener('click', () => createForm(current()));
  qsa('.tabs button').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.tab === S.tab) return;
    if (S.dirty && !(await ask('저장하지 않은 변경사항이 있습니다. 이동할까요?'))) return;
    if (S.dirty) { S.draft = JSON.parse(JSON.stringify(current())); S.dirty = false; }
    S.site = null;
    S.tab = b.dataset.tab; render();
  }));
  if (S.tab === 'subs') renderSubs();
  if (S.tab === 'builder') renderBuilder();
  if (S.tab === 'rubric') renderRubric();
  if (S.tab === 'plan') renderPlan();
  if (S.tab === 'site') renderSite();
}

async function createForm(base) {
  if (S.dirty && !(await ask('저장하지 않은 변경사항이 있습니다. 계속할까요?'))) return;
  let title, tpl = base;
  if (!base) {
    const r = await ask('새 모집 만들기', {
      input: '', okText: '만들기',
      choices: [
        { value: 'program', label: '프로그램 참여신청 (기본 지원신청서 양식)' },
        { value: 'contest', label: '대회 신청 (대회 참가신청서 예시 양식)' },
        { value: 'camp', label: '시험 운영: 제주형 스마트팩토리 캠프 (계획안 샘플로 만든 공고·양식)' },
      ],
    });
    if (!r) return;
    tpl = r.choice === 'contest' ? contestForm() : r.choice === 'camp' ? campForm() : defaultForm();
    title = r.value.trim() || tpl.title;
  } else {
    title = await ask('새 모집 제목을 입력하세요', { input: base.title + ' (복사본)' });
    if (!title) return;
  }
  const copy = JSON.parse(JSON.stringify(tpl));
  delete copy.id; delete copy.created_at; delete copy.updated_at;
  copy.title = title;
  copy.slug = 'form-' + Date.now().toString(36);
  copy.status = 'draft';
  try {
    const f = await api.saveForm(copy);
    S.tab = 'builder';
    await loadForms(f.id);
    toast('새 모집을 만들었습니다(비공개). 양식을 확인 후 공개하세요.', 'ok');
  } catch (e) { toast(e.message, 'error'); }
}

// =====================================================================
// 접수 현황
// =====================================================================
function rubricOf() { return current().rubric || []; }

function aiTotal(s) {
  if (!s.ai_eval || !Array.isArray(s.ai_eval.scores)) return null;
  const ids = new Set(rubricOf().map((r) => r.id));
  return s.ai_eval.scores.filter((x) => ids.has(x.id)).reduce((a, x) => a + (Number(x.score) || 0), 0);
}

function finalScore(s, rid) {
  const a = s.admin_scores ? s.admin_scores[rid] : undefined;
  if (a !== undefined && a !== null && a !== '') return Number(a);
  const x = s.ai_eval && Array.isArray(s.ai_eval.scores) ? s.ai_eval.scores.find((y) => y.id === rid) : null;
  return x && x.score !== null && x.score !== undefined ? Number(x.score) : null;
}

function dupMap() {
  const m = {};
  S.subs.forEach((s) => { const k = String(s.data.student_id || '').trim(); if (k) m[k] = (m[k] || 0) + 1; });
  return m;
}

// ---- 순위 계산: 총점 내림차순 → 동점자 처리 우선순위 항목 점수 내림차순 ----
function manualRubric() { return rubricOf().filter((r) => r.manual); }

// ---- 학점 환산: 수기 항목 중 "학점 환산"을 켠 항목은 학점(4.5 만점)을 입력받아 배점으로 환산
//   환산 점수 = 학점 ÷ 4.5 × 배점 (소수 둘째 자리 반올림)
//   admin_scores[항목id] = 환산 점수(총점에 반영), admin_scores[항목id + '__gpa'] = 입력한 학점(기록용)
const GPA_SUFFIX = '__gpa';
function isGpa(r) { return !!(r && r.manual && r.gpa); }
function gpaScale(r) { return Number(r.gpa_scale) > 0 ? Number(r.gpa_scale) : 4.5; }
function gpaToScore(r, g) { return Math.round((Number(g) / gpaScale(r)) * Number(r.max) * 100) / 100; }
function gpaRaw(s, r) {
  const v = s.admin_scores ? s.admin_scores[r.id + GPA_SUFFIX] : undefined;
  return v === undefined || v === null || v === '' ? '' : v;
}
function gpaRule(r) { return `학점 ÷ ${gpaScale(r)} × ${r.max}`; }

function tiebreakIds() {
  const ids = new Set(rubricOf().map((r) => r.id));
  return (current().tiebreak || []).filter((id) => ids.has(id));
}

function scoreInfo(s) {
  const rub = rubricOf();
  const finals = {};
  let total = 0, complete = rub.length > 0;
  rub.forEach((r) => {
    const v = finalScore(s, r.id);
    finals[r.id] = v;
    if (v === null || Number.isNaN(v)) complete = false; else total += v;
  });
  return { finals, total: Math.round(total * 100) / 100, complete };
}

function compareRank(a, b) {
  if (b.total !== a.total) return b.total - a.total;
  for (const id of tiebreakIds()) {
    const d = (b.finals[id] ?? 0) - (a.finals[id] ?? 0);
    if (d) return d;
  }
  return 0;
}

function ranking() {
  const infos = S.subs.map((s) => ({ s, ...scoreInfo(s) }));
  const ranked = infos.filter((x) => x.complete).sort(compareRank);
  const out = new Map();
  ranked.forEach((x, i) => {
    const prev = ranked[i - 1], next = ranked[i + 1];
    const sameAsPrev = prev && compareRank(prev, x) === 0;
    out.set(x.s.id, {
      rank: sameAsPrev ? out.get(prev.s.id).rank : i + 1,
      tied: !!(sameAsPrev || (next && compareRank(x, next) === 0)),          // 동점자 기준으로도 구분 불가
      tbApplied: !!((prev && prev.total === x.total) || (next && next.total === x.total)), // 동점자 처리 기준 적용
      total: x.total, complete: true,
    });
  });
  infos.filter((x) => !x.complete).forEach((x) => out.set(x.s.id, { rank: null, complete: false, total: x.total }));
  return out;
}

function selectCount() { return Number(current().select_count) || 0; }

function rankCell(r) {
  if (!r.complete) return '<span class="small muted">점수 미완료</span>';
  const n = selectCount();
  return `<b>${r.rank}</b>${r.tied ? ' <span class="dup" title="동점자 처리 기준으로도 순위가 같음">동점</span>'
    : r.tbApplied ? ' <span class="small muted" title="총점 동일 - 동점자 처리 기준 적용">동점처리</span>' : ''}${
    n && r.rank <= n ? ' <span class="pill" style="font-size:11px">선발권</span>' : ''}`;
}

function totalCell(s, r) {
  return r.complete
    ? `<b>${r.total}</b>${hasOverride(s) ? ' <span class="small muted" title="관리자 점수 반영">✎</span>' : ''}`
    : `<span class="muted">${r.total || '-'}</span>`;
}

function filtered(R) {
  const q = S.filter.q.trim().toLowerCase();
  let rows = S.subs.filter((s) => (!S.filter.status || s.status === S.filter.status) &&
    (!q || [s.receipt_no, s.data.name, s.data.dept, s.data.student_id, s.data.phone, s.data.email]
      .some((v) => String(v || '').toLowerCase().includes(q))));
  const { key, dir } = S.sort;
  const get = (s) => key === 'rank' ? R.get(s.id).rank : key === 'ai' ? aiTotal(s) : key === 'total' ? R.get(s.id).total
    : key.startsWith('m:') ? finalScore(s, key.slice(2)) : key in s ? s[key] : s.data[key];
  rows = rows.slice().sort((a, b) => {
    const x = get(a), y = get(b);
    if (x === y) return 0;
    if (x === null || x === undefined || x === '') return 1;
    if (y === null || y === undefined || y === '') return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko')) * dir;
  });
  return rows;
}

function maxTotal() { return rubricOf().reduce((a, r) => a + (Number(r.max) || 0), 0); }

function statsHtml(R) {
  const cnt = (st) => S.subs.filter((s) => s.status === st).length;
  const evaluated = S.subs.filter((s) => s.ai_eval).length;
  const incomplete = S.subs.filter((s) => !R.get(s.id).complete).length;
  return `
      <div class="stat"><div class="v">${S.subs.length}</div><div class="k">총 접수</div></div>
      <div class="stat"><div class="v">${evaluated}</div><div class="k">AI 평가 완료</div></div>
      <div class="stat"><div class="v" style="${incomplete ? 'color:var(--warn)' : ''}">${incomplete}</div><div class="k">점수 미완료${manualRubric().length ? `(${esc(manualRubric().map((r) => r.name).join('·'))} 입력 필요)` : ''}</div></div>
      <div class="stat"><div class="v">${cnt('selected')} <span class="small muted">/ ${selectCount() || '-'}명</span></div><div class="k">선발 / 선발 인원</div></div>`;
}

function renderSubs() {
  const body = qs('#tab-body');
  const dups = dupMap();
  const R = ranking();
  const rows = filtered(R);
  const man = manualRubric();
  const th = (key, label, cls = '') => `<th data-sort="${key}" class="${cls}">${label}${S.sort.key === key ? (S.sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  body.innerHTML = `
    <div class="stats" id="stats">${statsHtml(R)}</div>
    <div class="toolbar">
      <input type="search" id="q" placeholder="이름·학번·학과·접수번호 검색" value="${esc(S.filter.q)}" style="min-width:240px">
      <select id="fst"><option value="">전체 상태</option>${Object.entries(STATUS_LABELS).map(([k, v]) =>
        `<option value="${k}" ${S.filter.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <span style="flex:1"></span>
      <label class="small"><input type="checkbox" id="csv-sens"> 민감정보 포함</label>
      <button class="btn ghost sm" id="btn-csv">엑셀(CSV) 다운로드</button>
      <button class="btn ghost sm" id="btn-bulk">신청서 일괄 다운로드</button>
      <button class="btn ghost sm" id="btn-select">순위대로 선발 처리</button>
      <button class="btn ghost sm" id="btn-report">선발 결과보고서</button>
      <button class="btn sm" id="btn-batch" ${S.batchRunning ? 'disabled' : ''}>${S.batchRunning ? '<span class="spinner"></span> AI 평가 중…' : '미평가 건 AI 일괄 평가'}</button>
    </div>
    ${S.subs.length ? `<div class="tablewrap"><table class="list"><thead><tr>
      ${th('rank', '순위')}${th('receipt_no', '접수번호')}${th('name', '성명')}${th('dept', '학과')}${th('student_id', '학번')}
      ${man.map((r) => th('m:' + r.id, isGpa(r) ? `${esc(r.name)}<div class="small muted">학점/${esc(gpaScale(r))} → ${esc(r.max)}점</div>` : `${esc(r.name)}/${esc(r.max)}`, 'num')).join('')}
      ${th('ai', 'AI점수', 'num')}${th('total', `최종점수/${maxTotal()}`, 'num')}${th('status', '상태')}
    </tr></thead><tbody>${rows.map((s) => { const r = R.get(s.id); return `<tr data-id="${esc(s.id)}">
      <td data-rank>${rankCell(r)}</td>
      <td>${esc(s.receipt_no)}</td>
      <td>${esc(s.data.name || '')}</td>
      <td>${esc(s.data.dept || '')}</td>
      <td>${esc(s.data.student_id || '')} ${dups[String(s.data.student_id || '').trim()] > 1 ? '<span class="dup">중복</span>' : ''}</td>
      ${man.map((m) => { const v = s.admin_scores ? s.admin_scores[m.id] : ''; const has = v !== undefined && v !== null && v !== '';
        if (isGpa(m)) { const g = gpaRaw(s, m); return `<td class="num"><input type="number" class="mini" min="0" max="${esc(gpaScale(m))}" step="0.01"
        data-man="${esc(m.id)}" data-sid="${esc(s.id)}" value="${esc(g)}" placeholder="학점" aria-label="${esc(m.name)} 학점(${esc(gpaScale(m))} 만점)">
        <div class="small muted" data-conv="${esc(s.id)}:${esc(m.id)}">${has ? `→ ${esc(v)}점` : ''}</div></td>`; }
        return `<td class="num"><input type="number" class="mini" min="0" max="${esc(m.max)}" step="0.01"
        data-man="${esc(m.id)}" data-sid="${esc(s.id)}" value="${has ? esc(v) : ''}" aria-label="${esc(m.name)}"></td>`; }).join('')}
      <td class="num">${aiTotal(s) ?? '<span class="muted">-</span>'}</td>
      <td class="num" data-total>${totalCell(s, r)}</td>
      <td><span class="st st-${esc(s.status)}">${esc(STATUS_LABELS[s.status] || s.status)}</span></td>
    </tr>`; }).join('')}</tbody></table></div>
    <p class="small muted">${rows.length}건 표시 · 순위: 총점 → 동점자 처리 기준(${esc(tiebreakIds().map((id) => (rubricOf().find((r) => r.id === id) || {}).name).join(' > ') || '미설정')}) 순.
      ${man.length ? `${esc(man.map((r) => r.name).join('·'))}은 표에서 바로 입력할 수 있습니다(입력 후 Tab/Enter).` : ''}
      ${man.filter(isGpa).map((r) => `${esc(r.name)}은 학점(${esc(gpaScale(r))} 만점)을 넣으면 ${esc(gpaRule(r))}로 환산됩니다.`).join(' ')} 행을 누르면 상세 내용과 평가를 볼 수 있습니다.</p>`
    : '<div class="card center muted">아직 접수된 신청서가 없습니다.</div>'}`;

  const q = qs('#q');
  q.addEventListener('input', () => { S.filter.q = q.value; const pos = q.selectionStart; renderSubs(); const n = qs('#q'); n.focus(); n.setSelectionRange(pos, pos); });
  qs('#fst').addEventListener('change', (e) => { S.filter.status = e.target.value; renderSubs(); });
  qsa('th[data-sort]').forEach((t) => t.addEventListener('click', () => {
    const k = t.dataset.sort;
    S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (['created_at', 'ai', 'total'].includes(k) || k.startsWith('m:') ? -1 : 1) };
    renderSubs();
  }));
  qsa('tbody tr').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('input')) return; openDetail(tr.dataset.id); }));
  qsa('input[data-man]').forEach((inp) => {
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
    inp.addEventListener('change', () => saveManual(inp));
  });
  qs('#btn-csv').addEventListener('click', () => downloadCsv(rows, qs('#csv-sens').checked, R));
  qs('#btn-bulk').addEventListener('click', () => bulkDownload(rows, R));
  qs('#btn-report').addEventListener('click', selectionReport);
  qs('#btn-batch').addEventListener('click', batchEvaluate);
  qs('#btn-select').addEventListener('click', selectByRank);
}

// 표에서 바로 입력한 수기 점수 저장 (행 순서는 유지하고 순위·총점만 갱신)
async function saveManual(inp) {
  const s = S.subs.find((x) => x.id === inp.dataset.sid);
  const r = rubricOf().find((x) => x.id === inp.dataset.man);
  const raw = inp.value.trim();
  const v = raw === '' ? null : Number(raw);
  const gpa = isGpa(r);
  const lim = gpa ? gpaScale(r) : Number(r.max);
  if (v !== null && (Number.isNaN(v) || v < 0 || v > lim)) {
    toast(gpa ? `${r.name}: 학점은 0~${lim} 사이로 입력하세요.` : `${r.name}: 0~${r.max}점 사이로 입력하세요.`, 'error');
    inp.value = gpa ? gpaRaw(s, r) : (s.admin_scores?.[r.id] ?? ''); return;
  }
  const scores = { ...(s.admin_scores || {}) };
  if (v === null) { delete scores[r.id]; delete scores[r.id + GPA_SUFFIX]; }
  else if (gpa) { scores[r.id + GPA_SUFFIX] = v; scores[r.id] = gpaToScore(r, v); }
  else scores[r.id] = v;
  inp.disabled = true;
  try {
    const row = await api.updateSubmission(s.id, { admin_scores: scores });
    replaceSub(row);
    const conv = qs(`[data-conv="${CSS.escape(s.id + ':' + r.id)}"]`);
    if (conv) conv.textContent = row.admin_scores && row.admin_scores[r.id] !== undefined && row.admin_scores[r.id] !== null ? `→ ${row.admin_scores[r.id]}점` : '';
    refreshScores();
  } catch (e) { toast(e.message, 'error'); }
  inp.disabled = false;
}

function refreshScores() {
  const R = ranking();
  qs('#stats').innerHTML = statsHtml(R);
  qsa('tbody tr[data-id]').forEach((tr) => {
    const s = S.subs.find((x) => x.id === tr.dataset.id);
    const r = R.get(s.id);
    qs('[data-rank]', tr).innerHTML = rankCell(r);
    qs('[data-total]', tr).innerHTML = totalCell(s, r);
  });
}

async function selectByRank() {
  const n = selectCount();
  if (!n) { toast('"평가 기준·AI" 탭에서 선발 인원을 먼저 입력하세요.', 'error'); return; }
  const R = ranking();
  const incomplete = S.subs.filter((s) => !R.get(s.id).complete);
  if (incomplete.length) {
    toast(`점수 미완료 ${incomplete.length}건이 있습니다(${incomplete.slice(0, 3).map((s) => s.data.name).join(', ')}${incomplete.length > 3 ? ' 등' : ''}). 모든 항목 점수를 입력한 뒤 진행하세요.`, 'error');
    return;
  }
  const ranked = S.subs.slice().sort((a, b) => R.get(a.id).rank - R.get(b.id).rank);
  const winners = ranked.filter((s) => R.get(s.id).rank <= n);
  if (winners.length > n) {
    toast(`${n}위 경계에 동점자 처리 기준으로도 구분되지 않는 동점자가 있어 자동 선발할 수 없습니다. 상세 화면에서 직접 상태를 지정하세요.`, 'error');
    return;
  }
  const rest = ranked.length - winners.length;
  if (!(await ask(`순위 기준으로 상위 ${winners.length}명을 '선발'${rest ? `, 나머지 ${rest}명을 '미선발'` : ''}로 변경합니다.\n\n선발: ${winners.map((s) => `${R.get(s.id).rank}위 ${s.data.name || ''}(${R.get(s.id).total}점)`).join(', ')}\n\n진행할까요?`, { okText: '선발 처리' }))) return;
  try {
    for (const s of ranked) {
      const status = winners.includes(s) ? 'selected' : 'rejected';
      if (s.status !== status) replaceSub(await api.updateSubmission(s.id, { status }));
    }
    renderSubs(); toast('선발 처리를 완료했습니다.', 'ok');
  } catch (e) { toast(e.message, 'error'); renderSubs(); }
}

function hasOverride(s) { return s.admin_scores && Object.values(s.admin_scores).some((v) => v !== '' && v !== null && v !== undefined); }

async function batchEvaluate() {
  if (!rubricOf().length) { toast('먼저 "평가 기준·AI" 탭에서 평가 항목을 등록하세요.', 'error'); return; }
  const targets = S.subs.filter((s) => !s.ai_eval);
  if (!targets.length) { toast('미평가 신청서가 없습니다.'); return; }
  if (!(await ask(`${targets.length}건을 AI로 평가합니다. 무료 API는 분당 호출 수 제한이 있어 건당 몇 초씩 걸릴 수 있습니다. 진행할까요?`))) return;
  S.batchRunning = true; renderSubs();
  let ok = 0;
  for (const s of targets) {
    try {
      const row = await api.aiEvaluate(s.id);
      replaceSub(row); ok++;
      const b = qs('#btn-batch'); if (b) b.innerHTML = `<span class="spinner"></span> AI 평가 중… ${ok}/${targets.length}`;
      if (MODE === 'supabase') await new Promise((r) => setTimeout(r, 4000));
    } catch (e) {
      toast(`평가 중단(${s.receipt_no}): ${e.message}`, 'error');
      break;
    }
  }
  S.batchRunning = false;
  if (S.tab === 'subs') render();
  if (ok) toast(`${ok}건 AI 평가 완료`, 'ok');
}

function replaceSub(row) {
  const i = S.subs.findIndex((x) => x.id === row.id);
  if (i >= 0) S.subs[i] = row;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(rows, includeSensitive, R) {
  const f = current();
  const blob = new Blob([csvText(rows, includeSensitive, R)], { type: 'text/csv;charset=utf-8' });
  saveBlob(blob, `${f.title.replace(/[\\/:*?"<>|]/g, '')}_접수현황_${fileStamp()}.csv`);
}

function csvText(rows, includeSensitive, R) {
  const f = current();
  const fields = (f.fields || []).filter((x) => !['section', 'signature'].includes(x.type));
  const rub = rubricOf();
  const head = ['순위', '접수번호', '접수일시', '상태', ...fields.map((x) => x.label),
    ...rub.flatMap((r) => isGpa(r) ? [`${r.name} 학점(${gpaScale(r)} 만점)`, `${r.name}(${r.max})`] : [`${r.name}(${r.max})`]), 'AI 총점', '최종점수', 'AI 요약', '관리자 의견'];
  const lines = [head.map(csvCell).join(',')];
  for (const s of rows) {
    lines.push([
      R.get(s.id).complete ? R.get(s.id).rank + (R.get(s.id).tied ? '(동점)' : '') : '점수 미완료',
      s.receipt_no, fmtDateTime(s.created_at), STATUS_LABELS[s.status] || s.status,
      ...fields.map((x) => valueText(x, s.data[x.id], { maskSensitive: !includeSensitive })),
      ...rub.flatMap((r) => isGpa(r) ? [gpaRaw(s, r), finalScore(s, r.id) ?? ''] : [finalScore(s, r.id) ?? '']),
      aiTotal(s) ?? '', R.get(s.id).complete ? R.get(s.id).total : '', s.ai_eval ? s.ai_eval.summary || '' : '', s.admin_comment || '',
    ].map(csvCell).join(','));
  }
  return '﻿' + lines.join('\r\n');
}

// ---------------------------------------------------------------------
// 상세 / 평가
// ---------------------------------------------------------------------
function closeDrawer() {
  qs('#drawer').classList.remove('show');
  qs('#drawer-bg').classList.remove('show');
  qs('#drawer').setAttribute('aria-hidden', 'true');
}
qs('#drawer-bg').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

function openDetail(id) {
  const s = S.subs.find((x) => x.id === id);
  if (!s) return;
  const dr = qs('#drawer');
  const snap = s.fields_snapshot && s.fields_snapshot.length ? s.fields_snapshot : current().fields;
  const rub = rubricOf();
  const ai = s.ai_eval;
  const aiFor = (rid) => ai && Array.isArray(ai.scores) ? ai.scores.find((x) => x.id === rid) : null;

  const shortFields = snap.filter((f) => f.width === 'half' || ['email', 'tel', 'number', 'date', 'select', 'radio'].includes(f.type));
  const longFields = snap.filter((f) => !shortFields.includes(f) && f.type !== 'section');

  dr.innerHTML = `
    <div class="head">
      <b style="font-size:17px">${esc(s.data.name || '')}</b>
      <span class="muted small">${esc(s.receipt_no)} · ${esc(fmtDateTime(s.created_at))}${s.edit_count ? ` · 학생 수정 ${Number(s.edit_count)}회(최종 ${esc(fmtDateTime(s.edited_at))})` : ''}</span>
      <span style="flex:1"></span>
      <select id="d-status" style="width:auto">${Object.entries(STATUS_LABELS).map(([k, v]) =>
        `<option value="${k}" ${s.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="btn ghost sm" id="d-print">양식 출력</button>
      <button class="btn danger sm" id="d-del">삭제</button>
      <button class="iconbtn" id="d-close" aria-label="닫기">✕</button>
    </div>
    <div class="body">
      <div class="card">
        <h2>AI 평가 및 점수</h2>
        ${rub.length ? `
        <table class="eval-table">
          <thead><tr><th style="width:22%">평가 항목</th><th style="width:9%">AI 점수</th><th>AI 평가 근거</th><th style="width:12%">관리자 점수</th><th style="width:9%">반영 점수</th></tr></thead>
          <tbody>${rub.map((r) => {
            const a = aiFor(r.id);
            const ov = s.admin_scores ? s.admin_scores[r.id] : '';
            return `<tr><td><b>${esc(r.name)}</b><div class="small muted">배점 ${esc(r.max)}점</div></td>
              <td class="center">${r.manual ? '<span class="small muted">수기</span>' : a ? esc(a.score) : '-'}</td>
              <td class="small">${isGpa(r) ? `<span class="muted">학점(${esc(gpaScale(r))} 만점)을 입력하면 ${esc(gpaRule(r))}로 환산해 반영합니다.</span>` : r.manual ? '<span class="muted">관리자가 직접 입력하는 항목입니다.</span>' : a ? nl2br(a.comment || '') : '<span class="muted">미평가</span>'}</td>
              <td>${isGpa(r)
                ? `<input type="number" min="0" max="${esc(gpaScale(r))}" step="0.01" data-rid="${esc(r.id)}" data-gpa="1" value="${esc(gpaRaw(s, r))}"
                     placeholder="${gpaRaw(s, r) === '' && ov !== undefined && ov !== null && ov !== '' ? '기존 ' + esc(ov) + '점' : '학점'}"><div class="small muted">학점 / ${esc(gpaScale(r))}</div>`
                : `<input type="number" min="0" max="${esc(r.max)}" step="0.01" data-rid="${esc(r.id)}" value="${ov === undefined || ov === null ? '' : esc(ov)}" placeholder="${a ? esc(a.score) : ''}">`}</td>
              <td class="center" data-final="${esc(r.id)}">${finalScore(s, r.id) ?? '-'}</td></tr>`;
          }).join('')}
          <tr class="total"><td>합계</td><td class="center">${aiTotal(s) ?? '-'}</td><td></td><td></td><td class="center" id="d-total">${s.total_score ?? '-'} / ${maxTotal()}</td></tr>
          </tbody></table>
        <p class="small muted">관리자 점수를 입력하면 AI 점수 대신 반영됩니다. 비우면 AI 점수가 반영됩니다.</p>` : '<p class="muted">평가 기준이 없습니다. "평가 기준·AI" 탭에서 등록하세요.</p>'}
        ${ai ? `<div class="agree-box" style="margin-top:10px">
          <b>AI 종합 의견</b><div style="white-space:pre-wrap">${esc(ai.summary || '')}</div>
          ${ai.strengths && ai.strengths.length ? `<div style="margin-top:6px"><b>강점</b><ul style="margin:4px 0">${ai.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
          ${ai.weaknesses && ai.weaknesses.length ? `<div><b>보완점</b><ul style="margin:4px 0">${ai.weaknesses.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
          <div class="small muted">모델: ${esc(ai.model || '')} · ${esc(fmtDateTime(ai.evaluated_at))}</div></div>` : ''}
        <div style="margin-top:12px"><label class="lbl" for="d-comment" style="font-weight:600">관리자 의견</label>
          <textarea id="d-comment" style="min-height:80px">${esc(s.admin_comment || '')}</textarea></div>
        <div class="actions end" style="margin-top:10px">
          <button class="btn ghost" id="d-ai" ${rub.length ? '' : 'disabled'}>${ai ? 'AI 재평가' : 'AI 평가 실행'}</button>
          <button class="btn" id="d-save">평가·상태 저장</button>
        </div>
      </div>
      <div class="card">
        <h2>신청 내용</h2>
        <div class="kv">${shortFields.map((f) => `<div class="qa"><div class="q">${esc(f.label)}</div><div class="a">${
          f.sensitive ? `<span data-sens="${esc(f.id)}">${esc(mask(s.data[f.id]))}</span> ${s.data[f.id] ? '<button class="iconbtn" data-reveal="' + esc(f.id) + '">보기</button>' : ''}`
            : esc(valueText(f, s.data[f.id])) || '<span class="muted">-</span>'}</div></div>`).join('')}</div>
        ${longFields.map((f) => `<div class="qa"><div class="q">${esc(f.label)}</div><div class="a">${detailValue(f, s.data[f.id])}</div></div>`).join('')}
      </div>
    </div>`;
  dr.classList.add('show'); qs('#drawer-bg').classList.add('show'); dr.setAttribute('aria-hidden', 'false');
  dr.scrollTop = 0;

  qs('#d-close').addEventListener('click', closeDrawer);
  qsa('[data-reveal]', dr).forEach((b) => b.addEventListener('click', () => {
    qs(`[data-sens="${CSS.escape(b.dataset.reveal)}"]`, dr).textContent = s.data[b.dataset.reveal]; b.remove();
  }));
  qsa('[data-file]', dr).forEach((a) => a.addEventListener('click', async (e) => {
    e.preventDefault();
    try { const url = await api.fileUrl(a.dataset.file); openUrl(url, a.dataset.name); } catch (err) { toast(err.message, 'error'); }
  }));
  qsa('img[data-sig]', dr).forEach(async (img) => { try { img.src = await api.fileUrl(img.dataset.sig); } catch (_) { /* ignore */ } });

  const liveTotal = () => {
    let sum = 0, n = 0;
    rub.forEach((r) => {
      const inp = qs(`input[data-rid="${CSS.escape(r.id)}"]`, dr);
      const legacy = isGpa(r) && gpaRaw(s, r) === '' && s.admin_scores && s.admin_scores[r.id] !== undefined && s.admin_scores[r.id] !== null && s.admin_scores[r.id] !== '' ? Number(s.admin_scores[r.id]) : null;
      const v = inp.value !== '' ? (inp.dataset.gpa ? gpaToScore(r, inp.value) : Number(inp.value))
        : legacy !== null ? legacy : (aiFor(r.id) ? Number(aiFor(r.id).score) : null);
      qs(`[data-final="${CSS.escape(r.id)}"]`, dr).textContent = v ?? '-';
      if (v !== null && !Number.isNaN(v)) { sum += v; n++; }
    });
    const t = qs('#d-total', dr); if (t) t.textContent = `${n ? sum : '-'} / ${maxTotal()}`;
  };
  qsa('input[data-rid]', dr).forEach((i) => i.addEventListener('input', liveTotal));

  qs('#d-save').addEventListener('click', async () => {
    const scores = {};
    for (const r of rub) {
      const inp = qs(`input[data-rid="${CSS.escape(r.id)}"]`, dr);
      if (inp.value === '') {
        // 학점 없이 예전에 점수만 넣은 건은 그대로 둠
        if (isGpa(r) && gpaRaw(s, r) === '' && s.admin_scores && s.admin_scores[r.id] !== undefined && s.admin_scores[r.id] !== null) scores[r.id] = s.admin_scores[r.id];
        continue;
      }
      const v = Number(inp.value);
      if (isGpa(r)) {
        if (Number.isNaN(v) || v < 0 || v > gpaScale(r)) { toast(`${r.name}: 학점은 0~${gpaScale(r)} 사이로 입력하세요.`, 'error'); inp.focus(); return; }
        scores[r.id + GPA_SUFFIX] = v; scores[r.id] = gpaToScore(r, v); continue;
      }
      if (Number.isNaN(v) || v < 0 || v > Number(r.max)) { toast(`${r.name}: 0~${r.max}점 사이로 입력하세요.`, 'error'); inp.focus(); return; }
      scores[r.id] = v;
    }
    try {
      const row = await api.updateSubmission(s.id, { admin_scores: scores, admin_comment: qs('#d-comment').value, status: qs('#d-status').value });
      replaceSub(row); toast('저장했습니다.', 'ok'); renderSubs(); openDetail(s.id);
    } catch (e) { toast(e.message, 'error'); }
  });
  qs('#d-ai').addEventListener('click', async () => {
    const b = qs('#d-ai'); b.disabled = true; b.innerHTML = '<span class="spinner"></span> 평가 중…';
    try { const row = await api.aiEvaluate(s.id); replaceSub(row); toast('AI 평가 완료', 'ok'); renderSubs(); openDetail(s.id); }
    catch (e) { toast('AI 평가 실패: ' + e.message, 'error'); b.disabled = false; b.textContent = 'AI 평가 실행'; }
  });
  qs('#d-del').addEventListener('click', async () => {
    if (!(await ask(`${s.data.name || ''}(${s.receipt_no}) 신청서와 첨부파일을 삭제합니다. 되돌릴 수 없습니다. 삭제할까요?`, { okText: '삭제', danger: true }))) return;
    try { await api.deleteSubmission(s); S.subs = S.subs.filter((x) => x.id !== s.id); closeDrawer(); render(); toast('삭제했습니다.'); }
    catch (e) { toast(e.message, 'error'); }
  });
  qs('#d-print').addEventListener('click', () => printSubmission(s));
}

function openUrl(url, name) {
  if (url.startsWith('data:')) {
    const a = document.createElement('a'); a.href = url; a.download = name || 'file'; document.body.appendChild(a); a.click(); a.remove();
  } else if (url.startsWith('https://')) window.open(url, '_blank', 'noopener');
}

function detailValue(f, v) {
  if (f.type === 'file') {
    if (!Array.isArray(v) || !v.length) return '<span class="muted">첨부 없음</span>';
    return `<ul class="filelist">${v.map((x) => `<li>📎 <a href="#" data-file="${esc(x.path)}" data-name="${esc(x.name)}">${esc(x.name)}</a> <span class="muted">(${fmtSize(x.size)})</span></li>`).join('')}</ul>`;
  }
  if (f.type === 'signature') return v && v.path ? `<img class="sig-img" data-sig="${esc(v.path)}" alt="서명">` : '<span class="muted">-</span>';
  if (f.type === 'agree') return v === true ? '☑ 동의함' : '☐ 동의 안 함';
  const t = valueText(f, v);
  return t ? nl2br(t) : '<span class="muted">-</span>';
}

// 원본 HWP와 유사한 표 형태 - 공통 스타일
const DOC_STYLE = `
    @page { size: A4; margin: 15mm; }
    body { font-family: "Malgun Gothic","Noto Sans KR",sans-serif; font-size: 10.5pt; color:#000; }
    .title { border: 2px solid #000; text-align:center; font-size: 16pt; font-weight: 700; padding: 10px; margin-bottom: 8px; }
    table { width:100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #000; padding: 6px 8px; vertical-align: top; word-break: break-all; }
    th { background: #f1f1f1; width: 17%; font-weight: 700; text-align:center; vertical-align: middle; }
    td.long { white-space: pre-wrap; min-height: 60px; height: auto; }
    .sign { text-align:center; padding: 18px 8px; line-height: 2; }
    .sign img { height: 48px; vertical-align: middle; }
    .addr { font-size: 13pt; font-weight: 700; margin-top: 10px; }
    .note { font-size: 9pt; margin-top: 4px; }
    .meta { font-size: 8.5pt; color:#555; text-align:right; margin-bottom: 4px; }
    .page + .page { break-before: page; page-break-before: always; }
    .att-page { break-before: page; page-break-before: always; }
    .att-page img { display: block; max-width: 100%; max-height: 255mm; margin: 0 auto; object-fit: contain; }
    .att-h { font-size: 9pt; color: #333; border-bottom: 1px solid #999; padding-bottom: 3px; margin-bottom: 6px; }
    .att-h span { color: #777; }
    .att-note ul { line-height: 1.8; }
    @media screen { body { max-width: 800px; margin: 20px auto; } .noprint { text-align:center; margin: 14px; } .att-page { margin-top: 40px; border-top: 2px dashed #bbb; padding-top: 30px; } .page + .page { margin-top: 40px; border-top: 2px dashed #bbb; padding-top: 30px; } }
    @media print { .noprint { display:none; } }`;

function snapOf(s) { return s.fields_snapshot && s.fields_snapshot.length ? s.fields_snapshot : current().fields; }
function sigFieldOf(s) {
  const sf = snapOf(s).find((x) => x.type === 'signature');
  return sf && s.data[sf.id] && s.data[sf.id].path ? s.data[sf.id].path : null;
}
function fileStamp() {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
function safeFile(v) { return String(v || '').replace(/[\\/:*?"<>|\r\n\t]/g, '').trim().slice(0, 60) || '이름없음'; }
function dateOfficial(iso) {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}

// 신청서 1건의 본문(HTML 조각)
function submissionPageHtml(s, sigUrl) {
  const f = current();
  const snap = snapOf(s);
  const halves = snap.filter((x) => x.width === 'half' && x.type !== 'section');
  const longs = snap.filter((x) => x.width !== 'half' && !['section', 'agree', 'signature'].includes(x.type));
  const agrees = snap.filter((x) => x.type === 'agree');
  const boxes = agrees.filter((x) => x.box);
  // [주의 및 제출 사항 확인] 칸이 있으면 서명란은 "위와 같이 제출합니다"만, 없으면 기존처럼 마지막 동의 문구를 서명란에 표시
  const pledge = boxes.length ? null : (agrees.length ? agrees[agrees.length - 1] : null);
  const others = agrees.filter((x) => x !== pledge && !x.box);
  const cell = (x) => x.sensitive ? esc(s.data[x.id] || '') : esc(valueText(x, s.data[x.id]));
  const pairRows = [];
  for (let i = 0; i < halves.length; i += 2) {
    const a = halves[i], b = halves[i + 1];
    pairRows.push(`<tr><th>${esc(a.label)}</th><td>${cell(a)}</td>${b ? `<th>${esc(b.label)}</th><td>${cell(b)}</td>` : '<th></th><td></td>'}</tr>`);
  }
  return `<div class="page">
  <div class="meta">접수번호 ${esc(s.receipt_no)} · 접수일시 ${esc(fmtDateTime(s.created_at))}</div>
  <div class="title">${esc(f.title)}</div>
  <table>
    <colgroup><col style="width:17%"><col style="width:33%"><col style="width:17%"><col style="width:33%"></colgroup>
    ${pairRows.join('')}
    ${longs.map((x) => `<tr><th>${esc(x.label)}</th><td class="long" colspan="3">${
      x.type === 'file' ? esc(valueText(x, s.data[x.id]) || '첨부 없음') : esc(valueText(x, s.data[x.id]))}</td></tr>`).join('')}
    ${others.map((x) => `<tr><th>${esc(x.label)}</th><td colspan="3">${s.data[x.id] === true ? '☑ 동의함' : '☐ 동의하지 않음'}</td></tr>`).join('')}
    ${boxes.map((x) => `<tr><th>${esc(x.label)}</th><td colspan="3">${s.data[x.id] === true ? '☑ 확인함' : '☐ 확인하지 않음'}</td></tr>`).join('')}
    <tr><td colspan="4" class="sign">
      ${pledge ? `<div style="text-align:left">${esc(pledge.text || pledge.label)} ${s.data[pledge.id] === true ? '(☑ 동의)' : ''}</div>` : ''}
      ${boxes.length ? '<div>위와 같이 지원신청서를 제출합니다.</div>' : ''}
      <div>${esc(fmtDateKo(s.created_at))}</div>
      <div>지원자 : <b>${esc(s.data.name || '')}</b> ${sigUrl ? `<img src="${esc(sigUrl)}" alt="서명">` : '(서명)'}</div>
      ${f.addressee ? `<div class="addr">${esc(f.addressee)}</div>` : ''}
    </td></tr>
    ${f.footer_note ? `<tr><td colspan="4" class="note">${esc(f.footer_note)}</td></tr>` : ''}
  </table></div>`;
}

function docHtml(title, body, { printBtn = true } = {}) {
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>${DOC_STYLE}</style></head><body>
  ${printBtn ? '<div class="noprint"><button onclick="window.print()" style="padding:8px 20px;font-size:14px">인쇄 / PDF 저장</button></div>' : ''}
  ${body}</body></html>`;
}

function openPrintWindow() {
  const w = window.open('', '_blank');
  if (!w) { toast('팝업이 차단되었습니다. 이 사이트의 팝업을 허용해 주세요.', 'error'); return null; }
  w.document.write('<p style="font-family:sans-serif">출력 준비 중…</p>');
  return w;
}

async function signedUrlOrEmpty(path) {
  if (!path) return '';
  try { return await api.fileUrl(path); } catch (_) { return ''; }
}

// ---------------------------------------------------------------------
// 첨부파일을 양식 뒤쪽 페이지로 출력
//   이미지(PNG·JPG·GIF·WEBP): 그대로 한 쪽씩
//   PDF: 각 쪽을 그림으로 바꿔 한 쪽씩 (파일당 최대 PDF_MAX_PAGES쪽)
//   HWP·오피스·ZIP 등: 브라우저에서 그릴 수 없어 파일 이름만 안내
// ---------------------------------------------------------------------
const PDF_MAX_PAGES = 30;
const IMG_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const extOf = (name) => { const i = String(name || '').lastIndexOf('.'); return i > 0 ? String(name).slice(i + 1).toLowerCase() : ''; };
let _pdfjs = null;
async function pdfLib() {
  if (_pdfjs) return _pdfjs;
  _pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
  _pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  return _pdfjs;
}
async function pdfToImages(blob) {
  const pdfjs = await pdfLib();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const out = [];
  const n = Math.min(pdf.numPages, PDF_MAX_PAGES);
  for (let p = 1; p <= n; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1.6 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    out.push(canvas.toDataURL('image/jpeg', 0.85));
  }
  return { images: out, total: pdf.numPages };
}

function attachmentsOf(s) {
  const list = [];
  for (const f of snapOf(s).filter((x) => x.type === 'file')) {
    for (const a of Array.isArray(s.data[f.id]) ? s.data[f.id] : []) list.push({ field: f.label, ...a });
  }
  return list;
}

async function attachmentPagesHtml(s, progress = () => {}) {
  const atts = attachmentsOf(s);
  if (!atts.length) return '';
  const pages = [];
  const skipped = [];
  const head = (a, i, extra = '') => `<div class="att-h">[첨부 ${i + 1}/${atts.length}] ${esc(a.field)} · ${esc(a.name)}${extra} <span>(접수번호 ${esc(s.receipt_no)} ${esc(s.data.name || '')})</span></div>`;
  for (let i = 0; i < atts.length; i++) {
    const a = atts[i];
    const ext = extOf(a.name);
    progress(`첨부파일 준비 중… ${i + 1}/${atts.length} (${a.name})`);
    try {
      if (IMG_EXT.includes(ext)) {
        const url = await blobToDataUrl(await fetchBlob(a.path));
        pages.push(`<div class="att-page">${head(a, i)}<img src="${esc(url)}" alt="${esc(a.name)}"></div>`);
      } else if (ext === 'pdf') {
        const { images, total } = await pdfToImages(await fetchBlob(a.path));
        images.forEach((url, p) => pages.push(`<div class="att-page">${head(a, i, ` (${p + 1}/${total}쪽)`)}<img src="${esc(url)}" alt="${esc(a.name)} ${p + 1}쪽"></div>`));
        if (total > images.length) skipped.push(`${a.name} (${images.length + 1}쪽 이후 ${total - images.length}쪽은 원본 파일로 확인)`);
      } else {
        skipped.push(`${a.name} (${ext.toUpperCase() || '알 수 없는 형식'}: 브라우저에서 출력할 수 없어 원본 파일로 확인)`);
      }
    } catch (e) {
      skipped.push(`${a.name} (불러오지 못함: ${e.message})`);
    }
  }
  if (skipped.length) {
    pages.push(`<div class="att-page att-note"><div class="att-h">[첨부] 출력하지 못한 파일 <span>(접수번호 ${esc(s.receipt_no)} ${esc(s.data.name || '')})</span></div>
      <ul>${skipped.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <p class="small">관리자 화면의 상세 보기에서 파일을 내려받아 확인하세요.</p></div>`);
  }
  return pages.join('\n');
}

function setPrintProgress(w, msg) {
  try { w.document.body.innerHTML = `<p style="font-family:sans-serif">${esc(msg)}</p>`; } catch (_) { /* 창이 닫힘 */ }
}

async function printSubmission(s) {
  const w = openPrintWindow(); if (!w) return;
  const sigUrl = await signedUrlOrEmpty(sigFieldOf(s));
  const att = await attachmentPagesHtml(s, (m) => setPrintProgress(w, m));
  w.document.open(); w.document.write(docHtml(`${s.receipt_no} ${s.data.name || ''}`, submissionPageHtml(s, sigUrl) + att)); w.document.close();
}

// ---------------------------------------------------------------------
// 신청서 일괄 다운로드: ① 한 번에 출력(PDF 저장) ② ZIP(신청서 + 첨부파일 + 목록)
// ---------------------------------------------------------------------
async function bulkDownload(rows, R) {
  if (!rows.length) { toast('내려받을 신청서가 없습니다.', 'error'); return; }
  const attachBytes = rows.reduce((a, s) => a + snapOf(s).filter((x) => x.type === 'file')
    .reduce((b, x) => b + (Array.isArray(s.data[x.id]) ? s.data[x.id].reduce((c, y) => c + (y.size || 0), 0) : 0), 0), 0);
  const choice = await ask(`현재 목록(검색·상태 필터 적용) ${rows.length}건의 신청서를 내려받습니다.`, {
    okText: '내려받기',
    choices: [
      { value: 'print_att', label: '전체 신청서 한 번에 출력 + 각 신청서 뒤에 첨부파일 (인쇄 / PDF 저장)' },
      { value: 'print', label: '전체 신청서 한 번에 출력, 첨부파일 제외 (1건당 1쪽)' },
      { value: 'zip', label: `ZIP 파일: 신청서 + 첨부파일 + 접수목록 (첨부 약 ${fmtSize(attachBytes)})` },
    ],
  });
  if (!choice) return;
  if (choice === 'print' || choice === 'print_att') return bulkPrint(rows, choice === 'print_att');
  return bulkZip(rows, R);
}

async function bulkPrint(rows, withAttach) {
  const w = openPrintWindow(); if (!w) return;
  const pages = [];
  let i = 0;
  for (const s of rows) {
    i++;
    setPrintProgress(w, `신청서 준비 중… ${i}/${rows.length}`);
    pages.push(submissionPageHtml(s, await signedUrlOrEmpty(sigFieldOf(s))));
    if (withAttach) pages.push(await attachmentPagesHtml(s, (m) => setPrintProgress(w, `[${i}/${rows.length}] ${m}`)));
  }
  w.document.open(); w.document.write(docHtml(`${current().title} 신청서 ${rows.length}건`, pages.join('\n'))); w.document.close();
}

async function fetchBlob(path) {
  const url = await api.fileUrl(path);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.blob();
}
function blobToDataUrl(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}

async function bulkZip(rows, R) {
  const btn = qs('#btn-bulk');
  const setBtn = (t) => { if (btn) { btn.disabled = !!t; btn.innerHTML = t ? `<span class="spinner"></span> ${esc(t)}` : '신청서 일괄 다운로드'; } };
  setBtn('ZIP 준비 중…');
  const failed = [];
  try {
    const { default: JSZip } = await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm');
    const zip = new JSZip();
    const f = current();
    let i = 0;
    for (const s of rows) {
      i++; setBtn(`ZIP 만드는 중… ${i}/${rows.length}`);
      const dir = zip.folder(`${String(i).padStart(3, '0')}_${safeFile(s.receipt_no)}_${safeFile(s.data.name)}`);
      // 서명은 파일 안에 넣어 오프라인에서도 보이게 함
      let sig = '';
      const sp = sigFieldOf(s);
      if (sp) { try { sig = await blobToDataUrl(await fetchBlob(sp)); } catch (_) { failed.push(`${s.receipt_no} 서명`); } }
      dir.file('신청서.html', docHtml(`${s.receipt_no} ${s.data.name || ''}`, submissionPageHtml(s, sig)));
      const used = new Set();
      for (const fld of snapOf(s).filter((x) => x.type === 'file')) {
        for (const att of Array.isArray(s.data[fld.id]) ? s.data[fld.id] : []) {
          let name = safeFile(att.name);
          for (let k = 2; used.has(name); k++) name = safeFile(att.name).replace(/(\.[^.]*)?$/, `(${k})$1`);
          used.add(name);
          try { dir.file(`첨부/${name}`, await fetchBlob(att.path)); } catch (_) { failed.push(`${s.receipt_no} ${att.name}`); }
        }
      }
    }
    zip.file('접수목록.csv', csvText(rows, true, R));
    if (failed.length) zip.file('내려받기_실패목록.txt', failed.join('\r\n'));
    setBtn('압축 중…');
    const blob = await zip.generateAsync({ type: 'blob' });
    saveBlob(blob, `${safeFile(f.title)}_신청서일괄_${fileStamp()}.zip`);
    toast(failed.length ? `ZIP을 만들었습니다. ${failed.length}개 파일은 받지 못했습니다(ZIP 안 실패목록 참고).` : `${rows.length}건 ZIP 다운로드를 시작했습니다.`, failed.length ? 'error' : 'ok');
  } catch (e) {
    toast('ZIP 만들기 실패: ' + e.message, 'error');
  }
  setBtn('');
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------------------------------------------------------------
// 선발 결과보고서 (평가 기준·점수·순위·선발 결과)
// ---------------------------------------------------------------------
async function selectionReport() {
  const f = current();
  const rub = rubricOf();
  if (!rub.length) { toast('"평가 기준·AI" 탭에서 평가 항목을 먼저 등록하세요.', 'error'); return; }
  if (!S.subs.length) { toast('접수된 신청서가 없습니다.', 'error'); return; }
  const opt = await ask('선발 결과보고서를 만듭니다. 개인정보 표시 방법을 고르세요.', {
    okText: '보고서 만들기',
    choices: [
      { value: 'name', label: '성명 표시, 학번 일부 가림 (권장)' },
      { value: 'full', label: '성명·학번 모두 표시' },
      { value: 'mask', label: '성명·학번 모두 일부 가림 (외부 공유용)' },
    ],
  });
  if (!opt) return;
  const w = openPrintWindow(); if (!w) return;

  const R = ranking();
  const order = S.subs.slice().sort((a, b) => {
    const x = R.get(a.id), y = R.get(b.id);
    if (x.complete !== y.complete) return x.complete ? -1 : 1;
    if (x.complete) return x.rank - y.rank || String(a.receipt_no).localeCompare(String(b.receipt_no));
    return String(a.receipt_no).localeCompare(String(b.receipt_no));
  });
  const nm = (s) => esc(opt === 'mask' ? mask(s.data.name || '') : (s.data.name || ''));
  const sid = (s) => opt === 'full' ? esc(s.data.student_id || '') : esc(mask(s.data.student_id || ''));
  const cnt = (st) => S.subs.filter((s) => s.status === st).length;
  const incomplete = S.subs.filter((s) => !R.get(s.id).complete).length;
  const overridden = S.subs.filter((s) => rub.some((r) => !r.manual && s.admin_scores && s.admin_scores[r.id] !== undefined && s.admin_scores[r.id] !== null && s.admin_scores[r.id] !== '')).length;
  const aiDone = S.subs.filter((s) => s.ai_eval).length;
  const models = [...new Set(S.subs.map((s) => s.ai_eval && s.ai_eval.model).filter(Boolean))];
  const tb = tiebreakIds().map((id) => (rub.find((r) => r.id === id) || {}).name).filter(Boolean);
  const winners = order.filter((s) => s.status === 'selected');
  const isOver = (s, r) => !r.manual && s.admin_scores && s.admin_scores[r.id] !== undefined && s.admin_scores[r.id] !== null && s.admin_scores[r.id] !== '';
  const period = f.open_at || f.close_at ? `${f.open_at ? fmtDateTime(f.open_at) : ''} ~ ${f.close_at ? fmtDateTime(f.close_at) : ''}` : '(확인 필요)';

  const body = `
  <style>
    .rpt h1 { text-align:center; font-size:17pt; margin: 6px 0 4px; }
    .rpt .sub { text-align:center; font-size:10pt; color:#333; margin-bottom: 14px; }
    .rpt h2 { font-size: 12pt; margin: 18px 0 6px; }
    .rpt table th { width:auto; }
    .rpt td.c, .rpt th.c { text-align:center; vertical-align: middle; }
    .rpt td.n { text-align:right; vertical-align: middle; }
    .rpt table.score { font-size: 9pt; table-layout: auto; }
    .rpt table.score td.dept { min-width: 80px; }
    .rpt td.nw, .rpt th.nw { white-space: nowrap; }
    .rpt table.score th, .rpt table.score td { padding: 4px 5px; }
    .rpt .warn { color:#b00020; }
    .rpt ul { margin: 4px 0 0 18px; padding:0; }
    .rpt .small { font-size: 8.5pt; color:#444; }
    .rpt .ev { margin: 6px 0 10px; }
    .rpt .ev b { display:inline-block; min-width: 140px; }
  </style>
  <div class="rpt">
  <h1>${esc(f.title)}<br>참가학생 선발 결과보고</h1>
  <div class="sub">${esc(ORG_NAME)} · ${esc(dateOfficial())}</div>

  <h2>1. 개요</h2>
  <table>
    <colgroup><col style="width:22%"><col></colgroup>
    <tr><th>모집명</th><td>${esc(f.title)} (${esc(CATEGORY_LABELS[f.category] || '프로그램')})</td></tr>
    <tr><th>접수 기간</th><td>${esc(period)}</td></tr>
    <tr><th>접수 인원</th><td>${S.subs.length}명</td></tr>
    <tr><th>선발 인원</th><td>계획 ${selectCount() ? `${selectCount()}명` : '(확인 필요)'} / 선발 ${cnt('selected')}명 · 미선발 ${cnt('rejected')}명${cnt('hold') ? ` · 보류 ${cnt('hold')}명` : ''}${cnt('submitted') + cnt('reviewing') ? ` · 미결정 ${cnt('submitted') + cnt('reviewing')}명` : ''}</td></tr>
    <tr><th>평가 방법</th><td>서류 평가 ${maxTotal()}점 만점. ${rub.filter((r) => !r.manual).length ? `${esc(rub.filter((r) => !r.manual).map((r) => r.name).join('·'))}은 AI 평가 점수를 참고하여 관리자가 검토${overridden ? `(관리자 수정 ${overridden}건)` : ''}` : ''}${rub.filter((r) => r.manual).length ? `, ${esc(rub.filter((r) => r.manual).map((r) => r.name).join('·'))}은 관리자 직접 입력` : ''}.</td></tr>
  </table>

  <h2>2. 평가 기준</h2>
  <table>
    <colgroup><col style="width:20%"><col><col style="width:9%"><col style="width:20%"></colgroup>
    <tr><th class="c">평가 항목</th><th class="c">평가 내용</th><th class="c">배점</th><th class="c">평가 방식</th></tr>
    ${rub.map((r) => `<tr><td class="c">${esc(r.name)}</td><td>${esc(r.description || '')}</td><td class="c">${esc(r.max)}</td><td class="c nw">${isGpa(r) ? `학점 환산<br>(${esc(gpaRule(r))})` : r.manual ? '관리자 입력' : 'AI 참고·관리자 검토'}</td></tr>`).join('')}
    <tr><th class="c" colspan="2">합계</th><th class="c">${maxTotal()}</th><th></th></tr>
  </table>
  <p class="small">동점자 처리: 총점이 같으면 ${tb.length ? esc(tb.join(' > ')) + ' 점수 순으로 비교' : '(기준 미설정)'}</p>

  <h2>3. 평가 결과</h2>
  ${incomplete ? `<p class="warn">※ 점수 미완료 ${incomplete}건은 순위에서 제외되어 표 아래쪽에 표시됩니다.</p>` : ''}
  <table class="score">
    <tr><th class="c" style="width:6%">순위</th><th class="c" style="width:13%">접수번호</th><th class="c" style="width:9%">성명</th><th class="c">학과</th><th class="c" style="width:11%">학번</th>
      ${rub.map((r) => `<th class="c" style="width:8%">${esc(r.name)}<br>(${esc(r.max)})</th>`).join('')}
      <th class="c" style="width:7%">총점</th><th class="c" style="width:7%">결과</th></tr>
    ${order.map((s) => { const r = R.get(s.id); return `<tr>
      <td class="c">${r.complete ? `${r.rank}${r.tied ? '<br><span class="small">동점</span>' : ''}` : '-'}</td>
      <td class="c">${esc(s.receipt_no)}</td><td class="c">${nm(s)}</td><td class="c dept">${esc(s.data.dept || '')}</td><td class="c nw">${sid(s)}</td>
      ${rub.map((x) => { const v = finalScore(s, x.id); return `<td class="n">${v === null || Number.isNaN(v) ? '-' : esc(v)}${isOver(s, x) ? '*' : ''}</td>`; }).join('')}
      <td class="n"><b>${r.complete ? esc(r.total) : '-'}</b></td>
      <td class="c">${esc(STATUS_LABELS[s.status] || s.status)}</td></tr>`; }).join('')}
  </table>
  <p class="small">* 관리자가 AI 점수를 수정한 항목. 점수는 관리자 수정 점수를 우선 반영함.</p>

  <h2>4. 선발 결과</h2>
  ${winners.length ? `<table>
    <tr><th class="c" style="width:10%">연번</th><th class="c" style="width:12%">순위</th><th class="c">학과</th><th class="c" style="width:16%">성명</th><th class="c" style="width:18%">학번</th><th class="c" style="width:12%">총점</th></tr>
    ${winners.map((s, i) => { const r = R.get(s.id); return `<tr><td class="c">${i + 1}</td><td class="c">${r.complete ? r.rank : '-'}</td><td class="c">${esc(s.data.dept || '')}</td><td class="c">${nm(s)}</td><td class="c">${sid(s)}</td><td class="c">${r.complete ? esc(r.total) : '-'}</td></tr>`; }).join('')}
  </table>` : '<p class="warn">아직 "선발" 상태로 지정된 신청자가 없습니다. 접수 현황에서 "순위대로 선발 처리" 후 다시 출력하세요.</p>'}

  <h2>5. 비고</h2>
  <ul>
    <li>AI 평가: ${aiDone}/${S.subs.length}건 실시${models.length ? ` (사용 모델: ${esc(models.join(', '))})` : ''}. AI 점수는 보조 자료이며 최종 점수와 선발은 관리자 검토를 거쳐 결정함.</li>
    <li>AI 평가에는 신청서의 평가 대상 문항만 전달되었고 성명·학번·연락처·첨부파일은 전달되지 않음.</li>
    ${incomplete ? `<li class="warn">점수 미완료 ${incomplete}건: 모든 평가 항목 점수 입력 후 다시 출력 필요.</li>` : ''}
  </ul>

  ${S.subs.some((s) => s.ai_eval && s.ai_eval.summary) ? `
  <h2 style="break-before:page;page-break-before:always">[붙임] 신청자별 AI 평가 의견</h2>
  ${order.filter((s) => s.ai_eval).map((s) => `<div class="ev"><b>${esc(s.receipt_no)} ${nm(s)}</b> ${esc(s.ai_eval.summary || '')}
    ${s.admin_comment ? `<div class="small">관리자 의견: ${esc(s.admin_comment)}</div>` : ''}</div>`).join('')}` : ''}
  </div>`;
  w.document.open(); w.document.write(docHtml(`${f.title} 선발 결과보고`, body)); w.document.close();
}

// =====================================================================
// 양식 편집
// =====================================================================
function markDirty() {
  S.dirty = true;
  qsa('.savebar .dirty').forEach((e) => { e.textContent = '● 저장하지 않은 변경사항'; });
}

function saveBar() {
  return `<div class="actions savebar" style="position:sticky;bottom:0;background:var(--bg);padding:12px 0;z-index:3">
    <button class="btn" data-save>저장</button>
    <button class="btn ghost" data-revert>변경 취소</button>
    <span class="dirty small" style="color:var(--warn)">${S.dirty ? '● 저장하지 않은 변경사항' : ''}</span>
  </div>`;
}

function bindSaveBar(root) {
  qs('[data-save]', root).addEventListener('click', saveDraftForm);
  qs('[data-revert]', root).addEventListener('click', async () => {
    if (!S.dirty || (await ask('변경 내용을 버릴까요?'))) { S.draft = JSON.parse(JSON.stringify(current())); S.dirty = false; render(); }
  });
}

function validateDraft(d) {
  if (!d.title.trim()) return '제목을 입력하세요.';
  if (!/^[a-z0-9-]{2,60}$/.test(d.slug)) return '주소(slug)는 영문 소문자·숫자·하이픈 2~60자입니다.';
  const ids = new Set();
  for (const f of d.fields) {
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(f.id)) return `항목 키 "${f.id}"는 영문·숫자·밑줄만 쓸 수 있습니다.`;
    if (ids.has(f.id)) return `항목 키 "${f.id}"가 중복됩니다.`;
    ids.add(f.id);
    if (!String(f.label || '').trim()) return '제목이 비어 있는 항목이 있습니다.';
    if (['select', 'radio', 'checkbox'].includes(f.type) && !(f.options || []).length) return `"${f.label}" 항목의 선택지를 입력하세요.`;
  }
  const rids = new Set();
  for (const r of d.rubric) {
    if (!r.name.trim()) return '이름이 비어 있는 평가 항목이 있습니다.';
    if (!(Number(r.max) > 0)) return `평가 항목 "${r.name}"의 배점을 입력하세요.`;
    if (rids.has(r.id)) return '평가 항목 키가 중복됩니다.';
    rids.add(r.id);
  }
  if (S.badDates.has('b-open') || S.badDates.has('b-close')) return '접수 시작·마감 날짜를 확인하세요. 예) 2026. 12. 1. 09:00';
  if (d.open_at && d.close_at && new Date(d.open_at) > new Date(d.close_at)) return '접수 시작이 마감보다 늦습니다.';
  d.tiebreak = orderedTiebreak(d);
  d.select_count = Math.max(0, Math.floor(Number(d.select_count) || 0));
  return '';
}

async function saveDraftForm() {
  const err = validateDraft(S.draft);
  if (err) { toast(err, 'error'); return; }
  try {
    const saved = await api.saveForm(S.draft);
    const i = S.forms.findIndex((f) => f.id === saved.id); S.forms[i] = saved;
    S.draft = JSON.parse(JSON.stringify(saved)); S.dirty = false;
    S.subs = await api.listSubmissions(saved.id);
    render(); toast('저장했습니다.', 'ok');
  } catch (e) {
    toast(/duplicate|unique/i.test(e.message) ? '이미 사용 중인 주소(slug)입니다.' : e.message, 'error');
  }
}

// 접수 일시 수기 입력칸 (입력하면 아래에 어떻게 인식했는지 표시)
function dateInput(id, iso, ph) {
  S.badDates.delete(id);
  return `<input id="${id}" type="text" autocomplete="off" value="${esc(fmtDateInput(iso))}" placeholder="${esc(ph)}">
    <div class="small" id="${id}-hint" style="color:var(--muted)">${iso ? esc('→ ' + fmtDateWk(iso)) : '날짜와 시간을 직접 입력하세요.'}</div>`;
}
function dateField(id, label, iso, ph, note = '') {
  return `<div><label for="${id}">${esc(label)}</label>${dateInput(id, iso, ph)}${note ? `<div class="small muted">${esc(note)}</div>` : ''}</div>`;
}
function bindDate(sel, obj, key, isEnd, after = () => {}) {
  const inp = qs(sel); const id = inp.id; const hint = qs('#' + id + '-hint');
  const upd = (commit) => {
    const r = parseKoDateTime(inp.value, isEnd);
    if (r.error) {
      S.badDates.add(id); hint.style.color = 'var(--danger)'; hint.textContent = r.error;
    } else {
      S.badDates.delete(id); obj[key] = r.iso;
      hint.style.color = 'var(--muted)';
      hint.textContent = r.iso ? '→ ' + fmtDateWk(r.iso) + ' 로 저장됩니다.' : '비워 두면 사용하지 않습니다.';
      if (commit && r.iso) inp.value = fmtDateInput(r.iso);
    }
    after();
  };
  inp.addEventListener('input', () => upd(false));
  inp.addEventListener('change', () => upd(true));
}

function renderBuilder() {
  const d = S.draft;
  const body = qs('#tab-body');
  body.innerHTML = `
    <div class="card">
      <h2>기본 설정</h2>
      <div class="grid2">
        <div class="full"><label for="b-title">제목</label><input id="b-title" type="text" value="${esc(d.title)}"></div>
        <div><label for="b-cat">구분 (메인 화면 탭)</label><select id="b-cat">${Object.entries(CATEGORY_LABELS).map(([k, v]) =>
          `<option value="${k}" ${(d.category || 'program') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label for="b-count">모집(선발) 인원</label><input id="b-count" type="number" min="0" value="${esc(d.select_count || 0)}">
          <div class="small muted">공고·메인 화면에 표시되고, 순위대로 선발 처리에 사용됩니다.</div></div>
        <div><label for="b-slug">주소(slug)</label><input id="b-slug" type="text" value="${esc(d.slug)}">
          <div class="small muted">신청 링크: apply.html?f=<b>${esc(d.slug)}</b></div></div>
        <div><label for="b-status">상태</label><select id="b-status">
          <option value="draft" ${d.status === 'draft' ? 'selected' : ''}>비공개(작성중)</option>
          <option value="open" ${d.status === 'open' ? 'selected' : ''}>접수중</option>
          <option value="closed" ${d.status === 'closed' ? 'selected' : ''}>마감</option></select></div>
        ${dateField('b-open', '접수 시작(선택)', d.open_at, '예) 2026. 12. 1. 09:00')}
        ${dateField('b-close', '접수 마감(선택)', d.close_at, '예) 2026. 12. 10. 17:00', '이 일시에 맞춰 자동으로 접수가 열리고 닫힙니다. 시간을 안 쓰면 마감은 그날 23:59입니다.')}
        <div class="full" style="border-top:1px solid var(--line);padding-top:12px"><b>메인 화면 카드 표시</b>
          <div class="small muted">메인 화면의 프로그램 카드에 크게 표시됩니다. 비워 두면 공고(계획안) 내용이나 접수 일시로 자동 표시합니다.</div></div>
        <div><label for="b-act">일정(활동 기간)</label><input id="b-act" type="text" value="${esc(d.activity_period || '')}" placeholder="${esc((d.notice && d.notice.activity_period) || '예) 2026. 11. 19.(목) ~ 11. 21.(토) / 2박 3일')}"></div>
        <div><label for="b-loc">장소</label><input id="b-loc" type="text" value="${esc(d.location || '')}" placeholder="${esc((d.notice && d.notice.location) || '예) 라온호텔앤리조트 (제주 한림읍)')}"></div>
        <div class="full"><label for="b-pnote">신청기간 (직접 입력)</label><input id="b-pnote" type="text" value="${esc(d.period_note || '')}" placeholder="예) 2026. 12. 1.(화) ~ 12. 10.(목) 17:00까지">
          <div class="small muted">메인 화면과 공고에 이 문구가 그대로 표시됩니다. 비워 두면 위 접수 시작·마감 일시로 표시합니다. 실제 접수 마감은 위 일시로 처리되니 함께 맞춰 주세요.</div></div>
        <div class="full"><label for="b-desc">안내문</label><textarea id="b-desc" style="min-height:90px">${esc(d.description)}</textarea></div>
        <div><label for="b-addr">수신(하단 문구)</label><input id="b-addr" type="text" value="${esc(d.addressee)}"></div>
        <div><label for="b-foot">참고사항</label><input id="b-foot" type="text" value="${esc(d.footer_note)}"></div>
        <div class="full"><label><input type="checkbox" id="b-show" ${d.show_result ? 'checked' : ''}> 지원자 "접수 확인" 화면에 선발 결과(상태) 공개</label></div>
      </div>
    </div>
    <div class="card">
      <h2>신청 항목 <span class="small muted">(${d.fields.length}개)</span></h2>
      ${S.subs.length ? '<p class="small" style="color:var(--warn)">이미 접수된 신청서는 제출 당시 양식으로 보관되므로, 항목을 바꿔도 기존 신청 내용은 유지됩니다.</p>' : ''}
      <p class="small muted">키 <b>name</b>(성명)은 접수 확인, <b>student_id</b>(학번)는 중복 표시에 사용되니 유지하세요. "AI 평가 포함"이 체크된 항목만 AI에 전송됩니다.</p>
      <div class="flist" id="flist"></div>
      <div class="actions" style="margin-top:12px">
        <select id="b-newtype" style="width:auto">${Object.entries(FIELD_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <button class="btn ghost" id="b-add">+ 항목 추가</button>
      </div>
    </div>
    <div class="card" id="notice-card"></div>
    <div class="card"><h2>모집 삭제</h2>
      <p class="small muted">이 모집과 접수된 신청서·첨부파일이 모두 삭제됩니다.</p>
      <button class="btn danger" id="b-delform">이 모집 삭제</button></div>
    ${saveBar()}`;

  const bind = (sel, key, conv = (v) => v) => {
    qs(sel).addEventListener('input', (e) => { d[key] = conv(e.target.type === 'checkbox' ? e.target.checked : e.target.value); markDirty(); });
    qs(sel).addEventListener('change', (e) => { d[key] = conv(e.target.type === 'checkbox' ? e.target.checked : e.target.value); markDirty(); });
  };
  bind('#b-title', 'title'); bind('#b-slug', 'slug', (v) => v.trim().toLowerCase()); bind('#b-status', 'status');
  bindDate('#b-open', d, 'open_at', false, markDirty); bindDate('#b-close', d, 'close_at', true, markDirty);
  bind('#b-act', 'activity_period', (v) => v.trim()); bind('#b-loc', 'location', (v) => v.trim()); bind('#b-pnote', 'period_note', (v) => v.trim());
  bind('#b-desc', 'description'); bind('#b-addr', 'addressee'); bind('#b-foot', 'footer_note'); bind('#b-show', 'show_result');
  bind('#b-cat', 'category'); bind('#b-count', 'select_count', (v) => Math.max(0, Math.floor(Number(v) || 0)));
  drawNoticeCard();

  drawFieldList();
  qs('#b-add').addEventListener('click', () => {
    const type = qs('#b-newtype').value;
    const f = { id: 'f_' + Math.random().toString(36).slice(2, 7), type, label: FIELD_TYPES[type], required: false, ai: type === 'textarea' };
    if (['select', 'radio', 'checkbox'].includes(type)) f.options = ['선택지 1', '선택지 2'];
    if (type === 'agree') f.text = '동의 내용을 입력하세요.';
    d.fields.push(f); markDirty(); drawFieldList(d.fields.length - 1);
  });
  qs('#b-delform').addEventListener('click', async () => {
    if (S.forms.length <= 1) { toast('마지막 모집은 삭제할 수 없습니다. 새 모집을 먼저 만드세요.', 'error'); return; }
    const t = await ask(`이 모집과 접수된 신청서·첨부파일이 모두 삭제됩니다.\n삭제하려면 제목을 그대로 입력하세요:\n${current().title}`, { input: '', okText: '삭제', danger: true });
    if (t !== current().title) { if (t !== null) toast('제목이 일치하지 않습니다.', 'error'); return; }
    try { await api.deleteForm(S.formId); S.dirty = false; S.formId = null; S.tab = 'subs'; await loadForms(); toast('삭제했습니다.'); }
    catch (e) { toast(e.message, 'error'); }
  });
  bindSaveBar(body);
}

function drawFieldList(openIdx = -1) {
  const d = S.draft;
  const list = qs('#flist');
  const openSet = new Set(qsa('.fitem.open', list).map((e) => Number(e.dataset.i)));
  if (openIdx >= 0) openSet.add(openIdx);
  list.innerHTML = d.fields.map((f, i) => fieldEditor(f, i, openSet.has(i))).join('');
  qsa('.fitem', list).forEach((el) => {
    const i = Number(el.dataset.i);
    const f = d.fields[i];
    qs('.fh', el).addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      el.classList.toggle('open');
    });
    qsa('[data-act]', el).forEach((b) => b.addEventListener('click', async () => {
      const act = b.dataset.act;
      if (act === 'up' && i > 0) [d.fields[i - 1], d.fields[i]] = [d.fields[i], d.fields[i - 1]];
      if (act === 'down' && i < d.fields.length - 1) [d.fields[i + 1], d.fields[i]] = [d.fields[i], d.fields[i + 1]];
      if (act === 'del') { if (!(await ask(`"${f.label}" 항목을 삭제할까요?`, { okText: '삭제', danger: true }))) return; d.fields.splice(i, 1); }
      if (act === 'copy') d.fields.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(f)), id: f.id + '_2', label: f.label + ' (복사)' });
      markDirty(); drawFieldList();
    }));
    qsa('[data-k]', el).forEach((inp) => {
      const handler = () => {
        const k = inp.dataset.k;
        let v = inp.type === 'checkbox' ? inp.checked : inp.value;
        if (k === 'options') v = inp.value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (k === 'maxLength') v = inp.value ? Number(inp.value) : undefined;
        if (k === 'width') v = inp.checked ? 'half' : undefined;
        if (k === 'requiredWith') v = inp.value || undefined;
        if (v === undefined || v === '') delete f[k]; else f[k] = v;
        if (k === 'label') qs('.fh .t', el).textContent = f.label;
        if (k === 'type') { drawFieldList(i); }
        markDirty();
      };
      inp.addEventListener(inp.tagName === 'SELECT' || inp.type === 'checkbox' ? 'change' : 'input', handler);
    });
  });
}

function fieldEditor(f, i, open) {
  const t = f.type;
  const isInput = TEXTLIKE.includes(t);
  const others = S.draft.fields.filter((x) => x.id !== f.id && TEXTLIKE.includes(x.type));
  return `<div class="fitem ${open ? 'open' : ''} ${t === 'section' ? 'section' : ''}" data-i="${i}">
    <div class="fh">
      <span class="type">${esc(FIELD_TYPES[t] || t)}</span>
      <span class="t">${esc(f.label)}</span>
      ${f.required ? '<span class="req">필수</span>' : ''}${f.ai ? '<span class="pill" style="font-size:11px">AI</span>' : ''}
      <button class="iconbtn" data-act="up" title="위로">▲</button>
      <button class="iconbtn" data-act="down" title="아래로">▼</button>
      <button class="iconbtn" data-act="copy" title="복제">⧉</button>
      <button class="iconbtn" data-act="del" title="삭제">✕</button>
    </div>
    <div class="fb">
      <div><label>제목</label><input type="text" data-k="label" value="${esc(f.label)}"></div>
      <div><label>항목 키(영문)</label><input type="text" data-k="id" value="${esc(f.id)}"></div>
      <div><label>유형</label><select data-k="type">${Object.entries(FIELD_TYPES).map(([k, v]) => `<option value="${k}" ${k === t ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      ${t !== 'section' ? `<div><label>도움말(예시 문구)</label><input type="text" data-k="help" value="${esc(f.help || '')}"></div>` : '<div></div>'}
      ${t === 'section' || t === 'agree' ? `<div class="full"><label>${t === 'agree' ? '동의 내용' : '안내 문구'}</label><textarea data-k="text" style="min-height:90px">${esc(f.text || '')}</textarea></div>` : ''}
      ${['text', 'textarea', 'email', 'tel', 'number'].includes(t) ? `<div><label>입력칸 안내(placeholder)</label><input type="text" data-k="placeholder" value="${esc(f.placeholder || '')}"></div>` : ''}
      ${['text', 'textarea'].includes(t) ? `<div><label>최대 글자 수</label><input type="number" min="1" data-k="maxLength" value="${esc(f.maxLength || '')}"></div>` : ''}
      ${['select', 'radio', 'checkbox'].includes(t) ? `<div class="full"><label>선택지 (한 줄에 하나)</label><textarea data-k="options" style="min-height:80px">${esc((f.options || []).join('\n'))}</textarea></div>` : ''}
      ${t === 'file' ? `<div><label>허용 확장자(선택, 예: .pdf,.jpg)</label><input type="text" data-k="accept" value="${esc(f.accept || '')}"></div>` : ''}
      ${t !== 'section' ? `<div class="full checks">
        <label><input type="checkbox" data-k="required" ${f.required ? 'checked' : ''}> 필수</label>
        ${isInput ? `<label><input type="checkbox" data-k="width" ${f.width === 'half' ? 'checked' : ''}> 반 칸 너비</label>` : ''}
        ${isInput || t === 'file' ? `<label><input type="checkbox" data-k="ai" ${f.ai ? 'checked' : ''} ${t === 'file' ? 'disabled' : ''}> AI 평가 포함</label>` : ''}
        ${['text', 'tel', 'number'].includes(t) ? `<label><input type="checkbox" data-k="sensitive" ${f.sensitive ? 'checked' : ''}> 민감정보(가림 표시)</label>` : ''}
        ${t === 'file' ? `<label><input type="checkbox" data-k="multiple" ${f.multiple ? 'checked' : ''}> 여러 파일</label>` : ''}
        ${t === 'agree' ? `<label title="신청서 출력 시 동의 내용 없이 '제목 | ☑ 확인함' 한 줄로 표시하고, 서명란에는 '위와 같이 제출합니다'만 표시"><input type="checkbox" data-k="box" ${f.box ? 'checked' : ''}> 출력 시 확인 여부만 표시(내용은 작성 화면에만)</label>` : ''}
      </div>
      <div class="full"><label>다른 항목이 입력되면 필수 (선택)</label><select data-k="requiredWith"><option value="">사용 안 함</option>${others.map((o) =>
        `<option value="${esc(o.id)}" ${f.requiredWith === o.id ? 'selected' : ''}>${esc(o.label)} (${esc(o.id)})</option>`).join('')}</select></div>` : ''}
    </div></div>`;
}

// =====================================================================
// 평가 기준·AI
// =====================================================================
// 동점자 처리 순서: 저장된 순서 + 새로 추가된 항목은 뒤에
function orderedTiebreak(d) {
  const ids = d.rubric.map((r) => r.id);
  const kept = (d.tiebreak || []).filter((id) => ids.includes(id));
  return kept.concat(ids.filter((id) => !kept.includes(id)));
}

function renderRubric() {
  const d = S.draft;
  const body = qs('#tab-body');
  const aiFields = d.fields.filter((f) => f.ai);
  const tot = d.rubric.reduce((a, r) => a + (Number(r.max) || 0), 0);
  const tb = orderedTiebreak(d);
  const nameOf = (id) => (d.rubric.find((r) => r.id === id) || {}).name || '(이름 없음)';
  body.innerHTML = `
    <div class="card">
      <h2>평가 기준 <span class="small muted">(총 <span id="r-tot">${tot}</span>점)</span></h2>
      <p class="small muted">AI가 항목별로 0~배점 사이 점수와 근거를 작성합니다. "수기 입력"으로 지정한 항목(예: 직전학기 성적)은 AI가 평가하지 않으며, 관리자가 접수 현황 표 또는 상세 화면에서 직접 입력합니다. "학점 환산"을 함께 켜면 학점(4.5 만점)을 입력받아 학점 ÷ 4.5 × 배점으로 환산합니다. 모든 항목은 관리자가 점수를 수정할 수 있습니다.</p>
      <div class="rub small muted" style="font-weight:700"><div>평가 항목</div><div>세부 평가 기준(AI 판단 기준)</div><div>배점</div><div>입력 방식</div><div></div></div>
      <div id="rlist">${d.rubric.map((r, i) => `<div class="rub" data-i="${i}">
        <input type="text" data-k="name" value="${esc(r.name)}" placeholder="항목명">
        <textarea data-k="description" style="min-height:44px" placeholder="무엇을 기준으로 평가할지">${esc(r.description || '')}</textarea>
        <input type="number" min="1" data-k="max" value="${esc(r.max)}">
        <div class="small" style="padding-top:8px"><label><input type="checkbox" data-k="manual" ${r.manual ? 'checked' : ''}> 수기 입력</label>
          ${r.manual ? `<br><label title="학점(4.5 만점)을 입력하면 학점 ÷ 4.5 × 배점으로 환산"><input type="checkbox" data-k="gpa" ${r.gpa ? 'checked' : ''}> 학점 환산(4.5 만점)</label>` : ''}</div>
        <button class="iconbtn" data-del="${i}" title="삭제">✕</button></div>`).join('')}</div>
      <button class="btn ghost sm" id="r-add">+ 평가 항목 추가</button>
    </div>
    <div class="card">
      <h2>선발 원칙</h2>
      <div class="grid2">
        <div><label for="r-count">선발 인원</label><input id="r-count" type="number" min="0" value="${esc(d.select_count || 0)}" style="max-width:140px">
          <div class="small muted">총점 고득점자순으로 선발합니다. 접수 현황의 "순위대로 선발 처리" 버튼에 사용됩니다.</div></div>
        <div><label>동점자 처리 우선순위</label>
          <ol id="r-tb" style="margin:4px 0 0;padding-left:22px">${tb.map((id, i) => `<li style="margin-bottom:6px">
            <span style="display:inline-block;min-width:140px">${esc(nameOf(id))}</span>
            <button class="iconbtn" data-tb-up="${i}" title="위로">▲</button>
            <button class="iconbtn" data-tb-down="${i}" title="아래로">▼</button></li>`).join('')}</ol>
          <div class="small muted">총점이 같으면 위 순서대로 해당 항목 점수가 높은 지원자를 앞 순위로 합니다.</div></div>
      </div>
    </div>
    <div class="card">
      <h2>AI 추가 지침</h2>
      <textarea id="r-inst" style="min-height:130px" placeholder="예) 공학계열 전문대 재학생 수준을 고려해 평가하세요.">${esc(d.ai_instructions || '')}</textarea>
      <p class="small muted" style="margin-top:10px"><b>AI가 평가하는 항목:</b> ${esc(d.rubric.filter((r) => !r.manual).map((r) => r.name).join(', ') || '없음')}<br>
      <b>AI에 전송되는 신청 내용:</b> ${aiFields.length ? aiFields.map((f) => esc(f.label)).join(', ') : '<span style="color:var(--danger)">없음 — 양식 편집에서 "AI 평가 포함"을 체크하세요</span>'}<br>
      성명·학번·연락처 등은 체크하지 않으면 전송되지 않습니다. 첨부파일·서명은 전송되지 않습니다.</p>
    </div>
    ${saveBar()}`;
  qsa('.rub[data-i]', body).forEach((row) => {
    const r = d.rubric[Number(row.dataset.i)];
    qsa('[data-k]', row).forEach((inp) => inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
      const k = inp.dataset.k;
      if (k === 'manual') { if (inp.checked) r.manual = true; else { delete r.manual; delete r.gpa; delete r.gpa_scale; } markDirty(); renderRubric(); return; }
      if (k === 'gpa') { if (inp.checked) { r.gpa = true; r.gpa_scale = 4.5; } else { delete r.gpa; delete r.gpa_scale; } markDirty(); return; }
      r[k] = k === 'max' ? Number(inp.value) : inp.value;
      if (k === 'max') qs('#r-tot').textContent = d.rubric.reduce((a, x) => a + (Number(x.max) || 0), 0);
      markDirty();
    }));
    qs('[data-k=name]', row).addEventListener('change', () => renderRubric());
  });
  qsa('[data-del]', body).forEach((b) => b.addEventListener('click', () => {
    d.rubric.splice(Number(b.dataset.del), 1); d.tiebreak = orderedTiebreak(d); markDirty(); renderRubric();
  }));
  const moveTb = (i, delta) => {
    const arr = orderedTiebreak(d); const j = i + delta;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]]; d.tiebreak = arr; markDirty(); renderRubric();
  };
  qsa('[data-tb-up]', body).forEach((b) => b.addEventListener('click', () => moveTb(Number(b.dataset.tbUp), -1)));
  qsa('[data-tb-down]', body).forEach((b) => b.addEventListener('click', () => moveTb(Number(b.dataset.tbDown), 1)));
  qs('#r-count').addEventListener('input', (e) => { d.select_count = Math.max(0, Math.floor(Number(e.target.value) || 0)); markDirty(); });
  qs('#r-add').addEventListener('click', () => {
    d.rubric.push({ id: 'r_' + Math.random().toString(36).slice(2, 7), name: '', description: '', max: 10 }); markDirty(); renderRubric();
  });
  qs('#r-inst').addEventListener('input', (e) => { d.ai_instructions = e.target.value; markDirty(); });
  bindSaveBar(body);
}

// =====================================================================
// 모집 공고 (계획안 → 공고)
// =====================================================================
async function buildNoticeFromFile(file, progress = () => {}) {
  progress('계획안을 읽는 중…');
  const parsed = await parseDocument(file);
  if (parsed.text.replace(/\s/g, '').length < 20) throw new Error('문서에서 글자를 거의 찾지 못했습니다(스캔 이미지 문서일 수 있습니다).');
  const rule = extractNotice(parsed.blocks, file.name);
  let ai = null, aiError = '';
  if (MODE === 'supabase') {
    progress('AI가 공고 내용을 정리하는 중…');
    try { ai = await api.aiNotice(parsed.text); } catch (e) { aiError = e.message; }
  }
  return { notice: mergeNotice(rule, ai), aiUsed: !!ai, aiError };
}

function noticeEditorHtml(n) {
  return `<div class="grid2 notice-editor">
    <div class="full"><label>소개(요약)</label><textarea data-n="summary" style="min-height:80px">${esc(n.summary || '')}</textarea></div>
    <div class="full"><label>공고 항목</label>
      <div class="ov-list">${(n.overview || []).map((o, i) => `<div class="ov-row">
        <input type="text" data-ov="label" data-i="${i}" value="${esc(o.label)}" placeholder="항목명">
        <textarea data-ov="value" data-i="${i}" rows="2" placeholder="내용">${esc(o.value)}</textarea>
        <span class="ov-btns"><button type="button" class="iconbtn" data-ov-up="${i}" title="위로">▲</button><button type="button" class="iconbtn" data-ov-del="${i}" title="삭제">✕</button></span>
      </div>`).join('')}</div>
      <button type="button" class="btn ghost sm" data-ov-add>+ 항목 추가</button>
      <div class="small muted" style="margin-top:4px">모집 인원·접수 기간·신청 방법은 공고에 자동으로 표시됩니다.</div></div>
    <div class="full"><label>기타 안내</label><textarea data-n="notes" style="min-height:70px">${esc(n.notes || '')}</textarea></div>
    <div class="full"><label>세부 일정</label>${n.schedule
      ? `${scheduleHtml(n.schedule)}<button type="button" class="btn ghost sm" data-sched-del style="margin-top:6px">세부 일정 표 빼기</button>`
      : '<span class="small muted">없음 (HWP·HWPX·DOCX 계획안의 일정표를 자동으로 가져옵니다)</span>'}</div>
    ${n.plan_file ? `<div class="full small">계획안 원문 첨부: <b>${esc(n.plan_file.name)}</b> <button type="button" class="iconbtn" data-plan-del>첨부 빼기</button></div>` : ''}
  </div>`;
}

function bindNoticeEditor(root, n, changed, redraw) {
  qsa('[data-n]', root).forEach((el) => el.addEventListener('input', () => { n[el.dataset.n] = el.value; changed(); }));
  qsa('[data-ov]', root).forEach((el) => el.addEventListener('input', () => { n.overview[Number(el.dataset.i)][el.dataset.ov] = el.value; changed(); }));
  qsa('[data-ov-del]', root).forEach((b) => b.addEventListener('click', () => { n.overview.splice(Number(b.dataset.ovDel), 1); changed(); redraw(); }));
  qsa('[data-ov-up]', root).forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.dataset.ovUp); if (i < 1) return;
    [n.overview[i - 1], n.overview[i]] = [n.overview[i], n.overview[i - 1]]; changed(); redraw();
  }));
  qs('[data-ov-add]', root).addEventListener('click', () => { (n.overview = n.overview || []).push({ label: '', value: '' }); changed(); redraw(); });
  qs('[data-sched-del]', root)?.addEventListener('click', () => { n.schedule = null; changed(); redraw(); });
  qs('[data-plan-del]', root)?.addEventListener('click', () => { delete n.plan_file; changed(); redraw(); });
}

function drawNoticeCard() {
  const box = qs('#notice-card');
  const d = S.draft;
  const pickFile = (cb) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.hwp,.hwpx,.docx,.pdf,.txt';
    inp.onchange = () => inp.files[0] && cb(inp.files[0]);
    inp.click();
  };
  const fromPlan = (file) => async () => {
    box.querySelector('.n-status').innerHTML = '<span class="spinner"></span> 계획안을 읽는 중…';
    try {
      const r = await buildNoticeFromFile(file, (m) => { box.querySelector('.n-status').innerHTML = `<span class="spinner"></span> ${esc(m)}`; });
      const up = await api.uploadNoticeFile(file).catch(() => null);
      d.notice = { ...r.notice, plan_file: up || undefined };
      if (!d.description || d.description === defaultForm().description) d.description = r.notice.summary || d.description;
      markDirty(); drawNoticeCard();
      toast(r.aiError ? `AI 정리 실패(${r.aiError}) — 규칙 기반으로 채웠습니다.` : '공고 내용을 채웠습니다. 확인 후 저장하세요.', r.aiError ? 'error' : 'ok');
    } catch (e) { box.querySelector('.n-status').textContent = ''; toast(e.message, 'error'); }
  };
  if (!d.notice) {
    box.innerHTML = `<h2>모집 공고</h2>
      <p class="small muted">공고가 없으면 신청 페이지에 안내문만 표시됩니다. 계획안(HWP·HWPX·DOCX·PDF)을 올리면 목적·개요·세부 일정을 자동으로 채웁니다.</p>
      <div class="actions"><button class="btn ghost sm" id="n-plan">계획안 올려서 공고 채우기</button><button class="btn ghost sm" id="n-empty">빈 공고 추가</button><span class="n-status small muted"></span></div>`;
    qs('#n-empty').addEventListener('click', () => { d.notice = { summary: '', overview: [], schedule: null, notes: '' }; markDirty(); drawNoticeCard(); });
    qs('#n-plan').addEventListener('click', () => pickFile((f) => fromPlan(f)()));
    return;
  }
  box.innerHTML = `<h2>모집 공고</h2>
    <div class="actions" style="margin-bottom:10px"><button class="btn ghost sm" id="n-replan">계획안 다시 올리기</button>
      <button class="btn ghost sm" id="n-prev">공고 미리보기</button><button class="btn danger sm" id="n-del">공고 삭제</button><span class="n-status small muted"></span></div>
    <div id="n-edit">${noticeEditorHtml(d.notice)}</div>`;
  bindNoticeEditor(qs('#n-edit'), d.notice, markDirty, drawNoticeCard);
  qs('#n-del').addEventListener('click', async () => { if (await ask('모집 공고를 삭제할까요? (저장해야 반영됩니다)', { okText: '삭제', danger: true })) { d.notice = null; markDirty(); drawNoticeCard(); } });
  qs('#n-replan').addEventListener('click', () => pickFile((f) => fromPlan(f)()));
  qs('#n-prev').addEventListener('click', () => showNoticePreview(d, d.notice));
}

function showNoticePreview(form, notice) {
  const bg = document.createElement('div');
  bg.className = 'dlg-bg';
  bg.innerHTML = `<div class="dlg" style="width:min(860px,100%);max-height:90vh;overflow:auto">
    <div class="actions" style="justify-content:space-between"><b>공고 미리보기</b><button class="iconbtn" data-x>✕</button></div>
    <h2 style="margin:10px 0">${esc(form.title)}</h2>${noticeHtml(form, notice, notice.plan_file ? photoUrl(notice.plan_file.path) : '')}</div>`;
  document.body.appendChild(bg);
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-x]')) bg.remove(); });
}

// ---------------------------------------------------------------------
// 계획안으로 공고 만들기 (새 모집 생성)
// ---------------------------------------------------------------------
function renderPlan() {
  const body = qs('#tab-body');
  const P = S.plan;
  if (!P || !P.notice) {
    body.innerHTML = `<div class="card">
      <h2>계획안으로 참여자 모집 공고 만들기</h2>
      <p class="muted small">행사·프로그램 계획안을 올리면 제목, 목적, 기간·장소·대상 등 개요, 세부 일정표를 읽어 모집 공고와 신청서를 만들고, 메인 화면 "프로그램 참여신청" 탭에 게시합니다.<br>
      모집 인원은 계획안과 별개로 다음 단계에서 직접 입력합니다. ${MODE === 'supabase' ? 'AI가 학생용 문구로 정리하며, 실패하면 규칙 기반으로 채웁니다.' : '(데모 모드: AI 없이 규칙 기반으로 추출)'}</p>
      <label class="drop" id="drop">
        <input type="file" id="plan-file" accept=".hwp,.hwpx,.docx,.pdf,.txt" hidden>
        <b>계획안 파일 선택</b> 또는 여기로 끌어다 놓기<br><span class="small muted">HWP · HWPX · DOCX · PDF · TXT (PDF는 표 구조 없이 글자만 읽습니다)</span>
      </label>
      <p id="plan-status" class="small muted"></p></div>`;
    const go = async (file) => {
      const stEl = qs('#plan-status');
      stEl.innerHTML = '<span class="spinner"></span> 계획안을 읽는 중…';
      try {
        const r = await buildNoticeFromFile(file, (m) => { stEl.innerHTML = `<span class="spinner"></span> ${esc(m)}`; });
        const program = S.forms.filter((f) => (f.category || 'program') === 'program');
        S.plan = {
          file, notice: r.notice, aiUsed: r.aiUsed, aiError: r.aiError,
          title: r.notice.title, capacity: '', open_at: new Date().toISOString(), close_at: r.notice.deadline,
          template: program[0] ? program[0].id : 'default', attach: true,
        };
        renderPlan();
        if (r.aiError) toast(`AI 정리 실패(${r.aiError}) — 규칙 기반으로 채웠습니다.`, 'error');
      } catch (e) { stEl.textContent = ''; toast(e.message, 'error'); }
    };
    qs('#plan-file').addEventListener('change', (e) => e.target.files[0] && go(e.target.files[0]));
    const drop = qs('#drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) go(e.dataTransfer.files[0]); });
    return;
  }
  const n = P.notice;
  const program = S.forms.filter((f) => (f.category || 'program') === 'program');
  const past = P.close_at && new Date(P.close_at) < new Date();
  body.innerHTML = `
    <div class="card">
      <div class="actions" style="justify-content:space-between"><h2 style="margin:0">공고 내용 확인</h2>
        <span class="small muted">📄 ${esc(P.file.name)} · ${P.aiUsed ? 'AI 정리' : '규칙 기반 추출'} <button class="btn ghost sm" id="p-reset">다른 파일</button></span></div>
      <div class="grid2" style="margin-top:12px">
        <div class="full"><label for="p-title">공고 제목</label><input id="p-title" type="text" value="${esc(P.title)}"></div>
        <div><label for="p-cap">모집 인원 <span class="req">*</span></label><input id="p-cap" type="number" min="1" value="${esc(P.capacity)}" placeholder="직접 입력">
          <div class="small muted">계획안·일정표와 별개로 직접 정합니다.</div></div>
        <div><label for="p-tpl">신청서 양식·평가 기준</label><select id="p-tpl">
          ${program.map((f) => `<option value="${esc(f.id)}" ${P.template === f.id ? 'selected' : ''}>${esc(f.title)} 양식 복사</option>`).join('')}
          <option value="default" ${P.template === 'default' ? 'selected' : ''}>기본 지원신청서 양식</option></select></div>
        ${dateField('p-open', '접수 시작', P.open_at, '예) 2026. 12. 1. 09:00')}
        <div><label for="p-close">접수 마감 <span class="req">*</span></label>${dateInput('p-close', P.close_at, '예) 2026. 12. 10. 17:00')}
          <div class="small" style="color:${past ? 'var(--danger)' : 'var(--muted)'}">${n.deadline_text ? `계획안의 모집기간: ${esc(n.deadline_text)} (주관기관 기준). ` : ''}${past ? '이미 지난 날짜입니다. 학내 접수 마감을 다시 정하세요.' : '학내 선발 일정을 고려해 조정하세요.'}</div></div>
        <div class="full"><label><input type="checkbox" id="p-attach" ${P.attach ? 'checked' : ''}> 계획안 원문을 공고에 첨부(학생이 내려받기)</label></div>
      </div>
    </div>
    <div class="card"><h2>공고 본문</h2><div id="p-edit">${noticeEditorHtml(n)}</div></div>
    <div class="actions savebar" style="position:sticky;bottom:0;background:var(--bg);padding:12px 0;z-index:3">
      <button class="btn" id="p-publish">공고 게시 (접수 시작)</button>
      <button class="btn ghost" id="p-draft">비공개로 저장</button>
      <button class="btn ghost" id="p-preview">미리보기</button>
    </div>`;
  const bindv = (sel, key, conv = (v) => v) => qs(sel).addEventListener('input', (e) => { P[key] = conv(e.target.type === 'checkbox' ? e.target.checked : e.target.value); });
  bindv('#p-title', 'title'); bindv('#p-cap', 'capacity'); bindDate('#p-open', P, 'open_at', false); bindDate('#p-close', P, 'close_at', true);
  qs('#p-tpl').addEventListener('change', (e) => { P.template = e.target.value; });
  qs('#p-attach').addEventListener('change', (e) => { P.attach = e.target.checked; });
  qs('#p-close').addEventListener('change', () => renderPlan());
  bindNoticeEditor(qs('#p-edit'), n, () => {}, () => renderPlan());
  qs('#p-reset').addEventListener('click', () => { S.plan = null; renderPlan(); });
  const formFromPlan = () => ({ title: P.title, select_count: Number(P.capacity) || 0, open_at: P.open_at, close_at: P.close_at });
  qs('#p-preview').addEventListener('click', () => showNoticePreview(formFromPlan(), n));
  qs('#p-publish').addEventListener('click', () => publishPlan('open'));
  qs('#p-draft').addEventListener('click', () => publishPlan('draft'));
}

async function publishPlan(status) {
  const P = S.plan;
  if (!P.title.trim()) { toast('공고 제목을 입력하세요.', 'error'); return; }
  const cap = Math.floor(Number(P.capacity));
  if (!(cap > 0)) { toast('모집 인원을 입력하세요.', 'error'); qs('#p-cap').focus(); return; }
  if (S.badDates.has('p-open') || S.badDates.has('p-close')) { toast('접수 시작·마감 날짜를 확인하세요. 예) 2026. 12. 1. 09:00', 'error'); return; }
  if (!P.close_at) { toast('접수 마감 일시를 입력하세요.', 'error'); return; }
  if (status === 'open' && new Date(P.close_at) < new Date()) { toast('접수 마감이 이미 지났습니다. 날짜를 확인하세요.', 'error'); return; }
  if (P.open_at && new Date(P.open_at) > new Date(P.close_at)) { toast('접수 시작이 마감보다 늦습니다.', 'error'); return; }
  const tpl = P.template === 'default' ? defaultForm() : JSON.parse(JSON.stringify(S.forms.find((f) => f.id === P.template) || defaultForm()));
  const btns = qsa('.savebar button'); btns.forEach((b) => { b.disabled = true; });
  try {
    let plan_file;
    if (P.attach) plan_file = await api.uploadNoticeFile(P.file).catch(() => null) || undefined;
    const { schedule, summary, overview, notes, activity_period, location } = P.notice;
    const form = {
      slug: 'notice-' + Date.now().toString(36),
      category: 'program',
      title: P.title.trim(),
      description: summary || '',
      status,
      open_at: P.open_at, close_at: P.close_at,
      fields: tpl.fields, rubric: tpl.rubric, tiebreak: tpl.tiebreak || [], ai_instructions: tpl.ai_instructions || '',
      addressee: tpl.addressee || '', footer_note: tpl.footer_note || '', show_result: false,
      select_count: cap,
      activity_period: activity_period || '', location: location || '',
      notice: { summary, overview, schedule, notes, activity_period, location, plan_file },
    };
    const saved = await api.saveForm(form);
    S.plan = null; S.tab = 'builder';
    await loadForms(saved.id);
    toast(status === 'open' ? '공고를 게시했습니다. 메인 화면 "프로그램 참여신청" 탭에 표시됩니다.' : '비공개로 저장했습니다.', 'ok');
  } catch (e) {
    toast(e.message, 'error');
    btns.forEach((b) => { b.disabled = false; });
  }
}

// =====================================================================
// 메인 화면 관리
// =====================================================================
async function resizeImage(file, max = 1600) {
  if (file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.85));
  } catch (_) { return file; }
}

async function renderSite() {
  const body = qs('#tab-body');
  if (!S.site) {
    body.innerHTML = '<div class="card center muted"><span class="spinner"></span></div>';
    S.site = JSON.parse(JSON.stringify(await api.getSite()));
    S.sitePending = new Map(); S.siteRemoved = [];
  }
  const st = S.site;
  const src = (p) => S.sitePending.has(p.path) ? S.sitePending.get(p.path).url : photoUrl(p.path);
  body.innerHTML = `
    <div class="card">
      <h2>메인 화면 문구</h2>
      <div class="grid2">
        <div class="full"><label for="s-title">대표 문구</label><input id="s-title" type="text" value="${esc(st.hero_title || '')}"></div>
        <div class="full"><label for="s-text">소개 문구</label><textarea id="s-text" style="min-height:80px">${esc(st.hero_text || '')}</textarea></div>
        <div class="full"><label for="s-contact">하단 연락처(선택)</label><textarea id="s-contact" style="min-height:60px" placeholder="예) 공학기술교육혁신센터 · 02-000-0000 · 본관 3층">${esc(st.contact || '')}</textarea></div>
      </div>
    </div>
    <div class="card">
      <h2>학생 활동 사진 <span class="small muted">(${st.photos.length}장 · 메인 화면 슬라이드와 갤러리에 표시)</span></h2>
      <p class="small muted">사진은 긴 변 1600px로 줄여 저장합니다. 학생 얼굴이 나온 사진은 게시 동의를 받은 사진만 올리세요.</p>
      <div class="ph-list">${st.photos.map((p, i) => `<div class="ph-item">
        <img src="${esc(src(p))}" alt="">
        <input type="text" data-cap="${i}" value="${esc(p.caption || '')}" placeholder="사진 설명">
        <div class="row"><button class="iconbtn" data-left="${i}" title="앞으로">◀</button><button class="iconbtn" data-right="${i}" title="뒤로">▶</button>
          <span style="flex:1"></span><button class="iconbtn" data-rm="${i}">삭제</button></div></div>`).join('')}</div>
      <label class="btn ghost" style="margin-top:12px;cursor:pointer">+ 사진 추가<input type="file" id="s-add" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden></label>
    </div>
    <div class="actions savebar" style="position:sticky;bottom:0;background:var(--bg);padding:12px 0;z-index:3">
      <button class="btn" id="s-save">저장</button><button class="btn ghost" id="s-revert">변경 취소</button>
      <a class="btn ghost" href="index.html" target="_blank" rel="noopener">메인 화면 열기</a>
      <span class="dirty small" style="color:var(--warn)">${S.dirty ? '● 저장하지 않은 변경사항' : ''}</span>
    </div>`;
  const b = (sel, key) => qs(sel).addEventListener('input', (e) => { st[key] = e.target.value; markDirty(); });
  b('#s-title', 'hero_title'); b('#s-text', 'hero_text'); b('#s-contact', 'contact');
  qsa('[data-cap]').forEach((el) => el.addEventListener('input', () => { st.photos[Number(el.dataset.cap)].caption = el.value; markDirty(); }));
  const move = (i, j) => { if (j < 0 || j >= st.photos.length) return; [st.photos[i], st.photos[j]] = [st.photos[j], st.photos[i]]; markDirty(); renderSite(); };
  qsa('[data-left]').forEach((x) => x.addEventListener('click', () => move(Number(x.dataset.left), Number(x.dataset.left) - 1)));
  qsa('[data-right]').forEach((x) => x.addEventListener('click', () => move(Number(x.dataset.right), Number(x.dataset.right) + 1)));
  qsa('[data-rm]').forEach((x) => x.addEventListener('click', () => {
    const [p] = st.photos.splice(Number(x.dataset.rm), 1);
    if (S.sitePending.has(p.path)) S.sitePending.delete(p.path); else S.siteRemoved.push(p.path);
    markDirty(); renderSite();
  }));
  qs('#s-add').addEventListener('change', async (e) => {
    for (const file of Array.from(e.target.files || [])) {
      if (!/^image\//.test(file.type)) continue;
      const blob = await resizeImage(file);
      if (blob.size > 5 * 1024 * 1024) { toast(`${file.name}: 5MB를 넘어 제외했습니다.`, 'error'); continue; }
      const tmp = 'pending:' + Math.random().toString(36).slice(2);
      S.sitePending.set(tmp, { blob, url: URL.createObjectURL(blob) });
      st.photos.push({ path: tmp, caption: file.name.replace(/\.[^.]+$/, '') });
    }
    markDirty(); renderSite();
  });
  qs('#s-revert').addEventListener('click', async () => {
    if (S.dirty && !(await ask('변경 내용을 버릴까요?'))) return;
    S.site = null; S.dirty = false; renderSite();
  });
  qs('#s-save').addEventListener('click', async () => {
    const btn = qs('#s-save'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 저장 중…';
    try {
      for (const p of st.photos) {
        if (S.sitePending.has(p.path)) {
          const pend = S.sitePending.get(p.path);
          const path = await api.uploadSitePhoto(pend.blob);
          S.sitePending.delete(p.path); p.path = path;
        }
      }
      await api.saveSite(st);
      for (const path of S.siteRemoved) await api.removeSitePhoto(path).catch(() => {});
      S.siteRemoved = []; S.dirty = false;
      toast('메인 화면을 저장했습니다.', 'ok'); renderSite();
    } catch (e) { toast(e.message, 'error'); btn.disabled = false; btn.textContent = '저장'; }
  });
}
