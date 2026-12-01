// 계획안 → 모집 공고 변환(규칙 기반) 및 공고 화면 렌더링
import { esc, nl2br, fmtDateTime } from './common.js';

const LABELS = [
  { key: 'period', name: '활동 기간', re: /^(기간|일시|일정|행사기간|행사일시|운영기간|교육기간|활동기간|캠프기간|연수기간)$/ },
  { key: 'location', name: '장소', re: /^(장소|교육장소|행사장소|운영장소|연수장소|활동장소)$/ },
  { key: 'organizer', name: '주관', re: /^(주관|주최|주관기관|주최기관|주최주관|주관주최|운영기관)$/ },
  { key: 'target', name: '참여 대상', re: /^(참여대상|참가대상|모집대상|대상|교육대상|지원대상|신청대상|참여인원|모집인원)$/ },
  { key: 'deadline', name: '주관기관 모집기간', re: /^(모집기간|신청기간|접수기간|신청마감|모집마감|접수마감|신청일정)$/ },
  { key: 'cost', name: '비용·숙박', re: /^(숙박|숙박관련|비용|참가비|참여비|소요비용|경비|지원내용|지원사항|교통|식사)$/ },
  { key: 'prep', name: '준비물', re: /^(준비물|참여학생준비물|참가자준비물|지참물|개인준비물)$/ },
  { key: 'gather', name: '집결 장소', re: /^(집결장소|집결지|집결)$/ },
  { key: 'contact', name: '문의', re: /^(문의|문의처|담당자|연락처|담당)$/ },
  { key: 'drop', name: '', re: /^(제출서류|제출처|제출방법|신청방법|제출기한|제출|접수방법)$/ }, // 주관기관 제출 절차는 학생 공고에서 제외
];
const ORDER = ['period', 'location', 'organizer', 'target', 'cost', 'prep', 'gather', 'contact'];

const norm = (s) => String(s || '').replace(/[\s·ㆍ ()]/g, '');
const findLabel = (raw) => LABELS.find((l) => l.re.test(norm(raw)));
const SECTION_RE = /^\s*(\d{1,2})\s*[.)]\s*(.+)$/;
const ITEM_RE = /^\s*(?:[가-하]\s*[.)]|\(\s*[가-하1-9]\s*\)|[①-⑩])\s*(.*)$/;

export function parseDeadline(text) {
  const s = String(text || '');
  const m = s.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/g);
  if (!m) return null;
  const last = m[m.length - 1].match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  const after = s.slice(s.lastIndexOf(m[m.length - 1]));
  const t = after.match(/(\d{1,2})\s*:\s*(\d{2})/);
  const p = (n) => String(n).padStart(2, '0');
  const iso = `${last[1]}-${p(last[2])}-${p(last[3])}T${t ? p(t[1]) + ':' + t[2] : '23:59'}:00+09:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function scheduleTable(blocks) {
  const cands = blocks.filter((b) => b.type === 'table' && b.cells.length >= 6 && (b.rows || 0) >= 3)
    .filter((t) => t.cells.filter((c) => c.r === 0).some((c) => /시\s*간|일\s*자|일\s*정|일\s*시|내\s*용|프로그램/.test(c.text)));
  if (!cands.length) return null;
  const t = cands.sort((a, b) => b.cells.length - a.cells.length)[0];
  return { rows: t.rows, cols: t.cols, cells: t.cells.map((c) => ({ r: c.r, c: c.c, rs: c.rs, cs: c.cs, text: c.text })) };
}

function titleFrom(blocks, fileName) {
  const firstTexts = [];
  for (const b of blocks.slice(0, 4)) {
    if (b.type === 'table') b.cells.forEach((c) => c.text && firstTexts.push(c.text));
    else firstTexts.push(b.text);
  }
  let t = firstTexts.find((x) => /계획|운영|모집|공고|안내/.test(x)) || firstTexts.find((x) => x.trim()) || fileName || '';
  t = t.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  t = t.replace(/\s*(세부\s*)?(운영\s*)?(계획\s*\(?안\)?|계획서|계획|\(안\))\s*$/, '').trim();
  t = t.replace(/\s*(참가|참여|운영|개최|추진|실시)\s*$/, '').trim();
  if (!t) t = '프로그램';
  return /모집|공고/.test(t) ? t : `${t} 참여 학생 모집`;
}

// 규칙 기반 추출
export function extractNotice(blocks, fileName = '') {
  const lines = [];
  blocks.forEach((b) => { if (b.type === 'p') b.text.split('\n').forEach((l) => lines.push(l)); });

  const found = {};
  const extra = [];       // 사전에 없는 '항목 : 값'
  const purpose = [];
  const notes = [];
  let section = '';
  let cur = null;         // 현재 항목 { key, name, value }

  const close = () => {
    if (!cur) return;
    const v = cur.value.trim();
    if (cur.key === 'drop') { /* 제외 */ } else if (cur.key) { if (!found[cur.key]) found[cur.key] = v; else found[cur.key] += '\n' + v; } else if (v) extra.push({ label: cur.name, value: v });
    cur = null;
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    if (/^\s*※/.test(line)) { close(); notes.push(line.trim()); continue; }
    const sec = line.match(SECTION_RE);
    if (sec && !/[:：]/.test(sec[2]) && sec[2].length <= 30) { close(); section = sec[2].trim(); continue; }
    const body = (line.match(ITEM_RE) || [null, null])[1];
    const isItem = body !== null && body !== undefined;
    const text = isItem ? body : line.trim();
    const kv = text.match(/^([^:：]{1,20}?)\s*[:：]\s*(.*)$/);
    const lab = kv ? findLabel(kv[1]) : null;
    if (/목적|배경|취지/.test(section) && !kv) { close(); purpose.push(text.replace(/^[-·•]\s*/, '')); continue; }
    if (kv && (lab || isItem)) {
      close();
      cur = lab ? { key: lab.key, name: lab.name, value: kv[2] } : { key: null, name: kv[1].replace(/\s+/g, ' ').trim(), value: kv[2] };
      continue;
    }
    if (isItem && !kv) {
      close();
      const l2 = findLabel(text);
      cur = l2 ? { key: l2.key, name: l2.name, value: '' } : { key: null, name: text.trim(), value: '' };
      continue;
    }
    if (cur) { cur.value += (cur.value ? '\n' : '') + text.trim(); continue; }
    if (/비고|기타|참고|유의/.test(section)) notes.push(text.trim());
  }
  close();

  const overview = ORDER.filter((k) => found[k]).map((k) => ({ label: LABELS.find((l) => l.key === k).name, value: found[k] }));
  extra.filter((x) => !/모집인원|선발인원/.test(norm(x.label))).forEach((x) => overview.push(x));
  return {
    title: titleFrom(blocks, fileName),
    summary: purpose.join(' ').replace(/\s{2,}/g, ' ').trim(),
    overview,
    schedule: scheduleTable(blocks),
    notes: notes.join('\n'),
    deadline: parseDeadline(found.deadline),
    deadline_text: found.deadline || '',
    activity_period: (found.period || '').split('\n')[0],
    location: (found.location || '').split('\n')[0],
  };
}

// AI 결과와 규칙 결과 합치기 (AI 값 우선, 표는 원문 표 우선)
export function mergeNotice(rule, ai) {
  if (!ai) return rule;
  const pick = (a, b) => (a !== undefined && a !== null && String(a).trim() !== '' ? a : b);
  let schedule = rule.schedule;
  if (!schedule && ai.schedule && Array.isArray(ai.schedule.rows) && ai.schedule.rows.length) {
    const cols = ai.schedule.columns || [];
    const rows = [cols, ...ai.schedule.rows];
    const n = Math.max(...rows.map((r) => r.length));
    schedule = { rows: rows.length, cols: n, cells: rows.flatMap((r, ri) => r.map((t, ci) => ({ r: ri, c: ci, rs: 1, cs: 1, text: String(t ?? '') }))) };
  }
  return {
    title: pick(ai.title, rule.title),
    summary: pick(ai.summary, rule.summary),
    overview: Array.isArray(ai.overview) && ai.overview.length ? ai.overview.filter((x) => x && x.label).map((x) => ({ label: String(x.label), value: String(x.value ?? '') })) : rule.overview,
    schedule,
    notes: pick(Array.isArray(ai.notes) ? ai.notes.join('\n') : ai.notes, rule.notes),
    deadline: pick(ai.deadline && !Number.isNaN(new Date(ai.deadline).getTime()) ? new Date(ai.deadline).toISOString() : null, rule.deadline),
    deadline_text: pick(ai.deadline_text, rule.deadline_text),
    activity_period: pick(ai.activity_period, rule.activity_period),
    location: pick(ai.location, rule.location),
  };
}

export function scheduleHtml(t) {
  if (!t || !t.cells || !t.cells.length) return '';
  const byRow = {};
  t.cells.forEach((c) => { (byRow[c.r] = byRow[c.r] || []).push(c); });
  const rows = Object.keys(byRow).map(Number).sort((a, b) => a - b);
  return `<div class="scroll"><table class="n-sched">${rows.map((r) => `<tr>${byRow[r].sort((a, b) => a.c - b.c).map((c) => {
    const tag = r === rows[0] ? 'th' : 'td';
    return `<${tag}${c.rs > 1 ? ` rowspan="${c.rs}"` : ''}${c.cs > 1 ? ` colspan="${c.cs}"` : ''}>${nl2br(c.text)}</${tag}>`;
  }).join('')}</tr>`).join('')}</table></div>`;
}

export function deadlineLabel(form) {
  if (!form.close_at) return '';
  const days = Math.ceil((new Date(form.close_at) - new Date()) / 86400000);
  if (days < 0) return '';
  return days === 0 ? 'D-DAY' : `D-${days}`;
}

// 공고 본문 HTML (신청 페이지·관리자 미리보기 공용)
export function noticeHtml(form, notice, fileUrl) {
  if (!notice) return '';
  const rows = [];
  if (Number(form.select_count) > 0) rows.push(['모집 인원', `${Number(form.select_count)}명`]);
  if (form.open_at || form.close_at) rows.push(['접수 기간', `${form.open_at ? fmtDateTime(form.open_at) : '공고일'} ~ ${form.close_at ? fmtDateTime(form.close_at) : ''}`]);
  (notice.overview || []).forEach((o) => o.label && rows.push([o.label, o.value]));
  rows.push(['신청 방법', '본 페이지 하단의 신청서를 작성해 온라인으로 제출']);
  return `<div class="notice">
    ${notice.summary ? `<p class="n-summary">${nl2br(notice.summary)}</p>` : ''}
    <table class="n-info">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${nl2br(v)}</td></tr>`).join('')}</table>
    ${notice.schedule ? `<h3>세부 일정</h3>${scheduleHtml(notice.schedule)}` : ''}
    ${notice.notes ? `<h3>기타 안내</h3><p class="n-notes">${nl2br(notice.notes)}</p>` : ''}
    ${notice.plan_file && fileUrl ? `<p class="small"><a href="${esc(fileUrl)}" download="${esc(notice.plan_file.name)}" target="_blank" rel="noopener">📄 계획안 원문 내려받기 (${esc(notice.plan_file.name)})</a></p>` : ''}
  </div>`;
}
