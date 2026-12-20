import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run, parseSeries, mergeSeries, buildTargets, planRequests } from '../scripts/fetch-prices.mjs';

const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

const config = {
  startDate: '2025-10-20',
  maxRequestsPerRun: 25,
  fx: [{ id: 'USDPLN', from: 'USD', to: 'PLN' }],
  instruments: [
    { symbol: 'AAA.LON', currency: 'USD', group: 'core' },
    { symbol: 'BBB', currency: 'USD', group: 'satellite' },
    { symbol: 'AAA.LON', currency: 'USD', group: 'watchlist' },
  ],
};

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    const u = new URL(url);
    const fnName = u.searchParams.get('function');
    const sym = u.searchParams.get('symbol') || u.searchParams.get('from_symbol') + u.searchParams.get('to_symbol');
    calls.push(`${fnName}:${sym}`);
    const r = routes[`${fnName}:${sym}`];
    if (r instanceof Error) throw r;
    if (!r) return fx('av-error-invalid');
    return r;
  };
  fn.calls = calls;
  return fn;
}

const base = (over) => ({
  config, apiKey: 'TEST', sleep: async () => {}, now: () => new Date('2025-10-22T22:35:00Z'), log: () => {}, ...over,
});

test('parseSeries – daily, sma, weekly, fx', () => {
  assert.deepEqual(parseSeries(fx('av-daily'), 'daily'), { '2025-10-21': 102.5, '2025-10-20': 100, '2025-10-17': 98.5 });
  assert.equal(parseSeries(fx('av-sma'), 'sma')['2025-10-22'], 104);
  assert.equal(parseSeries(fx('av-weekly'), 'weekly')['2025-10-24'], 105);
  assert.equal(parseSeries(fx('av-fx-daily'), 'fxDaily')['2025-10-20'], 3.65);
  assert.equal(parseSeries(fx('av-fx-weekly'), 'fxWeekly')['2025-10-24'], 3.68);
});

test('parseSeries – błędy API i limit dzienny', () => {
  assert.throws(() => parseSeries(fx('av-error-invalid'), 'daily'), /Invalid API call/);
  assert.throws(() => parseSeries(fx('av-error-daily-limit'), 'daily'), (e) => e.dailyLimit === true);
  assert.throws(() => parseSeries({}, 'daily'), /Brak danych/);
});

test('mergeSeries nie nadpisuje historii i pomija daty sprzed startu', () => {
  const existing = { '2025-10-20': 99.99 };
  const added = mergeSeries(existing, { '2025-10-20': 100, '2025-10-21': 102.5, '2025-10-17': 98.5 }, '2025-10-20');
  assert.equal(added, 1);
  assert.deepEqual(existing, { '2025-10-20': 99.99, '2025-10-21': 102.5 });
});

test('buildTargets usuwa duplikaty symboli i dodaje waluty', () => {
  assert.deepEqual(buildTargets(config).map((t) => t.key), ['AAA.LON', 'BBB', 'USDPLN']);
});

test('daily: dopisuje dane, jeden nieudany symbol nie blokuje reszty', async () => {
  const fetchJson = fakeFetch({
    'TIME_SERIES_DAILY:AAA.LON': fx('av-daily'),
    'TIME_SERIES_DAILY:BBB': new Error('timeout'),
    'FX_DAILY:USDPLN': fx('av-fx-daily'),
  });
  const prices = { updatedAt: null, status: {}, series: { 'AAA.LON': { '2025-10-20': 99.99 } } };
  const sleeps = [];
  const { summary } = await run(base({ mode: 'daily', prices, fetchJson, sleep: async (ms) => sleeps.push(ms) }));
  assert.deepEqual(prices.series['AAA.LON'], { '2025-10-20': 99.99, '2025-10-21': 102.5 });
  assert.deepEqual(prices.series.USDPLN, { '2025-10-20': 3.65, '2025-10-21': 3.66 });
  assert.equal(prices.updatedAt, '2025-10-22T22:35:00.000Z');
  assert.equal(summary.failed.length, 1);
  assert.match(prices.status.BBB.lastError, /timeout/);
  assert.equal(prices.status['AAA.LON'].lastSuccess, '2025-10-22T22:35:00.000Z');
  assert.equal(summary.requests, 3);
  assert.deepEqual(sleeps, [15000, 15000]);
});

test('daily: przy samych błędach nie zmienia updatedAt', async () => {
  const prices = { updatedAt: '2025-10-01T00:00:00Z', status: {}, series: {} };
  const { summary } = await run(base({ mode: 'daily', prices, fetchJson: fakeFetch({}) }));
  assert.equal(prices.updatedAt, '2025-10-01T00:00:00Z');
  assert.equal(summary.ok.length, 0);
});

test('backfill: SMA, a gdy nie działa – TIME_SERIES_WEEKLY; FX weekly + daily', async () => {
  const fetchJson = fakeFetch({
    'SMA:AAA.LON': fx('av-sma'),
    'TIME_SERIES_WEEKLY:BBB': fx('av-weekly'),
    'FX_WEEKLY:USDPLN': fx('av-fx-weekly'),
    'FX_DAILY:USDPLN': fx('av-fx-daily'),
  });
  const prices = { series: {}, status: {} };
  await run(base({ mode: 'backfill', prices, fetchJson }));
  assert.deepEqual(Object.keys(prices.series['AAA.LON']), ['2025-10-20', '2025-10-21', '2025-10-22']);
  assert.equal(prices.status['AAA.LON'].source, 'SMA');
  assert.deepEqual(prices.series.BBB, { '2025-10-24': 105 });
  assert.equal(prices.status.BBB.source, 'TIME_SERIES_WEEKLY');
  assert.deepEqual(prices.series.USDPLN, { '2025-10-20': 3.65, '2025-10-21': 3.66, '2025-10-24': 3.68 });
  assert.deepEqual(fetchJson.calls, [
    'SMA:AAA.LON', 'SMA:BBB', 'TIME_SERIES_WEEKLY:BBB', 'SMA:USDPLN', 'FX_WEEKLY:USDPLN', 'FX_DAILY:USDPLN',
  ]);
});

test('limit dzienny API przerywa dalsze zapytania', async () => {
  const fetchJson = fakeFetch({ 'TIME_SERIES_DAILY:AAA.LON': fx('av-error-daily-limit') });
  const prices = { series: {}, status: {} };
  const { summary } = await run(base({ mode: 'daily', prices, fetchJson }));
  assert.equal(summary.requests, 1);
  assert.equal(summary.failed.length, 3);
});

test('limit zapytań na uruchomienie (maks. 25)', async () => {
  const many = { ...config, fx: [], instruments: Array.from({ length: 30 }, (_, i) => ({ symbol: 'S' + i })) };
  const prices = { series: {}, status: {} };
  const { summary } = await run(base({ config: many, mode: 'backfill', prices, fetchJson: fakeFetch({}) }));
  assert.equal(summary.requests, 25);
});

test('planRequests używa tylko darmowych funkcji', () => {
  const fns = [];
  for (const mode of ['daily', 'backfill']) {
    for (const t of buildTargets(config)) {
      for (const r of planRequests(t, mode)) {
        fns.push(r.params.function, r.params.outputsize);
        if (r.also) fns.push(r.also.params.function, r.also.params.outputsize);
      }
    }
  }
  assert.ok(!fns.some((f) => f && /ADJUSTED/.test(f)));
  assert.ok(!fns.includes('full'));
});

test('backfill zapisuje przyczynę użycia źródła zapasowego', async () => {
  const fetchJson = fakeFetch({ 'TIME_SERIES_WEEKLY:AAA.LON': fx('av-weekly'), 'TIME_SERIES_WEEKLY:BBB': fx('av-weekly'), 'FX_WEEKLY:USDPLN': fx('av-fx-weekly'), 'FX_DAILY:USDPLN': fx('av-fx-daily') });
  const prices = { series: {}, status: {} };
  await run(base({ mode: 'backfill', prices, fetchJson }));
  assert.match(prices.status['AAA.LON'].fallbackReason, /SMA: Invalid API call/);
});
