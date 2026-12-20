// Portfel – interfejs. Dane portfela są tylko w localStorage (js/store.js).

import * as C from './calc.js';
import * as S from './store.js';
import { demoPrices, demoData } from './demo.js';

const APP_VERSION = '1.3.0';

const state = {
  config: null,
  realPrices: null,
  prices: null,
  data: null,
  demo: false,
  tab: sessionStorage.getItem('portfel.tab') || 'portfolio',
  charts: [],
  range: sessionStorage.getItem('portfel.range') || 'all',
  loadedAt: 0,
};

const $ = (sel, root = document) => root.querySelector(sel);
const main = $('#main');

// ---------- formatowanie ----------

const nfCache = {};
function nf(key, opts) {
  return nfCache[key] || (nfCache[key] = new Intl.NumberFormat('pl-PL', opts));
}
export function money(v, cur = 'PLN') {
  if (!Number.isFinite(v)) return '–';
  return nf('m' + cur, { style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
}
function signed(v, cur = 'PLN') {
  if (!Number.isFinite(v)) return '–';
  const r = Math.abs(v) < 0.005 ? 0 : v;
  return (r > 0 ? '+' : r < 0 ? '−' : '') + money(Math.abs(r), cur);
}
function pct(v, digits = 2) {
  if (!Number.isFinite(v)) return '–';
  const r = Math.abs(v) < 0.00005 ? 0 : v;
  return (r > 0 ? '+' : r < 0 ? '−' : '') + nf('p' + digits, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(r));
}
function share(v) {
  return nf('s', { style: 'percent', maximumFractionDigits: 1 }).format(v);
}
function num(v, max = 4) {
  return nf('n' + max, { maximumFractionDigits: max }).format(v);
}
function rate(v) {
  return nf('r', { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(v);
}
function dateStr(d) {
  if (!d) return '–';
  const [y, m, day] = d.split('-');
  return `${day}.${m}.${y}`;
}
function dateTimeStr(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function cls(v) {
  if (!Number.isFinite(v) || Math.abs(v) < 0.005) return '';
  return v > 0 ? 'up' : 'down';
}
function arrow(v) {
  if (!Number.isFinite(v) || Math.abs(v) < 0.005) return '';
  return v > 0 ? '▲ ' : '▼ ';
}
function txCount(n) {
  const m10 = n % 10, m100 = n % 100;
  const word = n === 1 ? 'transakcja' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'transakcje' : 'transakcji';
  return `${n} ${word}`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

// ---------- dane ----------

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadPrices() {
  try {
    state.realPrices = await fetchJson('data/prices.json', { cache: 'no-cache' });
  } catch (e) {
    console.warn('Brak kursów', e);
    state.realPrices = state.realPrices || { updatedAt: null, status: {}, series: {} };
  }
  state.loadedAt = Date.now();
}

function applyMode() {
  state.demo = S.isDemo();
  if (state.demo) {
    state.prices = demoPrices(state.config, today());
    state.data = demoData(state.config, state.prices);
  } else {
    state.prices = state.realPrices;
    state.data = S.loadData();
  }
  $('#demo-badge').hidden = !state.demo;
}

function persist() {
  if (!state.demo) S.saveData(state.data);
}

// Kursy i transakcje przeliczone do skali po podziałach (split) – używane we wszystkich obliczeniach.
// state.prices i state.data.transactions zostają surowe (tak jak w danych i jak wpisał użytkownik).
let adjCache = { src: null, prices: null, applied: [] };
function adjusted() {
  if (adjCache.src !== state.prices) {
    const r = C.adjustPrices(state.prices, state.config.splits || []);
    adjCache = { src: state.prices, prices: r.prices, applied: r.applied };
  }
  return adjCache;
}
function aPrices() {
  return adjusted().prices;
}
function aTx(list) {
  return C.adjustTransactions(list, adjusted().applied, state.prices);
}

function instruments() {
  return state.config.instruments;
}
function portfolioInstruments() {
  return instruments().filter((i) => i.group === 'core' || i.group === 'satellite');
}
function instrument(symbol) {
  return instruments().find((i) => i.symbol === symbol);
}
function market() {
  return C.createMarket(aPrices(), aTx(state.data.transactions));
}
function lastMarketDate() {
  let max = null;
  for (const s of Object.values(state.prices.series || {})) {
    const keys = Object.keys(s);
    const last = keys.length ? keys.sort()[keys.length - 1] : null;
    if (last && (!max || last > max)) max = last;
  }
  return max;
}

// ---------- nagłówek: data aktualizacji kursów ----------

function renderPricesInfo() {
  const el = $('#prices-info');
  const p = state.prices;
  el.classList.remove('stale');
  if (state.demo) {
    el.textContent = 'Tryb demo – fikcyjne kursy i transakcje';
    return;
  }
  if (!p.updatedAt) {
    el.textContent = 'Brak pobranych kursów – uruchom workflow historii (README).';
    el.classList.add('stale');
    return;
  }
  const failed = Object.entries(p.status || {})
    .filter(([, s]) => s.lastError && (!s.lastSuccess || s.lastErrorAt > s.lastSuccess))
    .map(([k]) => k);
  const ageDays = (Date.now() - new Date(p.updatedAt).getTime()) / 86400000;
  let txt = `Kursy zaktualizowane: ${dateTimeStr(p.updatedAt)}`;
  const lm = lastMarketDate();
  if (lm) txt += ` · notowania z ${dateStr(lm)}`;
  if (ageDays > 4) { txt = '⚠ ' + txt; el.classList.add('stale'); }
  if (failed.length) { txt += ` · ⚠ brak aktualizacji: ${failed.join(', ')}`; el.classList.add('stale'); }
  el.textContent = txt;
}

// ---------- zakładki ----------

const ICONS = {
  portfolio: '<path d="M3 7h18v12H3z M8 7V5h8v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  charts: '<path d="M4 19V5 M4 19h16 M7 15l4-4 3 3 5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  transactions: '<path d="M4 7h13l-3-3 M20 17H7l3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  watchlist: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  settings: '<circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9l2.1 2.1 M17 17l2.1 2.1 M4.9 19.1L7 17 M17 7l2.1-2.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
};

const TABS = [
  { id: 'portfolio', label: 'Portfel', render: renderPortfolio },
  { id: 'charts', label: 'Wykresy', render: renderCharts },
  { id: 'transactions', label: 'Transakcje', render: renderTransactions },
  { id: 'watchlist', label: 'Obserwowane', render: renderWatchlist },
  { id: 'settings', label: 'Ustawienia', render: renderSettings },
];

function renderTabbar() {
  $('#tabbar').innerHTML = TABS.map((t) => `
    <button type="button" data-tab="${t.id}" ${t.id === state.tab ? 'aria-current="page"' : ''}>
      <svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[t.id]}</svg>${t.label}
    </button>`).join('');
}

function destroyCharts() {
  for (const c of state.charts) c.destroy();
  state.charts = [];
}

function render() {
  if (!TABS.some((t) => t.id === state.tab)) state.tab = 'portfolio';
  destroyCharts();
  renderTabbar();
  renderPricesInfo();
  TABS.find((t) => t.id === state.tab).render();
}

function setTab(id) {
  state.tab = id;
  sessionStorage.setItem('portfel.tab', id);
  render();
  window.scrollTo(0, 0);
}

// ---------- Portfel ----------

function renderPortfolio() {
  const d = today();
  const all = C.computePositions(aTx(state.data.transactions), instruments(), market(), d);
  const open = all.filter((p) => p.qty > 0);
  const closed = all.filter((p) => p.qty === 0);
  if (state.data.transactions.length === 0) {
    main.innerHTML = `<div class="card empty">
      <p>Nie masz jeszcze żadnych transakcji.${state.data.cash.amount > 0 ? `<br>Wolne środki: <strong>${money(state.data.cash.amount)}</strong>` : ''}</p>
      <div class="btn-row"><button class="btn btn-primary" data-act="add-tx">Dodaj transakcję</button>
      <button class="btn" data-act="goto-settings">Import / tryb demo</button></div></div>`;
    return;
  }
  const s = C.summarize(all);
  const a = C.allocation(open, state.data.settings.targetCore);
  const cash = state.data.cash.amount;
  const total = s.valuePln + cash;

  const groupHtml = (group, title) => {
    const list = open.filter((p) => p.group === group).sort((x, y) => y.valuePln - x.valuePln);
    if (!list.length) return '';
    return `<h2 class="section-title"><span>${title}</span><span>${money(list.reduce((t, p) => t + p.valuePln, 0))}</span></h2>
      <div class="positions">${list.map((p) => positionHtml(p, a.total)).join('')}</div>`;
  };

  main.innerHTML = `
    <div class="top-grid">
      <section class="card" aria-labelledby="sum-h">
        <h2 id="sum-h">Wartość portfela</h2>
        <p class="hero">${money(total)}</p>
        <p class="hero-sub ${cls(s.plPln)}">${arrow(s.plPln)}${signed(s.plPln)} (${pct(s.plPct)})</p>
        <dl class="kv">
          <dt>Inwestycje</dt><dd>${money(s.valuePln)}</dd>
          <dt>Wolne środki <button type="button" class="inline-link" data-act="edit-cash">zmień</button></dt><dd>${money(cash)}${total > 0 ? ` <span class="muted small">(${share(cash / total)})</span>` : ''}</dd>
          <div class="sep"></div>
          <dt>Wpływ cen</dt><dd class="${cls(s.priceEffectPln)}">${signed(s.priceEffectPln)}</dd>
          <dt>Wpływ kursów walut</dt><dd class="${cls(s.fxEffectPln)}">${signed(s.fxEffectPln)}</dd>
          <div class="sep"></div>
          <dt>Koszt otwartych pozycji</dt><dd>${money(s.costPln)}</dd>
          <dt>Zysk zrealizowany</dt><dd class="${cls(s.realizedPln)}">${signed(s.realizedPln)}</dd>
          <dt>Prowizje łącznie</dt><dd>${money(s.commissionPln)}</dd>
        </dl>
      </section>
      ${allocationHtml(a)}
    </div>
    ${groupHtml('core', 'Core')}
    ${groupHtml('satellite', 'Satellite')}
    ${closed.length ? `<h2 class="section-title"><span>Zamknięte pozycje</span></h2>
      <div class="card"><dl class="kv">${closed.map((p) => `<dt>${esc(p.instrument.ticker)}</dt><dd class="${cls(p.realizedPln)}">${signed(p.realizedPln)}</dd>`).join('')}</dl>
      <p class="note">Zysk zrealizowany w PLN (po prowizjach).</p></div>` : ''}
    <p class="note">Wartość portfela = inwestycje + wolne środki. Zysk/strata i podział core/satellite dotyczą inwestycji (otwartych pozycji). Średnia cena zawiera prowizje zakupu. Wpływ cen + wpływ kursów walut = zysk/strata w PLN.</p>`;

  drawAllocation(a);
}

function allocationHtml(a) {
  const row = (key, label, color) => {
    const g = a[key];
    const diffPp = g.diff * 100;
    const action = Math.abs(g.toTargetPln) < 1 ? 'zgodnie z celem'
      : g.toTargetPln > 0 ? `brakuje ${money(g.toTargetPln)}` : `nadwyżka ${money(-g.toTargetPln)}`;
    return `<div class="alloc-row">
      <div class="alloc-head"><span><i class="swatch" style="background:${color}"></i>${label}</span><span>${share(g.share)}</span></div>
      <div class="bar" role="img" aria-label="${label}: ${share(g.share)}, cel ${share(g.target)}">
        <span style="width:${(g.share * 100).toFixed(2)}%;background:${color}"></span>
        <i style="left:calc(${(g.target * 100).toFixed(2)}% - 1px)"></i>
      </div>
      <div class="small muted">cel ${share(g.target)} · ${diffPp >= 0 ? '+' : '−'}${num(Math.abs(diffPp), 1)} pp · ${action}</div>
    </div>`;
  };
  return `<section class="card" aria-labelledby="alloc-h">
    <h2 id="alloc-h">Podział core / satellite</h2>
    <div class="alloc">
      <div class="alloc-chart"><canvas id="alloc-chart" aria-label="Wykres udziałów core i satellite" role="img"></canvas></div>
      <div>${row('core', 'Core', 'var(--series-1)')}${row('satellite', 'Satellite', 'var(--series-2)')}</div>
    </div>
    <p class="note">Kreska na pasku = cel z ustawień.</p>
  </section>`;
}

function drawAllocation(a) {
  const canvas = $('#alloc-chart');
  if (!canvas || !window.Chart || a.total <= 0) return;
  state.charts.push(new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: ['Core', 'Satellite'],
      datasets: [{
        data: [a.core.value, a.satellite.value],
        backgroundColor: [cssVar('--series-1'), cssVar('--series-2')],
        borderColor: cssVar('--surface'),
        borderWidth: 2,
        hoverOffset: 0,
      }],
    },
    options: {
      cutout: '62%',
      animation: false,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (ctx) => ` ${ctx.label}: ${money(ctx.parsed)} (${share(ctx.parsed / a.total)})` } },
      },
    },
  }));
}

function positionHtml(p, total) {
  const i = p.instrument;
  const cur = p.currency;
  const fxLabel = `${cur}/PLN`;
  const priceNote = p.priceSource === 'transaction' ? ' (z transakcji)' : '';
  const fxRows = cur === 'PLN' ? '' : `
    <dt>Śr. kurs ${fxLabel} zakupu</dt><dd>${rate(p.avgFx)}</dd>
    <dt>Kurs ${fxLabel} (${dateStr(p.fxDate)})</dt><dd>${rate(p.fx)}</dd>`;
  return `<details class="pos">
    <summary>
      <span class="pos-name">${esc(i.ticker)} <span class="muted small">${esc(i.exchange || '')}</span></span>
      <span class="pos-val">${money(p.valuePln)}</span>
      <span class="pos-sub">${esc(i.name)} · ${num(p.qty)} szt.</span>
      <span class="pos-pl ${cls(p.plPln)}">${arrow(p.plPln)}${pct(p.plPlnPct)}</span>
    </summary>
    <div class="pos-body">
      <dl class="kv">
        <dt>Ilość</dt><dd>${num(p.qty, 6)}</dd>
        <dt>Śr. cena zakupu</dt><dd>${money(p.avgPrice, cur)}</dd>
        <dt>Cena (${dateStr(p.priceDate)})${priceNote}</dt><dd>${money(p.price, cur)}</dd>
        <dt>Wartość (${cur})</dt><dd>${money(p.valueCcy, cur)}</dd>
        <dt>Zysk/strata (${cur})</dt><dd class="${cls(p.plCcy)}">${signed(p.plCcy, cur)} (${pct(p.plCcyPct)})</dd>
        <div class="sep"></div>
        ${fxRows}
        <dt>Koszt (PLN)</dt><dd>${money(p.costPln)}</dd>
        <dt>Wartość (PLN)</dt><dd>${money(p.valuePln)}</dd>
        <dt>Zysk/strata (PLN)</dt><dd class="${cls(p.plPln)}">${signed(p.plPln)} (${pct(p.plPlnPct)})</dd>
        <dt>&nbsp;· wpływ ceny</dt><dd class="${cls(p.priceEffectPln)}">${signed(p.priceEffectPln)}</dd>
        <dt>&nbsp;· wpływ kursu ${cur}</dt><dd class="${cls(p.fxEffectPln)}">${signed(p.fxEffectPln)}</dd>
        ${Math.abs(p.realizedPln) > 0.004 ? `<dt>Zysk zrealizowany</dt><dd class="${cls(p.realizedPln)}">${signed(p.realizedPln)}</dd>` : ''}
        <dt>Udział w portfelu</dt><dd>${total > 0 ? share(p.valuePln / total) : '–'}</dd>
      </dl>
    </div>
  </details>`;
}

// ---------- Wykresy: wartość w czasie i TWR vs benchmarki ----------

const RANGES = [
  { id: '1m', label: '1M' },
  { id: '3m', label: '3M' },
  { id: 'ytd', label: 'YTD' },
  { id: '1y', label: '1R' },
  { id: 'all', label: 'Całość' },
];

function rangeStart(id, first, last) {
  let from = first;
  if (id === '1m') from = C.addMonths(last, -1);
  else if (id === '3m') from = C.addMonths(last, -3);
  else if (id === '1y') from = C.addMonths(last, -12);
  else if (id === 'ytd') from = last.slice(0, 4) + '-01-01';
  return from < first ? first : from;
}

const compactPln = (v) => nf('c', { notation: 'compact', maximumFractionDigits: 1 }).format(v) + ' zł';
const pctAxis = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + nf('pa', { maximumFractionDigits: 1 }).format(Math.abs(v * 100)) + '%';

// pionowa linia pod kursorem (crosshair)
const crosshair = {
  id: 'crosshair',
  afterDatasetsDraw(chart) {
    const a = chart.tooltip && chart.tooltip.getActiveElements();
    if (!a || !a.length) return;
    const x = a[0].element.x;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = cssVar('--axis');
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
    ctx.restore();
  },
};

// Oś X to prawdziwa skala czasu (dane tygodniowe i dzienne mają proporcjonalne odstępy).
function dayMs(d) {
  return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
}
function msLabel(v) {
  const d = new Date(v);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}`;
}

function lineChart(canvas, labels, datasets, fmtY, fmtAxis) {
  const xs = labels.map(dayMs);
  const sets = datasets.map((ds) => ({ ...ds, data: ds.data.map((y, i) => ({ x: xs[i], y })) }));
  return new Chart(canvas, {
    type: 'line',
    data: { datasets: sets },
    plugins: [crosshair],
    options: {
      animation: false,
      maintainAspectRatio: false,
      spanGaps: true,
      parsing: false,
      interaction: { mode: 'index', intersect: false },
      elements: { point: { radius: 0, hoverRadius: 4, hitRadius: 8 }, line: { borderWidth: 2, tension: 0 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => dateStr(labels[items[0].dataIndex]),
            label: (ctx) => ` ${ctx.dataset.label}: ${fmtY(ctx.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          min: xs[0],
          max: xs[xs.length - 1],
          grid: { display: false },
          border: { color: cssVar('--axis') },
          ticks: { color: cssVar('--text-2'), maxRotation: 0, autoSkip: true, maxTicksLimit: 5, callback: msLabel },
        },
        y: {
          grid: { color: cssVar('--grid') },
          border: { display: false },
          ticks: { color: cssVar('--text-2'), maxTicksLimit: 5, callback: fmtAxis },
        },
      },
    },
  });
}

function legendHtml(items) {
  return `<ul class="legend">${items.map((i) => `<li><i class="swatch" style="background:${i.color}${i.dashed ? ';opacity:.6' : ''}"></i>${esc(i.label)}${i.value != null ? `: <strong style="margin-left:4px">${i.value}</strong>` : ''}</li>`).join('')}</ul>`;
}

function renderCharts() {
  const txs = state.data.transactions;
  if (txs.length === 0) {
    main.innerHTML = '<div class="card empty"><p>Wykresy pojawią się po dodaniu transakcji.</p></div>';
    return;
  }
  const history = C.portfolioHistory(aTx(txs), instruments(), aPrices(), today());
  if (history.length === 0) { main.innerHTML = '<div class="card empty"><p>Brak danych.</p></div>'; return; }
  const first = history[0].date, last = history[history.length - 1].date;
  const from = rangeStart(state.range, first, last);
  const hist = history.filter((h) => h.date >= from);
  const dates = hist.map((h) => h.date);

  const twrAll = C.twrSeries(history);
  const twr = C.rebase(twrAll, from);
  const m = C.createMarket(aPrices());
  const benches = (state.config.benchmarks || []).map((b, i) => {
    const inst = instrument(b.symbol) || { currency: 'USD' };
    const all = C.benchmarkSeries(m, b.symbol, inst.currency, history.map((h) => h.date));
    return { ...b, color: `var(--series-${i + 2})`, cssColor: cssVar(`--series-${i + 2}`), series: C.rebase(all, from) };
  });
  const lastOf = (s) => { for (let i = s.length - 1; i >= 0; i--) if (s[i].twr !== null) return s[i].twr; return null; };
  const lastH = hist[hist.length - 1];
  const firstH = hist[0];
  const prev = history[history.indexOf(firstH) - 1];
  const investedBefore = prev ? prev.invested : 0;
  const valueBefore = prev ? prev.value : 0;

  main.innerHTML = `
    <div class="chips" role="group" aria-label="Zakres">${RANGES.map((r) => `<button type="button" class="chip" data-range="${r.id}" aria-pressed="${r.id === state.range}">${r.label}</button>`).join('')}</div>

    <section class="card">
      <h2>Wartość inwestycji</h2>
      <p class="hero" style="font-size:26px">${money(lastH.value)}</p>
      <p class="small muted" style="margin:2px 0 10px">Od ${dateStr(firstH.date)}: wpłaty netto ${signed(lastH.invested - investedBefore)} · wynik <span class="${cls((lastH.value - valueBefore) - (lastH.invested - investedBefore))}">${signed((lastH.value - valueBefore) - (lastH.invested - investedBefore))}</span></p>
      <div class="chart-box"><canvas id="value-chart" role="img" aria-label="Wykres wartości portfela w czasie"></canvas></div>
      ${legendHtml([{ label: 'Wartość', color: 'var(--series-1)' }, { label: 'Wpłacony kapitał (netto)', color: 'var(--text-2)', dashed: true }])}
      <p class="note">Bez wolnych środków – aplikacja zna tylko ich bieżące saldo, nie historię.</p>
    </section>

    <section class="card">
      <h2>Stopa zwrotu (TWR) vs benchmarki</h2>
      ${legendHtml([{ label: 'Portfel', color: 'var(--series-1)', value: pct(lastOf(twr)) },
        ...benches.map((b) => ({ label: b.name, color: b.color, value: pct(lastOf(b.series)) }))])}
      <div class="chart-box" style="margin-top:8px"><canvas id="twr-chart" role="img" aria-label="Wykres stopy zwrotu portfela i benchmarków"></canvas></div>
      <details class="table-view"><summary>Pokaż tabelę</summary>
        <table class="data"><thead><tr><th>Data</th><th>Portfel</th>${benches.map((b) => `<th>${esc(b.name)}</th>`).join('')}</tr></thead><tbody>
        ${monthEnds(dates).map((d) => {
          const i = dates.indexOf(d);
          return `<tr><td>${dateStr(d)}</td><td>${pct(twr[i].twr)}</td>${benches.map((b) => `<td>${b.series[i].twr === null ? '–' : pct(b.series[i].twr)}</td>`).join('')}</tr>`;
        }).join('')}
        </tbody></table>
      </details>
      <p class="note">TWR liczony dzień po dniu w PLN – dopłaty i wypłaty nie wpływają na wynik. Benchmarki: ${benches.map((b) => `${esc(b.name)} = ${esc((instrument(b.symbol) || {}).ticker || b.symbol)}`).join(', ')}, przeliczone na PLN po kursie z danego dnia. Zakres liczony od ${dateStr(from)}.</p>
    </section>`;

  if (!window.Chart) return;
  state.charts.push(lineChart($('#value-chart'), dates, [
    { label: 'Wartość', data: hist.map((h) => h.value), borderColor: cssVar('--series-1'), backgroundColor: cssVar('--series-1') },
    { label: 'Wpłacony kapitał', data: hist.map((h) => h.invested), borderColor: cssVar('--text-2'), backgroundColor: cssVar('--text-2'), borderDash: [5, 4], borderWidth: 1.5 },
  ], (v) => money(v), compactPln));
  state.charts.push(lineChart($('#twr-chart'), dates, [
    { label: 'Portfel', data: twr.map((p) => p.twr), borderColor: cssVar('--series-1'), backgroundColor: cssVar('--series-1') },
    ...benches.map((b) => ({ label: b.name, data: b.series.map((p) => p.twr), borderColor: b.cssColor, backgroundColor: b.cssColor })),
  ], (v) => pct(v), pctAxis));
}

/** Ostatni dzień każdego miesiąca w danych + ostatnia data (do tabeli). */
function monthEnds(dates) {
  const out = [];
  for (let i = 0; i < dates.length; i++) {
    if (i === dates.length - 1 || dates[i + 1].slice(0, 7) !== dates[i].slice(0, 7)) out.push(dates[i]);
  }
  return out.reverse();
}

// ---------- Obserwowane (watchlista) ----------

function renderWatchlist() {
  const held = new Set(Object.values(C.computeHoldings(aTx(state.data.transactions))).filter((h) => h.qty > 0).map((h) => h.symbol));
  const watched = state.data.watchlist.filter((s) => instrument(s));
  const candidates = instruments().filter((i) => !held.has(i.symbol) && !watched.includes(i.symbol));
  const start = state.config.startDate;
  const groupLabel = { core: 'Core', satellite: 'Satellite', benchmark: 'Benchmark', watchlist: 'Obserwowany' };

  const rows = watched.map((sym) => {
    const i = instrument(sym);
    const idx = C.createMarket(aPrices()).series(sym);
    const lastP = idx && idx.dates.length ? { date: idx.dates[idx.dates.length - 1], value: idx.values[idx.values.length - 1] } : null;
    const d1 = lastP && idx.dates.length > 1 ? idx.values[idx.values.length - 1] / idx.values[idx.values.length - 2] - 1 : null;
    const m1 = lastP ? C.change(idx, C.addMonths(lastP.date, -1), lastP.date) : null;
    const s0 = lastP ? C.change(idx, idx.dates[0] > start ? idx.dates[0] : start, lastP.date) : null;
    const f = lastP && i.currency !== 'PLN' ? C.createMarket(aPrices()).fx(i.currency, lastP.date) : null;
    const chg = (v) => (v === null || !Number.isFinite(v) ? '–' : `<span class="${cls(v * 100)}">${arrow(v * 100)}${pct(v)}</span>`);
    return `<div class="card">
      <div class="alloc-head"><span>${esc(i.ticker)} <span class="muted small">${esc(i.exchange || '')}</span>
        ${held.has(sym) ? '<span class="badge badge-group">w portfelu</span>' : ''}</span>
        <span>${lastP ? money(lastP.value, i.currency) : '–'}</span></div>
      <div class="small muted" style="margin-bottom:8px">${esc(i.name)} · ${groupLabel[i.group] || ''}${lastP ? ` · ${dateStr(lastP.date)}` : ' · brak kursów'}${f ? ` · ≈ ${money(lastP.value * f.value)}` : ''}</div>
      <dl class="kv"><dt>1 dzień</dt><dd>${chg(d1)}</dd><dt>1 miesiąc</dt><dd>${chg(m1)}</dd><dt>Od ${dateStr(start)}</dt><dd>${chg(s0)}</dd></dl>
      <button type="button" class="link-btn" style="padding-left:0" data-unwatch="${esc(sym)}">Usuń z obserwowanych</button>
    </div>`;
  }).join('');

  main.innerHTML = `
    ${rows || '<div class="card empty"><p>Nie obserwujesz jeszcze żadnych instrumentów.</p></div>'}
    <section class="card">
      <h2>Dodaj do obserwowanych</h2>
      ${candidates.length ? `<label class="field"><span>Instrument spoza portfela</span><select id="watch-select">
        ${candidates.map((i) => `<option value="${esc(i.symbol)}">${esc(i.ticker)} – ${esc(i.name)}</option>`).join('')}</select></label>
        <button class="btn btn-block" data-act="watch-add">Obserwuj</button>` : '<p class="small muted">Wszystkie dostępne instrumenty są już w portfelu lub na liście.</p>'}
      <p class="note">Lista obserwowanych jest zapisana tylko na tym urządzeniu. Aby obserwować nowy ticker, dopisz go do <code>data/instruments.json</code> z <code>"group": "watchlist"</code> (każdy to +1 zapytanie dziennie do Alpha Vantage, limit 25) – instrukcja w README.</p>
    </section>`;
}

// ---------- Transakcje ----------

function txTotalPln(t) {
  const f = C.cashFlow(t);
  return t.side === 'buy' ? f.inflow : f.outflow;
}

function renderTransactions() {
  const txs = C.sortTransactions(state.data.transactions).reverse();
  main.innerHTML = `
    <div class="btn-row" style="margin-bottom:12px"><button class="btn btn-primary btn-block" data-act="add-tx">+ Dodaj transakcję</button></div>
    ${txs.length === 0 ? '<div class="card empty"><p>Brak transakcji.</p></div>' : `
    <ul class="tx-list">${txs.map((t) => {
      const i = instrument(t.symbol) || { ticker: t.symbol };
      return `<li><button type="button" class="tx-item" data-edit="${esc(t.id)}">
        <span class="tx-main"><span class="badge ${t.side === 'buy' ? 'badge-buy' : 'badge-sell'}">${t.side === 'buy' ? 'Kupno' : 'Sprzedaż'}</span> ${esc(i.ticker)}</span>
        <span class="tx-total">${money(txTotalPln(t))}</span>
        <span class="tx-sub">${num(t.qty, 6)} × ${money(t.price, t.currency)}${t.currency !== 'PLN' ? ` · ${rate(t.fx)}` : ''}${t.commission ? ` · prow. ${money(t.commission)}` : ''}</span>
        <span class="tx-date">${dateStr(t.date)}</span>
      </button></li>`;
    }).join('')}</ul>
    <p class="note">Kwota przy zakupie zawiera prowizję, przy sprzedaży jest pomniejszona o prowizję. Dotknij transakcji, aby ją edytować lub usunąć.</p>`}`;
}

function openTxDialog(id = null) {
  const dlg = $('#tx-dialog');
  const existing = id ? state.data.transactions.find((t) => t.id === id) : null;
  editingId = existing ? existing.id : null;
  const t = existing || { date: today(), symbol: portfolioInstruments()[0].symbol, side: 'buy', qty: '', price: '', commission: '', fx: '' };
  const opts = (group, label) => `<optgroup label="${label}">${portfolioInstruments().filter((i) => i.group === group)
    .map((i) => `<option value="${esc(i.symbol)}" ${i.symbol === t.symbol ? 'selected' : ''}>${esc(i.ticker)} – ${esc(i.name)}</option>`).join('')}</optgroup>`;
  const val = (v) => (v === '' || v == null ? '' : String(v).replace('.', ','));
  dlg.innerHTML = `
    <form id="tx-form" novalidate>
      <div class="dialog-head">
        <button type="button" class="link-btn" data-act="close-dialog">Anuluj</button>
        <h2 id="tx-dialog-title">${existing ? 'Edytuj transakcję' : 'Nowa transakcja'}</h2>
        <button type="submit" class="link-btn">Zapisz</button>
      </div>
      <div class="dialog-body">
        <div class="errors" id="tx-errors" hidden></div>
        ${state.demo ? '<p class="warn">Tryb demo: zmiany znikną po odświeżeniu i nie wpływają na Twoje dane.</p>' : ''}
        <div class="segmented" role="radiogroup" aria-label="Rodzaj">
          <label><input type="radio" name="side" value="buy" ${t.side === 'buy' ? 'checked' : ''}><span>Kupno</span></label>
          <label><input type="radio" name="side" value="sell" ${t.side === 'sell' ? 'checked' : ''}><span>Sprzedaż</span></label>
        </div>
        <label class="field"><span>Data</span><input type="date" name="date" value="${esc(t.date)}" max="${today()}" required></label>
        <label class="field"><span>Instrument</span><select name="symbol">${opts('core', 'Core')}${opts('satellite', 'Satellite')}</select></label>
        <div class="grid2">
          <label class="field"><span>Ilość</span><input name="qty" inputmode="decimal" autocomplete="off" value="${val(t.qty)}" placeholder="0"></label>
          <label class="field"><span id="price-label">Cena</span><input name="price" inputmode="decimal" autocomplete="off" value="${val(t.price)}" placeholder="0,00"></label>
        </div>
        <span class="hint field" id="price-hint" style="margin-top:-8px"></span>
        <div class="grid2">
          <label class="field"><span>Waluta</span><input name="currency" readonly value=""></label>
          <label class="field"><span id="fx-label">Kurs do PLN</span><input name="fx" inputmode="decimal" autocomplete="off" value="${val(t.fx)}" placeholder="0,0000"></label>
        </div>
        <span class="hint field" id="fx-hint" style="margin-top:-8px"></span>
        <label class="field"><span>Prowizja (PLN)</span><input name="commission" inputmode="decimal" autocomplete="off" value="${val(t.commission)}" placeholder="0,00"></label>
        <p class="small muted" id="tx-total"></p>
        ${existing ? '<button type="button" class="btn btn-danger btn-block" data-act="delete-tx">Usuń transakcję</button>' : ''}
      </div>
    </form>`;
  const form = $('#tx-form');
  let fxDirty = !!existing;
  const update = (refreshFx) => {
    const inst = instrument(form.symbol.value);
    const cur = inst.currency;
    form.currency.value = cur;
    $('#price-label').textContent = `Cena (${cur})`;
    const date = form.date.value;
    const m = C.createMarket(state.prices);
    const mp = C.isDate(date) ? m.marketPrice(inst.symbol, date) : null;
    const sp = (state.config.splits || []).find((x) => x.symbol === inst.symbol && C.isDate(date) && date < x.date);
    $('#price-hint').textContent = (mp ? `Zamknięcie ${dateStr(mp.date)}: ${money(mp.value, cur)}. ` : '')
      + (sp ? `Przed ${dateStr(sp.date)} był podział 1:${sp.ratio} – możesz wpisać ilość i cenę sprzed podziału albo już przeliczone, aplikacja rozpozna skalę.` : '');
    if (cur === 'PLN') {
      form.fx.value = '1'; form.fx.readOnly = true; $('#fx-label').textContent = 'Kurs'; $('#fx-hint').textContent = '';
    } else {
      form.fx.readOnly = false;
      $('#fx-label').textContent = `Kurs ${cur}/PLN`;
      const f = C.isDate(date) ? m.fx(cur, date) : null;
      const fresh = f && f.source === 'market' && C.addDays(f.date, 7) >= date;
      if (refreshFx && !fxDirty && fresh) form.fx.value = String(f.value).replace('.', ',');
      $('#fx-hint').textContent = fresh
        ? `Zamknięcie ${cur}/PLN ${dateStr(f.date)}: ${rate(f.value)}. Wpisz kurs z potwierdzenia, jeśli inny.`
        : 'Wpisz kurs z potwierdzenia transakcji.';
    }
    const q = C.parseDecimal(form.qty.value), pr = C.parseDecimal(form.price.value);
    const fx = C.parseDecimal(form.fx.value), c = C.parseDecimal(form.commission.value) || 0;
    const side = form.side.value;
    $('#tx-total').textContent = q > 0 && pr > 0 && fx > 0
      ? `${side === 'buy' ? 'Do zapłaty' : 'Do otrzymania'}: ${money(side === 'buy' ? q * pr * fx + c : q * pr * fx - c)} (${money(q * pr, cur)})`
      : '';
  };
  form.addEventListener('input', (e) => {
    if (e.target.name === 'fx') fxDirty = form.fx.value.trim() !== '';
    update(e.target.name === 'date' || e.target.name === 'symbol');
  });
  form.addEventListener('change', (e) => update(e.target.name === 'date' || e.target.name === 'symbol'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const tx = {
      id: existing ? existing.id : S.newId(),
      createdAt: existing ? existing.createdAt : Date.now(),
      date: form.date.value,
      symbol: form.symbol.value,
      side: form.side.value,
      qty: C.parseDecimal(form.qty.value),
      price: C.parseDecimal(form.price.value),
      currency: form.currency.value,
      commission: form.commission.value.trim() === '' ? 0 : C.parseDecimal(form.commission.value),
      fx: C.parseDecimal(form.fx.value),
    };
    const errors = C.validateTransaction(aTx([tx])[0], aTx(state.data.transactions), portfolioInstruments());
    const box = $('#tx-errors');
    if (errors.length) {
      box.innerHTML = `<ul>${errors.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
      box.hidden = false;
      dlg.scrollTop = 0;
      return;
    }
    const list = state.data.transactions.filter((x) => x.id !== tx.id);
    list.push(tx);
    state.data.transactions = list;
    persist();
    dlg.close();
    render();
    toast(existing ? 'Zapisano zmiany' : 'Dodano transakcję');
  });
  update(!existing);
  dlg.showModal();
  dlg.scrollTop = 0;
}

function deleteTx(id) {
  const rest = state.data.transactions.filter((t) => t.id !== id);
  const err = C.findOversell(aTx(rest));
  if (err) {
    alert('Nie można usunąć tej transakcji: ' + err + ' Najpierw usuń lub zmień późniejszą sprzedaż.');
    return;
  }
  if (!confirm('Usunąć tę transakcję?')) return;
  state.data.transactions = rest;
  persist();
  $('#tx-dialog').close();
  render();
  toast('Usunięto transakcję');
}

// ---------- Ustawienia ----------

function renderSettings() {
  const tc = state.data.settings.targetCore;
  const statusRows = Object.entries(state.prices.status || {}).map(([k, s]) => {
    const series = (state.prices.series || {})[k] || {};
    const dates = Object.keys(series).sort();
    const err = s.lastError && (!s.lastSuccess || s.lastErrorAt > s.lastSuccess);
    return `<tr><td>${esc(k)}</td><td>${dates.length ? dateStr(dates[dates.length - 1]) : '–'}</td><td>${dates.length}</td><td>${err ? '<span class="down">⚠ błąd</span>' : 'OK'}</td></tr>`;
  }).join('');
  main.innerHTML = `
    <section class="card">
      <h2>Wolne środki</h2>
      <form id="cash-form" novalidate>
        <label class="field"><span>Gotówka na rachunku maklerskim (PLN)</span>
          <input name="cash" inputmode="decimal" autocomplete="off" value="${state.data.cash.amount ? String(state.data.cash.amount).replace('.', ',') : ''}" placeholder="0,00"></label>
        <button type="submit" class="btn btn-block">Zapisz wolne środki</button>
      </form>
      <p class="note">${state.data.cash.updatedAt ? `Zaktualizowano: ${dateTimeStr(state.data.cash.updatedAt)}. ` : ''}Doliczane do wartości portfela. Zaktualizuj po wpłacie, wypłacie lub transakcji.</p>
    </section>

    <section class="card">
      <h2>Cel alokacji</h2>
      <label class="field"><span id="target-label">Core ${tc}% / Satellite ${100 - tc}%</span>
        <input type="range" min="0" max="100" step="5" value="${tc}" name="targetCore" aria-describedby="target-label"></label>
    </section>

    <section class="card">
      <h2>Kopia zapasowa</h2>
      <p class="small muted">Dane są zapisane tylko na tym urządzeniu. Aby przenieść je między iPhonem a iPadem, wyeksportuj plik (np. do aplikacji Pliki lub przez AirDrop) i zaimportuj go na drugim urządzeniu.</p>
      <div class="btn-row">
        <button class="btn" data-act="export">Eksportuj JSON</button>
        <button class="btn" data-act="import" ${state.demo ? 'disabled' : ''}>Importuj JSON</button>
      </div>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
      ${state.demo ? '<p class="note">Wyłącz tryb demo, aby importować dane.</p>' : ''}
    </section>

    <section class="card">
      <h2>Tryb demo</h2>
      <label class="switch-row"><span>Pokaż fikcyjne dane<br><span class="small muted">Twoje dane pozostają nietknięte.</span></span>
        <input type="checkbox" name="demo" ${state.demo ? 'checked' : ''}></label>
    </section>

    <section class="card">
      <h2>Kursy</h2>
      <p class="small muted">${state.prices.updatedAt ? `Ostatnia udana aktualizacja: ${dateTimeStr(state.prices.updatedAt)}` : 'Kursy nie zostały jeszcze pobrane.'}</p>
      ${statusRows ? `<table class="data"><thead><tr><th>Symbol</th><th>Ostatni</th><th>Dni</th><th>Stan</th></tr></thead><tbody>${statusRows}</tbody></table>` : ''}
      <div class="btn-row" style="margin-top:10px"><button class="btn" data-act="reload-prices">Odśwież kursy</button></div>
    </section>

    <section class="card">
      <h2>Dane</h2>
      <button class="btn btn-danger btn-block" data-act="clear" ${state.demo ? 'disabled' : ''}>Usuń wszystkie dane z tego urządzenia</button>
    </section>

    <section class="card">
      <h2>O aplikacji</h2>
      <p class="small muted">Portfel ${APP_VERSION}. Transakcje i wartości portfela są przechowywane wyłącznie lokalnie na tym urządzeniu – nie są nigdzie wysyłane. Kursy: Alpha Vantage, aktualizowane w dni robocze po zamknięciu sesji w Nowym Jorku.</p>
    </section>`;
}

async function exportData() {
  const payload = JSON.stringify(S.exportPayload(state.data), null, 2);
  const name = `portfel-kopia-${state.demo ? 'demo-' : ''}${today()}.json`;
  let file = null;
  try { file = new File([payload], name, { type: 'application/json' }); } catch (e) { /* stare przeglądarki */ }
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Kopia portfela' });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function importData(file) {
  const text = await file.text();
  const res = S.parseImport(text, portfolioInstruments());
  if (res.error) { alert(res.error); return; }
  const err = C.findOversell(aTx(res.data.transactions));
  if (err) { alert('Plik zawiera niespójne transakcje: ' + err); return; }
  const cur = state.data.transactions.length;
  if (!confirm(`Zastąpić obecne dane (${txCount(cur)}) danymi z pliku (${txCount(res.data.transactions.length)})?`)) return;
  state.data = res.data;
  persist();
  render();
  toast('Zaimportowano dane');
}

// ---------- zdarzenia ----------

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
  const edit = e.target.closest('[data-edit]');
  if (edit) { openTxDialog(edit.dataset.edit); return; }
  const rangeBtn = e.target.closest('[data-range]');
  if (rangeBtn) {
    state.range = rangeBtn.dataset.range;
    sessionStorage.setItem('portfel.range', state.range);
    render();
    return;
  }
  const unwatch = e.target.closest('[data-unwatch]');
  if (unwatch) {
    state.data.watchlist = state.data.watchlist.filter((s) => s !== unwatch.dataset.unwatch);
    persist();
    render();
    return;
  }
  const actEl = e.target.closest('[data-act]');
  if (!actEl) return;
  const act = actEl.dataset.act;
  if (act === 'add-tx') openTxDialog();
  else if (act === 'close-dialog') $('#tx-dialog').close();
  else if (act === 'delete-tx') {
    if (editingId) deleteTx(editingId);
  } else if (act === 'goto-settings') setTab('settings');
  else if (act === 'edit-cash') openCashDialog();
  else if (act === 'export') exportData();
  else if (act === 'import') $('#import-file').click();
  else if (act === 'reload-prices') loadPrices().then(() => { applyModeKeepData(); render(); toast('Odświeżono kursy'); });
  else if (act === 'clear') {
    if (confirm('Na pewno usunąć wszystkie transakcje i ustawienia z tego urządzenia? Tej operacji nie można cofnąć. Najpierw zrób eksport.')) {
      S.clearData();
      state.data = S.loadData();
      render();
      toast('Usunięto dane');
    }
  }
});

let editingId = null;

function saveCash(input) {
  const v = input.trim() === '' ? 0 : C.parseDecimal(input);
  if (!(v >= 0)) { alert('Podaj kwotę wolnych środków, np. 365,70.'); return false; }
  state.data.cash = { amount: Math.round(v * 100) / 100, updatedAt: new Date().toISOString() };
  persist();
  render();
  toast('Zapisano wolne środki');
  return true;
}

function openCashDialog() {
  const dlg = $('#tx-dialog');
  editingId = null;
  dlg.innerHTML = `
    <form id="cash-dialog-form" novalidate>
      <div class="dialog-head">
        <button type="button" class="link-btn" data-act="close-dialog">Anuluj</button>
        <h2 id="tx-dialog-title">Wolne środki</h2>
        <button type="submit" class="link-btn">Zapisz</button>
      </div>
      <div class="dialog-body">
        <label class="field"><span>Gotówka na rachunku maklerskim (PLN)</span>
          <input name="cash" inputmode="decimal" autocomplete="off" value="${state.data.cash.amount ? String(state.data.cash.amount).replace('.', ',') : ''}" placeholder="0,00"></label>
        <p class="note">Doliczane do wartości portfela.</p>
      </div>
    </form>`;
  $('#cash-dialog-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (saveCash(e.target.cash.value)) dlg.close();
  });
  dlg.showModal();
  setTimeout(() => $('#cash-dialog-form input').focus(), 50);
}

document.addEventListener('submit', (e) => {
  if (e.target.id === 'cash-form') {
    e.preventDefault();
    saveCash(e.target.cash.value);
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'import-file' && e.target.files[0]) {
    importData(e.target.files[0]);
    e.target.value = '';
  } else if (e.target.name === 'demo' && e.target.type === 'checkbox') {
    S.setDemo(e.target.checked);
    applyMode();
    render();
    toast(e.target.checked ? 'Włączono tryb demo' : 'Wyłączono tryb demo');
  } else if (e.target.name === 'targetCore') {
    state.data.settings.targetCore = Number(e.target.value);
    persist();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.name === 'targetCore') {
    const v = Number(e.target.value);
    $('#target-label').textContent = `Core ${v}% / Satellite ${100 - v}%`;
  }
});

function applyModeKeepData() {
  if (!state.demo) state.prices = state.realPrices;
}

// odśwież kursy po powrocie do aplikacji (np. rano), jeśli minęło > 30 min
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - state.loadedAt > 30 * 60000) {
    loadPrices().then(() => {
      applyModeKeepData();
      if (!$('#tx-dialog').open) render();
    });
  }
});

if (window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onTheme = () => { if (!$('#tx-dialog').open) render(); };
  if (mq.addEventListener) mq.addEventListener('change', onTheme); else if (mq.addListener) mq.addListener(onTheme);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    if ($('#tx-dialog').open) return; // nie przerywaj edycji – nowa wersja przy następnym uruchomieniu
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}

async function init() {
  registerServiceWorker();
  if (window.Chart) {
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = 12;
  }
  try {
    state.config = await fetchJson('data/instruments.json', { cache: 'no-cache' });
  } catch (e) {
    main.innerHTML = '<div class="card">Nie udało się wczytać listy instrumentów. Sprawdź połączenie z internetem.</div>';
    return;
  }
  await loadPrices();
  applyMode();
  render();
}

init();
