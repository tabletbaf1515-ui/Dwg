// DWG / DXF okuma işçisi: dosyayı iç biçime çevirir
import { I, mul, tr, rot, sc, xf, FLIPX, TAU, polyFlat, splinePts, cleanMText, cleanText, arcPts, ellPts } from './core.js';

let engine = null, engineP = null;
const getEngine = () => (engineP ||= loadEngine().catch(e => { engineP = null; throw e; }));
let given = null, lastBin = null;
const wasmCopy = async () => lastBin ? lastBin.slice().buffer : null;
async function loadEngine() {
  if (given) return start(given);
  const url = new URL('./libredwg-web.wasm', import.meta.url);
  const res = await fetch(url);
  if (!res.ok) throw new Error('DWG motoru indirilemedi (' + res.status + ')');
  const total = +res.headers.get('content-length') || 7879352;
  const rd = res.body.getReader(); const parts = []; let got = 0, last = 0;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    parts.push(value); got += value.length;
    if (got - last > 300000) { last = got; postMessage({ type: 'progress', msg: `DWG motoru yükleniyor… ${(got / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB` }); }
  }
  const bin = new Uint8Array(got); let o = 0; for (const p of parts) { bin.set(p, o); o += p.length; }
  return start(bin);
}
async function start(bin) {
  lastBin = bin;
  const { default: createModule } = await import('./libredwg-web.js');
  const { LibreDwg } = await import('./libredwg.js');
  engine = LibreDwg.createByWasmInstance(await createModule({ wasmBinary: bin, print: () => {}, printErr: () => {} }));
  return engine;
}

const P = p => [p?.x || 0, p?.y || 0];
const skipped = {};
const skip = t => { skipped[t] = (skipped[t] || 0) + 1; return null; };
function com(e) {
  const o = { layer: e.layer || '0', ci: e.colorIndex == null || e.colorIndex < 0 || e.colorIndex > 256 ? 256 : e.colorIndex };
  if (e.color != null) o.rgb = e.color;
  return o;
}
const flipped = ext => ext && ext.z < -1e-9;
const ocs = (o, ext) => flipped(ext) ? xf(o, FLIPX) : o;

let BASES = {}, HANDLES = {};
function insertM(ip, sx, sy, r, base, ext) {
  let M = mul(tr(ip[0], ip[1]), mul(rot(r), mul(sc(sx || 1, sy || 1), tr(-base[0], -base[1]))));
  if (flipped(ext)) M = mul(FLIPX, M);
  return M;
}
function attText(a, src) {
  const t = src.text && typeof src.text === 'object' ? src.text : src;
  if ((src.flags || 0) & 1) return null;
  const al = (t.halign || 0) || (t.valign || 0);
  let p = P(al ? t.endPoint : t.startPoint), r = t.rotation || 0, ha = t.halign || 0;
  if (ha === 3 || ha === 5) { const a = P(t.startPoint), b = P(t.endPoint); p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; r = Math.atan2(b[1] - a[1], b[0] - a[0]); ha = 1; }
  const s = cleanText(t.text);
  if (!s) return null;
  return ocs({ t: 'text', ...com(a), p, h: t.textHeight || 1, rot: r, wf: t.xScale || 1, s, ha, va: (ha === 1 && !t.valign && (t.halign === 3 || t.halign === 5)) ? 0 : (t.valign || 0) }, t.extrusionDirection);
}

function conv(e) {
  const c = com(e);
  switch (e.type) {
    case 'LINE': return { t: 'line', ...c, a: P(e.startPoint), b: P(e.endPoint) };
    case 'LWPOLYLINE': return ocs({ t: 'poly', ...c, pts: (e.vertices || []).map(v => [v.x, v.y, v.bulge || 0]), closed: !!(e.flag & 512) }, e.extrusionDirection);
    case 'POLYLINE2D': case 'POLYLINE3D': case 'POLYLINE_PFACE': case 'POLYLINE_MESH': case 'POLYLINE': {
      const V = e.vertices || [];
      if ((e.flag & 64) || V.some(v => v.flag === 128)) {
        const pos = V.filter(v => (v.flag & 192) === 192).map(v => [v.x, v.y]);
        return V.filter(v => v.flag === 128).map(f => {
          const idx = [f.polyfaceIndex0, f.polyfaceIndex1, f.polyfaceIndex2, f.polyfaceIndex3].map(i => Math.abs(i || 0)).filter(i => i > 0 && i <= pos.length);
          return idx.length > 1 ? { t: 'poly', ...c, pts: idx.map(i => [...pos[i - 1], 0]), closed: true } : null;
        });
      }
      if (e.flag & 16) return skip('POLYMESH');
      const pts = V.filter(v => !(v.flag & 16)).map(v => [v.x, v.y, v.bulge || 0]);
      const o = { t: 'poly', ...c, pts, closed: !!(e.flag & 1) };
      return e.type === 'POLYLINE2D' ? ocs(o, e.extrusionDirection) : o;
    }
    case 'CIRCLE': return ocs({ t: 'circle', ...c, c: P(e.center), r: e.radius }, e.extrusionDirection);
    case 'ARC': return ocs({ t: 'arc', ...c, c: P(e.center), r: e.radius, a0: e.startAngle, a1: e.endAngle }, e.extrusionDirection);
    case 'ELLIPSE': {
      let a0 = e.startAngle || 0, a1 = e.endAngle == null ? TAU : e.endAngle;
      if (flipped(e.extrusionDirection)) [a0, a1] = [-a1, -a0];
      return { t: 'ellipse', ...c, c: P(e.center), mj: P(e.majorAxisEndPoint), ratio: e.axisRatio || 1, a0, a1 };
    }
    case 'SPLINE': {
      const pts = splinePts(e.degree || 3, e.knots, (e.controlPoints || []).map(P), e.weights, (e.fitPoints || []).map(P), e.flag & 1);
      return pts.length > 1 ? { t: 'poly', ...c, pts: pts.map(p => [p[0], p[1], 0]), closed: false, spline: true } : null;
    }
    case 'TEXT': return attText(e, e);
    case 'ATTRIB': return attText(e, e);
    case 'ATTDEF': return null;
    case 'MTEXT': {
      const d = e.direction; const r = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : (e.rotation || 0);
      const s = cleanText(cleanMText(e.text)); if (!s.trim()) return null;
      return { t: 'mtext', ...c, p: P(e.insertionPoint), h: e.textHeight || 1, rot: r, s, w: e.rectWidth || 0, ap: e.attachmentPoint || 1 };
    }
    case 'INSERT': {
      const base = BASES[e.name]; if (!base) return skip('INSERT?');
      const ip = P(e.insertionPoint), cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1), out = [];
      const att = (e.attribs || []).map(a => conv(a)).filter(Boolean);
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const dx = i * (e.columnSpacing || 0), dy = j * (e.rowSpacing || 0), r = e.rotation || 0;
        const q = [ip[0] + dx * Math.cos(r) - dy * Math.sin(r), ip[1] + dx * Math.sin(r) + dy * Math.cos(r)];
        out.push({ t: 'insert', ...c, name: e.name, M: insertM(q, e.xScale, e.yScale, r, base, e.extrusionDirection), att: i || j ? [] : att });
      }
      return out;
    }
    case 'DIMENSION': return e.name && BASES[e.name] ? { t: 'insert', ...c, name: e.name, M: I, att: [], dim: true } : skip('DIMENSION');
    case 'ACAD_TABLE': { const n = HANDLES[e.blockRecordHandle]; return n ? { t: 'insert', ...c, name: n, M: tr(e.startPoint?.x || 0, e.startPoint?.y || 0), att: [] } : skip('TABLE'); }
    case 'HATCH': {
      const loops = [];
      for (const bp of e.boundaryPaths || []) {
        let f = [];
        if (bp.vertices) f = polyFlat({ pts: bp.vertices.map(v => [v.x, v.y, bp.hasBulge ? v.bulge || 0 : 0]), closed: true });
        else for (const g of bp.edges || []) {
          if (g.type === 1) f.push(g.start.x, g.start.y, g.end.x, g.end.y);
          else if (g.type === 2) {
            if (g.isCCW === false) { const q = arcPts(P(g.center), g.radius, -g.endAngle, -g.startAngle); for (let i = q.length - 2; i >= 0; i -= 2) f.push(q[i], q[i + 1]); }
            else arcPts(P(g.center), g.radius, g.startAngle, g.endAngle, f);
          } else if (g.type === 3) {
            const el = { c: P(g.center), mj: P(g.end), ratio: g.lengthOfMinorAxis || 1, a0: g.startAngle, a1: g.endAngle };
            if (g.isCCW === false) { el.a0 = -g.endAngle; el.a1 = -g.startAngle; const q = ellPts(el); for (let i = q.length - 2; i >= 0; i -= 2) f.push(q[i], q[i + 1]); }
            else ellPts(el, f);
          } else if (g.type === 4) for (const p of splinePts(g.degree || 3, g.knots, (g.controlPoints || []).map(P), g.weights, (g.fitDatum || []).map(P))) f.push(p[0], p[1]);
        }
        const l = []; for (let i = 0; i + 1 < f.length; i += 2) l.push([f[i], f[i + 1]]);
        if (l.length > 2) loops.push(l);
      }
      if (!loops.length) return skip('HATCH');
      const solid = e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '');
      const pat = solid ? null : (e.definitionLines || []).map(d => ({ a: d.angle || 0, b: P(d.base), o: P(d.offset), d: d.dashLengths || [] }));
      return ocs({ t: 'hatch', ...c, loops, solid, pat, pname: e.patternName || '' }, e.extrusionDirection);
    }
    case 'SOLID': case 'TRACE': return ocs({ t: 'solid', ...c, pts: [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map(P) }, e.extrusionDirection);
    case '3DFACE': return { t: 'poly', ...c, pts: [e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean).map(p => [p.x, p.y, 0]), closed: true };
    case 'POINT': return { t: 'point', ...c, p: P(e.position) };
    case 'XLINE': case 'RAY': return { t: 'xline', ...c, p: P(e.firstPoint), d: P(e.unitDirection), ray: e.type === 'RAY' };
    case 'LEADER': return (e.vertices || []).length > 1 ? { t: 'poly', ...c, pts: e.vertices.map(v => [v.x, v.y, 0]), closed: false } : null;
    case 'MLINE': {
      const V = e.vertices || [], n = e.numberOfLines || (V[0]?.lines?.length || 0), out = [];
      for (let i = 0; i < n; i++) out.push({ t: 'poly', ...c, pts: V.map(v => { const k = v.lines?.[i]?.segmentParams?.[0] || 0; return [v.vertex.x + v.miterDirection.x * k, v.vertex.y + v.miterDirection.y * k, 0]; }), closed: !!(e.flags & 2) });
      return out;
    }
    case 'MULTILEADER': {
      const out = [];
      for (const s of e.leaderSections || []) for (const l of s.leaderLines || []) {
        const pts = (l.vertices || []).map(v => [v.x, v.y, 0]);
        if (s.lastLeaderLinePoint) pts.push([s.lastLeaderLinePoint.x, s.lastLeaderLinePoint.y, 0]);
        if (pts.length > 1) out.push({ t: 'poly', ...c, pts, closed: false });
      }
      const s = cleanText(cleanMText(e.textContent));
      if (s.trim() && e.textAnchor) { const d = e.textDirection; out.push({ t: 'mtext', ...c, p: P(e.textAnchor), h: e.textHeight || 1, rot: d && (d.x || d.y) ? Math.atan2(d.y, d.x) : 0, s, w: e.textWidth || 0, ap: e.textAttachmentPoint || 1 }); }
      return out;
    }
    case 'WIPEOUT': case 'VIEWPORT': case 'SEQEND': case 'VERTEX': return null;
    default: return skip(e.type);
  }
}
const flat = (arr, f) => { const out = []; for (const x of arr) { let r; try { r = f(x); } catch (err) { skip((x.type || '?') + ' (hata)'); continue; } if (Array.isArray(r)) { for (const y of r) if (y) out.push(y); } else if (r) out.push(r); } return out; };

function readDwg(buf) {
  const lib = engine;
  postMessage({ type: 'progress', msg: 'DWG çözümleniyor…' });
  const dwg = lib.dwg_read_data(buf, 0);
  if (!dwg) throw new Error('Dosya okunamadı. Bozuk ya da desteklenmeyen bir DWG sürümü olabilir.');
  postMessage({ type: 'progress', msg: 'Nesneler dönüştürülüyor…' });
  const db = lib.convert(dwg);
  try { lib.dwg_free(dwg); } catch { }
  const recs = db.tables.BLOCK_RECORD.entries;
  BASES = {}; HANDLES = {};
  for (const b of recs) { BASES[b.name] = P(b.basePoint); HANDLES[b.handle] = b.name; }
  const isSpace = n => /^\*(model|paper)_space/i.test(n);
  const ms = recs.find(b => /^\*model_space$/i.test(b.name));
  const blocks = {};
  for (const b of recs) if (!isSpace(b.name)) blocks[b.name] = { base: P(b.basePoint), ents: flat(b.entities || [], conv) };
  const ents = flat(ms ? ms.entities : db.entities.filter(e => !e.isInPaperSpace), conv);
  const layers = db.tables.LAYER.entries.map(l => ({ name: l.name, ci: l.colorIndex >= 1 && l.colorIndex <= 255 ? l.colorIndex : 256, rgb: l.colorIndex >= 1 && l.colorIndex <= 255 ? undefined : l.color, on: !l.off && !l.frozen }));
  return { ents, blocks, layers, clayer: db.header?.CLAYER || '0' };
}

// ---------------- DXF (kendi hızlı okuyucumuz)
function decodeDxf(buf) {
  const u8 = new Uint8Array(buf);
  if (u8.length > 22 && String.fromCharCode(...u8.slice(0, 18)) === 'AutoCAD Binary DXF') throw new Error('İkili (binary) DXF desteklenmiyor; ASCII DXF olarak kaydedin.');
  let txt; try { txt = new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { txt = new TextDecoder('windows-1254').decode(u8); }
  return txt.replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function readDxf(buf) {
  postMessage({ type: 'progress', msg: 'DXF çözümleniyor…' });
  const L = decodeDxf(buf).split(/\r?\n/);
  const G = []; for (let i = 0; i + 1 < L.length; i += 2) G.push([parseInt(L[i], 10), L[i + 1].trim()]);
  const ents = [], blocks = {}, layers = [], recs = [];
  let clayer = '0', i = 0, section = null;
  const take = () => { const r = [G[i]]; i++; while (i < G.length && G[i][0] !== 0) { r.push(G[i]); i++; } return r; };
  let curBlock = null;
  while (i < G.length) {
    const [c, v] = G[i];
    if (c !== 0) { i++; continue; }
    if (v === 'SECTION') { section = G[i + 1]?.[1]; i += 2; continue; }
    if (v === 'ENDSEC') { section = null; i++; continue; }
    if (v === 'EOF') break;
    const rec = take();
    if (section === 'HEADER') { for (let k = 0; k < rec.length; k++) if (rec[k][1] === '$CLAYER' && rec[k + 1]) clayer = rec[k + 1][1]; continue; }
    if (section === 'TABLES') {
      if (v === 'LAYER') { const g = k => rec.find(x => x[0] === k)?.[1]; const ci = parseInt(g(62) ?? '7'); const rgb = g(420); layers.push({ name: g(2) ?? '0', ci: rgb != null ? 256 : (Math.abs(ci) || 7), rgb: rgb != null ? +rgb : undefined, on: ci >= 0 && !((+g(70) || 0) & 1) }); }
      continue;
    }
    if (section === 'BLOCKS' && v === 'BLOCK') { const g = k => rec.find(x => x[0] === k)?.[1]; curBlock = { name: g(2) ?? '', base: [+g(10) || 0, +g(20) || 0], list: [] }; continue; }
    if (section === 'BLOCKS' && v === 'ENDBLK') { if (curBlock) recs.push(curBlock); curBlock = null; continue; }
    if (section !== 'ENTITIES' && section !== 'BLOCKS') continue;
    // alt kayıtlar (VERTEX / ATTRIB)
    const item = { type: v, g: rec, sub: [] };
    const needsSub = (v === 'POLYLINE') || (v === 'INSERT' && rec.some(x => x[0] === 66 && +x[1] === 1));
    if (needsSub) { while (i < G.length && G[i][1] !== 'SEQEND') { if (G[i][0] === 0) item.sub.push({ type: G[i][1], g: take() }); else i++; } if (i < G.length) take(); }
    (curBlock ? curBlock.list : ents).push(item);
  }
  BASES = {}; for (const b of recs) BASES[b.name] = b.base;
  for (const b of recs) if (!/^\*(model|paper)_space/i.test(b.name)) blocks[b.name] = { base: b.base, ents: flat(b.list, dxfConv) };
  postMessage({ type: 'progress', msg: 'Nesneler dönüştürülüyor…' });
  return { ents: flat(ents, dxfConv), blocks, layers, clayer };
}
const D2R = Math.PI / 180;
function dxfConv(it) {
  const g = it.g, f = k => { const x = g.find(q => q[0] === k); return x ? x[1] : undefined; };
  const n = (k, d = 0) => { const x = f(k); return x === undefined ? d : +x; };
  const all = k => g.filter(q => q[0] === k).map(q => q[1]);
  const c = { layer: f(8) ?? '0', ci: n(62, 256) };
  if (c.ci < 0 || c.ci > 256) c.ci = 256;
  if (f(420) !== undefined) c.rgb = n(420);
  const ext = { z: n(230, 1) };
  const pt = (a, b) => [n(a), n(b)];
  switch (it.type) {
    case 'LINE': return { t: 'line', ...c, a: pt(10, 20), b: pt(11, 21) };
    case 'LWPOLYLINE': {
      const pts = []; for (const [k, v] of g) { if (k === 10) pts.push([+v, 0, 0]); else if (k === 20 && pts.length) pts[pts.length - 1][1] = +v; else if (k === 42 && pts.length) pts[pts.length - 1][2] = +v; }
      return ocs({ t: 'poly', ...c, pts, closed: !!(n(70) & 1) }, ext);
    }
    case 'POLYLINE': {
      const fl = n(70), V = it.sub.filter(s => s.type === 'VERTEX').map(s => { const h = k => { const x = s.g.find(q => q[0] === k); return x ? +x[1] : 0; }; return { x: h(10), y: h(20), b: h(42), fl: h(70), idx: [h(71), h(72), h(73), h(74)] }; });
      if (fl & 64) { const pos = V.filter(v => (v.fl & 192) === 192); return V.filter(v => (v.fl & 192) === 128).map(v => { const id = v.idx.map(Math.abs).filter(k => k > 0 && k <= pos.length); return id.length > 1 ? { t: 'poly', ...c, pts: id.map(k => [pos[k - 1].x, pos[k - 1].y, 0]), closed: true } : null; }); }
      if (fl & 16) return skip('POLYMESH');
      const o = { t: 'poly', ...c, pts: V.filter(v => !(v.fl & 16)).map(v => [v.x, v.y, v.b]), closed: !!(fl & 1) };
      return fl & 8 ? o : ocs(o, ext);
    }
    case 'CIRCLE': return ocs({ t: 'circle', ...c, c: pt(10, 20), r: n(40) }, ext);
    case 'ARC': return ocs({ t: 'arc', ...c, c: pt(10, 20), r: n(40), a0: n(50) * D2R, a1: n(51) * D2R }, ext);
    case 'ELLIPSE': { let a0 = n(41), a1 = n(42, TAU); if (ext.z < 0) [a0, a1] = [-a1, -a0]; return { t: 'ellipse', ...c, c: pt(10, 20), mj: pt(11, 21), ratio: n(40, 1), a0, a1 }; }
    case 'TEXT': case 'ATTRIB': {
      if (it.type === 'ATTRIB' && (n(70) & 1)) return null;
      const s = cleanText(f(1)); if (!s) return null;
      let ha = n(72), va = it.type === 'ATTRIB' ? n(74) : n(73), p = (ha || va) && f(11) !== undefined ? pt(11, 21) : pt(10, 20), r = n(50) * D2R;
      if (ha === 3 || ha === 5) { const a = pt(10, 20), b = pt(11, 21); p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; r = Math.atan2(b[1] - a[1], b[0] - a[0]); ha = 1; va = 0; }
      return ocs({ t: 'text', ...c, p, h: n(40, 1), rot: r, wf: n(41, 1), s, ha, va }, ext);
    }
    case 'MTEXT': {
      const s = cleanText(cleanMText(all(3).join('') + (f(1) ?? ''))); if (!s.trim()) return null;
      const r = f(11) !== undefined ? Math.atan2(n(21), n(11)) : n(50) * D2R;
      return { t: 'mtext', ...c, p: pt(10, 20), h: n(40, 1), rot: r, s, w: n(41), ap: n(71, 1) };
    }
    case 'INSERT': {
      const name = f(2), base = BASES[name]; if (!base) return skip('INSERT?');
      const att = it.sub.filter(s => s.type === 'ATTRIB').map(dxfConv).filter(Boolean);
      const ip = pt(10, 20), r = n(50) * D2R, cols = Math.max(1, n(70, 1)), rows = Math.max(1, n(71, 1)), out = [];
      for (let a = 0; a < cols; a++) for (let b = 0; b < rows; b++) {
        const dx = a * n(44), dy = b * n(45), q = [ip[0] + dx * Math.cos(r) - dy * Math.sin(r), ip[1] + dx * Math.sin(r) + dy * Math.cos(r)];
        out.push({ t: 'insert', ...c, name, M: insertM(q, n(41, 1), n(42, 1), r, base, ext), att: a || b ? [] : att });
      }
      return out;
    }
    case 'DIMENSION': { const name = f(2); return name && BASES[name] ? { t: 'insert', ...c, name, M: I, att: [], dim: true } : skip('DIMENSION'); }
    case 'POINT': return { t: 'point', ...c, p: pt(10, 20) };
    case 'SOLID': case 'TRACE': return ocs({ t: 'solid', ...c, pts: [pt(10, 20), pt(11, 21), pt(12, 22), f(13) !== undefined ? pt(13, 23) : pt(12, 22)] }, ext);
    case '3DFACE': return { t: 'poly', ...c, pts: [pt(10, 20), pt(11, 21), pt(12, 22), pt(13, 23)].map(p => [...p, 0]), closed: true };
    case 'XLINE': case 'RAY': return { t: 'xline', ...c, p: pt(10, 20), d: pt(11, 21), ray: it.type === 'RAY' };
    case 'LEADER': { const xs = all(10), ys = all(20); return xs.length > 1 ? { t: 'poly', ...c, pts: xs.map((x, k) => [+x, +ys[k], 0]), closed: false } : null; }
    case 'SPLINE': {
      const cps = [], fit = []; for (const [k, v] of g) { if (k === 10) cps.push([+v, 0]); else if (k === 20 && cps.length) cps[cps.length - 1][1] = +v; else if (k === 11) fit.push([+v, 0]); else if (k === 21 && fit.length) fit[fit.length - 1][1] = +v; }
      const pts = splinePts(n(71, 3), all(40).map(Number), cps, all(41).map(Number), fit, n(70) & 1);
      return pts.length > 1 ? { t: 'poly', ...c, pts: pts.map(p => [p[0], p[1], 0]), closed: false, spline: true } : null;
    }
    case 'HATCH': return dxfHatch(g, c, ext);
    case 'ATTDEF': case 'VIEWPORT': case 'WIPEOUT': case 'SEQEND': return null;
    default: return skip(it.type);
  }
}
function dxfHatch(g, c, ext) {
  let k = 0; const nx = () => g[k++]; const peek = () => g[k];
  const val = code => { while (k < g.length && g[k][0] !== code) k++; return k < g.length ? +g[k++][1] : 0; };
  const pname = (g.find(q => q[0] === 2) || [0, ''])[1];
  const solid = +(g.find(q => q[0] === 70) || [0, 0])[1] === 1;
  const nl = val(91), loops = [];
  for (let L = 0; L < nl; L++) {
    const type = val(92), f = [];
    if (type & 2) {
      const hb = val(72), cl = val(73), nv = val(93), pts = [];
      for (let v = 0; v < nv; v++) { const x = val(10), y = val(20); let b = 0; if (hb && peek() && peek()[0] === 42) b = +nx()[1]; pts.push([x, y, b]); }
      f.push(...polyFlat({ pts, closed: true }));
    } else {
      const ne = val(93);
      for (let ei = 0; ei < ne; ei++) {
        const et = val(72);
        if (et === 1) f.push(val(10), val(20), val(11), val(21));
        else if (et === 2) { const cc = [val(10), val(20)], r = val(40), sa = val(50) * D2R, ea = val(51) * D2R, ccw = val(73);
          if (ccw) arcPts(cc, r, sa, ea, f); else { const q = arcPts(cc, r, -ea, -sa); for (let i = q.length - 2; i >= 0; i -= 2) f.push(q[i], q[i + 1]); } }
        else if (et === 3) { const el = { c: [val(10), val(20)], mj: [val(11), val(21)], ratio: val(40) }, sa = val(50) * D2R, ea = val(51) * D2R, ccw = val(73);
          if (ccw) { el.a0 = sa; el.a1 = ea; ellPts(el, f); } else { el.a0 = -ea; el.a1 = -sa; const q = ellPts(el); for (let i = q.length - 2; i >= 0; i -= 2) f.push(q[i], q[i + 1]); } }
        else if (et === 4) { const deg = val(94); const nk = val(95); const ncp = val(96); const kn = []; for (let a = 0; a < nk; a++) kn.push(val(40)); const cp = []; for (let a = 0; a < ncp; a++) cp.push([val(10), val(20)]);
          for (const p of splinePts(deg, kn, cp, null, null)) f.push(p[0], p[1]); }
      }
    }
    const l = []; for (let i = 0; i + 1 < f.length; i += 2) l.push([f[i], f[i + 1]]);
    if (l.length > 2) loops.push(l);
  }
  if (!loops.length) return skip('HATCH');
  let pat = null;
  if (!solid) {
    const nd = val(78); pat = [];
    for (let d = 0; d < nd; d++) { const a = val(53) * D2R, b = [val(43), val(44)], o = [val(45), val(46)], nds = val(79), dl = []; for (let q = 0; q < nds; q++) dl.push(val(49)); pat.push({ a, b, o, d: dl }); }
  }
  return ocs({ t: 'hatch', ...c, loops, solid, pat, pname }, ext);
}

self.onmessage = async ev => {
  const m = ev.data;
  try {
    if (m.type === 'init') { if (m.wasm) given = new Uint8Array(m.wasm); await getEngine(); if (!m.wasm) postMessage({ type: 'wasm', bin: (await wasmCopy()) }); postMessage({ type: 'ready' }); return; }
    for (const k in skipped) delete skipped[k];
    let data;
    const head = new Uint8Array(m.buf.slice(0, 6));
    const isDwg = String.fromCharCode(...head).startsWith('AC10');
    if (isDwg) { await getEngine(); data = readDwg(m.buf); }
    else data = readDxf(m.buf);
    data.skipped = { ...skipped };
    postMessage({ type: 'done', data });
  } catch (err) {
    postMessage({ type: 'error', msg: err && err.message ? err.message : String(err) });
  }
};
