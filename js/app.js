// Portfel – interfejs. Dane portfela są tylko w localStorage (js/store.js).

import * as C from './calc.js';
import * as S from './store.js';
import { demoPrices, demoData } from './demo.js';

const APP_VERSION = '1.0.0';

const state = {
  config: null,
  realPrices: null,
  prices: null,
  data: null,
  demo: false,
  tab: sessionStorage.getItem('portfel.tab') || 'portfolio',
  charts: [],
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
  return C.createMarket(state.prices, state.data.transactions);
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
  { id: 'transactions', label: 'Transakcje', render: renderTransactions },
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
  const all = C.computePositions(state.data.transactions, instruments(), market(), d);
  const open = all.filter((p) => p.qty > 0);
  const closed = all.filter((p) => p.qty === 0);
  if (state.data.transactions.length === 0) {
    main.innerHTML = `<div class="card empty">
      <p>Nie masz jeszcze żadnych transakcji.</p>
      <div class="btn-row"><button class="btn btn-primary" data-act="add-tx">Dodaj transakcję</button>
      <button class="btn" data-act="goto-settings">Import / tryb demo</button></div></div>`;
    return;
  }
  const s = C.summarize(all);
  const a = C.allocation(open, state.data.settings.targetCore);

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
        <p class="hero">${money(s.valuePln)}</p>
        <p class="hero-sub ${cls(s.plPln)}">${arrow(s.plPln)}${signed(s.plPln)} (${pct(s.plPct)})</p>
        <dl class="kv">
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
    <p class="note">Zysk/strata dotyczy otwartych pozycji. Średnia cena zawiera prowizje zakupu. Wpływ cen + wpływ kursów walut = zysk/strata w PLN.</p>`;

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
    $('#price-hint').textContent = mp ? `Zamknięcie ${dateStr(mp.date)}: ${money(mp.value, cur)}` : '';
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
    const errors = C.validateTransaction(tx, state.data.transactions, portfolioInstruments());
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
  const err = C.findOversell(rest);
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
  const err = C.findOversell(res.data.transactions);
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
  const actEl = e.target.closest('[data-act]');
  if (!actEl) return;
  const act = actEl.dataset.act;
  if (act === 'add-tx') openTxDialog();
  else if (act === 'close-dialog') $('#tx-dialog').close();
  else if (act === 'delete-tx') {
    if (editingId) deleteTx(editingId);
  } else if (act === 'goto-settings') setTab('settings');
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
