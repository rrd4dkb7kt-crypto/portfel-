#!/usr/bin/env node
// Pobiera kursy z Alpha Vantage i dopisuje je do data/prices.json.
//
//   node scripts/fetch-prices.mjs daily      – codzienna aktualizacja (TIME_SERIES_DAILY / FX_DAILY, compact)
//   node scripts/fetch-prices.mjs backfill   – jednorazowa historia od startDate (SMA time_period=1,
//                                              awaryjnie TIME_SERIES_WEEKLY / FX_WEEKLY)
//
// Klucz: zmienna środowiskowa ALPHA_VANTAGE_KEY (sekret repozytorium). Klucz nigdy nie jest logowany.
// Zasady: istniejące daty nie są nadpisywane, błąd jednego symbolu nie zatrzymuje pozostałych,
// maks. 25 zapytań na uruchomienie i odstęp 15 s między zapytaniami (≤ 4/min).

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const API = 'https://www.alphavantage.co/query';
export const DEFAULT_DELAY_MS = 15000;

export class ApiError extends Error {
  constructor(message, { dailyLimit = false } = {}) {
    super(message);
    this.dailyLimit = dailyLimit;
  }
}

/** Lista zadań do pobrania: instrumenty (bez duplikatów) + pary walutowe. */
export function buildTargets(config) {
  const seen = new Set();
  const targets = [];
  for (const inst of config.instruments || []) {
    if (seen.has(inst.symbol)) continue;
    seen.add(inst.symbol);
    targets.push({ kind: 'equity', key: inst.symbol, symbol: inst.symbol });
  }
  for (const fx of config.fx || []) {
    targets.push({ kind: 'fx', key: fx.id, from: fx.from, to: fx.to });
  }
  return targets;
}

/** Sprawdza odpowiedź AV pod kątem komunikatów o błędach / limitach. */
export function checkApiMessage(json) {
  if (!json || typeof json !== 'object') throw new ApiError('Pusta lub niepoprawna odpowiedź');
  const msg = json['Error Message'] || json['Note'] || json['Information'];
  if (msg) {
    const text = String(msg);
    const dailyLimit = /per day|25 requests|daily (rate )?limit/i.test(text);
    throw new ApiError(text.slice(0, 300), { dailyLimit });
  }
}

function toNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Wyciąga {data: kurs zamknięcia} z różnych formatów odpowiedzi. */
export function parseSeries(json, kind) {
  checkApiMessage(json);
  const keyByKind = {
    daily: 'Time Series (Daily)',
    weekly: 'Weekly Time Series',
    fxDaily: 'Time Series FX (Daily)',
    fxWeekly: 'Time Series FX (Weekly)',
    sma: 'Technical Analysis: SMA',
  };
  const block = json[keyByKind[kind]];
  if (!block || typeof block !== 'object') throw new ApiError(`Brak danych (${keyByKind[kind]})`);
  const out = {};
  for (const [date, row] of Object.entries(block)) {
    const d = date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const value = kind === 'sma' ? toNumber(row.SMA) : toNumber(row['4. close']);
    if (value !== null) out[d] = value;
  }
  if (Object.keys(out).length === 0) throw new ApiError('Odpowiedź bez kursów');
  return out;
}

/** Dopisuje tylko nowe daty (>= startDate). Zwraca liczbę dopisanych punktów. */
export function mergeSeries(existing, incoming, startDate) {
  let added = 0;
  for (const [date, value] of Object.entries(incoming)) {
    if (startDate && date < startDate) continue;
    if (Object.prototype.hasOwnProperty.call(existing, date)) continue;
    existing[date] = value;
    added++;
  }
  return added;
}

function sortObject(obj) {
  const out = {};
  for (const k of Object.keys(obj).sort()) out[k] = obj[k];
  return out;
}

/** Plan zapytań dla jednego celu: lista kolejnych prób (pierwsza udana kończy, poza "also"). */
export function planRequests(target, mode) {
  if (target.kind === 'equity') {
    if (mode === 'daily') {
      return [{ params: { function: 'TIME_SERIES_DAILY', symbol: target.symbol, outputsize: 'compact' }, kind: 'daily' }];
    }
    return [
      { params: { function: 'SMA', symbol: target.symbol, interval: 'daily', time_period: '1', series_type: 'close' }, kind: 'sma' },
      { params: { function: 'TIME_SERIES_WEEKLY', symbol: target.symbol }, kind: 'weekly' },
    ];
  }
  if (mode === 'daily') {
    return [{ params: { function: 'FX_DAILY', from_symbol: target.from, to_symbol: target.to, outputsize: 'compact' }, kind: 'fxDaily' }];
  }
  return [
    { params: { function: 'SMA', symbol: target.from + target.to, interval: 'daily', time_period: '1', series_type: 'close' }, kind: 'sma' },
    {
      params: { function: 'FX_WEEKLY', from_symbol: target.from, to_symbol: target.to }, kind: 'fxWeekly',
      // Tygodniowe kursy są rzadsze – dociągnij jeszcze ostatnie ~100 dni dziennych.
      also: { params: { function: 'FX_DAILY', from_symbol: target.from, to_symbol: target.to, outputsize: 'compact' }, kind: 'fxDaily' },
    },
  ];
}

/**
 * Główna logika. Wszystkie zależności wstrzykiwane (testy bez sieci).
 * @returns {Promise<{prices, summary}>}
 */
export async function run({ mode, config, prices, apiKey, fetchJson, sleep, delayMs = DEFAULT_DELAY_MS, now = () => new Date(), log = console.log }) {
  if (mode !== 'daily' && mode !== 'backfill') throw new Error(`Nieznany tryb: ${mode}`);
  if (!apiKey) throw new Error('Brak klucza ALPHA_VANTAGE_KEY');
  const maxRequests = Math.min(config.maxRequestsPerRun || 25, 25);
  const startDate = config.startDate;
  prices.series = prices.series || {};
  prices.status = prices.status || {};

  let requests = 0;
  let stopAll = null;
  const summary = { ok: [], failed: [], requests: 0 };

  async function call(req) {
    if (stopAll) throw new ApiError(stopAll);
    if (requests >= maxRequests) {
      stopAll = `Osiągnięto limit ${maxRequests} zapytań na uruchomienie`;
      throw new ApiError(stopAll);
    }
    if (requests > 0) await sleep(delayMs);
    requests++;
    const url = new URL(API);
    for (const [k, v] of Object.entries(req.params)) url.searchParams.set(k, v);
    url.searchParams.set('apikey', apiKey);
    let json;
    try {
      json = await fetchJson(url.toString());
    } catch (e) {
      throw new ApiError(`Błąd sieci: ${e && e.message ? e.message : e}`);
    }
    try {
      return parseSeries(json, req.kind);
    } catch (e) {
      if (e instanceof ApiError && e.dailyLimit) stopAll = 'Dzienny limit API wyczerpany: ' + e.message;
      throw e;
    }
  }

  for (const target of buildTargets(config)) {
    const key = target.key;
    const status = prices.status[key] || (prices.status[key] = {});
    const errors = [];
    let done = false;
    for (const req of planRequests(target, mode)) {
      try {
        const data = await call(req);
        const series = prices.series[key] || (prices.series[key] = {});
        let added = mergeSeries(series, data, startDate);
        if (req.also) {
          try {
            added += mergeSeries(series, await call(req.also), startDate);
          } catch (e) {
            errors.push(`${req.also.params.function}: ${e.message}`);
          }
        }
        prices.series[key] = sortObject(series);
        status.lastSuccess = now().toISOString();
        status.source = req.params.function;
        status.lastError = null;
        // dlaczego użyto źródła zapasowego (np. SMA niedostępne) – do diagnozy
        if (errors.length) status.fallbackReason = errors.join(' | ').slice(0, 500);
        else delete status.fallbackReason;
        summary.ok.push({ key, added, source: req.params.function });
        log(`OK   ${key}: +${added} (${req.params.function})${errors.length ? ` – wcześniej: ${errors.join(' | ')}` : ''}`);
        done = true;
        break;
      } catch (e) {
        errors.push(`${req.params.function}: ${e.message}`);
        if (stopAll) break;
      }
    }
    if (!done) {
      status.lastError = errors.join(' | ').slice(0, 500);
      status.lastErrorAt = now().toISOString();
      summary.failed.push({ key, error: status.lastError });
      log(`BŁĄD ${key}: ${status.lastError}`);
    }
  }

  if (summary.ok.length > 0) prices.updatedAt = now().toISOString();
  prices.series = sortObject(prices.series);
  prices.status = sortObject(prices.status);
  summary.requests = requests;
  return { prices, summary };
}

async function defaultFetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'portfel-prices-bot' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const mode = process.argv[2];
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const config = JSON.parse(await readFile(path.join(root, 'data/instruments.json'), 'utf8'));
  const pricesPath = path.join(root, 'data/prices.json');
  const prices = JSON.parse(await readFile(pricesPath, 'utf8'));
  const { summary } = await run({
    mode, config, prices,
    apiKey: process.env.ALPHA_VANTAGE_KEY,
    fetchJson: defaultFetchJson,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
  await writeFile(pricesPath, JSON.stringify(prices, null, 1) + '\n');
  console.log(`Zapytań: ${summary.requests}, udanych symboli: ${summary.ok.length}, nieudanych: ${summary.failed.length}`);
  if (summary.failed.length) {
    for (const f of summary.failed) console.log(`::warning::${f.key}: ${f.error}`);
  }
  if (summary.ok.length === 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
