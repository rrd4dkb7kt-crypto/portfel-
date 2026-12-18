import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportPayload, parseImport } from '../js/store.js';

const instruments = [{ symbol: 'NVDA' }];
const t = { id: 'a', date: '2025-10-21', symbol: 'NVDA', side: 'buy', qty: 1, price: 100, currency: 'USD', commission: 0, fx: 3.6 };

test('eksport → import zachowuje dane', () => {
  const payload = exportPayload({ transactions: [t], settings: { targetCore: 70 }, watchlist: ['URTH'] });
  const res = parseImport(JSON.stringify(payload), instruments);
  assert.equal(res.error, undefined);
  assert.deepEqual(res.data.transactions[0], { ...t, createdAt: 0 });
  assert.equal(res.data.settings.targetCore, 70);
  assert.deepEqual(res.data.watchlist, ['URTH']);
});

test('import odrzuca złe pliki', () => {
  assert.match(parseImport('{', instruments).error, /JSON/);
  assert.match(parseImport('{"a":1}', instruments).error, /kopia/);
  const bad = exportPayload({ transactions: [{ ...t, qty: -1 }] });
  assert.match(parseImport(JSON.stringify(bad), instruments).error, /Niepoprawne/);
  const unknown = exportPayload({ transactions: [{ ...t, symbol: 'XYZ' }] });
  assert.match(parseImport(JSON.stringify(unknown), instruments).error, /nieznany/);
});
