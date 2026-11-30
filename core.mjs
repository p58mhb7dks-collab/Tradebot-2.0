// Kern: Daten, Indikatoren, Strategien, Simulation. Neue Strategie = neue Funktion in STRATS.
export const FEE = 0.0008; // 0,08 % pro Trade (Gebühr + Slippage)
const API = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api.binance.us'];
export const f = (n, d = 2) => Number(n).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d });
export const day = (t, tz = 'Europe/Vienna') => new Date(t).toLocaleDateString('sv-SE', { timeZone: tz });

export async function klines(sym, iv, n) {
  let out = [], end = Date.now();
  while (out.length < n) {
    const lim = Math.min(1000, n - out.length); let r = null;
    for (const b of API) {
      try { const x = await fetch(`${b}/api/v3/klines?symbol=${sym}&interval=${iv}&limit=${lim}&endTime=${end}`); if (x.ok) { r = await x.json(); break } } catch (e) {}
    }
    if (!r || !r.length) break;
    out = r.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], ct: k[6] })).concat(out);
    end = r[0][0] - 1;
  }
  if (!out.length) throw new Error('Keine Kursdaten ' + sym);
  return out;
}
export const ema = (a, p) => { const k = 2 / (p + 1); let e = a[0]; return a.map((v, i) => i ? (e = v * k + e * (1 - k)) : e) };
export function rsi(c, p = 14) {
  const r = Array(c.length).fill(50); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], u = Math.max(d, 0), w = Math.max(-d, 0);
    if (i <= p) { g += u / p; l += w / p } else { g = (g * (p - 1) + u) / p; l = (l * (p - 1) + w) / p }
    if (i >= p) r[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return r;
}
export function atr(cs, p = 14) { let a = 0; return cs.map((x, i) => { const t = i ? Math.max(x.h - x.l, Math.abs(x.h - cs[i - 1].c), Math.abs(x.l - cs[i - 1].c)) : x.h - x.l; a = i ? (a * (p - 1) + t) / p : t; return a }) }

const PN = 5; // Pivot-Breite: ein Pivot gilt erst PN Kerzen später als bestätigt (kein Blick in die Zukunft)
export function prep(c5, c1) {
  const cc = c5.map(x => x.c), e21 = ema(cc, 21), R = rsi(cc), A = atr(c5);
  const cl = c1.map(x => x.c), e50 = ema(cl, 50), e200 = ema(cl, 200), tr = []; let j = -1;
  for (let i = 0; i < c5.length; i++) {
    while (j + 1 < c1.length && c1[j + 1].ct < c5[i].t) j++;
    tr.push(j < 0 ? 0 : (cl[j] > e50[j] && e50[j] > e200[j] ? 1 : (cl[j] < e50[j] && e50[j] < e200[j] ? -1 : 0)));
  }
  const pv = [];
  for (let j2 = PN; j2 < c5.length - PN; j2++) {
    let hi = true, lo = true;
    for (let k = j2 - PN; k <= j2 + PN; k++) { if (k == j2) continue; if (c5[k].h >= c5[j2].h) hi = false; if (c5[k].l <= c5[j2].l) lo = false }
    if (hi) pv.push({ j: j2, ty: 'H', p: c5[j2].h, conf: j2 + PN });
    else if (lo) pv.push({ j: j2, ty: 'L', p: c5[j2].l, conf: j2 + PN });
  }
  return { e21, R, A, tr, pv };
}
function lastPivots(P, i, n = 3) { // letzte n abwechselnde, bestätigte Pivots
  let lo = 0, hi = P.pv.length; while (lo < hi) { const m = (lo + hi) >> 1; if (P.pv[m].conf <= i) lo = m + 1; else hi = m }
  const out = [];
  for (let k = lo - 1; k >= 0 && out.length < n; k--) { if (!out.length || out[out.length - 1].ty !== P.pv[k].ty) out.push(P.pv[k]) }
  return out.reverse();
}
export const STRATS = {
  pullback(c, P, i, p) {
    if (i < 30) return null;
    const x = c[i], pv = c[i - 1], T = P.tr[i], a = P.A[i], R = P.R[i];
    if (!T) return null;
    let touch = false;
    for (let k = i - p.touch; k < i; k++) { if (T == 1 ? c[k].l <= P.e21[k] : c[k].h >= P.e21[k]) touch = true }
    if (!touch) return null;
    const w = c.slice(i - 4, i + 1);
    if (T == 1 && x.c > P.e21[i] && x.c > pv.h && R > p.rl && R < p.rh) {
      const sl = Math.min(...w.map(z => z.l)) - p.buf * a, d = x.c - sl;
      if (d > p.dmin * a && d < p.dmax * a) return { dir: 1, e: x.c, sl, tp: x.c + p.rr * d, t: x.t, rsi: R, k: d / a };
    }
    if (T == -1 && x.c < P.e21[i] && x.c < pv.l && R < 100 - p.rl && R > 100 - p.rh) {
      const sl = Math.max(...w.map(z => z.h)) + p.buf * a, d = sl - x.c;
      if (d > p.dmin * a && d < p.dmax * a) return { dir: -1, e: x.c, sl, tp: x.c - p.rr * d, t: x.t, rsi: R, k: d / a };
    }
    return null;
  },
  // Regelbasierte Elliott-Näherung: Welle 1 (P0-P1), Welle 2 korrigiert 50-78,6 % (Fibonacci), Einstieg beim Ausbruch über P1 (Start Welle 3).
  // Stop unter Ende Welle 2 (Regel: Welle 2 darf Start von Welle 1 nie unterschreiten). Ziel: 1,618 x Welle 1.
  elliott(c, P, i, p) {
    if (i < 60) return null;
    const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null;
    const q = lastPivots(P, i); if (q.length < 3 || i - q[2].conf > 60) return null;
    const [q0, q1, q2] = q, w1 = Math.abs(q1.p - q0.p), ret = Math.abs(q1.p - q2.p) / w1;
    if (ret < p.fl || ret > p.fh) return null;
    if (T == 1 && q0.ty == 'L' && q2.p > q0.p && x.c > q1.p && c[i - 1].c <= q1.p) {
      const sl = q2.p - p.buf * a, d = x.c - sl, tp = q2.p + 1.618 * w1;
      if (d > p.dmin * a && d < p.dmax * a && (tp - x.c) / d >= p.minrr) return { dir: 1, e: x.c, sl, tp, t: x.t, rsi: P.R[i], k: d / a };
    }
    if (T == -1 && q0.ty == 'H' && q2.p < q0.p && x.c < q1.p && c[i - 1].c >= q1.p) {
      const sl = q2.p + p.buf * a, d = sl - x.c, tp = q2.p - 1.618 * w1;
      if (d > p.dmin * a && d < p.dmax * a && (x.c - tp) / d >= p.minrr) return { dir: -1, e: x.c, sl, tp, t: x.t, rsi: P.R[i], k: d / a };
    }
    return null;
  }
};
export function sim(c, i, s, maxN = 288) {
  const d = Math.abs(s.e - s.sl), rr = Math.abs(s.tp - s.e) / d, fee = s.e * FEE / d, end = Math.min(c.length - 1, i + maxN);
  for (let j = i + 1; j <= end; j++) {
    const sl = s.dir == 1 ? c[j].l <= s.sl : c[j].h >= s.sl, tp = s.dir == 1 ? c[j].h >= s.tp : c[j].l <= s.tp;
    if (sl) return { r: -1 - fee, j }; // bei gleichzeitiger Berührung gilt pessimistisch der Stop
    if (tp) return { r: rr - fee, j };
  }
  if (i + maxN <= c.length - 1) return { r: ((c[end].c - s.e) * s.dir) / d - fee, j: end };
  return null;
}
export function stats(rs) {
  const n = rs.length, w = rs.filter(r => r > 0).length, sum = rs.reduce((a, b) => a + b, 0);
  const gw = rs.filter(r => r > 0).reduce((a, b) => a + b, 0), gl = -rs.filter(r => r <= 0).reduce((a, b) => a + b, 0);
  return { n, w, sum, avg: n ? sum / n : 0, pf: gl ? gw / gl : (gw ? 99 : 0) };
}

// ---- weitere Strategie-Familien (jede liefert "why" = Begründung des Setups) ----
const E = (P, c, n) => ((P._e ??= {})[n] ??= ema(c.map(x => x.c), n));
const mkS = (dir, x, a, p, why, P, i) => { const d = p.sk * a; return { dir, e: x.c, sl: x.c - dir * d, tp: x.c + dir * p.rr * d, t: x.t, rsi: P.R[i], k: p.sk, why } };
STRATS.donchian = (c, P, i, p) => {
  if (i < p.n + 2) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null;
  let hh = -Infinity, ll = Infinity; for (let k = i - p.n; k < i; k++) { hh = Math.max(hh, c[k].h); ll = Math.min(ll, c[k].l) }
  if (T == 1 && x.c > hh) return mkS(1, x, a, p, `Ausbruch über das ${p.n}-Kerzen-Hoch, übergeordneter Trend aufwärts`, P, i);
  if (T == -1 && x.c < ll) return mkS(-1, x, a, p, `Ausbruch unter das ${p.n}-Kerzen-Tief, übergeordneter Trend abwärts`, P, i);
  return null;
};
STRATS.emacross = (c, P, i, p) => {
  if (i < p.slow + 2) return null; const T = P.tr[i], a = P.A[i], x = c[i]; if (!T) return null;
  const fa = E(P, c, p.fast), sa = E(P, c, p.slow);
  if (T == 1 && fa[i] > sa[i] && fa[i - 1] <= sa[i - 1]) return mkS(1, x, a, p, `EMA${p.fast} kreuzt über EMA${p.slow}, Trend aufwärts`, P, i);
  if (T == -1 && fa[i] < sa[i] && fa[i - 1] >= sa[i - 1]) return mkS(-1, x, a, p, `EMA${p.fast} kreuzt unter EMA${p.slow}, Trend abwärts`, P, i);
  return null;
};
STRATS.bbrevert = (c, P, i, p) => {
  if (i < 25) return null; const a = P.A[i], x = c[i], R = P.R[i], T = P.tr[i];
  let m = 0; for (let k = i - 19; k <= i; k++) m += c[k].c; m /= 20;
  let v = 0; for (let k = i - 19; k <= i; k++) v += (c[k].c - m) ** 2; const sd = Math.sqrt(v / 20);
  if (x.c < m - p.k * sd && R < 30 && T >= 0) return mkS(1, x, a, p, `Preis ${p.k} Standardabweichungen unter dem 20er-Schnitt, RSI ${Math.round(R)} (überverkauft), Rückkehr zum Mittel erwartet`, P, i);
  if (x.c > m + p.k * sd && R > 70 && T <= 0) return mkS(-1, x, a, p, `Preis ${p.k} Standardabweichungen über dem 20er-Schnitt, RSI ${Math.round(R)} (überkauft), Rückkehr zum Mittel erwartet`, P, i);
  return null;
};
for (const nm of ['pullback', 'elliott']) {
  const g = STRATS[nm];
  STRATS[nm] = (c, P, i, p) => { const s = g(c, P, i, p); if (s) s.why = (nm == 'pullback' ? 'Pullback an die EMA21 im 1h-Trend' : 'Elliott: Welle 2 korrigiert 38-79 %, Ausbruch über das Hoch von Welle 1') + `, RSI ${Math.round(s.rsi)}, Stop ${s.k.toFixed(1)} ATR`; return s };
}
