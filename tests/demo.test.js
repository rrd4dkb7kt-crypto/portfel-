import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoPrices, demoData } from '../js/demo.js';
import { findOversell, validateTransaction, portfolioHistory, twrSeries } from '../js/calc.js';

const config = JSON.parse(readFileSync(new URL('../data/instruments.json', import.meta.url), 'utf8'));

test('dane demo są spójne i fikcyjne', () => {
  const prices = demoPrices(config, '2026-12-18');
  assert.equal(prices.demo, true);
  const data = demoData(config, prices);
  assert.ok(data.transactions.length > 10);
  assert.equal(findOversell(data.transactions), null);
  const pf = config.instruments.filter((i) => i.group === 'core' || i.group === 'satellite');
  for (const t of data.transactions) assert.deepEqual(validateTransaction(t, data.transactions, pf), []);
  const h = portfolioHistory(data.transactions, config.instruments, prices, '2026-12-18');
  const t = twrSeries(h);
  assert.ok(Number.isFinite(t[t.length - 1].twr));
});
