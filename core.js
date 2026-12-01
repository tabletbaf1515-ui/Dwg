// Ortak geometri çekirdeği (ana sayfa + worker)
export const TAU = Math.PI * 2;
export const I = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const ap = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const apv = (m, v) => [m[0] * v[0] + m[2] * v[1], m[1] * v[0] + m[3] * v[1]];
export const tr = (x, y) => [1, 0, 0, 1, x, y];
export const rot = a => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
export const sc = (x, y = x) => [x, 0, 0, y, 0, 0];
export const about = (m, p) => mul(tr(p[0], p[1]), mul(m, tr(-p[0], -p[1])));
export const det = m => m[0] * m[3] - m[1] * m[2];
export const inv = m => { const d = det(m); const a = m[3] / d, b = -m[1] / d, c = -m[2] / d, e = m[0] / d; return [a, b, c, e, -(a * m[4] + c * m[5]), -(b * m[4] + e * m[5])]; };
export const mirrorM = (p1, p2) => { const t = 2 * Math.atan2(p2[1] - p1[1], p2[0] - p1[0]); const c = Math.cos(t), s = Math.sin(t); return about([c, s, s, -c, 0, 0], p1); };
export const FLIPX = [-1, 0, 0, 1, 0, 0];
export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const norm = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const isSim = m => { const e = 1e-9 * (Math.abs(m[0]) + Math.abs(m[1]) + Math.abs(m[2]) + Math.abs(m[3])); return (Math.abs(m[0] - m[3]) < e && Math.abs(m[1] + m[2]) < e) || (Math.abs(m[0] + m[3]) < e && Math.abs(m[1] - m[2]) < e); };

// ---- dönüşüm: yeni nesne döndürür
export function xf(e, M) {
  const n = { ...e }, D = det(M);
  switch (e.t) {
    case 'line': n.a = ap(M, e.a); n.b = ap(M, e.b); break;
    case 'point': n.p = ap(M, e.p); break;
    case 'poly': n.pts = e.pts.map(q => { const r = ap(M, q); r.push(D < 0 ? -(q[2] || 0) : (q[2] || 0)); return r; }); break;
    case 'solid': n.pts = e.pts.map(q => ap(M, q)); break;
    case 'xline': n.p = ap(M, e.p); n.d = norm(apv(M, e.d)); break;
    case 'circle': case 'arc': {
      if (!isSim(M)) return xf({ ...e, t: 'ellipse', mj: [e.r, 0], ratio: 1, a0: e.t === 'arc' ? e.a0 : 0, a1: e.t === 'arc' ? e.a1 : TAU }, M);
      n.c = ap(M, e.c); n.r = e.r * Math.sqrt(Math.abs(D));
      if (e.t === 'arc') { const th = Math.atan2(M[1], M[0]); if (D > 0) { n.a0 = e.a0 + th; n.a1 = e.a1 + th; } else { n.a0 = th - e.a1; n.a1 = th - e.a0; } }
      break;
    }
    case 'ellipse': {
      const u = apv(M, e.mj); let v = apv(M, [-e.mj[1] * e.ratio, e.mj[0] * e.ratio]); let a0 = e.a0, a1 = e.a1;
      if (D < 0) { v = [-v[0], -v[1]]; [a0, a1] = [-a1, -a0]; }
      const uu = u[0] * u[0] + u[1] * u[1], vv = v[0] * v[0] + v[1] * v[1], uv = u[0] * v[0] + u[1] * v[1];
      const t0 = 0.5 * Math.atan2(2 * uv, uu - vv), c0 = Math.cos(t0), s0 = Math.sin(t0);
      let A = [u[0] * c0 + v[0] * s0, u[1] * c0 + v[1] * s0], B = [-u[0] * s0 + v[0] * c0, -u[1] * s0 + v[1] * c0];
      let b0 = a0 - t0, b1 = a1 - t0;
      if (Math.hypot(...B) > Math.hypot(...A)) { const T = A; A = B; B = [-T[0], -T[1]]; b0 -= Math.PI / 2; b1 -= Math.PI / 2; }
      n.c = ap(M, e.c); n.mj = A; n.ratio = Math.hypot(...B) / (Math.hypot(...A) || 1); n.a0 = b0; n.a1 = b1;
      break;
    }
    case 'text': case 'mtext': {
      n.p = ap(M, e.p);
      const vx = apv(M, [Math.cos(e.rot), Math.sin(e.rot)]), vy = apv(M, [-Math.sin(e.rot), Math.cos(e.rot)]);
      const lx = Math.hypot(...vx) || 1, hy = Math.abs(vx[0] * vy[1] - vx[1] * vy[0]) / lx;
      n.h = e.h * hy; if (e.t === 'text') n.wf = (e.wf || 1) * lx / (hy || 1); if (e.w) n.w = e.w * lx;
      let r = Math.atan2(vx[1], vx[0]);
      if (D < 0) {
        const rA = Math.atan2(-vx[1], -vx[0]);
        const dA = Math.abs(Math.atan2(Math.sin(rA - e.rot), Math.cos(rA - e.rot))), dB = Math.abs(Math.atan2(Math.sin(r - e.rot), Math.cos(r - e.rot)));
        if (dA <= dB) { r = rA; if (e.t === 'text') n.ha = ({ 0: 2, 2: 0 })[e.ha] ?? e.ha; else { const c = (e.ap - 1) % 3; n.ap = e.ap - c + (2 - c); } }
        else { if (e.t === 'text') n.va = e.va === 3 ? 0 : (e.va <= 1 ? 3 : e.va); else { const rw = Math.floor((e.ap - 1) / 3); n.ap = e.ap + (2 - 2 * rw) * 3; } }
      }
      n.rot = r; break;
    }
    case 'insert': n.M = mul(M, e.M); if (e.att) n.att = e.att.map(a => xf(a, M)); break;
    case 'hatch':
      n.loops = e.loops.map(l => l.map(p => ap(M, p)));
      if (e.pat) n.pat = e.pat.map(d => { const u = apv(M, [Math.cos(d.a), Math.sin(d.a)]); const k = Math.hypot(...u); return { a: Math.atan2(u[1], u[0]), b: ap(M, d.b), o: apv(M, d.o), d: d.d.map(x => x * k) }; });
      break;
  }
  return n;
}

// ---- eğri örnekleme
export function arcPts(c, r, a0, a1, out = []) {
  let sw = a1 - a0; while (sw <= 1e-12) sw += TAU; if (sw > TAU + 1e-9) sw = TAU;
  const n = Math.max(6, Math.ceil(sw / TAU * 96));
  for (let i = 0; i <= n; i++) { const t = a0 + sw * i / n; out.push(c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)); }
  return out;
}
export function ellPts(e, out = []) {
  let sw = e.a1 - e.a0; while (sw <= 1e-12) sw += TAU; if (sw > TAU + 1e-9) sw = TAU;
  const mn = [-e.mj[1] * e.ratio, e.mj[0] * e.ratio], n = Math.max(8, Math.ceil(sw / TAU * 96));
  for (let i = 0; i <= n; i++) { const t = e.a0 + sw * i / n, c = Math.cos(t), s = Math.sin(t); out.push(e.c[0] + e.mj[0] * c + mn[0] * s, e.c[1] + e.mj[1] * c + mn[1] * s); }
  return out;
}
export function bulgeArc(p1, p2, b) {
  const th = 4 * Math.atan(b), dx = p2[0] - p1[0], dy = p2[1] - p1[1], L = Math.hypot(dx, dy);
  const k = 0.5 / Math.tan(th / 2);
  const c = [(p1[0] + p2[0]) / 2 - dy * k, (p1[1] + p2[1]) / 2 + dx * k];
  const r = Math.hypot(p1[0] - c[0], p1[1] - c[1]);
  const s = Math.atan2(p1[1] - c[1], p1[0] - c[0]);
  return { c, r, s, th, L };
}
export function bulgePts(p1, p2, b, out) {
  const { c, r, s, th } = bulgeArc(p1, p2, b), n = Math.max(4, Math.ceil(Math.abs(th) / TAU * 96));
  for (let i = 1; i <= n; i++) { const t = s + th * i / n; out.push(c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)); }
}
export function polyFlat(e) {
  const P = e.pts, out = []; if (!P.length) return out;
  out.push(P[0][0], P[0][1]);
  const N = e.closed ? P.length : P.length - 1;
  for (let i = 0; i < N; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    if (a[2] && Math.abs(a[2]) > 1e-9) bulgePts(a, b, a[2], out); else out.push(b[0], b[1]);
  }
  return out;
}
// NURBS (de Boor) veya fit noktaları üzerinden Catmull-Rom
export function splinePts(deg, knots, cps, w, fit, closed) {
  const out = [];
  if (cps && cps.length > deg && knots && knots.length === cps.length + deg + 1) {
    const n = cps.length, t0 = knots[deg], t1 = knots[n], N = Math.min(600, n * 10);
    for (let i = 0; i <= N; i++) {
      let t = t0 + (t1 - t0) * i / N; if (i === N) t = t1 - 1e-10 * (t1 - t0 || 1);
      let k = deg; while (k < n - 1 && t >= knots[k + 1]) k++;
      const d = []; for (let j = 0; j <= deg; j++) { const p = cps[k - deg + j], ww = w && w.length === n ? w[k - deg + j] : 1; d.push([p[0] * ww, p[1] * ww, ww]); }
      for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
        const ii = k - deg + j, den = knots[ii + deg - r + 1] - knots[ii], a = den ? (t - knots[ii]) / den : 0;
        d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
      }
      out.push([d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]);
    }
    return out;
  }
  const F = fit || cps || []; if (F.length < 3) return F.map(p => [p[0], p[1]]);
  const P = closed ? [F[F.length - 1], ...F, F[0], F[1]] : [F[0], ...F, F[F.length - 1]];
  for (let i = 1; i < P.length - 2; i++) for (let s = 0; s < 10; s++) {
    const t = s / 10, t2 = t * t, t3 = t2 * t, p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
  }
  const L = P[P.length - 2]; out.push([L[0], L[1]]);
  return out;
}

// ---- MText biçim kodlarını temizle
export function cleanMText(s) {
  return String(s || '')
    .replace(/\\P/g, '\n').replace(/\\~/g, ' ')
    .replace(/\\S([^;]*?)[\^#\/]([^;]*?);/g, '$1/$2')
    .replace(/\\[ACFHQTWfacfhqtwp][^;\\]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '').replace(/\\\\/g, '\\').replace(/\\([{}])/g, '$1')
    .replace(/[{}]/g, '');
}
export function cleanText(s) {
  return String(s || '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoOkK]/g, '').replace(/%%%/g, '%');
}

// ---- AutoCAD renk indeksi (ACI)
export const ACI = (() => {
  const t = new Array(256).fill('#ffffff');
  const base = ['#000000', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'];
  for (let i = 0; i < 10; i++) t[i] = base[i];
  const vals = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3];
  for (let i = 10; i < 250; i++) {
    const h = (Math.floor(i / 10) - 1) * 15, k = i % 10, v = vals[k], s = k % 2 ? 0.5 : 1;
    const f = n => { const kk = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(kk, 4 - kk, 1)); };
    t[i] = '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  }
  const g = [51, 91, 132, 173, 214, 255]; for (let i = 0; i < 6; i++) { const h = g[i].toString(16).padStart(2, '0'); t[250 + i] = '#' + h + h + h; }
  return t;
})();
export function nearestAci(rgb) {
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255; let best = 7, bd = 1e9;
  for (let i = 1; i < 256; i++) { const h = ACI[i]; const d = (parseInt(h.slice(1, 3), 16) - r) ** 2 + (parseInt(h.slice(3, 5), 16) - g) ** 2 + (parseInt(h.slice(5, 7), 16) - b) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
