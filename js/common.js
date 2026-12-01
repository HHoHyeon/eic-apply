// 공통 유틸
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function nl2br(v) { return esc(v).replace(/\n/g, '<br>'); }

export function qs(sel, root = document) { return root.querySelector(sel); }
export function qsa(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

export function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtDateKo(iso) {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

// datetime-local <-> ISO
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v) { return v ? new Date(v).toISOString() : null; }

export function mask(v) {
  const s = String(v ?? '');
  if (!s) return '';
  if (s.length <= 3) return '*'.repeat(s.length);
  return s.slice(0, 2) + '*'.repeat(Math.max(2, s.length - 3)) + s.slice(-1);
}

export function fmtSize(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return n + 'B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + 'KB';
  return (n / 1024 / 1024).toFixed(1) + 'MB';
}

// 표시용 텍스트 값 (CSV·목록)
export function valueText(field, v, { maskSensitive = false } = {}) {
  if (v === undefined || v === null) return '';
  switch (field.type) {
    case 'file': return Array.isArray(v) ? v.map((x) => x.name).join(', ') : '';
    case 'signature': return v && v.path ? '서명 완료' : '';
    case 'agree': return v === true ? '동의' : '';
    case 'checkbox': return Array.isArray(v) ? v.join(', ') : String(v);
    default: {
      const s = String(v);
      return maskSensitive && field.sensitive ? mask(s) : s;
    }
  }
}

export function formPeriodState(form) {
  const now = new Date();
  if (form.status === 'draft') return { open: false, label: '비공개(작성중)' };
  if (form.status === 'closed') return { open: false, label: '접수 마감' };
  if (form.open_at && now < new Date(form.open_at)) return { open: false, label: '접수 예정' };
  if (form.close_at && now > new Date(form.close_at)) return { open: false, label: '접수 마감' };
  return { open: true, label: '접수 중' };
}

// 2026. 12. 1.(화) 09:00  (시작과 같은 해면 마감 쪽 연도 생략)
function fmtDateWk(iso, base) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const wk = '일월화수목금토'[d.getDay()];
  const p = (n) => String(n).padStart(2, '0');
  const time = d.getHours() || d.getMinutes() ? ` ${p(d.getHours())}:${p(d.getMinutes())}` : '';
  const b = base ? new Date(base) : null;
  const head = b && b.getFullYear() === d.getFullYear() ? `${d.getMonth() + 1}. ${d.getDate()}.` : `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  return `${head}(${wk})${time}`;
}

// 신청기간 표시: 관리자가 직접 쓴 문구 우선, 없으면 접수 시작·마감 일시
export function periodText(form) {
  if (form.period_note && String(form.period_note).trim()) return String(form.period_note).trim();
  if (!form.open_at && !form.close_at) return '';
  if (!form.open_at) return `${fmtDateWk(form.close_at)}까지`;
  if (!form.close_at) return `${fmtDateWk(form.open_at)}부터`;
  return `${fmtDateWk(form.open_at)} ~ ${fmtDateWk(form.close_at, form.open_at)}`;
}

// 메인 카드·공고에 쓰는 일정·장소 (관리자 입력 우선, 없으면 공고 값)
export function activityText(form) { return String(form.activity_period || (form.notice && form.notice.activity_period) || '').trim(); }
export function locationText(form) { return String(form.location || (form.notice && form.notice.location) || '').trim(); }

let toastTimer;
export function toast(msg, type = 'info') {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.className = 'toast show ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast ' + type; }, 3200);
}

export function modeBanner(mode, page = 'apply') {
  if (mode !== 'demo') return '';
  const link = page === 'admin'
    ? '<a href="index.html">메인 화면 열기</a>'
    : '<a href="admin.html">관리자 화면 열기</a> (비밀번호 demo)';
  return `<div class="demo-banner">미리보기(데모) — 데이터는 이 브라우저에만 저장되고 AI 점수는 모의 점수입니다. · ${link} · <button type="button" id="demo-reset" class="linkbtn">데모 데이터 초기화</button></div>`;
}

// 페이지 내 확인/입력 대화상자 (브라우저 confirm/prompt 대체)
// ask('메시지') -> true/false, ask('메시지', { input: '기본값' }) -> 문자열 또는 null
export function ask(message, { input = null, okText = '확인', danger = false, choices = null } = {}) {
  return new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'dlg-bg';
    bg.innerHTML = `<div class="dlg" role="dialog" aria-modal="true">
      <div class="dlg-msg">${esc(message)}</div>
      ${choices ? `<div class="dlg-choices">${choices.map((c, i) => `<label><input type="radio" name="dlg-choice" value="${esc(c.value)}" ${i === 0 ? 'checked' : ''}> ${esc(c.label)}</label>`).join('')}</div>` : ''}
      ${input !== null ? `<input type="text" class="dlg-input" value="${esc(input)}">` : ''}
      <div class="actions end" style="margin-top:16px">
        <button type="button" class="btn ghost" data-v="0">취소</button>
        <button type="button" class="btn ${danger ? 'danger' : ''}" data-v="1">${esc(okText)}</button>
      </div></div>`;
    document.body.appendChild(bg);
    const inp = bg.querySelector('.dlg-input');
    const done = (ok) => {
      bg.remove(); document.removeEventListener('keydown', onKey, true);
      if (!ok) { resolve(input !== null || choices ? null : false); return; }
      const choice = choices ? (bg.querySelector('input[name=dlg-choice]:checked') || {}).value : undefined;
      if (choices && input !== null) resolve({ choice, value: inp.value });
      else if (choices) resolve(choice);
      else resolve(input !== null ? inp.value : true);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
      if (e.key === 'Enter' && (inp || document.activeElement.tagName !== 'BUTTON')) { e.preventDefault(); done(true); }
    };
    document.addEventListener('keydown', onKey, true);
    bg.addEventListener('click', (e) => {
      if (e.target === bg) done(false);
      const v = e.target.getAttribute && e.target.getAttribute('data-v');
      if (v !== null && v !== undefined) done(v === '1');
    });
    (inp || bg.querySelector('[data-v="1"]')).focus();
    if (inp) inp.select();
  });
}
