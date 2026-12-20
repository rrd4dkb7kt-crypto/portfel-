import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDecimal, computeHoldings, valuePosition, computePositions, createMarket, summarize, allocation,
  twrSeries, portfolioHistory, benchmarkSeries, rebase, validateTransaction, findOversell, pointAt, indexSeries,
  addMonths, cashFlow,
} from '../js/calc.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

const instruments = [
  { symbol: 'AAA.LON', currency: 'USD', group: 'core' },
  { symbol: 'BBB.AMS', currency: 'EUR', group: 'satellite' },
];

let n = 0;
const tx = (o) => ({ id: 't' + ++n, createdAt: n, currency: 'USD', commission: 0, side: 'buy', symbol: 'AAA.LON', ...o });

const buys = [
  tx({ date: '2025-10-20', qty: 10, price: 100, fx: 4.0, commission: 8 }),
  tx({ date: '2025-10-22', qty: 10, price: 120, fx: 3.8, commission: 7.6 }),
];

test('parseDecimal – przecinek, kropka, spacje tysięcy', () => {
  assert.equal(parseDecimal('1,5'), 1.5);
  assert.equal(parseDecimal('1 234,56'), 1234.56);
  assert.equal(parseDecimal('1.234,56'), 1234.56);
  assert.equal(parseDecimal('3.6512'), 3.6512);
  assert.ok(Number.isNaN(parseDecimal('abc')));
  assert.ok(Number.isNaN(parseDecimal('')));
});

test('średnia cena zakupu z prowizją (PLN przeliczona po kursie transakcji)', () => {
  const h = computeHoldings(buys)['AAA.LON'];
  assert.equal(h.qty, 20);
  close(h.costCcy, 2204); // 1000 + 8/4 + 1200 + 7.6/3.8
  close(h.costPln, 8575.6); // 4000 + 8 + 4560 + 7.6
  const v = valuePosition(h, 130, 3.9);
  close(v.avgPrice, 110.2);
  close(v.avgFx, 8575.6 / 2204);
});

test('zysk/strata w walucie i PLN oraz rozbicie na wpływ ceny i kursu', () => {
  const v = valuePosition(computeHoldings(buys)['AAA.LON'], 130, 3.9);
  close(v.valueCcy, 2600);
  close(v.valuePln, 10140);
  close(v.plCcy, 396);
  close(v.plPln, 1564.4);
  close(v.plCcyPct, 396 / 2204);
  close(v.plPlnPct, 1564.4 / 8575.6);
  close(v.priceEffectPln, 396 * (8575.6 / 2204));
  close(v.fxEffectPln, 2600 * (3.9 - 8575.6 / 2204));
  close(v.priceEffectPln + v.fxEffectPln, v.plPln);
});

test('sam spadek kursu waluty: wpływ ceny 0, cała strata z waluty', () => {
  const h = computeHoldings([tx({ date: '2025-10-20', qty: 1, price: 100, fx: 4 })])['AAA.LON'];
  const v = valuePosition(h, 100, 3.5);
  close(v.priceEffectPln, 0);
  close(v.fxEffectPln, -50);
  close(v.plCcy, 0);
});

test('sprzedaż nie zmienia średniej ceny, liczy zysk zrealizowany', () => {
  const sell = tx({ date: '2025-10-23', side: 'sell', qty: 5, price: 130, fx: 3.9, commission: 5 });
  const h = computeHoldings([...buys, sell])['AAA.LON'];
  assert.equal(h.qty, 15);
  close(h.costCcy, 1653);
  close(h.costPln, 6431.7);
  close(h.costCcy / h.qty, 110.2);
  close(h.realizedPln, 2535 - 5 - 2143.9);
  close(h.realizedCcy, 650 - 5 / 3.9 - 551);
});

test('sprzedaż całości zeruje koszt', () => {
  const sell = tx({ date: '2025-10-23', side: 'sell', qty: 20, price: 110, fx: 4 });
  const h = computeHoldings([...buys, sell])['AAA.LON'];
  assert.equal(h.qty, 0);
  assert.equal(h.costPln, 0);
  close(h.realizedPln, 20 * 110 * 4 - 8575.6);
});

test('przeliczenia walut: rynkowy kurs z prices.json, awaryjnie z transakcji, PLN = 1', () => {
  const prices = { series: { USDPLN: { '2025-10-20': 3.65, '2025-10-21': 3.66 }, 'AAA.LON': { '2025-10-21': 101 } } };
  const m = createMarket(prices, [tx({ date: '2025-10-25', qty: 1, price: 99, fx: 3.7 })]);
  assert.equal(m.fx('USD', '2025-10-21').value, 3.66);
  assert.equal(m.fx('USD', '2025-10-22').value, 3.66); // weekend/brak danych → ostatni znany
  assert.equal(m.fx('USD', '2025-10-26').value, 3.7); // transakcja późniejsza niż ostatni kurs
  assert.equal(m.fx('USD', '2025-10-19'), null);
  assert.equal(m.fx('PLN', '2025-10-21').value, 1);
  assert.equal(m.price('AAA.LON', '2025-10-24').value, 101);
  assert.equal(m.price('AAA.LON', '2025-10-25').source, 'transaction');
});

test('pozycje, podsumowanie i podział core/satellite vs cel', () => {
  const prices = { series: {
    USDPLN: { '2025-10-24': 4 }, EURPLN: { '2025-10-24': 4.5 },
    'AAA.LON': { '2025-10-24': 150 }, 'BBB.AMS': { '2025-10-24': 100 },
  } };
  const txs = [
    tx({ date: '2025-10-20', qty: 10, price: 100, fx: 4 }),
    tx({ date: '2025-10-20', symbol: 'BBB.AMS', currency: 'EUR', qty: 10, price: 100, fx: 4.5 }),
  ];
  const pos = computePositions(txs, instruments, createMarket(prices, txs), '2025-10-24');
  const s = summarize(pos);
  close(s.valuePln, 6000 + 4500);
  close(s.plPln, 2000);
  close(s.plPct, 2000 / 8500);
  const a = allocation(pos, 60);
  close(a.core.share, 6000 / 10500);
  close(a.satellite.share, 4500 / 10500);
  close(a.core.diff, 6000 / 10500 - 0.6);
  close(a.core.toTargetPln, 0.6 * 10500 - 6000);
});

test('TWR: dopłaty i wypłaty nie zawyżają wyniku', () => {
  const history = [
    { date: 'd1', value: 1000, inflow: 1000, outflow: 0 },
    { date: 'd2', value: 1100, inflow: 0, outflow: 0 }, // +10%
    { date: 'd3', value: 2310, inflow: 1100, outflow: 0 }, // dopłata 1100, potem +5%
    { date: 'd4', value: 1155, inflow: 0, outflow: 1155 }, // wypłata połowy, ceny bez zmian
  ];
  const t = twrSeries(history);
  close(t[0].twr, 0);
  close(t[1].twr, 0.1);
  close(t[2].twr, 1.1 * 1.05 - 1);
  close(t[3].twr, 1.1 * 1.05 - 1);
});

test('TWR: prowizja przy pierwszym zakupie obniża wynik', () => {
  const t = twrSeries([{ date: 'd1', value: 1000, inflow: 1010, outflow: 0 }]);
  close(t[0].twr, 1000 / 1010 - 1);
});

test('historia wartości portfela + TWR z prawdziwych transakcji', () => {
  const prices = { series: {
    USDPLN: { '2025-10-20': 4, '2025-10-21': 4, '2025-10-22': 4, '2025-10-23': 4 },
    'AAA.LON': { '2025-10-20': 100, '2025-10-21': 110, '2025-10-22': 110, '2025-10-23': 121 },
  } };
  const txs = [
    tx({ date: '2025-10-20', qty: 10, price: 100, fx: 4 }),
    tx({ date: '2025-10-22', qty: 10, price: 110, fx: 4 }), // duża dopłata
  ];
  const h = portfolioHistory(txs, instruments, prices, '2025-10-23');
  assert.deepEqual(h.map((x) => x.date), ['2025-10-20', '2025-10-21', '2025-10-22', '2025-10-23']);
  assert.deepEqual(h.map((x) => x.value), [4000, 4400, 8800, 9680]);
  assert.deepEqual(h.map((x) => x.invested), [4000, 4000, 8400, 8400]);
  const t = twrSeries(h);
  close(t[3].twr, 0.21); // cena instrumentu wzrosła o 21% – tyle samo TWR
  const b = benchmarkSeries(createMarket(prices), 'AAA.LON', 'USD', h.map((x) => x.date));
  close(b[3].twr, 0.21);
  const r = rebase(t, '2025-10-22');
  close(r[0].twr, 0);
  close(r[1].twr, 0.1);
});

test('walidacja: nie można sprzedać więcej niż się ma ani usunąć zakupu potrzebnego sprzedaży', () => {
  const base = [tx({ date: '2025-10-20', qty: 10, price: 100, fx: 4 })];
  const sell = { id: 'new', date: '2025-10-21', symbol: 'AAA.LON', side: 'sell', qty: 11, price: 100, currency: 'USD', commission: 0, fx: 4 };
  assert.match(validateTransaction(sell, base, instruments).join(), /Za mało/);
  assert.deepEqual(validateTransaction({ ...sell, qty: 10 }, base, instruments), []);
  assert.match(validateTransaction({ ...sell, qty: 1, date: '2025-10-19' }, base, instruments).join(), /Za mało/);
  assert.match(validateTransaction({ ...sell, qty: 1, currency: 'EUR' }, base, instruments).join(), /Waluta/);
  const withSell = [...base, { ...sell, qty: 5 }];
  assert.ok(findOversell(withSell.slice(1)));
  assert.equal(findOversell(withSell), null);
});

test('pomocnicze: pointAt, addMonths, cashFlow', () => {
  const idx = indexSeries({ '2025-10-20': 1, '2025-10-22': 2 });
  assert.equal(pointAt(idx, '2025-10-21').value, 1);
  assert.equal(pointAt(idx, '2025-10-19'), null);
  assert.equal(addMonths('2025-03-31', -1), '2025-02-28');
  assert.deepEqual(cashFlow({ side: 'sell', qty: 2, price: 10, fx: 4, commission: 1 }), { inflow: 0, outflow: 79 });
});

// ---------- podziały (split) ----------
import { adjustPrices, adjustTransactions } from '../js/calc.js';

const splits = [{ symbol: 'AAA.LON', date: '2025-12-15', ratio: 100 }];
const rawPrices = { series: {
  USDPLN: { '2025-12-12': 4, '2025-12-19': 4 },
  'AAA.LON': { '2025-12-12': 1358.3, '2025-12-19': 13.62 },
} };

test('split: ceny surowe przed podziałem są dzielone przez ratio', () => {
  const { prices, applied } = adjustPrices(rawPrices, splits);
  assert.equal(applied.length, 1);
  close(prices.series['AAA.LON']['2025-12-12'], 13.583);
  assert.equal(prices.series['AAA.LON']['2025-12-19'], 13.62);
  assert.equal(rawPrices.series['AAA.LON']['2025-12-12'], 1358.3); // oryginał bez zmian
});

test('split: dane już w jednej skali (np. demo) – bez korekty', () => {
  const flat = { series: { 'AAA.LON': { '2025-12-12': 1000, '2025-12-19': 1010 } } };
  const { prices, applied } = adjustPrices(flat, splits);
  assert.equal(applied.length, 0);
  assert.equal(prices.series['AAA.LON']['2025-12-12'], 1000);
});

test('split: transakcja w starej skali przeliczona, w nowej – bez zmian; wycena i sprzedaż po podziale', () => {
  const { prices, applied } = adjustPrices(rawPrices, splits);
  const old = tx({ date: '2025-12-12', qty: 1, price: 1350, fx: 4 });
  const already = tx({ date: '2025-12-12', qty: 100, price: 13.5, fx: 4 });
  const after = tx({ date: '2025-12-19', side: 'sell', qty: 150, price: 13.62, fx: 4 });
  const adj = adjustTransactions([old, already, after], applied, rawPrices);
  assert.equal(adj[0].qty, 100);
  close(adj[0].price, 13.5);
  assert.equal(adj[1].qty, 100);
  assert.equal(adj[2], after);
  assert.equal(findOversell(adj), null);
  const h = computeHoldings(adj)['AAA.LON'];
  assert.equal(h.qty, 50);
  const pos = computePositions(adj, instruments, createMarket(prices, adj), '2025-12-19')[0];
  close(pos.valuePln, 50 * 13.62 * 4);
  close(pos.avgPrice, 13.5);
});

test('split: TWR benchmarku nie pokazuje fałszywego spadku o 99%', () => {
  const { prices } = adjustPrices(rawPrices, splits);
  const b = benchmarkSeries(createMarket(prices), 'AAA.LON', 'USD', ['2025-12-12', '2025-12-19']);
  close(b[1].twr, 13.62 / 13.583 - 1);
});

test('split: transakcja sprzed pierwszego notowania w danych – skala rozpoznana po pierwszym kursie', () => {
  const { applied } = adjustPrices(rawPrices, splits);
  const early = tx({ date: '2025-10-20', qty: 6.15, price: 13.3184, fx: 3.5754 }); // już w nowej skali
  const earlyOld = tx({ date: '2025-10-20', qty: 1, price: 1330, fx: 3.5754 }); // w starej skali
  const adj = adjustTransactions([early, earlyOld], applied, rawPrices);
  assert.equal(adj[0], early);
  assert.equal(adj[1].qty, 100);
});
