import { api, MODE, resetDemo, photoUrl } from './api.js';
import { ORG_NAME } from './config.js';
import { CATEGORY_LABELS } from './defaults.js';
import { esc, qs, qsa, formPeriodState, periodText, activityText, locationText, modeBanner, ask } from './common.js';
import { deadlineLabel } from './notice.js';

qs('#org').textContent = ORG_NAME;
qs('#foot-org').textContent = ORG_NAME;
qs('#banner').innerHTML = modeBanner(MODE, 'home');
qs('#demo-reset')?.addEventListener('click', async () => {
  if (await ask('데모 데이터(제출 내역·양식·메인 화면 수정)를 모두 지우고 처음 상태로 되돌릴까요?', { okText: '초기화' })) { resetDemo(); location.reload(); }
});

let forms = [];
let tab = location.hash === '#contest' ? 'contest' : 'program';

init();

async function init() {
  const [site, list] = await Promise.all([
    api.getSite().catch(() => null),
    api.listPublicForms().catch((e) => { qs('#list').innerHTML = `<p class="center" style="color:var(--danger)">${esc(e.message)}</p>`; return []; }),
  ]);
  forms = list;
  if (site) renderSite(site);
  renderTabs();
  qsa('[data-go]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    tab = a.dataset.go;
    try { history.replaceState(null, '', '#' + tab); } catch (_) { /* 미리보기 환경 */ }
    renderTabs();
    qs('#apply-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  qsa('.tabs.big button').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    try { history.replaceState(null, '', '#' + tab); } catch (_) { /* ignore */ }
    renderTabs();
  }));
}

// ---------------------------------------------------------------------
// 활동 사진 슬라이드 + 갤러리
// ---------------------------------------------------------------------
function renderSite(site) {
  qs('#hero-title').textContent = site.hero_title || '';
  qs('#hero-desc').textContent = site.hero_text || '';
  qs('#contact').textContent = site.contact || '';
  const photos = (site.photos || []).filter((p) => p && p.path);
  const slides = qs('#slides');
  if (!photos.length) {
    qs('.hero').classList.add('no-photo');
    qs('#gallery').innerHTML = '<p class="muted">등록된 활동 사진이 없습니다.</p>';
    return;
  }
  slides.innerHTML = photos.map((p, i) => `<figure class="slide" data-i="${i}">
      <img src="${esc(photoUrl(p.path))}" alt="${esc(p.caption || '학생 활동 사진')}" ${i ? 'loading="lazy"' : ''}></figure>`).join('');
  qs('#dots').innerHTML = photos.map((_, i) => `<button aria-label="${i + 1}번 사진" data-dot="${i}"></button>`).join('');
  qs('#gallery').innerHTML = photos.map((p, i) => `<button class="g-item" data-show="${i}">
      <img src="${esc(photoUrl(p.path))}" alt="${esc(p.caption || '')}" loading="lazy">
      <span>${esc(p.caption || '')}</span></button>`).join('');

  let cur = 0;
  const go = (i, smooth = true) => {
    cur = (i + photos.length) % photos.length;
    slides.scrollTo({ left: slides.clientWidth * cur, behavior: smooth ? 'smooth' : 'auto' });
    mark();
  };
  const mark = () => {
    qs('#caption').textContent = photos[cur].caption || '';
    qsa('[data-dot]').forEach((d, i) => d.classList.toggle('on', i === cur));
  };
  slides.addEventListener('scroll', () => {
    const i = Math.round(slides.scrollLeft / Math.max(1, slides.clientWidth));
    if (i !== cur && i < photos.length) { cur = i; mark(); }
  }, { passive: true });
  qs('#prev').addEventListener('click', () => { go(cur - 1); restart(); });
  qs('#next').addEventListener('click', () => { go(cur + 1); restart(); });
  qsa('[data-dot]').forEach((d) => d.addEventListener('click', () => { go(Number(d.dataset.dot)); restart(); }));
  qsa('[data-show]').forEach((g) => g.addEventListener('click', () => {
    go(Number(g.dataset.show)); restart();
    qs('.hero').scrollIntoView({ behavior: 'smooth' });
  }));
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select')) return;
    if (e.key === 'ArrowLeft') { go(cur - 1); restart(); }
    if (e.key === 'ArrowRight') { go(cur + 1); restart(); }
  });
  window.addEventListener('resize', () => go(cur, false));

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timer = null;
  const restart = () => {
    clearInterval(timer);
    if (!reduce && photos.length > 1) timer = setInterval(() => go(cur + 1), 5000);
  };
  qs('.hero').addEventListener('mouseenter', () => clearInterval(timer));
  qs('.hero').addEventListener('mouseleave', restart);
  if (photos.length < 2) qsa('.slide-nav, #dots').forEach((e) => { e.hidden = true; });
  mark(); restart();
}

// ---------------------------------------------------------------------
// 신청 탭
// ---------------------------------------------------------------------
function renderTabs() {
  qsa('.tabs.big button').forEach((b) => {
    const n = forms.filter((f) => (f.category || 'program') === b.dataset.tab && formPeriodState(f).open).length;
    b.classList.toggle('active', b.dataset.tab === tab);
    b.setAttribute('aria-selected', b.dataset.tab === tab ? 'true' : 'false');
    b.innerHTML = `${esc(CATEGORY_LABELS[b.dataset.tab])}${n ? ` <span class="count">${n}</span>` : ''}`;
  });
  const list = forms.filter((f) => (f.category || 'program') === tab)
    .sort((a, b) => Number(formPeriodState(b).open) - Number(formPeriodState(a).open));
  const box = qs('#list');
  if (!list.length) {
    box.innerHTML = `<div class="empty">현재 진행 중인 ${esc(CATEGORY_LABELS[tab])}이 없습니다.<br><span class="small muted">모집 공고 후 이곳에서 신청할 수 있습니다.</span></div>`;
    return;
  }
  box.innerHTML = list.map((f, i) => {
    const st = formPeriodState(f);
    const n = f.notice || {};
    const desc = String(n.summary || f.description || '').split('\n')[0];
    const dd = st.open ? deadlineLabel(f) : '';
    const act = activityText(f), loc = locationText(f), per = periodText(f);
    const row = (icon, k, v, cls = '') => `<div class="pc-row ${cls}"><span class="pc-k"><span aria-hidden="true">${icon}</span> ${k}</span><span class="pc-v">${v ? esc(v) : '<span class="muted">추후 안내</span>'}</span></div>`;
    return `<article class="pcard accent-${i % 5} ${st.open ? '' : 'off'}">
      <div class="pc-top">
        <span class="pc-no">${String(i + 1).padStart(2, '0')}</span>
        <span class="pill ${st.open ? '' : st.label === '접수 예정' ? 'wait' : 'closed'}">${esc(st.label)}</span>
        ${dd ? `<span class="dday">${esc(dd)}</span>` : ''}
        ${Number(f.select_count) > 0 ? `<span class="pc-cap">모집 <b>${Number(f.select_count)}명</b></span>` : ''}
      </div>
      <h3>${esc(f.title)}</h3>
      <div class="pc-info">
        ${row('📅', '일정', act)}
        ${row('📍', '장소', loc)}
        ${row('📝', '신청기간', per, 'pc-period')}
      </div>
      ${desc ? `<p class="small clamp2">${esc(desc)}</p>` : ''}
      <div class="pcard-foot">${st.open
        ? `<a class="btn" href="apply.html?f=${encodeURIComponent(f.slug)}" data-slug="${esc(f.slug)}">${f.notice ? '공고 보기·신청' : '신청하기'}</a>`
        : `<span class="btn ghost" aria-disabled="true" style="opacity:.6;cursor:default">${esc(st.label)}</span>`}</div>
    </article>`;
  }).join('');
  qsa('[data-slug]', box).forEach((a) => a.addEventListener('click', () => {
    try { sessionStorage.setItem('eic-slug', a.dataset.slug); } catch (_) { /* ignore */ }
  }));
}
