'use strict';
{
// ---------- utilità ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nfE = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const eur = n => nfE.format(n || 0);
const seur = n => (n > 0 ? '+' : '') + eur(n);
const num = (n, d = 2) => Number(n || 0).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (n, cur) => { try { return new Intl.NumberFormat('it-IT', { style: 'currency', currency: cur || 'EUR', maximumFractionDigits: n >= 1000 ? 2 : 4, minimumFractionDigits: 2 }).format(n || 0); } catch { return num(n) + ' ' + esc(cur); } };
const pct = n => n == null || !isFinite(n) ? '—' : (n > 0 ? '+' : '') + num(n, n !== 0 && Math.abs(n) < 10 ? 2 : 1) + '%';
const sg = n => n > 0 ? 'up' : n < 0 ? 'dn' : '';
const parseNum = v => { let t = String(v ?? '').replace(/[\s€$]/g, ''); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const n = parseFloat(t); return isFinite(n) && n >= 0 ? n : 0; };
const inNum = n => n ? String(n).replace('.', ',') : '';
const uid = () => Math.random().toString(36).slice(2, 10);
const COLORS = ['#ff4f00', '#3a3d44', '#1f6feb', '#0b7a3b', '#b45309', '#7c3aed', '#0e7490', '#be185d', '#4d7c0f', '#9a9da6'];
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

// ---------- stato ----------
let conn = LS.get('borsa.conn', null);         // {owner, repo, token}
let cache = LS.get('borsa.cache', null);       // ultima copia dei dati, per partire subito
let S = { pf: { holdings: [], watch: [], settings: { dailyMove: 5 } }, sha: null, prices: { q: {}, fx: { EUR: 1 } }, hist: { s: {} }, cfg: {} };
if (cache) Object.assign(S, cache);
let view = (location.hash || '#pf').slice(1);
if (!['pf', 'wl', 'an', 'st'].includes(view)) view = 'pf';
let range = '6M', loading = false, lastDel = null, tt;

// ---------- GitHub ----------
const api = (path, opt = {}) => fetch(`https://api.github.com/repos/${conn.owner}/${conn.repo}/${path}`, {
  cache: 'no-store', ...opt,
  headers: { Authorization: `Bearer ${conn.token}`, 'X-GitHub-Api-Version': '2022-11-28', Accept: 'application/vnd.github+json', ...(opt.headers || {}) }
});
const b64enc = s => { const b = new TextEncoder().encode(s); let r = ''; for (let i = 0; i < b.length; i += 0x8000) r += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(r); };
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
async function getRaw(f, d) {
  const r = await api(`contents/${f}?ref=main`, { headers: { Accept: 'application/vnd.github.raw+json' } });
  if (r.status === 404) return d;
  if (!r.ok) throw new Error(errMsg(r.status));
  try { return JSON.parse(await r.text()); } catch { return d; }
}
async function getPf() {
  const r = await api('contents/portfolio.json?ref=main');
  if (r.status === 404) return { pf: { holdings: [], watch: [], settings: { dailyMove: 5 } }, sha: null };
  if (!r.ok) throw new Error(errMsg(r.status));
  const j = await r.json();
  return { pf: JSON.parse(b64dec(j.content)), sha: j.sha };
}
function errMsg(s) {
  if (s === 401) return 'La chiave GitHub non è valida o è scaduta. Mettine una nuova in Impostazioni.';
  if (s === 403) return 'La chiave GitHub non ha i permessi giusti, oppure GitHub ha limitato le richieste. Riprova tra poco.';
  if (s === 404) return 'Non trovo l\'archivio dei dati. Controlla nome utente e nome archivio in Impostazioni.';
  return 'GitHub ha risposto con errore ' + s + '.';
}
async function load(quiet) {
  if (!conn || loading) return;
  loading = true; if (!quiet) render();
  try {
    const [pf, prices, hist, cfg] = await Promise.all([getPf(), getRaw('prices.json', { q: {}, fx: { EUR: 1 } }), getRaw('history.json', { s: {} }), getRaw('config.json', {})]);
    S.pf = norm(pf.pf); S.sha = pf.sha; S.prices = prices; S.hist = hist; S.cfg = cfg;
    LS.set('borsa.cache', S); S.err = null;
  } catch (e) { S.err = e.message || String(e); }
  loading = false; render();
}
function norm(p) { p = p || {}; return { holdings: Array.isArray(p.holdings) ? p.holdings : [], watch: Array.isArray(p.watch) ? p.watch : [], settings: { dailyMove: 5, ...(p.settings || {}) } }; }
let saving = Promise.resolve();
function save(msg) {
  LS.set('borsa.cache', S); render();
  saving = saving.then(async () => {
    for (let i = 0; i < 2; i++) {
      const body = { message: msg || 'Portafoglio aggiornato', content: b64enc(JSON.stringify(S.pf, null, 1) + '\n'), branch: 'main' };
      if (S.sha) body.sha = S.sha;
      const r = await api('contents/portfolio.json', { method: 'PUT', body: JSON.stringify(body) });
      if (r.ok) { S.sha = (await r.json()).content.sha; LS.set('borsa.cache', S); return; }
      if (r.status === 409 || r.status === 422) { try { S.sha = (await getPf()).sha; continue; } catch {} }
      throw new Error(errMsg(r.status));
    }
    throw new Error('Conflitto nel salvataggio, riprova.');
  }).catch(e => toast('Non salvato: ' + (e.message || e)));
  return saving;
}
async function refreshPrices() {
  const r = await api('actions/workflows/prezzi.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
  if (!r.ok) { toast(r.status === 403 || r.status === 404 ? 'La chiave non può avviare l\'aggiornamento: serve il permesso "Actions".' : errMsg(r.status)); return; }
  toast('Aggiornamento avviato: i prezzi arrivano in circa un minuto (prezzi di chiusura).');
  setTimeout(() => load(true), 70000);
}

// ---------- calcoli ----------
const fx = cur => !cur || cur === 'EUR' ? 1 : (S.prices.fx?.[cur] || null);
const Q = tk => S.prices.q?.[String(tk).toUpperCase()];
function holdings() {
  return S.pf.holdings.map(h => {
    const q = Q(h.tk), f = q ? fx(q.cur) : null;
    const pE = q && f ? q.p / f : null, prevE = q && f && q.prev ? q.prev / f : null;
    const v = pE != null ? h.q * pE : h.q * h.pc, c = h.q * h.pc;
    return { ...h, q0: q, v, c, pl: v - c, plp: c ? (v - c) / c * 100 : 0, day: prevE != null ? h.q * (pE - prevE) : 0, dayp: q && q.prev ? (q.p - q.prev) / q.prev * 100 : null, priced: pE != null };
  }).sort((a, b) => b.v - a.v);
}
function series(tk) { const s = S.hist.s?.[String(tk).toUpperCase()]; return s && s.d?.length ? s : null; }
const RANGES = { '1M': 31, '3M': 92, '6M': 183, '1A': 366 };
function cut(d, c, r) { const from = new Date(Date.now() - RANGES[r] * 864e5).toISOString().slice(0, 10); const i = Math.max(0, d.findIndex(x => x >= from)); return { d: d.slice(i), c: c.slice(i) }; }
function retOver(s, days) { if (!s) return null; const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10); const i = s.d.findIndex(x => x >= from); if (i < 0) return null; const a = s.c[i], b = s.c[s.c.length - 1]; return a ? (b - a) / a * 100 : null; }
function risk(c) {
  if (!c || c.length < 3) return { vol: null, dd: null };
  const r = []; for (let i = 1; i < c.length; i++) if (c[i - 1]) r.push(Math.log(c[i] / c[i - 1]));
  const m = r.reduce((a, b) => a + b, 0) / r.length, v = r.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, r.length - 1);
  let peak = c[0], dd = 0; for (const x of c) { peak = Math.max(peak, x); dd = Math.min(dd, (x - peak) / peak); }
  return { vol: Math.sqrt(v * 252) * 100, dd: dd * 100 };
}
function pfSeries() {
  const H = S.pf.holdings.filter(h => series(h.tk));
  if (!H.length) return null;
  const dates = [...new Set(H.flatMap(h => series(h.tk).d))].sort();
  const vals = dates.map(() => 0);
  for (const h of H) {
    const s = series(h.tk), f = fx(s.cur || Q(h.tk)?.cur) || 1; let j = 0, last = null;
    dates.forEach((d, i) => { while (j < s.d.length && s.d[j] <= d) { last = s.c[j]; j++; } vals[i] += last != null ? h.q * last / f : h.q * h.pc; });
  }
  return { d: dates, c: vals };
}

// ---------- grafico ----------
function chart(el, d, c, ref) {
  const draw = () => {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !c.length) { el.innerHTML = '<div class="empty">Storico non ancora disponibile.</div>'; return; }
    const all = ref ? [...c, ref] : c, lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * .08 || 1;
    const y0 = lo - pad, y1 = hi + pad, X = i => 4 + i / Math.max(1, c.length - 1) * (W - 8), Y = v => 8 + (1 - (v - y0) / (y1 - y0)) * (H - 30);
    const up = c[c.length - 1] >= c[0], col = up ? 'var(--up)' : 'var(--dn)';
    const line = c.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const area = `${line}L${X(c.length - 1).toFixed(1)},${H - 22}L${X(0)},${H - 22}Z`;
    const lab = (s) => { const [y, m, g] = s.split('-'); return `${+g}/${+m}${W > 420 ? '/' + y.slice(2) : ''}`; };
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" aria-label="Grafico"><defs><linearGradient id="g${el.id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${up ? '#3ccf7a' : '#ff6b5e'}" stop-opacity=".25"/><stop offset="1" stop-color="${up ? '#3ccf7a' : '#ff6b5e'}" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#g${el.id})"/>
      ${ref ? `<line x1="0" x2="${W}" y1="${Y(ref)}" y2="${Y(ref)}" stroke="var(--acc)" stroke-dasharray="4 4"/><text x="${W - 4}" y="${Y(ref) - 5}" text-anchor="end" font-size="11" fill="var(--acc)">carico</text>` : ''}
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>
      <text x="4" y="${H - 6}" font-size="11" fill="var(--mut)">${esc(lab(d[0]))}</text><text x="${W - 4}" y="${H - 6}" font-size="11" fill="var(--mut)" text-anchor="end">${esc(lab(d[d.length - 1]))}</text>
      <g id="cx${el.id}" style="display:none"><line y1="0" y2="${H - 22}" stroke="var(--mut)"/><circle r="4" fill="${col}"/><rect rx="6" height="36" fill="var(--ink)"/><text font-size="12" fill="var(--bg)"></text></g></svg>`;
    const svg = el.querySelector('svg'), g = el.querySelector('g[id^=cx]');
    const move = e => {
      const r = svg.getBoundingClientRect(), x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
      const i = Math.max(0, Math.min(c.length - 1, Math.round((x - 4) / (W - 8) * (c.length - 1))));
      const px = X(i), py = Y(c[i]), txt = `${lab(d[i])}  ${num(c[i])}`, tw = txt.length * 6.6 + 16, tx = Math.min(Math.max(px - tw / 2, 0), W - tw);
      g.style.display = ''; g.children[0].setAttribute('x1', px); g.children[0].setAttribute('x2', px);
      g.children[1].setAttribute('cx', px); g.children[1].setAttribute('cy', py);
      g.children[2].setAttribute('x', tx); g.children[2].setAttribute('y', 0); g.children[2].setAttribute('width', tw);
      g.children[3].setAttribute('x', tx + 8); g.children[3].setAttribute('y', 22); g.children[3].textContent = txt;
    };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', () => g.style.display = 'none');
  };
  draw();
  const ro = new ResizeObserver(() => draw()); ro.observe(el);
}
const rangeBtns = () => `<div class="rng">${Object.keys(RANGES).map(r => `<button data-rng="${r}" aria-pressed="${r === range}">${r}</button>`).join('')}</div>`;

// ---------- viste ----------
function setup() {
  $('#nav').hidden = true;
  $('#app').innerHTML = `<h1>Collega i tuoi dati</h1>
  <p class="mut">L'app legge e salva il tuo portafoglio in un archivio privato su GitHub. La chiave resta solo su questo telefono.</p>
  <form id="fSetup">
    <label>Nome utente GitHub<input name="owner" autocomplete="username" autocapitalize="none" required value="${esc(conn?.owner || '')}"></label>
    <label>Nome dell'archivio dei dati<input name="repo" autocapitalize="none" required value="${esc(conn?.repo || 'borsa-dati')}"></label>
    <label>Chiave GitHub (token)<input name="token" type="password" autocomplete="off" required placeholder="github_pat_…"></label>
    <button class="pri" type="submit">Collega</button>
    <p class="small mut" id="setupMsg">Per creare la chiave apri <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">questa pagina di GitHub</a>, scegli solo l'archivio dei dati e dai i permessi "Contents" e "Actions" in lettura e scrittura.</p>
  </form>`;
  $('#fSetup').onsubmit = async e => {
    e.preventDefault(); const f = e.target.elements, msg = $('#setupMsg');
    const c = { owner: f.owner.value.trim(), repo: f.repo.value.trim(), token: f.token.value.trim() };
    msg.textContent = 'Controllo…';
    try {
      const r = await fetch(`https://api.github.com/repos/${c.owner}/${c.repo}`, { headers: { Authorization: `Bearer ${c.token}` }, cache: 'no-store' });
      if (!r.ok) { msg.textContent = errMsg(r.status); return; }
      conn = c; LS.set('borsa.conn', c); cache = null; load();
    } catch { msg.textContent = 'Nessuna connessione. Riprova.'; }
  };
}

function status() {
  const u = S.prices.updated ? new Date(S.prices.updated) : null;
  const stale = S.prices.errors ? ` · ${Object.keys(S.prices.errors).length} simboli non trovati` : '';
  return `<p class="small mut" style="margin:0 0 10px">${loading ? 'Aggiorno…' : S.err ? `<span class="dn">${esc(S.err)}</span>` : u ? (S.prices.source === 'eodhd' ? 'Prezzi di chiusura, aggiornati ' + (u.toDateString() === new Date().toDateString() ? 'oggi alle ' : 'il ' + u.toLocaleDateString('it-IT') + ' alle ') + u.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : 'Prezzi delle ' + u.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) + (u.toDateString() !== new Date().toDateString() ? ' del ' + u.toLocaleDateString('it-IT') : '')) + esc(stale) : 'Prezzi non ancora scaricati'}</p>`;
}

function vPf() {
  const H = holdings(), tot = H.reduce((a, h) => a + h.v, 0), inv = H.reduce((a, h) => a + h.c, 0), day = H.reduce((a, h) => a + h.day, 0), pl = tot - inv;
  const dayp = tot - day ? day / (tot - day) * 100 : 0;
  return `<div class="top"><h1>Portafoglio</h1><button class="ic" id="refresh" aria-label="Aggiorna prezzi">↻ Aggiorna</button></div>${status()}
  <div class="small mut">Valore attuale</div><div class="big">${eur(tot)}</div>
  <div class="${sg(day)}" style="font-weight:500">${seur(day)} (${pct(dayp)}) oggi</div>
  <div class="kp"><div><span class="small mut">Investito</span><b>${eur(inv)}</b></div><div><span class="small mut">Guadagno totale</span><b class="${sg(pl)}">${seur(pl)} <span class="small">${pct(inv ? pl / inv * 100 : 0)}</span></b></div></div>
  ${tot ? `<div class="bar">${H.map((h, i) => `<span style="width:${h.v / tot * 100}%;background:${COLORS[i % COLORS.length]}"></span>`).join('')}</div>
  <div class="leg">${H.map((h, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(h.tk)} ${num(h.v / tot * 100, 1)}%</span>`).join('')}</div>` : ''}
  <h2>Titoli</h2>
  <div class="list">${H.length ? H.map(h => `<button class="item" data-open="${esc(h.id)}">
    <b>${esc(h.tk)}</b><span class="r"><b>${eur(h.v)}</b></span>
    <small>${esc(h.nm || h.q0?.name || '')} · ${num(h.q, h.q % 1 ? 4 : 0)} pz</small><span class="r small"><span class="${sg(h.dayp)}">${pct(h.dayp)} oggi</span> · <span class="${sg(h.pl)}">${pct(h.plp)}</span></span>
    </button>`).join('') : '<div class="empty">Nessun titolo ancora.<br>Aggiungi il primo qui sotto.</div>'}</div>
  <p><button class="pri wide" id="addH">+ Aggiungi titolo</button></p>`;
}

function vWl() {
  const W = S.pf.watch.map(w => { const q = Q(w.tk), po = Number(w.po); const d = q && po ? (q.p - po) / po * 100 : null; return { ...w, q0: q, d, hit: q && po ? (w.dir === 'sopra' ? q.p >= po : q.p <= po) : false, dayp: q && q.prev ? (q.p - q.prev) / q.prev * 100 : null }; });
  return `<div class="top"><h1>Watchlist</h1><button class="ic" id="refresh">↻ Aggiorna</button></div>${status()}
  <div class="list">${W.length ? W.map(w => `<button class="item" data-openw="${esc(w.id)}">
    <b>${esc(w.tk)}</b><span class="r"><b>${w.q0 ? money(w.q0.p, w.q0.cur) : '—'}</b></span>
    <small>${esc(w.nm || w.q0?.name || '')}${w.no ? ' · ' + esc(w.no) : ''}</small>
    <span class="r small">${w.hit ? '<span class="pill hit">Obiettivo raggiunto</span>' : w.po ? `obiettivo ${w.dir === 'sopra' ? '≥' : '≤'} ${num(w.po)} <span class="mut">(${pct(w.d)})</span>` : `<span class="${sg(w.dayp)}">${pct(w.dayp)} oggi</span>`}</span>
    </button>`).join('') : '<div class="empty">La watchlist è vuota.<br>Aggiungi un titolo e un prezzo obiettivo: ti arriva una notifica quando lo raggiunge.</div>'}</div>
  <p><button class="pri wide" id="addW">+ Aggiungi alla watchlist</button></p>`;
}

function vAn() {
  const H = holdings(), P = pfSeries();
  const rows = H.map(h => { const s = series(h.tk); return { h, m1: retOver(s, 31), m3: retOver(s, 92), y1: retOver(s, 366), ...risk(s ? cut(s.d, s.c, '1A').c : null) }; });
  const pr = P ? risk(cut(P.d, P.c, '1A').c) : {};
  const byCur = {}; for (const h of H) { const c = h.q0?.cur || 'EUR'; byCur[c] = (byCur[c] || 0) + h.v; }
  const tot = H.reduce((a, h) => a + h.v, 0);
  const movers = H.filter(h => h.dayp != null).sort((a, b) => b.dayp - a.dayp);
  return `<h1>Analisi</h1>${status()}
  ${P ? `<div class="small mut">Andamento del portafoglio con le quantità di oggi</div><div class="fig" id="pfc"></div>${rangeBtns()}
  <div class="stats"><div><span>Rendimento ${range}</span><b id="pfret"></b></div><div><span>Volatilità annua (1 anno)</span><b>${pr.vol != null ? num(pr.vol, 1) + '%' : '—'}</b></div><div><span>Calo massimo (1 anno)</span><b class="dn">${pr.dd != null ? num(pr.dd, 1) + '%' : '—'}</b></div><div><span>Titoli</span><b>${H.length}</b></div></div>` : '<div class="empty">I grafici compaiono dopo il primo aggiornamento dei prezzi.</div>'}
  ${movers.length ? `<h2>Oggi</h2><div class="stats"><div><span>Migliore</span><b class="${sg(movers[0].dayp)}">${esc(movers[0].tk)} ${pct(movers[0].dayp)}</b></div><div><span>Peggiore</span><b class="${sg(movers.at(-1).dayp)}">${esc(movers.at(-1).tk)} ${pct(movers.at(-1).dayp)}</b></div></div>` : ''}
  ${rows.length ? `<h2>Rendimenti per titolo</h2><div class="scroll"><table><thead><tr><th>Titolo</th><th>1 mese</th><th>3 mesi</th><th>1 anno</th><th>Volatilità</th><th>Calo max</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td><b>${esc(r.h.tk)}</b></td><td class="${sg(r.m1)}">${pct(r.m1)}</td><td class="${sg(r.m3)}">${pct(r.m3)}</td><td class="${sg(r.y1)}">${pct(r.y1)}</td><td>${r.vol != null ? num(r.vol, 0) + '%' : '—'}</td><td class="dn">${r.dd != null ? num(r.dd, 0) + '%' : '—'}</td></tr>`).join('')}</tbody></table></div>
  <p class="small mut">Volatilità: quanto oscilla il prezzo in un anno (più alta = più rischio). Calo max: la discesa peggiore dal picco nell'ultimo anno.</p>` : ''}
  ${tot ? `<h2>Per valuta</h2><div class="bar">${Object.entries(byCur).map(([c, v], i) => `<span style="width:${v / tot * 100}%;background:${COLORS[i % COLORS.length]}"></span>`).join('')}</div><div class="leg">${Object.entries(byCur).map(([c, v], i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(c)} ${num(v / tot * 100, 1)}%</span>`).join('')}</div>` : ''}`;
}

function vSt() {
  const topic = S.cfg.ntfy_topic || '';
  return `<h1>Impostazioni</h1>
  <h2>Notifiche</h2>
  ${topic ? `<div class="note">Apri l'app <b>ntfy</b>, tocca <b>+</b> e iscriviti a questo argomento:<p><code id="topic">${esc(topic)}</code></p><div class="row"><button id="copyTopic" class="ic">Copia</button><a class="btn ic" href="https://ntfy.sh/${encodeURIComponent(topic)}" target="_blank" rel="noopener">Apri in ntfy</a></div><p class="small mut">Tienilo segreto: chi lo conosce può leggere le tue notifiche.</p></div>` : '<div class="note">Argomento delle notifiche non impostato (manca config.json nell\'archivio).</div>'}
  <form id="fSet" style="margin-top:12px"><label>Avvisami se un mio titolo si muove di più del (%) in un giorno<input name="dm" inputmode="decimal" value="${inNum(S.pf.settings.dailyMove)}" placeholder="0 = mai"></label><button type="submit">Salva</button></form>
  <h2>Dati</h2>
  <div class="note">Archivio: <b>${esc(conn.owner)}/${esc(conn.repo)}</b> (privato).<br><span class="small mut">Prezzi di chiusura aggiornati in automatico ogni sera verso le 22:45. Il piano gratuito dei dati concede 20 richieste al giorno: usa "Aggiorna prezzi ora" solo quando serve.</span></div>
  <p class="row"><button id="refresh">↻ Aggiorna prezzi ora</button><button id="reload">Ricarica dati</button></p>
  <h2>Simboli</h2>
  <div class="note small">Usa i simboli di Yahoo Finanza: <code>ENI.MI</code> Milano, <code>AAPL</code> USA, <code>SAP.DE</code> Francoforte, <code>VWCE.DE</code> ETF su Xetra, <code>SWDA.MI</code> ETF su Milano, <code>BTC-EUR</code> bitcoin. Se non sei sicuro, cerca il titolo su finance.yahoo.com e copia il simbolo.</div>
  <p><button id="logout" class="wide">Scollega questo telefono</button></p>`;
}

function render() {
  if (!conn) return setup();
  $('#nav').hidden = false;
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.v === view ? 'page' : 'false'));
  $('#app').innerHTML = view === 'wl' ? vWl() : view === 'an' ? vAn() : view === 'st' ? vSt() : vPf();
  if (view === 'an') { const P = pfSeries(); if (P) { const k = cut(P.d, P.c, range); chart($('#pfc'), k.d, k.c); const r = k.c.length ? (k.c.at(-1) - k.c[0]) / k.c[0] * 100 : null; const el = $('#pfret'); el.textContent = pct(r); el.className = sg(r); } }
}

// ---------- schede (dettaglio e moduli) ----------
function sheet(html, after) { $('#sheetBody').innerHTML = '<div class="grab"></div>' + html; $('#sheet').classList.add('on'); if (after) after(); }
function closeSheet() { $('#sheet').classList.remove('on'); $('#sheetBody').innerHTML = ''; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

function detail(id) {
  const h = holdings().find(x => x.id === id); if (!h) return;
  const s = series(h.tk), q = h.q0, f = q ? fx(q.cur) : 1;
  const refLocal = q && q.cur !== 'EUR' && f ? h.pc * f : h.pc;
  const draw = () => {
    sheet(`<div class="top"><div><h1>${esc(h.tk)}</h1><div class="small mut">${esc(h.nm || q?.name || '')}${q?.ex ? ' · ' + esc(q.ex) : ''}</div></div><button class="ic" data-close>Chiudi</button></div>
    <div class="big" style="font-size:40px;margin-top:10px">${q ? money(q.p, q.cur) : '—'}</div><div class="${sg(h.dayp)}">${pct(h.dayp)} oggi</div>
    ${s ? `<div class="fig" id="dc"></div>${rangeBtns()}` : '<div class="empty" style="margin-top:10px">Grafico disponibile dopo il prossimo aggiornamento.</div>'}
    <div class="stats">
      <div><span>Quantità</span><b>${num(h.q, h.q % 1 ? 4 : 0)}</b></div><div><span>Prezzo medio di carico</span><b>${eur(h.pc)}</b></div>
      <div><span>Valore</span><b>${eur(h.v)}</b></div><div><span>Guadagno</span><b class="${sg(h.pl)}">${seur(h.pl)} (${pct(h.plp)})</b></div>
      <div><span>Minimo 52 sett.</span><b>${q?.lo52 != null ? money(q.lo52, q.cur) : '—'}</b></div><div><span>Massimo 52 sett.</span><b>${q?.hi52 != null ? money(q.hi52, q.cur) : '—'}</b></div>
      <div><span>Rendimento 1 anno</span><b class="${sg(retOver(s, 366))}">${pct(retOver(s, 366))}</b></div><div><span>Calo massimo 1 anno</span><b class="dn">${s ? num(risk(cut(s.d, s.c, '1A').c).dd, 1) + '%' : '—'}</b></div>
    </div>
    ${q && q.cur !== 'EUR' ? `<p class="small mut">Prezzo in ${esc(q.cur)}; valore e guadagno sono in euro al cambio di oggi (1 € = ${num(f, 4)} ${esc(q.cur)}).</p>` : ''}
    <p class="row"><button data-edit="${esc(h.id)}">Modifica</button><button data-del="${esc(h.id)}">Elimina</button></p>`,
      () => { if (s) { const k = cut(s.d, s.c, range); chart($('#dc'), k.d, k.c, refLocal); } });
  };
  draw();
  $('#sheetBody').onclick = e => { const b = e.target.closest('[data-rng]'); if (b) { range = b.dataset.rng; draw(); } };
}

function formH(id) {
  const h = S.pf.holdings.find(x => x.id === id) || {};
  sheet(`<div class="top"><h1>${id ? 'Modifica titolo' : 'Nuovo titolo'}</h1><button class="ic" data-close>Chiudi</button></div>
  <form id="fH"><label>Simbolo (Yahoo)<input name="tk" required autocapitalize="characters" autocomplete="off" placeholder="es. ENI.MI, AAPL, VWCE.DE" value="${esc(h.tk || '')}"></label>
  <label>Nome (facoltativo)<input name="nm" value="${esc(h.nm || '')}"></label>
  <div class="row"><label>Quantità<input name="q" inputmode="decimal" required value="${inNum(h.q)}"></label><label>Prezzo medio pagato €<input name="pc" inputmode="decimal" required value="${inNum(h.pc)}"></label></div>
  <p class="small mut" style="margin:0">Per i titoli in dollari o altre valute, scrivi quanto hai pagato in euro per ogni azione.</p>
  <button class="pri" type="submit">Salva</button></form>`, () => { if (!id) $('#fH').elements.tk.focus(); });
  $('#fH').onsubmit = e => {
    e.preventDefault(); const f = e.target.elements;
    const it = { id: id || uid(), tk: f.tk.value.trim().toUpperCase(), nm: f.nm.value.trim(), q: parseNum(f.q.value), pc: parseNum(f.pc.value) };
    if (!it.tk || !it.q) return;
    if (id) S.pf.holdings = S.pf.holdings.map(x => x.id === id ? it : x); else S.pf.holdings.push(it);
    closeSheet(); save(`${id ? 'Modificato' : 'Aggiunto'} ${it.tk}`); toast(`${it.tk} salvato.${Q(it.tk) ? '' : ' Il prezzo arriva in circa un minuto.'}`);
    if (!Q(it.tk)) setTimeout(() => load(true), 90000);
  };
}

function formW(id) {
  const w = S.pf.watch.find(x => x.id === id) || { dir: 'sotto' };
  const q = id ? Q(w.tk) : null;
  sheet(`<div class="top"><h1>${id ? esc(w.tk) : 'Aggiungi alla watchlist'}</h1><button class="ic" data-close>Chiudi</button></div>
  ${q ? `<div class="big" style="font-size:34px">${money(q.p, q.cur)}</div>${series(w.tk) ? `<div class="fig" id="wc"></div>` : ''}` : ''}
  <form id="fW" style="margin-top:12px"><label>Simbolo (Yahoo)<input name="tk" required autocapitalize="characters" autocomplete="off" value="${esc(w.tk || '')}"></label>
  <label>Nome (facoltativo)<input name="nm" value="${esc(w.nm || '')}"></label>
  <div class="row"><label>Avvisami se<select name="dir"><option value="sotto" ${w.dir !== 'sopra' ? 'selected' : ''}>scende a</option><option value="sopra" ${w.dir === 'sopra' ? 'selected' : ''}>sale a</option></select></label>
  <label>Prezzo obiettivo<input name="po" inputmode="decimal" value="${inNum(w.po)}" placeholder="nella valuta del titolo"></label></div>
  <label>Nota<input name="no" value="${esc(w.no || '')}"></label>
  <button class="pri" type="submit">Salva</button>${id ? `<button type="button" data-delw="${esc(id)}">Elimina</button>` : ''}</form>`,
    () => { if (q && series(w.tk)) { const s = series(w.tk), k = cut(s.d, s.c, '6M'); chart($('#wc'), k.d, k.c, Number(w.po) || null); } });
  $('#fW').onsubmit = e => {
    e.preventDefault(); const f = e.target.elements;
    const it = { id: id || uid(), tk: f.tk.value.trim().toUpperCase(), nm: f.nm.value.trim(), dir: f.dir.value, po: parseNum(f.po.value), no: f.no.value.trim() };
    if (!it.tk) return;
    if (id) S.pf.watch = S.pf.watch.map(x => x.id === id ? it : x); else S.pf.watch.push(it);
    closeSheet(); save(`Watchlist: ${it.tk}`); toast(`${it.tk} salvato.`);
    if (!Q(it.tk)) setTimeout(() => load(true), 90000);
  };
}

function toast(m, undo) { $('#tmsg').textContent = m; $('#tbtn').hidden = !undo; $('#toast').style.display = 'flex'; clearTimeout(tt); tt = setTimeout(() => $('#toast').style.display = 'none', 6000); }
$('#tbtn').onclick = () => { if (!lastDel) return; S.pf[lastDel.k].splice(lastDel.i, 0, lastDel.it); lastDel = null; save('Ripristinato'); $('#toast').style.display = 'none'; };

// ---------- eventi ----------
document.addEventListener('click', e => {
  const b = e.target.closest('button,[data-open],[data-openw]'); if (!b) return; const d = b.dataset;
  if (b.closest('nav')) { view = d.v; history.replaceState(null, '', '#' + view); render(); scrollTo(0, 0); return; }
  if ('close' in d) closeSheet();
  if (d.open) detail(d.open);
  if (d.openw) formW(d.openw);
  if (d.edit) formH(d.edit);
  if (d.rng && b.closest('#app')) { range = d.rng; render(); }
  if (d.del) { const i = S.pf.holdings.findIndex(x => x.id === d.del); lastDel = { k: 'holdings', i, it: S.pf.holdings[i] }; S.pf.holdings.splice(i, 1); closeSheet(); save('Eliminato ' + lastDel.it.tk); toast(lastDel.it.tk + ' eliminato.', true); }
  if (d.delw) { const i = S.pf.watch.findIndex(x => x.id === d.delw); lastDel = { k: 'watch', i, it: S.pf.watch[i] }; S.pf.watch.splice(i, 1); closeSheet(); save('Watchlist: tolto ' + lastDel.it.tk); toast(lastDel.it.tk + ' tolto.', true); }
  if (b.id === 'addH') formH();
  if (b.id === 'addW') formW();
  if (b.id === 'refresh') refreshPrices();
  if (b.id === 'reload') load();
  if (b.id === 'copyTopic') navigator.clipboard?.writeText(S.cfg.ntfy_topic || '').then(() => toast('Copiato.'), () => toast('Copia non riuscita: tieni premuto sul testo.'));
  if (b.id === 'logout') { localStorage.removeItem('borsa.conn'); localStorage.removeItem('borsa.cache'); conn = null; cache = null; S.pf = norm(); render(); }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'fSet') return; e.preventDefault();
  S.pf.settings.dailyMove = parseNum(e.target.elements.dm.value); save('Impostazioni'); toast('Salvato.');
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && conn) load(true); });
addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

render();
if (conn) load(!!cache);
setInterval(() => { if (conn && document.visibilityState === 'visible') load(true); }, 5 * 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
