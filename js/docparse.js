// 계획안 문서에서 본문·표 추출 (브라우저에서 처리, 서버 전송 없음)
// 지원: HWP(5.0), HWPX, DOCX, PDF(텍스트), TXT
// 결과: { blocks: [{type:'p', text} | {type:'table', rows, cols, cells:[{r,c,rs,cs,text}]}], text }

async function inflateRaw(u8) {
  // 브라우저는 압축 데이터 뒤에 남는 바이트가 있으면 오류를 내므로, 읽은 데이터까지는 살린다
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(u8).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); total += value.length;
    }
  } catch (e) {
    if (!total) throw new Error('문서 압축을 풀 수 없습니다.');
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// ---------------------------------------------------------------------
// HWP 5.0 (OLE Compound File)
// ---------------------------------------------------------------------
function readCfb(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const sig = [0xd0, 0xcf, 0x11, 0xe0];
  if (!sig.every((b, i) => u8[i] === b)) throw new Error('HWP 5.0 형식이 아닙니다.');
  const ssz = 1 << dv.getUint16(30, true);
  const mssz = 1 << dv.getUint16(32, true);
  const nFat = dv.getUint32(44, true);
  const dirStart = dv.getUint32(48, true);
  const miniCutoff = dv.getUint32(56, true);
  const miniFatStart = dv.getUint32(60, true);
  const nMiniFat = dv.getUint32(64, true);
  let difatStart = dv.getUint32(68, true);
  let nDifat = dv.getUint32(72, true);
  const u32 = (off) => dv.getUint32(off, true);
  const difat = [];
  for (let i = 0; i < 109; i++) difat.push(u32(76 + i * 4));
  while (difatStart < 0xfffffffa && nDifat-- > 0) {
    const off = (difatStart + 1) * ssz;
    for (let i = 0; i < ssz / 4 - 1; i++) difat.push(u32(off + i * 4));
    difatStart = u32(off + ssz - 4);
  }
  const fat = [];
  for (const sec of difat.slice(0, nFat)) {
    const off = (sec + 1) * ssz;
    for (let i = 0; i < ssz / 4; i++) fat.push(u32(off + i * 4));
  }
  const chain = (start, table) => {
    const out = [];
    while (start < 0xfffffffa && out.length < 1e6) { out.push(start); start = table[start]; }
    return out;
  };
  const readBig = (start, size) => {
    const secs = chain(start, fat);
    const out = new Uint8Array(secs.length * ssz);
    secs.forEach((s, i) => out.set(u8.subarray((s + 1) * ssz, (s + 2) * ssz), i * ssz));
    return size === undefined ? out : out.subarray(0, size);
  };
  const dir = readBig(dirStart);
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let i = 0; i < dir.length / 128; i++) {
    const o = i * 128;
    const nl = ddv.getUint16(o + 64, true);
    let name = '';
    for (let j = 0; j < Math.max(nl - 2, 0); j += 2) name += String.fromCharCode(ddv.getUint16(o + j, true));
    entries.push({
      name, type: dir[o + 66], left: ddv.getUint32(o + 68, true), right: ddv.getUint32(o + 72, true),
      child: ddv.getUint32(o + 76, true), start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true),
    });
  }
  const root = entries[0];
  const miniFat = [];
  if (nMiniFat) for (const s of chain(miniFatStart, fat)) { const off = (s + 1) * ssz; for (let i = 0; i < ssz / 4; i++) miniFat.push(u32(off + i * 4)); }
  const ministream = readBig(root.start, root.size);
  const readStream = (e) => {
    if (e.size < miniCutoff) {
      const secs = chain(e.start, miniFat);
      const out = new Uint8Array(secs.length * mssz);
      secs.forEach((s, i) => out.set(ministream.subarray(s * mssz, (s + 1) * mssz), i * mssz));
      return out.subarray(0, e.size);
    }
    return readBig(e.start, e.size);
  };
  const streams = {};
  const walk = (idx, prefix) => {
    if (idx >= entries.length || idx === 0xffffffff) return;
    const e = entries[idx];
    walk(e.left, prefix); walk(e.right, prefix);
    if (e.type === 2) streams[prefix + e.name] = e;
    else if (e.type === 1) walk(e.child, prefix + e.name + '/');
  };
  walk(root.child, '');
  return { names: Object.keys(streams), get: (n) => readStream(streams[n]) };
}

const EXT_CTRL = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
function hwpParaText(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let out = '';
  const n = Math.floor(u8.length / 2);
  for (let i = 0; i < n;) {
    const c = dv.getUint16(i * 2, true);
    if (c < 32) {
      if (c === 9) { out += ' '; i += 8; continue; }   // 탭(확장 제어문자)
      if (EXT_CTRL.has(c)) { i += 8; continue; }
      if (c === 10) out += '\n';
      if (c === 30) out += '-';
      if (c === 31) out += ' ';
      i += 1; continue;
    }
    out += String.fromCharCode(c); i += 1;
  }
  return out.replace(/[  ]+$/g, '');
}

async function parseHwp(u8) {
  const cfb = readCfb(u8);
  const header = cfb.get('FileHeader');
  if (new TextDecoder().decode(header.subarray(0, 17)) !== 'HWP Document File') throw new Error('HWP 문서가 아닙니다.');
  const flags = new DataView(header.buffer, header.byteOffset).getUint32(36, true);
  if (flags & 2) throw new Error('암호가 걸린 HWP 문서는 읽을 수 없습니다.');
  const compressed = flags & 1;
  const sections = cfb.names.filter((n) => /^BodyText\/Section\d+$/.test(n))
    .sort((a, b) => Number(a.match(/\d+$/)[0]) - Number(b.match(/\d+$/)[0]));
  if (!sections.length) throw new Error('본문을 찾을 수 없습니다(배포용 문서일 수 있습니다).');
  const blocks = [];
  for (const name of sections) {
    let buf = cfb.get(name);
    if (compressed) buf = await inflateRaw(buf);
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const stack = []; // { level, table, cell }
    let i = 0;
    while (i + 4 <= buf.length) {
      const h = dv.getUint32(i, true); i += 4;
      const tag = h & 0x3ff, lvl = (h >>> 10) & 0x3ff;
      let size = h >>> 20;
      if (size === 0xfff) { size = dv.getUint32(i, true); i += 4; }
      const body = buf.subarray(i, i + size); i += size;
      if (tag === 77 && body.length >= 8) { // TABLE
        const bdv = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const table = { type: 'table', rows: bdv.getUint16(4, true), cols: bdv.getUint16(6, true), cells: [] };
        while (stack.length && lvl <= stack[stack.length - 1].level) stack.pop();
        if (stack.length && stack[stack.length - 1].cell) {
          // 표 안의 표: 바깥 칸의 텍스트로 합침
          stack.push({ level: lvl, table, nestedIn: stack[stack.length - 1].cell, cell: null });
        } else {
          blocks.push(table);
          stack.push({ level: lvl, table, cell: null });
        }
      } else if (tag === 72 && stack.length && lvl === stack[stack.length - 1].level && body.length >= 16) { // 셀
        const bdv = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const top = stack[stack.length - 1];
        const cell = { c: bdv.getUint16(8, true), r: bdv.getUint16(10, true), cs: bdv.getUint16(12, true) || 1, rs: bdv.getUint16(14, true) || 1, text: '' };
        top.table.cells.push(cell);
        top.cell = cell;
      } else if (tag === 67) { // 문단 텍스트
        const t = hwpParaText(body);
        while (stack.length && lvl <= stack[stack.length - 1].level) stack.pop();
        const top = stack[stack.length - 1];
        if (top && top.cell) {
          let target = top.cell;
          if (top.nestedIn) target = top.nestedIn;
          if (t.trim()) target.text += (target.text ? '\n' : '') + t.trim();
          if (top.nestedIn && t.trim()) { /* 중첩 표 텍스트도 바깥 칸에 기록 */ }
        } else if (t.trim()) {
          blocks.push({ type: 'p', text: t });
        }
      }
    }
  }
  return blocks;
}

// ---------------------------------------------------------------------
// ZIP (HWPX, DOCX)
// ---------------------------------------------------------------------
async function readZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('압축 문서 구조를 읽을 수 없습니다.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const loff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
    files[name] = { method, csize, loff };
    p += 46 + nlen + elen + clen;
  }
  return {
    names: Object.keys(files),
    async text(name) {
      const f = files[name];
      if (!f) return null;
      const lnl = dv.getUint16(f.loff + 26, true), lel = dv.getUint16(f.loff + 28, true);
      const start = f.loff + 30 + lnl + lel;
      const data = u8.subarray(start, start + f.csize);
      const raw = f.method === 8 ? await inflateRaw(data) : data;
      return new TextDecoder().decode(raw);
    },
  };
}

const kids = (el, name) => Array.from(el.children).filter((c) => c.localName === name);

async function parseHwpx(u8) {
  const zip = await readZip(u8);
  const secs = zip.names.filter((n) => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)[1]) - Number(b.match(/(\d+)\.xml$/i)[1]));
  if (!secs.length) throw new Error('HWPX 본문을 찾을 수 없습니다.');
  const blocks = [];
  const paraWalk = (p) => {
    const texts = [], tables = [];
    const rec = (el) => {
      for (const c of el.children) {
        if (c.localName === 'tbl') tables.push(parseTbl(c));
        else if (c.localName === 't') texts.push(c.textContent);
        else if (c.localName === 'tab') texts.push(' ');
        else if (c.localName === 'lineBreak') texts.push('\n');
        else rec(c);
      }
    };
    rec(p);
    return { text: texts.join(''), tables };
  };
  const parseTbl = (tbl) => {
    const table = { type: 'table', rows: Number(tbl.getAttribute('rowCnt')) || 0, cols: Number(tbl.getAttribute('colCnt')) || 0, cells: [] };
    for (const tr of kids(tbl, 'tr')) for (const tc of kids(tr, 'tc')) {
      const addr = kids(tc, 'cellAddr')[0], span = kids(tc, 'cellSpan')[0];
      const lines = [];
      const collect = (el) => {
        for (const c of el.children) {
          if (c.localName === 'p') {
            const r = paraWalk(c);
            if (r.text.trim()) lines.push(r.text.trim());
            r.tables.forEach((t) => t.cells.forEach((x) => x.text && lines.push(x.text)));
          } else collect(c);
        }
      };
      collect(tc);
      table.cells.push({
        c: Number(addr && addr.getAttribute('colAddr')) || 0, r: Number(addr && addr.getAttribute('rowAddr')) || 0,
        cs: Number(span && span.getAttribute('colSpan')) || 1, rs: Number(span && span.getAttribute('rowSpan')) || 1,
        text: lines.join('\n'),
      });
    }
    return table;
  };
  for (const name of secs) {
    const doc = new DOMParser().parseFromString(await zip.text(name), 'application/xml');
    const walk = (el) => {
      for (const c of el.children) {
        if (c.localName === 'p') {
          const r = paraWalk(c);
          if (r.text.trim()) blocks.push({ type: 'p', text: r.text });
          r.tables.forEach((t) => blocks.push(t));
        } else if (c.localName === 'tbl') blocks.push(parseTbl(c));
        else walk(c);
      }
    };
    walk(doc.documentElement);
  }
  return blocks;
}

async function parseDocx(u8) {
  const zip = await readZip(u8);
  const xml = await zip.text('word/document.xml');
  if (!xml) throw new Error('DOCX 본문을 찾을 수 없습니다.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const attr = (el, n) => el && (el.getAttributeNS(W, n) || el.getAttribute('w:' + n));
  const pText = (p) => {
    let s = '';
    const rec = (el) => {
      for (const c of el.children) {
        if (c.localName === 't') s += c.textContent;
        else if (c.localName === 'tab') s += ' ';
        else if (c.localName === 'br') s += '\n';
        else if (c.localName !== 'tbl') rec(c);
      }
    };
    rec(p);
    return s;
  };
  const parseTbl = (tbl) => {
    const table = { type: 'table', rows: 0, cols: 0, cells: [] };
    kids(tbl, 'tr').forEach((tr, r) => {
      let c = 0;
      for (const tc of kids(tr, 'tc')) {
        const pr = kids(tc, 'tcPr')[0];
        const span = Number(attr(pr && kids(pr, 'gridSpan')[0], 'val')) || 1;
        const vm = pr && kids(pr, 'vMerge')[0];
        const text = kids(tc, 'p').map(pText).map((x) => x.trim()).filter(Boolean).join('\n');
        if (vm && attr(vm, 'val') !== 'restart') {
          const origin = table.cells.filter((x) => x.c === c && x.r < r).sort((a, b) => b.r - a.r)[0];
          if (origin) origin.rs = r - origin.r + 1;
        } else {
          table.cells.push({ r, c, rs: 1, cs: span, text });
        }
        c += span;
      }
      table.rows = r + 1; table.cols = Math.max(table.cols, c);
    });
    return table;
  };
  const blocks = [];
  const body = kids(doc.documentElement, 'body')[0] || doc.documentElement;
  for (const el of body.children) {
    if (el.localName === 'p') { const t = pText(el); if (t.trim()) blocks.push({ type: 'p', text: t }); }
    if (el.localName === 'tbl') blocks.push(parseTbl(el));
  }
  return blocks;
}

async function parsePdf(u8) {
  const pdfjs = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const pdf = await pdfjs.getDocument({ data: u8 }).promise;
  const blocks = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const tc = await page.getTextContent();
    let line = '', lastY = null;
    for (const it of tc.items) {
      const y = it.transform ? Math.round(it.transform[5]) : lastY;
      if (lastY !== null && Math.abs(y - lastY) > 3) { if (line.trim()) blocks.push({ type: 'p', text: line }); line = ''; }
      line += it.str + (it.hasEOL ? '' : '');
      lastY = y;
    }
    if (line.trim()) blocks.push({ type: 'p', text: line });
  }
  return blocks;
}

// 표를 칸 배열(병합 칸은 빈칸)로 변환
export function tableGrid(t) {
  const rows = t.rows || (Math.max(0, ...t.cells.map((c) => c.r + c.rs)));
  const cols = t.cols || (Math.max(0, ...t.cells.map((c) => c.c + c.cs)));
  const g = Array.from({ length: rows }, () => Array(cols).fill(''));
  for (const c of t.cells) if (g[c.r]) g[c.r][c.c] = c.text;
  return g;
}

export function blocksToText(blocks) {
  return blocks.map((b) => b.type === 'p' ? b.text
    : '[표]\n' + tableGrid(b).map((row) => '| ' + row.map((x) => x.replace(/\n/g, ' / ')).join(' | ') + ' |').join('\n') + '\n[/표]').join('\n');
}

export async function parseDocument(file) {
  const u8 = new Uint8Array(await file.arrayBuffer());
  const name = (file.name || '').toLowerCase();
  let blocks;
  if (name.endsWith('.hwp')) blocks = await parseHwp(u8);
  else if (name.endsWith('.hwpx')) blocks = await parseHwpx(u8);
  else if (name.endsWith('.docx')) blocks = await parseDocx(u8);
  else if (name.endsWith('.pdf')) blocks = await parsePdf(u8);
  else if (name.endsWith('.txt')) blocks = new TextDecoder().decode(u8).split(/\r?\n/).filter((l) => l.trim()).map((text) => ({ type: 'p', text }));
  else throw new Error('HWP, HWPX, DOCX, PDF, TXT 파일만 읽을 수 있습니다.');
  return { blocks, text: blocksToText(blocks) };
}
