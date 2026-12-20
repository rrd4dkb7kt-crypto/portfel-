// Obliczenia portfela – czyste funkcje bez DOM (testowane w Node: tests/calc.test.js).
//
// Konwencje:
// - daty jako napisy "YYYY-MM-DD" (porównywane leksykograficznie, bez obiektów Date),
// - transakcja: { id, date, symbol, side: 'buy'|'sell', qty, price, currency, commission, fx }
//   price w walucie instrumentu, commission w PLN, fx = kurs waluty → PLN z dnia transakcji,
// - średnia cena = średnia ważona; sprzedaż nie zmienia średniej (zdejmuje proporcjonalną część kosztu),
// - prowizja zakupu powiększa koszt; prowizja sprzedaży pomniejsza przychód.

export const EPS = 1e-9;
export const BASE = 'PLN';

/** "1 234,56" / "1234.56" → 1234.56; zwraca NaN dla niepoprawnych. */
export function parseDecimal(input) {
  if (typeof input === 'number') return input;
  if (input == null) return NaN;
  let s = String(input).trim().replace(/[\s\u00a0\u202f]/g, '');
  if (s === '') return NaN;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return NaN;
  return Number(s);
}

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// ---------- serie kursów ----------

/** {date: value} → indeks do szybkiego wyszukiwania. */
export function indexSeries(obj) {
  const dates = Object.keys(obj || {}).sort();
  return { dates, values: dates.map((d) => obj[d]) };
}

/** Ostatni punkt z datą <= date (null, gdy brak). */
export function pointAt(idx, date) {
  if (!idx || idx.dates.length === 0) return null;
  let lo = 0, hi = idx.dates.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (idx.dates[mid] <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found < 0 ? null : { date: idx.dates[found], value: idx.values[found] };
}

export function fxKey(currency) {
  return currency + BASE;
}

/**
 * Źródło kursów: rynkowe serie z prices.json + awaryjnie ceny/kursy z transakcji.
 * Wybierany jest punkt z późniejszą datą (przy remisie – rynkowy).
 */
export function createMarket(prices, transactions = []) {
  const market = {};
  for (const [k, v] of Object.entries((prices && prices.series) || {})) market[k] = indexSeries(v);
  const txPrice = {}, txFx = {};
  for (const t of sortTransactions(transactions)) {
    (txPrice[t.symbol] = txPrice[t.symbol] || {})[t.date] = t.price;
    if (t.currency !== BASE) (txFx[fxKey(t.currency)] = txFx[fxKey(t.currency)] || {})[t.date] = t.fx;
  }
  const fbPrice = {}, fbFx = {};
  for (const [k, v] of Object.entries(txPrice)) fbPrice[k] = indexSeries(v);
  for (const [k, v] of Object.entries(txFx)) fbFx[k] = indexSeries(v);

  function pick(a, b) {
    if (!a) return b ? { ...b, source: 'transaction' } : null;
    if (!b || b.date <= a.date) return { ...a, source: 'market' };
    return { ...b, source: 'transaction' };
  }
  return {
    price(symbol, date) {
      return pick(pointAt(market[symbol], date), pointAt(fbPrice[symbol], date));
    },
    fx(currency, date) {
      if (currency === BASE) return { date, value: 1, source: 'base' };
      const k = fxKey(currency);
      return pick(pointAt(market[k], date), pointAt(fbFx[k], date));
    },
    marketPrice(symbol, date) {
      return pointAt(market[symbol], date);
    },
    series(key) {
      return market[key] || null;
    },
  };
}

// ---------- podziały akcji/jednostek (split) ----------
//
// Alpha Vantage zwraca kursy NIESKORYGOWANE, więc przed datą podziału ceny są w starej skali.
// Wszystkie obliczenia pracują w skali po podziale: ceny sprzed podziału dzielimy przez ratio,
// a ilości z transakcji sprzed podziału mnożymy przez ratio (ceny dzielimy).

/**
 * Zwraca kopię prices z cenami przeliczonymi do skali po podziale oraz listę faktycznie
 * zastosowanych podziałów. Podział jest stosowany, gdy dane pokazują skok cen (dane surowe)
 * albo gdy nie ma danych po obu stronach daty podziału. Gdy dane po obu stronach są już
 * w jednej skali (np. dane skorygowane albo tryb demo) – podział jest pomijany.
 */
export function adjustPrices(prices, splits) {
  const out = { ...(prices || {}), series: { ...((prices && prices.series) || {}) } };
  const applied = [];
  for (const sp of splits || []) {
    const raw = out.series[sp.symbol];
    const idx = indexSeries(raw || {});
    const before = pointAt(idx, addDays(sp.date, -1));
    const after = idx.dates.find((d) => d >= sp.date);
    let apply = true;
    if (before && after) {
      const jump = before.value / raw[after];
      apply = jump > Math.sqrt(sp.ratio); // np. 1358 → 13,6 przy ratio 100
    }
    if (!apply) continue;
    applied.push(sp);
    if (raw) {
      const adj = {};
      for (const [d, v] of Object.entries(raw)) adj[d] = d < sp.date ? v / sp.ratio : v;
      out.series[sp.symbol] = adj;
    }
  }
  return { prices: out, applied };
}

/**
 * Przelicza transakcje sprzed podziału do skali po podziale. Jeśli cena transakcji jest
 * bliższa cenie już przeliczonej (broker pokazuje historię po podziale), zostawia ją bez zmian.
 * rawPrices – kursy surowe (do rozpoznania, w jakiej skali wpisano transakcję).
 */
export function adjustTransactions(transactions, applied, rawPrices) {
  if (!applied || applied.length === 0) return transactions || [];
  const rawIdx = {};
  return (transactions || []).map((t) => {
    let f = 1;
    for (const sp of applied) {
      if (sp.symbol !== t.symbol || t.date >= sp.date) continue;
      const idx = rawIdx[sp.symbol] || (rawIdx[sp.symbol] = indexSeries(((rawPrices && rawPrices.series) || {})[sp.symbol] || {}));
      // kurs odniesienia: ostatni przed datą transakcji, a gdy brak – pierwszy znany przed podziałem
      let ref = pointAt(idx, t.date);
      if (!ref && idx.dates.length && idx.dates[0] < sp.date) ref = { date: idx.dates[0], value: idx.values[0] };
      // cena w starej skali (≈ ref) → przelicz; w nowej skali (≈ ref/ratio) → zostaw
      const looksAdjusted = ref && ref.date < sp.date && Math.abs(Math.log(t.price / (ref.value / sp.ratio))) < Math.abs(Math.log(t.price / ref.value));
      if (!looksAdjusted) f *= sp.ratio;
    }
    return f === 1 ? t : { ...t, qty: t.qty * f, price: t.price / f };
  });
}

// ---------- transakcje i pozycje ----------

export function sortTransactions(txs) {
  return [...(txs || [])].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0));
}

function emptyHolding(symbol) {
  return { symbol, qty: 0, costCcy: 0, costPln: 0, realizedCcy: 0, realizedPln: 0, commissionPln: 0, inflowPln: 0, outflowPln: 0 };
}

/** Przepływ gotówki transakcji w PLN: { inflow (zakup), outflow (sprzedaż) }. */
export function cashFlow(t) {
  const gross = t.qty * t.price * t.fx;
  const c = t.commission || 0;
  return t.side === 'buy' ? { inflow: gross + c, outflow: 0 } : { inflow: 0, outflow: gross - c };
}

/** Zastosuj jedną transakcję do pozycji (mutuje h). */
export function applyTransaction(h, t) {
  const c = t.commission || 0;
  h.commissionPln += c;
  const flow = cashFlow(t);
  h.inflowPln += flow.inflow;
  h.outflowPln += flow.outflow;
  if (t.side === 'buy') {
    h.qty += t.qty;
    h.costCcy += t.qty * t.price + c / t.fx;
    h.costPln += t.qty * t.price * t.fx + c;
  } else {
    if (t.qty > h.qty + EPS) throw new Error(`Sprzedaż ${t.qty} > posiadane ${h.qty} (${t.symbol}, ${t.date})`);
    const ratio = h.qty > 0 ? Math.min(1, t.qty / h.qty) : 0;
    const costCcyPart = h.costCcy * ratio;
    const costPlnPart = h.costPln * ratio;
    h.realizedCcy += t.qty * t.price - c / t.fx - costCcyPart;
    h.realizedPln += t.qty * t.price * t.fx - c - costPlnPart;
    h.costCcy -= costCcyPart;
    h.costPln -= costPlnPart;
    h.qty -= t.qty;
    if (h.qty < EPS) { h.qty = 0; h.costCcy = 0; h.costPln = 0; }
  }
  return h;
}

/** Stan pozycji po wszystkich transakcjach z datą <= upTo (lub wszystkich). */
export function computeHoldings(transactions, upTo = null) {
  const out = {};
  for (const t of sortTransactions(transactions)) {
    if (upTo && t.date > upTo) break;
    applyTransaction(out[t.symbol] || (out[t.symbol] = emptyHolding(t.symbol)), t);
  }
  return out;
}

/** Ilość danego instrumentu w danym dniu, z pominięciem transakcji o id = excludeId. */
export function qtyAt(transactions, symbol, date, excludeId = null) {
  let q = 0;
  for (const t of sortTransactions(transactions)) {
    if (t.date > date) break;
    if (t.symbol !== symbol || t.id === excludeId) continue;
    q += t.side === 'buy' ? t.qty : -t.qty;
  }
  return q;
}

/**
 * Wycena pozycji. Rozbicie wyniku w PLN (sumuje się dokładnie do plPln):
 *   avgFx         = costPln / costCcy  (efektywny średni kurs zakupu, z prowizją)
 *   wpływ ceny    = (wartość w walucie − koszt w walucie) × avgFx
 *   wpływ waluty  = wartość w walucie × (kurs teraz − avgFx)
 */
export function valuePosition(h, price, fx) {
  const valueCcy = h.qty * price;
  const valuePln = valueCcy * fx;
  const avgPrice = h.qty > 0 ? h.costCcy / h.qty : 0;
  const avgFx = h.costCcy > 0 ? h.costPln / h.costCcy : fx;
  const plCcy = valueCcy - h.costCcy;
  const plPln = valuePln - h.costPln;
  return {
    ...h,
    price, fx, avgPrice, avgFx,
    valueCcy, valuePln, plCcy, plPln,
    plCcyPct: h.costCcy > 0 ? plCcy / h.costCcy : 0,
    plPlnPct: h.costPln > 0 ? plPln / h.costPln : 0,
    priceEffectPln: plCcy * avgFx,
    fxEffectPln: valueCcy * (fx - avgFx),
  };
}

/** Pozycje wycenione na dzień `date` (zwykle dziś). */
export function computePositions(transactions, instruments, market, date) {
  const holdings = computeHoldings(transactions, date);
  const bySymbol = Object.fromEntries((instruments || []).map((i) => [i.symbol, i]));
  const positions = [];
  for (const h of Object.values(holdings)) {
    const inst = bySymbol[h.symbol] || { symbol: h.symbol, ticker: h.symbol, name: h.symbol, currency: BASE, group: 'satellite' };
    const p = market.price(h.symbol, date);
    const f = market.fx(inst.currency, date);
    const v = valuePosition(h, p ? p.value : 0, f ? f.value : 1);
    positions.push({ ...v, instrument: inst, group: inst.group, currency: inst.currency, priceDate: p && p.date, priceSource: p && p.source, fxDate: f && f.date });
  }
  return positions;
}

export function summarize(positions) {
  const s = { valuePln: 0, costPln: 0, plPln: 0, priceEffectPln: 0, fxEffectPln: 0, realizedPln: 0, commissionPln: 0 };
  for (const p of positions) {
    s.valuePln += p.valuePln;
    s.costPln += p.costPln;
    s.plPln += p.plPln;
    s.priceEffectPln += p.priceEffectPln;
    s.fxEffectPln += p.fxEffectPln;
    s.realizedPln += p.realizedPln;
    s.commissionPln += p.commissionPln;
  }
  s.plPct = s.costPln > 0 ? s.plPln / s.costPln : 0;
  return s;
}

/** Podział core/satellite vs cel (targetCore w %). */
export function allocation(positions, targetCore = 60) {
  let core = 0, satellite = 0;
  for (const p of positions) {
    if (p.group === 'core') core += p.valuePln; else satellite += p.valuePln;
  }
  const total = core + satellite;
  const coreShare = total > 0 ? core / total : 0;
  const satShare = total > 0 ? satellite / total : 0;
  const tc = targetCore / 100;
  return {
    total,
    core: { value: core, share: coreShare, target: tc, diff: coreShare - tc, toTargetPln: tc * total - core },
    satellite: { value: satellite, share: satShare, target: 1 - tc, diff: satShare - (1 - tc), toTargetPln: (1 - tc) * total - satellite },
  };
}

// ---------- historia i TWR ----------

/** Posortowane daty (dni robocze z danych) z przedziału [from, to]. */
export function marketDates(prices, from, to, extra = []) {
  const set = new Set();
  for (const series of Object.values((prices && prices.series) || {})) {
    for (const d of Object.keys(series)) if (d >= from && d <= to) set.add(d);
  }
  for (const d of extra) if (d >= from && d <= to) set.add(d);
  return [...set].sort();
}

/**
 * Wartość portfela dzień po dniu.
 * @returns [{ date, value, invested, inflow, outflow }]
 */
export function portfolioHistory(transactions, instruments, prices, today) {
  const txs = sortTransactions(transactions);
  if (txs.length === 0) return [];
  const market = createMarket(prices, txs);
  const cur = Object.fromEntries((instruments || []).map((i) => [i.symbol, i.currency]));
  const dates = marketDates(prices, txs[0].date, today, txs.map((t) => t.date));
  const holdings = {};
  let k = 0, invested = 0;
  const out = [];
  for (const date of dates) {
    let inflow = 0, outflow = 0;
    while (k < txs.length && txs[k].date <= date) {
      const t = txs[k++];
      applyTransaction(holdings[t.symbol] || (holdings[t.symbol] = emptyHolding(t.symbol)), t);
      const f = cashFlow(t);
      inflow += f.inflow;
      outflow += f.outflow;
    }
    invested += inflow - outflow;
    let value = 0;
    for (const h of Object.values(holdings)) {
      if (h.qty <= 0) continue;
      const p = market.price(h.symbol, date);
      const fx = market.fx(cur[h.symbol] || BASE, date);
      value += h.qty * (p ? p.value : 0) * (fx ? fx.value : 1);
    }
    out.push({ date, value, invested, inflow, outflow });
  }
  return out;
}

/**
 * TWR (stopa zwrotu ważona czasem), łańcuchowo dzień po dniu:
 *   r_t = (V_t + Wypłaty_t) / (V_{t-1} + Wpłaty_t) − 1
 * Zakupy traktujemy jak wpłatę na początku dnia, sprzedaże jak wypłatę na końcu dnia,
 * dzięki czemu dopłaty i wypłaty nie zniekształcają wyniku.
 * @returns [{ date, twr }] – skumulowana stopa od pierwszego dnia
 */
export function twrSeries(history) {
  const out = [];
  let growth = 1, prev = 0;
  for (const h of history) {
    const denom = prev + h.inflow;
    if (denom > EPS) growth *= (h.value + h.outflow) / denom;
    out.push({ date: h.date, twr: growth - 1 });
    prev = h.value;
  }
  return out;
}

/** Skumulowana stopa zwrotu w PLN instrumentu (benchmarku) dla podanych dat, od pierwszej daty. */
export function benchmarkSeries(market, symbol, currency, dates) {
  let base = null;
  const out = [];
  for (const date of dates) {
    const p = market.marketPrice(symbol, date);
    const f = market.fx(currency, date);
    if (!p || !f) { out.push({ date, twr: null }); continue; }
    const v = p.value * f.value;
    if (base === null) base = v;
    out.push({ date, twr: v / base - 1 });
  }
  return out;
}

/** Przelicz skumulowaną serię tak, by startowała od zera w dniu `from` (ostatni punkt <= from). */
export function rebase(series, from) {
  const rest = series.filter((p) => p.date >= from);
  const before = series.filter((p) => p.date < from && p.twr !== null);
  const anchor = before.length ? before[before.length - 1] : rest.find((p) => p.twr !== null);
  if (!anchor) return rest.map((p) => ({ date: p.date, twr: null }));
  const g0 = 1 + anchor.twr;
  return rest.map((p) => ({ date: p.date, twr: p.twr === null ? null : (1 + p.twr) / g0 - 1 }));
}

/** Zmiana ceny instrumentu między dwiema datami (do watchlisty). */
export function change(idx, fromDate, toDate) {
  const a = pointAt(idx, fromDate), b = pointAt(idx, toDate);
  if (!a || !b || a.value <= 0) return null;
  return b.value / a.value - 1;
}

/** Dodaj dni do daty "YYYY-MM-DD" (UTC, bez stref czasowych). */
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function addMonths(date, months) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}

/** Walidacja transakcji; zwraca listę błędów po polsku. */
export function validateTransaction(t, all, instruments) {
  const errors = [];
  if (!isDate(t.date)) errors.push('Podaj datę.');
  const inst = (instruments || []).find((i) => i.symbol === t.symbol);
  if (!inst) errors.push('Wybierz instrument.');
  if (t.side !== 'buy' && t.side !== 'sell') errors.push('Wybierz kupno lub sprzedaż.');
  if (!(t.qty > 0)) errors.push('Ilość musi być większa od zera.');
  if (!(t.price > 0)) errors.push('Cena musi być większa od zera.');
  if (!(t.commission >= 0)) errors.push('Prowizja nie może być ujemna.');
  if (!(t.fx > 0)) errors.push('Kurs waluty musi być większy od zera.');
  if (inst && t.currency !== inst.currency) errors.push(`Waluta musi być zgodna z instrumentem (${inst.currency}).`);
  if (errors.length === 0) {
    // po zmianie stan nie może spaść poniżej zera w żadnym dniu (np. sprzedaż > posiadane)
    const others = (all || []).filter((x) => x.id !== t.id);
    const err = findOversell([...others, { ...t, createdAt: t.createdAt || Number.MAX_SAFE_INTEGER }], t.symbol);
    if (err) errors.push(err);
  }
  return errors;
}

/** Sprawdza, czy w historii transakcji stan nigdzie nie jest ujemny. Zwraca komunikat albo null. */
export function findOversell(transactions, onlySymbol = null) {
  const q = {};
  for (const x of sortTransactions(transactions)) {
    if (onlySymbol && x.symbol !== onlySymbol) continue;
    const before = q[x.symbol] || 0;
    q[x.symbol] = before + (x.side === 'buy' ? x.qty : -x.qty);
    if (q[x.symbol] < -EPS) {
      return `Za mało jednostek ${x.symbol} do sprzedaży ${x.date.split('-').reverse().join('.')} (stan: ${round(before, 6)}).`;
    }
  }
  return null;
}

export function round(x, n = 2) {
  const f = 10 ** n;
  return Math.round(x * f) / f;
}
