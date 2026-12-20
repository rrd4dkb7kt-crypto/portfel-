// Dane portfela – WYŁĄCZNIE lokalnie (localStorage na tym urządzeniu).
// Nic stąd nie jest wysyłane do sieci ani commitowane do repozytorium.

import { isDate } from './calc.js';

const KEY = 'portfel.v1';
const DEMO_KEY = 'portfel.v1.demo';
export const FORMAT = 'portfel-kopia';
export const FORMAT_VERSION = 1;

export function emptyData() {
  return { transactions: [], settings: { targetCore: 60 }, watchlist: [], cash: { amount: 0, updatedAt: null } };
}

/** Wolne środki na rachunku (PLN). */
function normalizeCash(c) {
  const amount = c && Number(c.amount);
  return {
    amount: Number.isFinite(amount) && amount >= 0 ? amount : 0,
    updatedAt: c && typeof c.updatedAt === 'string' ? c.updatedAt : null,
  };
}

function normalize(d) {
  const base = emptyData();
  if (!d || typeof d !== 'object') return base;
  return {
    transactions: Array.isArray(d.transactions) ? d.transactions : [],
    settings: { ...base.settings, ...(d.settings || {}) },
    watchlist: Array.isArray(d.watchlist) ? d.watchlist.filter((s) => typeof s === 'string') : [],
    cash: normalizeCash(d.cash),
  };
}

export function loadData() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? normalize(JSON.parse(raw)) : emptyData();
  } catch (e) {
    console.error('Nie udało się odczytać danych', e);
    return emptyData();
  }
}

export function saveData(data) {
  localStorage.setItem(KEY, JSON.stringify(data));
}

export function clearData() {
  localStorage.removeItem(KEY);
}

export function isDemo() {
  try { return localStorage.getItem(DEMO_KEY) === '1'; } catch (e) { return false; }
}

export function setDemo(on) {
  if (on) localStorage.setItem(DEMO_KEY, '1'); else localStorage.removeItem(DEMO_KEY);
}

export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function exportPayload(data) {
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    data: normalize(data),
  };
}

/** Parsuje plik kopii. Zwraca { data } albo { error }. */
export function parseImport(text, instruments) {
  let json;
  try { json = JSON.parse(text); } catch (e) { return { error: 'To nie jest poprawny plik JSON.' }; }
  if (!json || json.format !== FORMAT || !json.data) return { error: 'To nie jest kopia zapasowa aplikacji Portfel.' };
  if (json.version > FORMAT_VERSION) return { error: 'Kopia pochodzi z nowszej wersji aplikacji – zaktualizuj aplikację.' };
  const data = normalize(json.data);
  const known = new Set((instruments || []).map((i) => i.symbol));
  const bad = [];
  data.transactions = data.transactions.map((t, i) => {
    const ok = t && isDate(t.date) && (t.side === 'buy' || t.side === 'sell') && t.qty > 0 && t.price > 0 && t.fx > 0 && typeof t.symbol === 'string';
    if (!ok) bad.push(i + 1);
    else if (!known.has(t.symbol)) bad.push(`${i + 1} (nieznany instrument ${t.symbol})`);
    return { ...t, commission: Number(t.commission) || 0, id: t.id || newId(), createdAt: t.createdAt || i };
  });
  if (bad.length) return { error: `Niepoprawne transakcje w pliku: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}` };
  return { data };
}
