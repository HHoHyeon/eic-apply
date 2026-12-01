import { api, MODE, resetDemo, photoUrl } from './api.js';
import { noticeHtml, deadlineLabel } from './notice.js';
import { ORG_NAME } from './config.js';
import { STATUS_LABELS } from './defaults.js';
import { esc, nl2br, qs, qsa, fmtDateTime, formPeriodState, periodText, fmtSize, toast, modeBanner, ask, valueText } from './common.js';

const app = qs('#app');
qs('#org').textContent = ORG_NAME;
qs('#banner').innerHTML = modeBanner(MODE, 'apply');
qs('#demo-reset')?.addEventListener('click', async () => {
  if (await ask('데모 데이터(제출 내역·양식 수정)를 모두 지우고 처음 상태로 되돌릴까요?', { okText: '초기화' })) { resetDemo(); location.reload(); }
});
qs('#lnk-check').addEventListener('click', (e) => { e.preventDefault(); renderCheck(); });

const MAX_FILE = 10 * 1024 * 1024;
const MAX_FILES = 10;
let form = null;
const fileState = {};      // fieldId -> File[]
const sigPads = {};        // fieldId -> pad
// 수정 모드: { receipt_no, name, pin, data, keep: {fieldId: [기존 첨부]} }
let edit = null;

init().catch((e) => {
  app.innerHTML = `<div class="card"><h2>오류</h2><p>${esc(e.message)}</p></div>`;
});

function requestedSlug() {
  const q = new URLSearchParams(location.search).get('f');
  if (q) return q;
  const h = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (h && h !== 'check') return h;
  try { return sessionStorage.getItem('eic-slug') || ''; } catch (_) { return ''; }
}

async function init() {
  if (new URLSearchParams(location.search).has('check') || location.hash === '#check') return renderCheck();
  const slug = requestedSlug();
  if (!slug) { location.replace('index.html'); return; }
  form = await api.getFormBySlug(slug);
  if (!form) {
    app.innerHTML = '<div class="card"><h2>신청서를 찾을 수 없습니다</h2><p class="muted">주소를 다시 확인해 주세요.</p><a class="btn ghost" href="index.html">홈으로</a></div>';
    return;
  }
  renderForm();
}

// ---------------------------------------------------------------------
// 신청서
// ---------------------------------------------------------------------
function draftKey() { return 'eic-draft:' + form.id; }
function loadDraft() { try { return JSON.parse(localStorage.getItem(draftKey()) || '{}'); } catch (_) { return {}; } }
function saveDraft(v) { try { localStorage.setItem(draftKey(), JSON.stringify(v)); } catch (_) { /* 저장 불가 환경 */ } }
function clearDraft() { try { localStorage.removeItem(draftKey()); } catch (_) { /* ignore */ } }

function renderForm() {
  document.title = form.title;
  const st = formPeriodState(form);
  const fields = form.fields || [];
  const draft = edit ? edit.data : loadDraft();
  if (edit) {
    edit.keep = {};
    fields.filter((f) => f.type === 'file').forEach((f) => { edit.keep[f.id] = Array.isArray(edit.data[f.id]) ? edit.data[f.id].slice() : []; });
  }

  app.innerHTML = `
    <div class="card">
      <span class="pill ${st.open ? '' : st.label === '접수 예정' ? 'wait' : 'closed'}">${esc(st.label)}</span>
      <h1 style="margin-top:8px">${esc(form.title)}</h1>
      ${form.notice ? `${st.open && deadlineLabel(form) ? `<span class="dday">${esc(deadlineLabel(form))}</span>` : ''}
          <div style="margin-top:12px">${noticeHtml(form, form.notice, form.notice.plan_file ? photoUrl(form.notice.plan_file.path) : '')}</div>`
        : `${periodText(form) ? `<div class="small muted">접수기간: ${esc(periodText(form))}</div>` : ''}
          ${form.description ? `<p style="white-space:pre-line">${esc(form.description)}</p>` : ''}`}
    </div>
    <form class="card" id="apply" novalidate>
      ${edit ? `<div class="agree-box caution" style="margin-bottom:16px"><b>신청서 수정 중</b> · 접수번호 ${esc(edit.receipt_no)}<br><span class="small">고칠 부분을 바꾼 뒤 맨 아래 <b>수정 내용 제출</b>을 누르세요. 첨부파일은 그대로 두거나 지우고 새로 올릴 수 있습니다.</span></div>` : form.notice ? '<h2>참여 신청서</h2>' : ''}
      ${st.open ? '' : `<p class="center" style="color:var(--danger);font-weight:700">현재 ${esc(st.label)} 상태로 제출할 수 없습니다.</p>`}
      <div class="fgrid">${fields.map((f) => renderField(f, draft)).join('')}</div>
      ${form.footer_note ? `<p class="small muted" style="margin-top:22px;white-space:pre-line">${esc(form.footer_note)}</p>` : ''}
      ${form.addressee ? `<p style="text-align:center;font-weight:700;margin:22px 0 4px">${esc(form.addressee)}</p>` : ''}
      ${edit ? '' : `<div class="pinbox">
        <b>수정 비밀번호</b> <span class="req">*</span>
        <div class="help">제출 후 <b>학번 + 성명 + 이 비밀번호</b>로 제출 내용과 결과를 확인하고, 접수 기간 중(검토 시작 전)에는 수정할 수 있습니다. 6자 이상, 잊지 않도록 따로 적어 두세요.</div>
        <div class="fgrid">
          <div class="field half" data-id="__pin"><label class="lbl" for="pin">비밀번호</label><input id="pin" type="password" autocomplete="new-password" minlength="6" maxlength="30"><div class="err"></div></div>
          <div class="field half" data-id="__pin2"><label class="lbl" for="pin2">비밀번호 확인</label><input id="pin2" type="password" autocomplete="new-password" maxlength="30"><div class="err"></div></div>
        </div></div>`}
      <div class="actions" style="justify-content:center;margin-top:22px">
        ${edit ? '<button class="btn ghost lg" type="button" id="btn-cancel-edit">취소</button>' : ''}
        <button class="btn lg" type="submit" ${st.open ? '' : 'disabled'}>${edit ? '수정 내용 제출' : '제출하기'}</button>
      </div>
    </form>`;

  // 서명 패드 / 파일 / 글자수
  fields.forEach((f) => {
    if (f.type === 'signature') sigPads[f.id] = makeSigPad(qs(`#sig-${cssId(f.id)}`));
    if (f.type === 'file') { fileState[f.id] = []; bindFile(f); }
  });
  const sidInput = qs('#f-student_id'); if (sidInput) digitsOnly(sidInput);
  qsa('textarea[maxlength]').forEach((t) => {
    const c = t.parentElement.querySelector('.counter');
    const upd = () => { c.textContent = `${t.value.length} / ${t.maxLength}자`; };
    t.addEventListener('input', upd); upd();
  });

  const formEl = qs('#apply');
  formEl.addEventListener('input', (e) => {
    const fld = e.target.closest('.field'); if (fld) fld.classList.remove('invalid');
    if (!edit) saveDraft(collectValues());
  });
  formEl.addEventListener('pointerdown', (e) => {
    const fld = e.target.closest('.field'); if (fld && e.target.tagName === 'CANVAS') fld.classList.remove('invalid');
  });
  formEl.addEventListener('change', () => { if (!edit) saveDraft(collectValues()); });
  qs('#btn-cancel-edit')?.addEventListener('click', () => { const e = edit; edit = null; showMine(e.receipt_no, e.name, e.pin); });
  formEl.addEventListener('submit', onSubmit);
}

function cssId(id) { return String(id).replace(/[^a-zA-Z0-9_-]/g, '_'); }

function renderField(f, draft) {
  const id = cssId(f.id);
  const dv = draft[f.id];
  const req = f.required ? '<span class="req">*</span>' : '';
  const help = f.help ? `<div class="help">${esc(f.help)}</div>` : '';
  const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
  const ml = f.maxLength ? ` maxlength="${Number(f.maxLength)}"` : '';
  const wrap = (inner, extra = '') => `<div class="field ${f.width === 'half' ? 'half' : ''}" data-id="${esc(f.id)}" ${extra}>
      <label class="lbl" for="f-${id}">${esc(f.label)}${req}</label>${help}${inner}<div class="err"></div></div>`;
  const val = dv === undefined || dv === null ? '' : esc(dv);
  switch (f.type) {
    case 'section':
      return `<div class="section-head"><h3>${esc(f.label)}</h3>${f.text ? `<p>${esc(f.text)}</p>` : ''}</div>`;
    case 'textarea':
      return wrap(`<textarea id="f-${id}" name="${esc(f.id)}"${ph}${ml}>${val}</textarea>${f.maxLength ? '<div class="counter"></div>' : ''}`);
    case 'text': case 'email': case 'tel': case 'number': case 'date': {
      const type = f.type === 'text' ? 'text' : f.type;
      const sid = f.id === 'student_id' ? ' inputmode="numeric" autocomplete="off"' : '';
      return wrap(`<input id="f-${id}" name="${esc(f.id)}" type="${type}" value="${val}"${ph}${sid || ml}${f.type === 'tel' ? ' inputmode="tel"' : ''}>`);
    }
    case 'select':
      return wrap(`<select id="f-${id}" name="${esc(f.id)}"><option value="">선택하세요</option>${(f.options || []).map((o) =>
        `<option ${dv === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`);
    case 'radio':
      return wrap(`<div class="choices">${(f.options || []).map((o, i) =>
        `<label><input type="radio" name="${esc(f.id)}" value="${esc(o)}" ${dv === o ? 'checked' : ''} ${i === 0 ? `id="f-${id}"` : ''}> ${esc(o)}</label>`).join('')}</div>`);
    case 'checkbox': {
      const arr = Array.isArray(dv) ? dv : [];
      return wrap(`<div class="choices">${(f.options || []).map((o, i) =>
        `<label><input type="checkbox" name="${esc(f.id)}" value="${esc(o)}" ${arr.includes(o) ? 'checked' : ''} ${i === 0 ? `id="f-${id}"` : ''}> ${esc(o)}</label>`).join('')}</div>`);
    }
    case 'file':
      return wrap(`<input id="f-${id}" type="file" ${f.multiple ? 'multiple' : ''} ${f.accept ? `accept="${esc(f.accept)}"` : ''}>
        <ul class="filelist" id="fl-${id}"></ul>`);
    case 'agree':
      return `<div class="field" data-id="${esc(f.id)}">
        <div class="lbl" style="font-weight:600;margin-bottom:6px">${f.box ? `[ ${esc(f.label)} ]` : esc(f.label)}${req}</div>${help}
        <div class="agree-box ${f.box ? 'caution' : ''}">${f.text ? `<div class="txt">${esc(f.text)}</div>` : ''}
          <label><input type="checkbox" id="f-${id}" name="${esc(f.id)}" ${dv === true ? 'checked' : ''}> ${f.box ? '위 내용을 확인하였습니다.' : '위 내용을 확인하였으며 동의합니다.'}</label>
        </div><div class="err"></div></div>`;
    case 'signature':
      return `<div class="field" data-id="${esc(f.id)}">
        <div class="lbl" style="font-weight:600;margin-bottom:6px">${esc(f.label)}${req}</div>${help || '<div class="help">아래 칸에 마우스나 손가락으로 서명하거나, 서명 이미지 파일(PNG·JPG)을 올려 주세요.</div>'}
        ${edit && dv && dv.path ? '<div class="help" style="color:var(--ok)">✔ 이미 제출한 서명이 있습니다. 비워 두면 기존 서명을 그대로 쓰고, 새로 서명하면 바뀝니다.</div>' : ''}
        <div class="sig-box" id="sig-${id}"><canvas></canvas><div class="ph">여기에 서명</div><img class="sig-preview" alt="업로드한 서명" hidden></div>
        <div class="sig-actions actions">
          <button type="button" class="btn ghost sm" data-sig-clear="${esc(f.id)}">다시 쓰기</button>
          <label class="btn ghost sm" style="cursor:pointer">서명 파일 업로드<input type="file" accept="image/png,image/jpeg,image/webp" data-sig-file hidden></label>
          <span class="small muted" data-sig-name></span>
        </div>
        <div class="err"></div></div>`;
    default:
      return '';
  }
}

function bindFile(f) {
  const id = cssId(f.id);
  const input = qs(`#f-${id}`);
  const list = qs(`#fl-${id}`);
  const keep = () => (edit && edit.keep[f.id]) || [];
  const draw = () => {
    list.innerHTML = keep().map((x, i) =>
      `<li>📎 ${esc(x.name)} <span class="muted">(${fmtSize(x.size)} · 제출한 파일)</span>
       <button type="button" class="iconbtn" data-keep="${i}">삭제</button></li>`).join('') +
      fileState[f.id].map((file, i) =>
      `<li>📎 ${esc(file.name)} <span class="muted">(${fmtSize(file.size)}${edit ? ' · 새 파일' : ''})</span>
       <button type="button" class="iconbtn" data-rm="${i}">삭제</button></li>`).join('');
  };
  draw();
  input.addEventListener('change', () => {
    const picked = Array.from(input.files || []);
    for (const file of picked) {
      if (file.size > MAX_FILE) { toast(`${file.name}: 10MB를 초과하여 제외했습니다.`, 'error'); continue; }
      if (f.multiple) fileState[f.id].push(file); else { fileState[f.id] = [file]; if (edit) edit.keep[f.id] = []; }
      input.closest('.field').classList.remove('invalid');
    }
    const room = MAX_FILES - keep().length;
    if (fileState[f.id].length > room) { fileState[f.id] = fileState[f.id].slice(0, Math.max(0, room)); toast(`최대 ${MAX_FILES}개까지 첨부할 수 있습니다.`, 'error'); }
    input.value = '';
    draw();
  });
  list.addEventListener('click', (e) => {
    const i = e.target.getAttribute('data-rm');
    if (i !== null) { fileState[f.id].splice(Number(i), 1); draw(); }
    const k = e.target.getAttribute('data-keep');
    if (k !== null) { edit.keep[f.id].splice(Number(k), 1); draw(); }
  });
}

function makeSigPad(box) {
  const canvas = box.querySelector('canvas');
  const ph = box.querySelector('.ph');
  const ctx = canvas.getContext('2d');
  let drawing = false, dirty = false, last = null, uploaded = null;
  const preview = box.querySelector('.sig-preview');
  const fileInput = box.parentElement.querySelector('[data-sig-file]');
  const nameEl = box.parentElement.querySelector('[data-sig-name]');
  function resize() {
    const r = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const img = dirty ? canvas.toDataURL() : null;
    canvas.width = r.width * ratio; canvas.height = r.height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    if (img) { const im = new Image(); im.onload = () => ctx.drawImage(im, 0, 0, r.width, r.height); im.src = img; }
  }
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointerdown', (e) => { if (uploaded) return; drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); ph.style.display = 'none'; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p; dirty = true;
  });
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  window.addEventListener('resize', resize);
  resize();
  const pad = {
    isEmpty: () => !dirty && !uploaded,
    clear: () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; ph.style.display = '';
      if (preview.src) URL.revokeObjectURL(preview.src);
      uploaded = null; preview.hidden = true; preview.removeAttribute('src'); nameEl.textContent = ''; fileInput.value = '';
    },
    // 업로드한 파일이 있으면 그 파일, 없으면 그린 서명(PNG)
    getFile: async () => uploaded
      ? { blob: uploaded, name: uploaded.name }
      : { blob: await new Promise((res) => canvas.toBlob(res, 'image/png')), name: 'signature.png' },
  };
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast('PNG·JPG·WEBP 이미지 파일만 올릴 수 있습니다.', 'error'); fileInput.value = ''; return; }
    if (file.size > 5 * 1024 * 1024) { toast('서명 파일은 5MB 이하만 가능합니다.', 'error'); fileInput.value = ''; return; }
    pad.clear();
    uploaded = file;
    preview.src = URL.createObjectURL(file); preview.hidden = false; ph.style.display = 'none';
    nameEl.textContent = file.name;
    box.parentElement.classList.remove('invalid');
  });
  box.parentElement.querySelector('[data-sig-clear]').addEventListener('click', pad.clear);
  return pad;
}

function collectValues() {
  const out = {};
  for (const f of form.fields || []) {
    const els = qsa(`[name="${CSS.escape(f.id)}"]`, qs('#apply'));
    switch (f.type) {
      case 'section': case 'file': case 'signature': break;
      case 'radio': { const c = els.find((e) => e.checked); out[f.id] = c ? c.value : ''; break; }
      case 'checkbox': out[f.id] = els.filter((e) => e.checked).map((e) => e.value); break;
      case 'agree': out[f.id] = !!(els[0] && els[0].checked); break;
      case 'number': out[f.id] = els[0] && els[0].value !== '' ? Number(els[0].value) : ''; break;
      default: out[f.id] = els[0] ? els[0].value.trim() : '';
    }
  }
  return out;
}

function empty(v) {
  return v === undefined || v === null || v === false || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && !v.length);
}

function existingSig(f) {
  const v = edit && edit.data[f.id];
  return v && v.path ? v : null;
}

function markBad(id, msg) {
  const el = qs(`.field[data-id="${CSS.escape(id)}"]`);
  if (el) { el.classList.add('invalid'); el.querySelector('.err').textContent = msg; }
  return el;
}

function validate(values) {
  let firstBad = null;
  qsa('.field.invalid').forEach((e) => e.classList.remove('invalid'));
  for (const f of form.fields || []) {
    if (f.type === 'section') continue;
    let msg = '';
    let v = values[f.id];
    if (f.type === 'file') v = [...((edit && edit.keep[f.id]) || []), ...(fileState[f.id] || [])];
    if (f.type === 'signature') v = (sigPads[f.id] && !sigPads[f.id].isEmpty()) || existingSig(f) ? 'x' : '';
    const required = f.required || (f.requiredWith && !empty(values[f.requiredWith]));
    if (required && empty(v)) {
      msg = f.type === 'agree' ? '확인(동의)이 필요합니다.' : f.type === 'signature' ? '서명이 필요합니다.' : '필수 입력 항목입니다.';
    } else if (!empty(v)) {
      if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) msg = '이메일 형식이 올바르지 않습니다.';
      if (f.type === 'tel' && !/^[0-9+\-\s()]{8,20}$/.test(v)) msg = '연락처 형식이 올바르지 않습니다.';
      if (f.id === 'student_id' && !/^\d{10}$/.test(String(v))) msg = '학번은 숫자 10자리로 입력하세요.';
      if (f.maxLength && typeof v === 'string' && v.length > f.maxLength) msg = `${f.maxLength}자 이내로 입력하세요.`;
    }
    if (msg) firstBad = firstBad || markBad(f.id, msg);
  }
  if (!edit) {
    const p1 = qs('#pin').value, p2 = qs('#pin2').value;
    if (p1.length < 6) firstBad = firstBad || markBad('__pin', '6자 이상으로 정해 주세요.');
    else if (p1 !== p2) firstBad = firstBad || markBad('__pin2', '비밀번호가 서로 다릅니다.');
  }
  if (firstBad) { firstBad.scrollIntoView({ behavior: 'smooth', block: 'center' }); return false; }
  return true;
}

async function onSubmit(e) {
  e.preventDefault();
  const values = collectValues();
  if (!validate(values)) { toast('입력 내용을 확인해 주세요.', 'error'); return; }
  const msg = edit
    ? '수정한 내용으로 다시 제출합니다. 진행할까요?'
    : '제출하시겠습니까?\n제출 후에도 접수 기간 중(검토 시작 전)에는 "접수 확인·수정"에서 고칠 수 있습니다.';
  if (!(await ask(msg, { okText: edit ? '수정 제출' : '제출' }))) return;
  const btn = qs('#apply button[type=submit]');
  const label = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 제출 중…';
  try {
    for (const f of form.fields || []) {
      if (f.type === 'file') {
        const uploaded = edit ? [...(edit.keep[f.id] || [])] : [];
        for (const file of fileState[f.id] || []) uploaded.push(await api.uploadFile(form.id, file));
        values[f.id] = uploaded;
      }
      if (f.type === 'signature') {
        if (sigPads[f.id] && !sigPads[f.id].isEmpty()) {
          const { blob, name } = await sigPads[f.id].getFile();
          values[f.id] = await api.uploadFile(form.id, blob, name);
        } else if (existingSig(f)) values[f.id] = existingSig(f);
      }
    }
    if (edit) {
      const e2 = edit;
      await api.updateMySubmission(e2.receipt_no, e2.name, e2.pin, values);
      edit = null;
      toast('수정 내용을 제출했습니다.', 'ok');
      // 성명을 고쳤으면 새 성명으로 다시 조회
      await showMine(e2.receipt_no, values.name || e2.name, e2.pin);
      return;
    }
    const res = await api.submit(form.id, values, qs('#pin').value);
    clearDraft();
    renderDone(res, values);
  } catch (err) {
    btn.disabled = false; btn.textContent = label;
    toast('제출 실패: ' + err.message, 'error');
  }
}

function renderDone(res, values) {
  window.scrollTo(0, 0);
  app.innerHTML = `<div class="card receipt">
    <h1>제출이 완료되었습니다</h1>
    <p class="muted">${esc(form.title)}</p>
    <div>접수번호</div>
    <div class="no" id="rno">${esc(res.receipt_no)}</div>
    <p class="small muted">상단 메뉴 <b>접수 확인·수정</b>에서 <b>학번 + 성명(${esc(values.name || '')}) + 수정 비밀번호</b>로 제출 내용과 결과를 확인하고,
      접수 기간 중(검토 시작 전)에는 수정할 수 있습니다.</p>
    <div class="actions" style="justify-content:center">
      <button class="btn ghost" id="btn-print">이 화면 인쇄</button>
      <a class="btn ghost" href="apply.html#check">접수 확인·수정</a>
      <a class="btn" href="index.html">홈으로</a>
    </div></div>`;
  qs('#btn-print').addEventListener('click', () => window.print());
}

// ---------------------------------------------------------------------
// 접수 확인·수정
// ---------------------------------------------------------------------
function statusText(st) { return st === 'submitted' ? '접수 완료' : STATUS_LABELS[st] || st; }

function renderCheck() {
  document.title = '접수 확인·수정';
  edit = null;
  app.innerHTML = `<div class="card" style="max-width:560px;margin:0 auto">
    <h1>접수 확인·수정</h1>
    <p class="muted small">신청할 때 입력한 <b>학번·성명</b>과 직접 정한 <b>수정 비밀번호</b>를 입력하세요. 제출한 내용과 처리 상태를 보고, 접수 기간 중(검토 시작 전)에는 수정할 수 있습니다.</p>
    <form id="chk" class="fgrid" style="grid-template-columns:1fr">
      <div class="field"><label class="lbl" for="c-sid">학번</label><input id="c-sid" type="text" inputmode="numeric" placeholder="숫자 10자리" autocomplete="off" required></div>
      <div class="field"><label class="lbl" for="c-name">성명</label><input id="c-name" type="text" required></div>
      <div class="field"><label class="lbl" for="c-pin">수정 비밀번호</label><input id="c-pin" type="password" autocomplete="current-password" maxlength="30" required></div>
      <div><button class="btn" type="submit">조회</button></div>
    </form><div id="chk-res" style="margin-top:16px"></div></div>`;
  digitsOnly(qs('#c-sid'));
  qs('#chk').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = qs('#chk-res');
    const sid = qs('#c-sid').value.trim(), name = qs('#c-name').value.trim(), pin = qs('#c-pin').value;
    if (!/^\d{10}$/.test(sid)) { toast('학번은 숫자 10자리로 입력하세요.', 'error'); return; }
    if (!name || !pin) { toast('성명과 수정 비밀번호를 입력하세요.', 'error'); return; }
    out.innerHTML = '<span class="spinner"></span>';
    try {
      const items = await api.findMySubmissions(sid, name, pin);
      if (items.length === 1) { await showMine(items[0].receipt_no, name, pin); return; }
      out.innerHTML = `<p class="small muted">신청서가 ${items.length}건 있습니다. 볼 신청서를 고르세요.</p>
        <div class="cards" style="grid-template-columns:1fr">${items.map((it, i) => `<div class="agree-box">
          <b>${esc(it.form_title)}</b><br><span class="small muted">접수번호 ${esc(it.receipt_no)} · ${esc(fmtDateTime(it.created_at))} · ${esc(statusText(it.status))}</span>
          <div style="margin-top:8px"><button type="button" class="btn sm" data-pick="${i}">보기·수정</button></div></div>`).join('')}</div>`;
      qsa('[data-pick]', out).forEach((b) => b.addEventListener('click', async () => {
        try { await showMine(items[Number(b.dataset.pick)].receipt_no, name, pin); }
        catch (err) { toast(err.message, 'error'); }
      }));
    } catch (err) { out.innerHTML = `<p style="color:var(--danger)">${nl2br(err.message)}</p>`; }
  });
}

// 숫자만 입력되게 (붙여넣기 포함)
function digitsOnly(inp) {
  inp.addEventListener('input', () => {
    const v = inp.value.replace(/\D/g, '').slice(0, 10);
    if (v !== inp.value) inp.value = v;
  });
}

// 본인 신청서 보기 (학번으로 찾은 접수번호 + 성명 + 수정 비밀번호)
async function showMine(no, name, pin) {
  const r = await api.getMySubmission(no, name, pin);
  window.scrollTo(0, 0);
  document.title = '내 신청서';
  const fields = (r.fields || []).filter((f) => f.type !== 'section');
  const val = (f) => {
    const v = r.data[f.id];
    if (f.type === 'agree') return v === true ? '☑ 확인(동의)함' : '☐';
    const t = valueText(f, v);
    return t ? nl2br(t) : '<span class="muted">-</span>';
  };
  app.innerHTML = `<div class="card" style="max-width:820px;margin:0 auto">
    <h1>내 신청서</h1>
    <p class="muted">${esc(r.form.title)}</p>
    <table class="n-info">
      <tr><th>접수번호</th><td>${esc(r.receipt_no)}</td></tr>
      <tr><th>접수일시</th><td>${esc(fmtDateTime(r.created_at))}</td></tr>
      ${r.edited_at ? `<tr><th>최종 수정</th><td>${esc(fmtDateTime(r.edited_at))} (${Number(r.edit_count) || 0}회 수정)</td></tr>` : ''}
      <tr><th>처리 상태</th><td><b>${esc(statusText(r.status))}</b>${r.status === 'submitted' ? '<div class="small muted">선발 결과는 담당자가 공개하면 이곳에 표시됩니다.</div>' : ''}</td></tr>
    </table>
    <div class="actions" style="margin:16px 0">
      ${r.editable ? '<button class="btn" id="btn-edit">수정하기</button>' : `<span class="small" style="color:var(--warn)">${esc(r.reason || '수정할 수 없습니다.')}</span>`}
      <button class="btn ghost" id="btn-print">인쇄</button>
      <button class="btn ghost" id="btn-back">다른 접수 조회</button>
    </div>
    <h2>제출 내용</h2>
    <table class="n-info">${fields.map((f) => `<tr><th>${esc(f.label)}</th><td>${val(f)}</td></tr>`).join('')}</table>
  </div>`;
  qs('#btn-print').addEventListener('click', () => window.print());
  qs('#btn-back').addEventListener('click', renderCheck);
  qs('#btn-edit')?.addEventListener('click', () => {
    form = r.form;
    edit = { receipt_no: r.receipt_no, name: String(r.data.name || name), pin, data: JSON.parse(JSON.stringify(r.data)) };
    Object.keys(fileState).forEach((k) => delete fileState[k]);
    renderForm();
    window.scrollTo(0, 0);
  });
}
