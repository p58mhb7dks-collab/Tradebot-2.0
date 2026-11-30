// Vorwärtstest-Bot (nur Demo). Handelt parallel alle Strategien aus lab.json und loggt jedes Setup.
// Offiziell (mit Challenge-Schutz) handelt nur der freigegebene Champion. Wechsel nur nach deiner Freigabe.
import fs from 'fs';
import { klines, prep, STRATS, sim, stats, f, day } from './core.mjs';
const cfg = JSON.parse(fs.readFileSync('config.json', 'utf8')), R = cfg.risk / 100, L = cfg.limits, TFC = { '15m': { htf: '1h', bars: 96 }, '1h': { htf: '4h', bars: 48 } };
let lab = { forward: [] }; try { lab = JSON.parse(fs.readFileSync('lab.json', 'utf8')) } catch (e) {}
const V = lab.forward || [];
let S; try { S = JSON.parse(fs.readFileSync('state.json', 'utf8')) } catch (e) {}
if (!S || !S.v2) S = { v2: 1, T: [], last: {}, tid: 1, proposal: null, champ: null };
const before = JSON.stringify(S), msgs = [], vn = id => (V.find(v => v.id == id) || { name: id }).name, vs = id => stats(S.T.filter(x => x.v == id && x.r != null).map(x => x.r));
function guard() {
  const off = S.T.filter(x => x.off), cl = off.filter(x => x.r != null).sort((a, b) => a.xt - b.xt);
  let eq = 0, pk = 0, dd = 0; for (const x of cl) { eq += x.r * R; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq) }
  const td = day(Date.now(), cfg.tz), today = cl.filter(x => day(x.xt, cfg.tz) == td).reduce((a, x) => a + x.r * R, 0);
  let st = 0; for (let i = cl.length - 1; i >= 0 && cl[i].r <= 0; i--) st++;
  if (dd >= L.maxDD / 100) return 'Drawdown-Limit erreicht';
  if (today <= -L.dailyLoss / 100) return 'Tagesverlust-Limit';
  if (st >= L.pauseAfter && Date.now() - cl[cl.length - 1].xt < L.pauseHours * 36e5) return 'Pause nach Verlustserie';
  if (off.filter(x => x.r == null).length >= L.maxOpen) return 'Max. offene Trades';
  return null;
}
if (cfg.approve && S.proposal && cfg.approve === S.proposal.id) { S.champ = S.proposal.variant; msgs.push('Freigegeben: ' + vn(S.champ)); S.proposal = null }
for (const tf of [...new Set(V.map(v => v.tf))]) for (const sym of cfg.symbols) {
  const T = TFC[tf], key = sym + '|' + tf; let c0, h;
  try { [c0, h] = await Promise.all([klines(sym, tf, 400), klines(sym, T.htf, 500)]) } catch (e) { console.log(e.message); continue }
  const c = c0[c0.length - 1].ct > Date.now() ? c0.slice(0, -1) : c0, P = prep(c, h);
  for (const x of S.T.filter(x => x.sym == sym && x.tf == tf && x.r == null)) {
    const i = c.findIndex(k => k.t == x.t); if (i < 0) { x.r = 0; x.xt = Date.now(); continue }
    const o = sim(c, i, x, T.bars); if (o) { x.r = o.r; x.xt = c[o.j].t }
  }
  const lt = S.last[key], st0 = lt ? c.findIndex(k => k.t > lt) : c.length - 1;
  if (st0 >= 0) for (const v of V.filter(v => v.tf == tf)) {
    let bu = -1; for (const x of S.T.filter(x => x.sym == sym && x.tf == tf && x.v == v.id)) bu = Math.max(bu, x.r == null ? Infinity : x.xt);
    for (let i = Math.max(st0, 60); i < c.length; i++) {
      if (c[i].t <= bu) continue; const s = STRATS[v.st](c, P, i, v.p); if (!s) continue;
      const g = v.id == S.champ ? guard() : 'shadow', off = g === null, o = sim(c, i, s, T.bars);
      const x = { id: S.tid++, v: v.id, tf, sym, ...s, r: o ? o.r : null, xt: o ? c[o.j].t : null, off, ctx: c.slice(i - 39, i + 1).map(z => +z.c.toPrecision(6)) };
      S.T.push(x); bu = o ? x.xt : Infinity;
      if (off && i >= c.length - 2) msgs.push(`${x.dir == 1 ? 'LONG' : 'SHORT'} ${sym} (${vn(v.id)})\nEinstieg ${f(x.e, x.e < 10 ? 4 : 2)}, Stop ${f(x.sl, x.e < 10 ? 4 : 2)}, Ziel ${f(x.tp, x.e < 10 ? 4 : 2)}\nGrund: ${x.why}`);
      else if (v.id == S.champ && g && g !== 'shadow' && S.gmsg !== g) { msgs.push('Schutz aktiv: ' + g); S.gmsg = g }
    }
  }
  S.last[key] = c[c.length - 1].t;
}
for (const v of V) {
  if (v.id == S.champ) continue; const s = vs(v.id), cs = S.champ ? vs(S.champ) : { avg: 0 };
  if (s.n >= 100 && s.avg > 0.1 && s.pf > 1.2 && s.avg > cs.avg + 0.1 && (!S.proposal || S.proposal.variant != v.id)) {
    S.proposal = { id: 'P' + Date.now().toString(36), variant: v.id };
    msgs.push(`Vorschlag: ${v.name}. Ø ${f(s.avg)} R über ${s.n} Demo-Trades. Zum Freigeben in config.json "approve": "${S.proposal.id}" setzen.`);
  }
}
if (S.T.length > 1500) S.T = S.T.slice(-1200);
const t = process.env.NTFY_TOPIC;
if (t && msgs.length) try { await fetch('https://ntfy.sh/' + t, { method: 'POST', headers: { Title: 'Trading-Bot' }, body: msgs.join('\n\n') }) } catch (e) {}
if (JSON.stringify(S) !== before) fs.writeFileSync('state.json', JSON.stringify(S));
console.log('fertig', new Date().toISOString(), 'Strategien:', V.length, 'Meldungen:', msgs.length);
