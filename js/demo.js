// Tryb demo – w 100% FIKCYJNE dane (ceny, kursy i transakcje generowane w kodzie).
// Służą do pokazywania aplikacji innym; nie dotykają prawdziwych danych z localStorage.

import { addDays } from './calc.js';

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fikcyjne poziomy startowe i dzienna zmienność (nie są to prawdziwe notowania).
const START = {
  'SPXS.LON': [1000, 0.009, 0.0006], 'EIMI.LON': [35, 0.01, 0.0005], 'ASML.AMS': [800, 0.02, 0.0004],
  GOOGL: [220, 0.017, 0.0008], NVDA: [170, 0.025, 0.0009], 'SMSN.LON': [1400, 0.018, 0.0007],
  URTH: [170, 0.008, 0.0005], USDPLN: [3.65, 0.004, -0.0001], EURPLN: [4.25, 0.002, 0],
};

function weekdays(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = new Date(d + 'T12:00:00Z').getUTCDay();
    if (day !== 0 && day !== 6) out.push(d);
  }
  return out;
}

export function demoPrices(config, today) {
  const dates = weekdays(config.startDate, addDays(today, -1));
  const series = {};
  let seed = 42;
  const keys = [...config.instruments.map((i) => i.symbol), ...config.fx.map((f) => f.id)];
  for (const key of keys) {
    const [start, vol, drift] = START[key] || [100, 0.015, 0.0004];
    const rnd = mulberry32(seed++);
    let v = start;
    const s = {};
    for (const d of dates) {
      const shock = (rnd() + rnd() + rnd() - 1.5) * 2 * vol;
      v = v * (1 + drift + shock);
      s[d] = Math.round(v * 10000) / 10000;
    }
    series[key] = s;
  }
  const status = Object.fromEntries(keys.map((k) => [k, { lastSuccess: today + 'T22:35:00Z', source: 'DEMO' }]));
  return { updatedAt: new Date().toISOString(), status, series, demo: true };
}

export function demoData(config, prices) {
  const cur = Object.fromEntries(config.instruments.map((i) => [i.symbol, i.currency]));
  const dates = Object.keys(prices.series[config.instruments[0].symbol]).sort();
  const at = (i) => dates[Math.min(Math.max(i, 0), dates.length - 1)];
  const transactions = [];
  let n = 0;
  const add = (dayIdx, symbol, side, qty, commission) => {
    const date = at(dayIdx);
    const c = cur[symbol];
    const price = Math.round(prices.series[symbol][date] * 100) / 100;
    const fx = c === 'PLN' ? 1 : Math.round(prices.series[c + 'PLN'][date] * 10000) / 10000;
    transactions.push({ id: 'demo-' + ++n, createdAt: n, date, symbol, side, qty, price, currency: c, commission, fx });
  };
  // regularne dopłaty do core co ~miesiąc
  for (let m = 0; m * 21 < dates.length - 5; m++) {
    add(m * 21 + 1, 'SPXS.LON', 'buy', m === 0 ? 5 : 1, 0);
    add(m * 21 + 2, 'EIMI.LON', 'buy', m === 0 ? 80 : 15, 0);
  }
  add(3, 'NVDA', 'buy', 70, 19);
  add(5, 'GOOGL', 'buy', 40, 19);
  add(8, 'ASML.AMS', 'buy', 12, 19);
  add(40, 'SMSN.LON', 'buy', 6, 19);
  add(90, 'NVDA', 'sell', 20, 19);
  add(120, 'GOOGL', 'buy', 10, 19);
  return { transactions, settings: { targetCore: 60 }, watchlist: ['URTH'], cash: { amount: 1520.4, updatedAt: new Date().toISOString() } };
}
