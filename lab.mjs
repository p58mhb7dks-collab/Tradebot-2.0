// Strategie-Labor: testet viele Strategie-Familien über ca. 2 Jahre, rankt sie nach Train/Test-Stabilität
// und wählt die Besten für den Vorwärtstest (Demo) aus. Schreibt lab.json für Dashboard und Bot.
import fs from 'fs';
import { klines, prep, STRATS, sim, stats } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), SC = +process.env.SCALE || 1, K = 6;
const SYMS = [...cfg.symbols, 'BNBUSDT', 'XRPUSDT', 'ADAUSDT'];
const TFS = [{ tf: '15m', htf: '1h', bars: 96, n: 70000 }, { tf: '1h', htf: '4h', bars: 48, n: 17520 }];
const grid = {
  pullback: { touch: [2, 3], rl: [45], rh: [70], rr: [1.5, 2, 3], buf: [.2, .5], dmin: [.5, 1], dmax: [3] },
  elliott: { fl: [.382, .5], fh: [.786], buf: [.2, .5], dmin: [.5], dmax: [3, 5], minrr: [1.2, 1.8] },
  donchian: { n: [20, 55], rr: [1.5, 2, 3], sk: [1.5, 2.5] },
  emacross: { fast: [9, 21], slow: [21, 55], rr: [2, 3], sk: [1.5, 2.5] },
  bbrevert: { k: [2, 2.5], rr: [1, 1.5], sk: [1.5, 2.5] }
};
const cands = [];
for (const [st, g] of Object.entries(grid)) {
  let a = [{}]; for (const [k, vals] of Object.entries(g)) a = a.flatMap(o => vals.map(v => ({ ...o, [k]: v })));
  a.filter(p => !(p.fast >= p.slow)).forEach(p => cands.push({ st, p, key: st + ' ' + Object.entries(p).map(([k, v]) => k + v).join(' ') }));
}
const eqOf = ts => { let e = 0, pk = 0, dd = 0; const a = []; for (const x of ts) { e += x.r; pk = Math.max(pk, e); dd = Math.max(dd, pk - e); a.push(e) } const s = Math.max(1, Math.floor(a.length / 40)); return { dd: +dd.toFixed(2), eq: a.filter((_, i) => i % s == 0 || i == a.length - 1).map(v => +v.toFixed(2)) } };
const sm = s => ({ n: s.n, avg: +s.avg.toFixed(3), pf: +s.pf.toFixed(2), sum: +s.sum.toFixed(1) });
async function run(T) {
  const n = Math.round(T.n * SC), tr = new Map(cands.map(c => [c.key, []])), CS = {};
  for (const sym of SYMS) {
    const c = (await klines(sym, T.tf, n)).slice(0, -1), h = await klines(sym, T.htf, Math.ceil(n / 4) + 300), P = prep(c, h); CS[sym] = c;
    for (const cd of cands) {
      let cool = 0;
      for (let i = 60; i < c.length - 1; i++) {
        if (i < cool) continue; const s = STRATS[cd.st](c, P, i, cd.p); if (!s) continue;
        const o = sim(c, i, s, T.bars); if (!o) continue;
        tr.get(cd.key).push({ t: s.t, r: o.r, sym, i, dir: s.dir, e: s.e, sl: s.sl, tp: s.tp, why: s.why }); cool = o.j + 1;
      }
    }
    console.log(T.tf, sym, 'fertig', c.length, 'Kerzen');
  }
  for (const a of tr.values()) a.sort((x, y) => x.t - y.t);
  const all = [...tr.values()].flat().map(x => x.t); if (!all.length) return { tf: T.tf, rows: [], top: {} };
  const t0 = all.reduce((a, b) => Math.min(a, b), Infinity), t1 = all.reduce((a, b) => Math.max(a, b), -Infinity), step = (t1 - t0) / K, mid = (t0 + t1) / 2;
  const rs = (k, a, b) => tr.get(k).filter(x => x.t >= a && x.t < b).map(x => x.r);
  const rows = cands.map(cd => {
    const ts = tr.get(cd.key), a = stats(ts.map(x => x.r)), t = stats(rs(cd.key, t0, mid)), e = stats(rs(cd.key, mid, t1 + 1)), q = eqOf(ts);
    return { key: cd.key, st: cd.st, p: cd.p, tf: T.tf, all: sm(a), train: sm(t), test: sm(e), dd: q.dd, eq: q.eq, score: t.n >= 30 && e.n >= 30 ? +Math.min(t.avg, e.avg).toFixed(3) : -9 };
  }).sort((a, b) => b.score - a.score);
  const top = {};
  for (const r of rows.slice(0, 6)) top[r.key] = tr.get(r.key).slice(-25).map(x => ({ t: x.t, sym: x.sym, dir: x.dir, e: x.e, sl: x.sl, tp: x.tp, r: +x.r.toFixed(2), why: x.why, ctx: CS[x.sym].slice(x.i - 39, x.i + 1).map(z => +z.c.toPrecision(6)) }));
  const oos = []; // ehrliche Gesamtzahl: Auswahl auf Trainingsdaten, Bewertung nur auf ungesehenen Daten
  for (let k = 3; k < K; k++) {
    const a = t0 + k * step; let best = null;
    for (const cd of cands) { const s = stats(rs(cd.key, t0, a)); if (s.n >= 15 && (!best || s.avg > best.s.avg)) best = { cd, s } }
    if (best) oos.push(...rs(best.cd.key, a, a + step + 1));
  }
  const w = stats(oos);
  const verdict = w.n < 100 ? 'zu wenige Trades für ein Urteil' : (w.avg > 0.1 && w.pf > 1.2 ? 'Vorteil möglich, weiter vorwärts testen' : 'kein belegter Vorteil');
  console.log(`== ${T.tf}: Walk-forward n=${w.n}, Ø ${w.avg.toFixed(3)} R, PF ${w.pf.toFixed(2)} -> ${verdict}`);
  return { tf: T.tf, wf: { ...sm(w), verdict }, rows, top };
}
const tfs = []; for (const T of TFS) tfs.push(await run(T));
const forward = tfs.flatMap(t => t.rows.filter(r => r.score > -9).slice(0, 4)).map(r => ({ id: r.tf + '|' + r.key, name: `${r.st} ${r.tf} ${Object.entries(r.p).map(([k, v]) => k + v).join(' ')}`, st: r.st, tf: r.tf, p: r.p }));
fs.writeFileSync('lab.json', JSON.stringify({ datum: new Date().toISOString(), gebuehr: '0,08 % pro Trade', tfs, forward }));
console.log('lab.json geschrieben, Vorwärtstest:', forward.length, 'Strategien');
