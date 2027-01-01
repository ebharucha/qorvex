import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { fetchChart, fetchQuoteSummary, fetchNews, fetchOptionChain, selectOptionQuote, sleep } from './lib/yahoo.mjs';
import { analyzeSymbol } from './lib/analyze.mjs';
import { analyzeMacro } from './lib/macro.mjs';
import { classifyExposure, isCashLike, isFixedIncome, isLeveraged, rateContextFor } from './lib/instrument.mjs';
import { buildOptionView, normalizeExpiry, optionLabel } from './lib/options.mjs';
import {
  parseCryptoSymbols,
  cryptoBaseSymbol,
  buildCryptoProfile,
  cryptoChartSymbol,
  cryptoNewsQuery,
  isStablecoin,
} from './lib/crypto.mjs';
import {
  parseForexSymbols,
  buildForexProfile,
  forexDisplaySymbol,
  parseCommoditySymbols,
  buildCommodityProfile,
  commodityDisplaySymbol,
} from './lib/markets.mjs';
import { loadDotEnv } from './lib/env.mjs';
import { getMacroRegimeState } from './lib/macro-regime/index.mjs';

loadDotEnv();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || '').trim();
const PORTFOLIO_TABLE = 'portfolios';
const DEFAULT_PORTFOLIO_NAME = 'Primary Portfolio';

// Macro is expensive to fetch (many upstream symbols). Cache it briefly so
// analyze/portfolio requests still get rates/credit/vol context without a
// long delay on every symbol.
let macroCache = null;
const MACRO_CACHE_MS = 5 * 60 * 1000;
async function getMacroData() {
  if (macroCache && Date.now() - macroCache.at < MACRO_CACHE_MS) return macroCache.data;
  const data = await analyzeMacro();
  macroCache = { at: Date.now(), data };
  return data;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': buf.length, ...headers });
  res.end(buf);
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  send(res, status, body, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
}

async function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function parseSymbols(input) {
  if (!input) return [];
  const raw = Array.isArray(input) ? input.join(',') : String(input);
  const parts = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  // basic sanity: allow letters, numbers, ., -, ^, =
  const valid = parts.filter((s) => /^[A-Z0-9.^=\-]{1,15}$/.test(s));
  return [...new Set(valid)].slice(0, 20);
}

function parseHoldings(input) {
  // Current format: "AAPL 100" means 100 shares. A trailing % is accepted as
  // a legacy weight-only input, but the UI now sends shares.
  const out = [];
  const push = (symbol, shares, weight) => {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!/^[A-Z0-9.^=\-]{1,15}$/.test(sym)) return;
    const sh = shares != null && shares !== '' ? Number(String(shares).replace(/,/g, '')) : null;
    const w = weight != null && weight !== '' ? Number(weight) : null;
    out.push({
      symbol: sym,
      shares: Number.isFinite(sh) && sh > 0 ? sh : null,
      weight: Number.isFinite(w) && w > 0 ? w : null,
    });
  };

  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'string') {
        const m = item.trim().match(/^([A-Za-z0-9.^=\-]{1,15})[\s,:;]+([+-]?[\d,]+(?:\.\d+)?)\s*(%)?(?:\s+(?:shares|sh|qty))?$/i);
        if (m) {
          const num = Number(m[2].replace(/,/g, ''));
          if (m[3] === '%') push(m[1], null, num);
          else push(m[1], num, null);
        } else if (item.trim()) {
          push(item.trim(), null, null);
        }
      } else if (item && typeof item === 'object') {
        const sharesRaw = item.shares ?? item.qty ?? item.quantity ?? item.numShares ?? item.numberOfShares;
        const weightRaw = item.weight ?? item.allocation ?? item.percent ?? item.pct;
        if (sharesRaw != null && sharesRaw !== '') push(item.symbol || item.ticker, sharesRaw, null);
        else if (weightRaw != null && weightRaw !== '') push(item.symbol || item.ticker, null, weightRaw);
        else push(item.symbol || item.ticker, null, null);
      }
    }
  } else if (typeof input === 'string') {
    const parseLine = (line) => {
      // formats: AAPL 100, AAPL:100 shares, AAPL,100, AAPL 25% (legacy weight)
      const m = line.match(/^([A-Za-z0-9.^=\-]{1,15})(?:[\s,:;]+([+-]?[\d,]+(?:\.\d+)?))?\s*(%)?(?:\s+(?:shares|sh|qty))?$/i);
      if (!m) return false;
      const num = m[2] != null ? Number(m[2].replace(/,/g, '')) : null;
      if (m[3] === '%') push(m[1], null, num);
      else push(m[1], num, null);
      return true;
    };
    for (const raw of input.split(/[\n;]+/)) {
      const line = raw.trim();
      if (!line) continue;
      if (!parseLine(line) && line.includes(',')) {
        for (const part of line.split(',')) parseLine(part.trim());
      }
    }
  }

  // merge duplicates
  const merged = new Map();
  for (const h of out) {
    const prev = merged.get(h.symbol) || { symbol: h.symbol, shares: null, weight: null };
    if (h.weight != null) prev.weight = (prev.weight || 0) + h.weight;
    if (h.shares != null) prev.shares = (prev.shares || 0) + h.shares;
    merged.set(h.symbol, prev);
  }
  return [...merged.values()].slice(0, 100);
}

function parseOptionHoldings(input) {
  // Optional format, one per line:
  //   AAPL 200C 2026-12-18 2
  //   TSLA 250P 12/18/26 -1        (negative or SHORT = short contracts)
  //   NVDA 120C 12/19/26 SHORT 1
  if (!input) return [];
  const out = [];
  const numeric = /^[+-]?\d+(?:\.\d+)?$/;
  const looksLikeExpiry = (t) => (
    /^\d{4}-\d{2}-\d{2}$/.test(t)
    || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(t)
    || /^[A-Za-z]{3,}/.test(t)
  ) && !!normalizeExpiry(t);

  const push = (symbol, strike, right, expiry, contracts, direction, premium) => {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!/^[A-Z0-9.^=\-]{1,15}$/.test(sym)) return;
    const k = Number(strike);
    const c = Number(contracts ?? 1);
    const prem = Number(premium);
    const rightNorm = String(right || 'call').toLowerCase().startsWith('p') ? 'put' : 'call';
    const dirNorm = String(direction || '').toLowerCase().startsWith('s') || c < 0 ? 'short' : 'long';
    out.push({
      symbol: sym,
      strike: Number.isFinite(k) && k > 0 ? k : null,
      right: rightNorm,
      expiry: normalizeExpiry(expiry) || null,
      contracts: Number.isFinite(c) && Math.abs(c) > 0 ? Math.abs(c) : 1,
      direction: dirNorm,
      premium: Number.isFinite(prem) && prem > 0 ? prem : null,
      input: `${sym} ${strike || ''}${rightNorm === 'put' ? 'P' : 'C'} ${expiry || ''} ${dirNorm === 'short' ? '-' : ''}${Math.abs(c) || 1}`.replace(/\s+/g, ' ').trim(),
    });
  };

  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'string') {
        const line = parseOptionLine(item, push);
        if (!line) continue;
      } else if (item && typeof item === 'object') {
        push(
          item.symbol || item.ticker || item.underlying,
          item.strike,
          item.right || item.type,
          item.expiry,
          item.contracts ?? item.qty ?? item.quantity,
          item.direction,
          item.premium ?? item.premiumPerShare
        );
      }
    }
  } else if (typeof input === 'string') {
    for (const line of input.split(/[\n;]+/)) {
      if (line.trim()) parseOptionLine(line, push);
    }
  }

  function parseOptionLine(line, add) {
    const tokens = String(line || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return null;
    const symbol = tokens.shift().toUpperCase();
    if (!/^[A-Z0-9.^=\-]{1,15}$/.test(symbol)) return null;

    let right = null;
    let strike = null;
    let expiry = null;
    let contracts = null;
    let direction = null;
    let premium = null;
    const leftover = [];

    for (const token of tokens) {
      const attached = token.match(/^([+-]?\d+(?:\.\d+)?)([CP])$/i) || token.match(/^([CP])([+-]?\d+(?:\.\d+)?)$/i);
      if (attached) {
        if (/^[CP]$/i.test(attached[1])) {
          right = attached[1];
          strike = attached[2];
        } else {
          strike = attached[1];
          right = attached[2];
        }
      } else if (/^(CALL|PUT|C|P)$/i.test(token)) {
        right = token;
      } else if (/^(LONG|SHORT|L|S)$/i.test(token)) {
        direction = token;
      } else if (/^@[+-]?\d+(?:\.\d+)?$/.test(token)) {
        premium = token.slice(1);
      } else if (looksLikeExpiry(token)) {
        expiry = token;
      } else {
        leftover.push(token);
      }
    }

    const nums = leftover.filter(t => numeric.test(t));
    const strikeFromLeft = nums[0] != null ? nums[0] : null;
    const contractFromLeft = nums.length > 1 ? nums[nums.length - 1] : null;
    if (strike == null) strike = strikeFromLeft;
    if (contracts == null) contracts = contractFromLeft;
    if (contracts == null && strikeFromLeft != null && strike !== strikeFromLeft) contracts = strikeFromLeft;

    const contractNum = Number(contracts ?? 1);
    if (!direction && contractNum < 0) direction = 'short';
    add(symbol, strike, right || 'call', expiry, contracts ?? 1, direction, premium);
    return true;
  }

  // merge identical contracts
  const merged = new Map();
  for (const o of out) {
    if (!(o.strike > 0)) continue;
    const key = [o.symbol, o.right, o.strike, o.expiry || 'none', o.direction].join('|');
    const prev = merged.get(key);
    if (prev) {
      prev.contracts += o.contracts;
      prev.input = `${prev.input} + ${o.contracts}`;
      if (prev.premium == null && o.premium != null) prev.premium = o.premium;
    } else {
      merged.set(key, { ...o });
    }
  }
  return [...merged.values()].slice(0, 100);
}

async function handleAnalyze(req, res, urlObj) {
  let symbols = [];
  if (req.method === 'GET') {
    symbols = parseSymbols(urlObj.searchParams.get('symbols'));
  } else if (req.method === 'POST') {
    const body = await readBody(req);
    try {
      const parsed = body ? JSON.parse(body) : {};
      symbols = parseSymbols(parsed.symbols);
    } catch {
      return sendJson(res, 400, { error: 'Invalid JSON body. Expected {"symbols": ["AAPL","MSFT"]} or a string.' });
    }
  } else {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  if (symbols.length === 0) {
    return sendJson(res, 400, { error: 'No valid symbols provided. Pass ?symbols=AAPL,MSFT or POST {"symbols":"AAPL,MSFT"}.' });
  }

  // Fetch SPY and macro context once for relative/rate context
  let spy = null;
  let macro = null;
  const [spyRes, macroRes] = await Promise.allSettled([
    (async () => {
      const { meta, bars } = await fetchChart('SPY', '1y', '1d');
      return analyzeSymbol({ symbol: 'SPY', bars, meta, summary: null });
    })(),
    getMacroData(),
  ]);
  if (spyRes.status === 'fulfilled') spy = spyRes.value;
  if (macroRes.status === 'fulfilled') macro = macroRes.value;

  const results = [];
  for (const symbol of symbols) {
    try {
      const [chart, summary, news] = await Promise.all([
        fetchChart(symbol, '1y', '1d'),
        fetchQuoteSummary(symbol),
        fetchNews(symbol, 6),
      ]);
      const analysis = analyzeSymbol({ symbol, bars: chart.bars, meta: chart.meta, summary, macro, news });
      analysis.relative = buildRelativeContext(analysis, spy);
      analysis.deepDive = buildDeepDive(analysis, spy, macro);
      results.push({ ok: true, ...analysis });
    } catch (e) {
      results.push({ ok: false, symbol, error: e.message || String(e) });
    }
    // small pause to be polite to upstream
    if (symbols.length > 1) await sleep(120);
  }

  const portfolio = buildPortfolioView(results.filter((r) => r.ok), spy);

  sendJson(res, 200, {
    asOf: new Date().toISOString(),
    symbols,
    marketContext: spy ? {
      symbol: 'SPY',
      name: spy.name,
      price: spy.price,
      change1dPct: spy.change1dPct,
      returns: spy.metrics.returns,
      trend: spy.trend.regime,
      annualizedVolPct: spy.metrics.annualizedVolPct,
      currentDrawdownPct: spy.metrics.currentDrawdownPct,
    } : null,
    macroContext: macro ? {
      regime: macro.regime,
      rates: (macro.signals || []).filter(s => /yield|T-bill|Curve/i.test(s.name || '')),
      credit: (macro.signals || []).find(s => /Credit vs duration/i.test(s.name || '')) || null,
    } : null,
    portfolio,
    results,
    disclaimer: 'This app provides informational analysis based on public market data and heuristics. It is not investment advice, not a recommendation, and not a substitute for your own research. Market data may be delayed or incomplete.',
  });
}

// ---------- Crypto deep dive ----------

function pearson(xs, ys) {
  if (xs.length < 3 || xs.length !== ys.length) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  if (dx2 <= 0 || dy2 <= 0) return null;
  return num / Math.sqrt(dx2 * dy2);
}

function dailyReturns(bars) {
  const out = new Map();
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].close;
    if (prev > 0 && bars[i].close > 0) out.set(bars[i].date, (bars[i].close - prev) / prev);
  }
  return out;
}

function buildCryptoMetrics(bars = [], analysis, btcBars = [], btc) {
  const last7 = bars.slice(-7).map(b => b.volume).filter(v => v > 0);
  const prior30 = bars.slice(-37, -7).map(b => b.volume).filter(v => v > 0);
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const v7 = avg(last7);
  const v30 = avg(prior30);
  const last = bars[bars.length - 1];
  const highs = bars.map(b => b.high ?? b.close).filter(v => v != null);
  const lows = bars.map(b => b.low ?? b.close).filter(v => v != null);
  const high = highs.length ? Math.max(...highs) : null;
  const low = lows.length ? Math.min(...lows) : null;
  const price = analysis.price;
  const highIdx = highs.lastIndexOf(high);
  const daysFromHigh = highIdx >= 0 && bars.length ? bars.length - 1 - highIdx : null;

  const aRets = dailyReturns(bars);
  const bRets = dailyReturns(btcBars);
  const dates = [...aRets.keys()].filter(d => bRets.has(d)).slice(-180);
  const xs = dates.map(d => bRets.get(d));
  const ys = dates.map(d => aRets.get(d));
  const correlation = dates.length >= 10 ? pearson(xs, ys) : null;
  let beta = null;
  if (correlation != null) {
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0, den = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    if (den > 0) beta = num / den;
  }

  return {
    volumeRatio7dVsPrior30d: v7 != null && v30 != null && v30 > 0 ? round(v7 / v30, 2) : null,
    // Yahoo reports crypto chart volume in USD notional (not base-coin units).
    lastVolumeUsd: last && last.volume != null ? round(last.volume, 0) : null,
    correlationToBtc: correlation != null ? round(correlation, 2) : null,
    betaToBtc: beta != null ? round(beta, 2) : null,
    overlapDays: dates.length,
    volatilityVsBtcPp: btc?.metrics?.annualizedVolPct != null && analysis.metrics?.annualizedVolPct != null
      ? round(analysis.metrics.annualizedVolPct - btc.metrics.annualizedVolPct)
      : null,
    pctFrom1yHigh: price != null && high != null ? round(((price - high) / high) * 100) : null,
    pctFrom1yLow: price != null && low != null ? round(((price - low) / low) * 100) : null,
    daysFrom1yHigh: daysFromHigh,
    rollingWindowLabel: `${bars.length} daily bars`,
  };
}

function buildCryptoRelativeContext(analysis, btc) {
  if (!btc || analysis.symbol === btc.symbol || isStablecoin(analysis.symbol)) return null;
  const a = analysis.metrics?.returns || {};
  const b = btc.metrics?.returns || {};
  const rel = k => (a[k] != null && b[k] != null) ? round(a[k] - b[k]) : null;
  const c = analysis.crypto || {};
  const notes = [];
  const r1 = rel('m1');
  const r3 = rel('m3');
  if (r3 != null && r1 != null) {
    if (r3 > 5 && r1 < 0) notes.push(`Outperforming Bitcoin over 3M (${fmtPp(r3)}) but lagging over 1M (${fmtPp(r1)}) — look for profit-taking versus a broken relative trend.`);
    else if (r3 < -5 && r1 > 3) notes.push(`Underperforming Bitcoin over 3M (${fmtPp(r3)}) with near-term relative strength (1M ${fmtPp(r1)}) — a possible repair attempt, not yet confirmation.`);
    else notes.push(`Relative to Bitcoin: 1M ${fmtPp(r1)}, 3M ${fmtPp(r3)}.`);
  }
  if (c.correlationToBtc != null) {
    notes.push(c.correlationToBtc > 0.7
      ? `High correlation to Bitcoin (${c.correlationToBtc}); this move is mostly crypto beta rather than asset-specific demand.`
      : c.correlationToBtc < 0.4
        ? `Low correlation to Bitcoin (${c.correlationToBtc}); idiosyncratic drivers dominate, so size for wider error bars.`
        : `Moderate correlation to Bitcoin (${c.correlationToBtc}); both market regime and asset-specific flow matter.`);
  }
  if (c.betaToBtc != null) notes.push(`Estimated beta to Bitcoin is ${c.betaToBtc} over the overlapping daily window (${c.overlapDays} days).`);
  if (c.volatilityVsBtcPp != null) notes.push(`Realized annualized volatility is ${fmtPp(c.volatilityVsBtcPp)} versus Bitcoin.`);
  return {
    benchmark: btc.symbol,
    benchmarkName: btc.name || 'Bitcoin',
    relativeReturns: { w1: rel('w1'), m1: r1, m3: r3, m6: rel('m6'), y1: rel('y1') },
    volatilityDiffPp: c.volatilityVsBtcPp,
    drawdownDiffPp: analysis.metrics?.currentDrawdownPct != null && btc.metrics?.currentDrawdownPct != null
      ? round(analysis.metrics.currentDrawdownPct - btc.metrics.currentDrawdownPct)
      : null,
    beta: c.betaToBtc ?? null,
    correlation: c.correlationToBtc ?? null,
    notes,
  };
}

function fmtPctText(n) {
  return n > 0 ? `+${round(n)}%` : `${round(n)}%`;
}

function fmtPp(n) {
  return `${n > 0 ? '+' : ''}${round(n)} pp`;
}

function humanCryptoRegime(regime) {
  return String(regime || 'unclassified').replace(/_/g, ' ');
}

function buildCryptoNarrative(analysis, btc, macro) {
  const m = analysis.metrics || {};
  const r = m.returns || {};
  const c = analysis.crypto || {};
  const p = analysis.instrument || {};
  const stable = isStablecoin(analysis.symbol);
  const insights = [];
  const risks = [];
  const opportunities = [];
  const whatToWatch = [];

  if (stable) {
    insights.push(`${p.name} is a USD-pegged stablecoin; the price line should stay near $1.00. Deviations are peg/redemption signals, not chart setups.`);
    if (c.pctFrom1yHigh != null) insights.push(`Largest 1Y deviation from its high was ${c.pctFrom1yHigh}% — useful as a stress gauge for peg stability.`);
    risks.push(`Peg/issuer risk dominates: ${(p.riskDrivers || []).slice(0, 3).join('; ')}.`);
    risks.push('Holding stablecoins gives up T-bill yield while carrying issuer and redemption risk.');
    whatToWatch.push('Reserve attestation, redemption access, and regulatory developments for the issuer.');
    return { insights, risks, opportunities, whatToWatch };
  }

  insights.push(`${p.name || analysis.symbol} is a ${p.category || 'crypto'} asset in a ${humanCryptoRegime(analysis.trend?.regime)} trend; 1M ${fmtPctText(r.m1)}, 3M ${fmtPctText(r.m3)}, annualized volatility ${m.annualizedVolPct != null ? round(m.annualizedVolPct, 1) + '%' : 'n/a'}.`);
  if (m.annualizedVolPct != null && m.annualizedVolPct > 70) insights.push(`Realized volatility (${round(m.annualizedVolPct, 0)}%) is high even by crypto standards — position sizing and stop discipline matter more than entry precision.`);
  if (c.volumeRatio7dVsPrior30d != null) {
    if (c.volumeRatio7dVsPrior30d >= 1.3) insights.push(`Volume is ${round(c.volumeRatio7dVsPrior30d, 2)}x its prior 30-day average: participation is expanding, which gives directional moves more follow-through potential.`);
    else if (c.volumeRatio7dVsPrior30d <= 0.7) insights.push(`Volume has cooled to ${round(c.volumeRatio7dVsPrior30d, 2)}x its prior 30-day average: thin participation raises the odds of false breaks and sharp wicks.`);
  }
  if (analysis.relative?.relativeReturns?.m3 != null) insights.push(`Relative to Bitcoin over 3M: ${fmtPp(analysis.relative.relativeReturns.m3)}${c.correlationToBtc != null ? `, with daily correlation ${c.correlationToBtc}` : ''}.`);
  if (c.pctFrom1yHigh != null) insights.push(`${Math.abs(round(c.pctFrom1yHigh))}% below its 1Y high${c.daysFrom1yHigh != null ? ` (${c.daysFrom1yHigh} bars ago)` : ''}; 1Y low is ${c.pctFrom1yLow != null ? fmtPctText(c.pctFrom1yLow) + '% above' : 'n/a'}.`);
  if (macro?.regime?.summary) insights.push(`Macro regime: ${macro.regime.summary} Global liquidity and risk appetite remain the dominant top-down drivers for crypto.`);

  risks.push(...(p.riskDrivers || []).slice(0, 4));
  if (m.maxDrawdownPct != null && m.maxDrawdownPct < -40) risks.push(`Historical 1Y max drawdown of ${round(m.maxDrawdownPct)}% shows the tail risk this asset can deliver.`);
  if (m.currentDrawdownPct != null && m.currentDrawdownPct < -20) risks.push(`Currently ${round(m.currentDrawdownPct)}% below its recent peak; averaging down without a thesis check can compound losses.`);
  if (c.correlationToBtc != null && c.correlationToBtc > 0.75) risks.push('A Bitcoin-led liquidity unwind will likely hit this asset regardless of its own fundamentals.');

  if ((analysis.trend?.regime || '').includes('uptrend') && (r.m1 ?? 0) < -5 && m.rsi14 != null && m.rsi14 < 40) {
    opportunities.push(`Pullback inside a broader uptrend (1M ${fmtPctText(r.m1)}, RSI ${round(m.rsi14, 1)}): risk/reward can improve if support holds and volume stabilizes.`);
  }
  if (analysis.relative?.relativeReturns?.m3 > 5 && (c.correlationToBtc ?? 1) < 0.7) {
    opportunities.push('Sustained outperformance versus Bitcoin with less-than-perfect correlation — potential idiosyncratic strength, confirm with volume and network/protocol activity.');
  }
  if ((c.volumeRatio7dVsPrior30d ?? 0) > 1.3 && (analysis.trend?.regime || '').includes('uptrend')) {
    opportunities.push('Rising participation alongside an established uptrend; watch for continuation above resistance rather than chasing extended RSI.');
  }
  if (!opportunities.length) opportunities.push('No clear constructive setup flagged by the price/volume heuristics; wait for relative strength or a defined support retest.');

  if (analysis.levels?.supports?.[0]) whatToWatch.push(`Support near ${analysis.levels.supports[0]}; a decisive break would weaken the current structure.`);
  if (analysis.levels?.resistances?.[0]) whatToWatch.push(`Resistance near ${analysis.levels.resistances[0]}; a volume-backed break would open a continuation case.`);
  if (btc) whatToWatch.push(`Bitcoin regime (${humanCryptoRegime(btc.trend?.regime)} at ${fmtPriceText(btc.price)}) — the primary liquidity barometer for the whole market.`);
  whatToWatch.push('Token emissions/unlocks, exchange flows, and any protocol or regulatory catalyst specific to this asset.');
  if (macro?.regime?.riskScore != null) whatToWatch.push(`Macro risk score ${macro.regime.riskScore}/100 (${macro.regime.label || 'regime'}); shifts in global liquidity can override coin-level signals.`);

  return { insights, risks, opportunities, whatToWatch };
}

function fmtPriceText(n) {
  if (n == null) return 'n/a';
  return '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 2 : 6 });
}

function buildCryptoDeepDive(analysis, btc, macro) {
  const m = analysis.metrics || {};
  const r = m.returns || {};
  const c = analysis.crypto || {};
  const p = analysis.instrument || {};
  const rel = analysis.relative;
  const supports = analysis.levels?.supports || [];
  const resistances = analysis.levels?.resistances || [];
  const stable = isStablecoin(analysis.symbol);
  const items = [];

  items.push({
    type: 'instrument',
    title: `${p.category || 'Crypto'} profile`,
    text: p.thesis || `${p.name || analysis.symbol} is a crypto asset whose role is ${p.role || 'unclassified'}.`,
  });

  for (const implication of (p.rateContext?.implications || []).slice(0, 3)) {
    items.push({ type: 'macro', title: 'Liquidity / macro transmission', text: implication });
  }
  if (macro?.regime?.summary) {
    items.push({ type: 'macro', title: 'Current regime', text: macro.regime.summary });
  }
  if (btc && !stable) {
    items.push({
      type: 'insight',
      title: 'Bitcoin benchmark context',
      text: `BTC is ${fmtPriceText(btc.price)} with a ${humanCryptoRegime(btc.trend?.regime)} trend (1M ${fmtPctText(btc.metrics?.returns?.m1)}, 3M ${fmtPctText(btc.metrics?.returns?.m3)}). ${rel?.relativeReturns?.m3 != null ? `${analysis.displaySymbol || cryptoBaseSymbol(analysis.symbol)} is ${fmtPp(rel.relativeReturns.m3)} vs BTC over 3M.` : ''}${c.correlationToBtc != null ? ` Daily correlation: ${c.correlationToBtc}.` : ''}`,
    });
  }
  if (!stable && c.volumeRatio7dVsPrior30d != null) {
    items.push({
      type: c.volumeRatio7dVsPrior30d >= 1.2 ? 'setup' : 'risk',
      title: 'Liquidity / participation',
      text: `Trading volume over the last 7 bars is ${round(c.volumeRatio7dVsPrior30d, 2)}x the prior 30-bar average${c.lastVolumeUsd != null ? `, with the latest bar near $${fmtCompactNum(c.lastVolumeUsd)}` : ''}. Volume confirms or invalidates breakouts faster than price alone in crypto.`,
    });
  }
  const news = analysis.news || [];
  if (news.length) {
    const titles = news.slice(0, 3).map(n => `“${n.title}”${n.publisher ? ` (${n.publisher})` : ''}`).join(' ');
    items.push({ type: 'news', title: 'Recent headline flow (context only)', text: titles });
  }

  const price = analysis.price;
  const atr = m.atr14;
  const scenarios = [];
  let scenarioLabel = 'Scenario map (heuristic, ATR-based)';
  if (stable) {
    scenarioLabel = 'Scenario map (peg/issuer-based, not trend-target based)';
    scenarios.push({ name: 'Base: peg holds', range: 'Price near $1.00', condition: 'Reserves and redemption rails remain intact; total return tracks the issuer yield, if any.' });
    scenarios.push({ name: 'Peg stress', range: 'Temporary discount', condition: 'Redemption queues, banking stress, or de-peg fears create a temporary dislocation.' });
    scenarios.push({ name: 'Opportunity cost', range: 'Lags T-bills', condition: 'Short-term Treasury yields remain attractive while the stablecoin offers little or no yield.' });
  } else if (price && atr) {
    scenarios.push({ name: 'Base (range / continuation)', range: `${fmtPriceText(price - atr * 2)} – ${fmtPriceText(price + atr * 2)}`, condition: 'No major catalyst; BTC regime and volume stay similar.' });
    scenarios.push({ name: 'Bull (momentum / liquidity tailwind)', range: `${fmtPriceText(price + atr * 2)} – ${fmtPriceText(price + atr * 5)}`, condition: 'Break above resistance on expanding volume, BTC holds its uptrend, and risk appetite improves.' });
    scenarios.push({ name: 'Bear (liquidity unwind / support break)', range: `${fmtPriceText(price - atr * 5)} – ${fmtPriceText(price - atr * 2)}`, condition: 'Loss of support, BTC-led deleveraging, or a negative protocol/regulatory shock.' });
  }

  const invalidation = [];
  if (stable) {
    invalidation.push('A sustained de-peg or redemption restriction changes the thesis immediately.');
    invalidation.push('A material change in reserve composition, issuer, or regulatory status.');
  } else {
    if (supports[0]) invalidation.push(`A decisive break below support near ${fmtPriceText(supports[0])} would weaken the setup.`);
    if (m.sma200) invalidation.push(`Sustained trading ${price > m.sma200 ? 'back below' : 'above'} the 200-day SMA (${fmtPriceText(m.sma200)}) would change the long-term trend read.`);
    if (btc) invalidation.push(`A regime shift in Bitcoin (currently ${humanCryptoRegime(btc.trend?.regime)}) or a broad liquidity unwind that overrides asset-specific strength.`);
    if ((c.volumeRatio7dVsPrior30d ?? 1) < 0.6) invalidation.push('Persistent volume contraction with failing bounces — a sign the bid is drying up.');
  }

  const keyQuestions = stable
    ? [
      'What backs the token, how often are reserves attested, and how fast can large holders redeem?',
      'Which banks, custodians, and issuers create concentration risk?',
      'What yield is forgone versus short US Treasuries for holding this stablecoin?',
    ]
    : [
      `Is ${p.name || analysis.symbol} outperforming or just riding Bitcoin beta? (correlation ${c.correlationToBtc ?? 'n/a'}, beta ${c.betaToBtc ?? 'n/a'})`,
      'What is driving volume — spot demand, derivatives leverage, or a short-lived narrative?',
      'What token emissions, unlocks, or insider supply could pressure price over the next 6–12 months?',
      'What real usage (users, fees, TVL, settlement volume) supports the current valuation?',
      'What custody, exchange, or regulatory event would break the thesis?',
      'Given realized volatility and drawdown, what position size survives a normal crypto drawdown?',
    ];

  const summary = stable
    ? `${p.name} is a ${p.category || 'USD-pegged'} stablecoin trading at ${fmtPriceText(price)}. Track peg stability, reserves, and issuer risk — not moving averages or RSI.`
    : `${p.name || analysis.symbol} (${p.category || 'crypto'}) is at ${fmtPriceText(price)} (${fmtPctText(analysis.change1dPct)} today) in a ${humanCryptoRegime(analysis.trend?.regime)} trend. 1M ${fmtPctText(r.m1)}, 3M ${fmtPctText(r.m3)}, annualized volatility ${m.annualizedVolPct != null ? round(m.annualizedVolPct, 0) + '%' : 'n/a'}, max 1Y drawdown ${m.maxDrawdownPct != null ? round(m.maxDrawdownPct) + '%' : 'n/a'}${rel?.relativeReturns?.m3 != null ? `, and ${fmtPp(rel.relativeReturns.m3)} vs BTC over 3M` : ''}. ${p.role || ''}. No equity fundamentals apply: read liquidity, volume, BTC beta, and token economics instead.`;

  return { summary, items, scenarios, scenarioLabel, keyLevels: { supports, resistances }, invalidation, keyQuestions };
}

function fmtCompactNum(n) {
  if (n == null) return '—';
  if (n >= 1e9) return round(n / 1e9, 2) + 'B';
  if (n >= 1e6) return round(n / 1e6, 2) + 'M';
  if (n >= 1e3) return round(n / 1e3, 1) + 'K';
  return String(round(n, 0));
}

function buildCryptoPortfolioView(analyses, btc) {
  if (!analyses.length) return null;
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const scores = analyses.map(a => a.signal?.score).filter(n => n != null);
  const vols = analyses.map(a => a.metrics?.annualizedVolPct).filter(n => n != null);
  const m1s = analyses.map(a => a.metrics?.returns?.m1).filter(n => n != null);
  const m3s = analyses.map(a => a.metrics?.returns?.m3).filter(n => n != null);
  const dd = analyses.map(a => a.metrics?.currentDrawdownPct).filter(n => n != null);
  const up = analyses.filter(a => (a.trend?.regime || '').includes('uptrend')).length;
  const down = analyses.filter(a => (a.trend?.regime || '').includes('downtrend')).length;

  const catCounts = {};
  for (const a of analyses) {
    const cat = a.instrument?.category || 'Crypto';
    catCounts[cat] = (catCounts[cat] || 0) + 1;
  }
  const buckets = Object.entries(catCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([sector, count]) => ({ sector, count, pct: round((count / analyses.length) * 100) }));

  const warnings = [];
  if (buckets[0] && buckets[0].pct >= 60 && buckets[0].sector !== 'Layer 1') warnings.push(`Concentrated in ${buckets[0].sector} (${buckets[0].pct}% of the list).`);
  if (analyses.length <= 2) warnings.push('Very small list (<=2 assets) — single-asset risk dominates.');
  const avgVol = avg(vols);
  if (avgVol != null && avgVol > 70) warnings.push(`High average realized volatility (${round(avgVol)}%). Size positions for a normal crypto drawdown.`);

  return {
    count: analyses.length,
    averageSignalScore: round(avg(scores)),
    averageAnnualizedVolPct: round(avg(vols)),
    average1MReturnPct: round(avg(m1s)),
    average3MReturnPct: round(avg(m3s)),
    averageCurrentDrawdownPct: round(avg(dd)),
    trendBreadth: { uptrend: up, downtrend: down, mixed: analyses.length - up - down },
    sectorExposure: buckets,
    concentrationWarnings: warnings,
    notes: [
      'Equal-weight summary of the assets you entered (not your actual position sizes).',
      btc ? `Bitcoin context: 1M ${round(btc.metrics?.returns?.m1)}%, 3M ${round(btc.metrics?.returns?.m3)}%, trend ${humanCryptoRegime(btc.trend?.regime)}.` : 'Bitcoin benchmark context unavailable.',
      'Crypto has no P/E, earnings, or margins; signals are price/volume/liquidity heuristics only.',
    ],
  };
}

async function handleCrypto(req, res, urlObj) {
  let inputSymbols = [];
  if (req.method === 'GET') {
    inputSymbols = urlObj.searchParams.get('symbols');
  } else if (req.method === 'POST') {
    const body = await readBody(req);
    try {
      const parsed = body ? JSON.parse(body) : {};
      inputSymbols = parsed.symbols;
    } catch {
      return sendJson(res, 400, { error: 'Invalid JSON body. Expected {"symbols": ["BTC-USD","ETH-USD"]} or a string.' });
    }
  } else {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  const symbols = parseCryptoSymbols(inputSymbols);
  if (symbols.length === 0) {
    return sendJson(res, 400, { error: 'No valid crypto symbols. Use tickers like BTC-USD, ETH-USD, SOL-USD (or shorthand BTC, ETH, SOL).' });
  }

  // BTC-USD is the crypto market benchmark (analogous to SPY for stocks).
  let btc = null;
  let btcBars = [];
  let macro = null;
  const [btcRes, macroRes] = await Promise.allSettled([
    (async () => {
      const [{ bars, meta }, news] = await Promise.all([
        fetchChart('BTC-USD', '1y', '1d'),
        fetchNews('Bitcoin', 6),
      ]);
      btcBars = bars;
      const a = analyzeSymbol({ symbol: 'BTC-USD', bars, meta, summary: null, news });
      const profile = buildCryptoProfile('BTC-USD', meta);
      a.name = profile.name;
      a.instrument = { ...profile, rateContext: rateContextFor(profile, macro) };
      a.fundamentals = null;
      a.displaySymbol = 'BTC';
      a.chartSymbol = cryptoChartSymbol('BTC-USD');
      return a;
    })(),
    getMacroData(),
  ]);
  if (btcRes.status === 'fulfilled') btc = btcRes.value;
  if (macroRes.status === 'fulfilled') macro = macroRes.value;

  const results = [];
  for (const symbol of symbols) {
    try {
      const isBtc = symbol === 'BTC-USD';
      const [chart, news] = isBtc && btc
        ? [{ bars: btcBars, meta: null }, btc.news || []]
        : await Promise.all([fetchChart(symbol, '1y', '1d'), fetchNews(cryptoNewsQuery(symbol), 6)]);
      const analysis = isBtc && btc ? btc : analyzeSymbol({ symbol, bars: chart.bars, meta: chart.meta, summary: null, macro, news });
      const profile = buildCryptoProfile(symbol, chart.meta);
      const displaySymbol = cryptoBaseSymbol(symbol);

      analysis.name = profile.name;
      analysis.displaySymbol = displaySymbol;
      analysis.chartSymbol = cryptoChartSymbol(symbol);
      analysis.instrument = { ...profile, rateContext: rateContextFor(profile, macro) };
      analysis.fundamentals = null;
      const benchmark = btc && btc.symbol !== symbol ? btc : null;
      analysis.crypto = buildCryptoMetrics(chart.bars, analysis, btcBars, btc);
      analysis.relative = buildCryptoRelativeContext(analysis, benchmark);
      analysis.narrative = buildCryptoNarrative(analysis, benchmark, macro);
      analysis.deepDive = buildCryptoDeepDive(analysis, benchmark, macro);
      results.push({ ok: true, ...analysis });
    } catch (e) {
      results.push({ ok: false, symbol, error: e.message || String(e) });
    }
    if (symbols.length > 1) await sleep(120);
  }

  const portfolio = buildCryptoPortfolioView(results.filter(r => r.ok), btc);
  sendJson(res, 200, {
    asOf: new Date().toISOString(),
    symbols,
    benchmark: 'BTC-USD',
    marketContext: btc ? {
      symbol: btc.symbol,
      name: btc.name,
      price: btc.price,
      change1dPct: btc.change1dPct,
      returns: btc.metrics.returns,
      trend: btc.trend.regime,
      annualizedVolPct: btc.metrics.annualizedVolPct,
      currentDrawdownPct: btc.metrics.currentDrawdownPct,
    } : null,
    macroContext: macro ? {
      regime: macro.regime,
      rates: (macro.signals || []).filter(s => /yield|T-bill|Curve/i.test(s.name || '')),
      credit: (macro.signals || []).find(s => /Credit vs duration/i.test(s.name || '')) || null,
    } : null,
    portfolio,
    results,
    disclaimer: 'Crypto assets are highly volatile and this app provides informational analysis from public price data and heuristics only. It is not investment advice, not a recommendation, and not a substitute for your own research. Data may be delayed or incomplete.',
  });
}


function humanMarketRegime(regime) { return String(regime || 'unclassified').replace(/_/g, ' '); }

function buildMarketRelativeContext(analysis, benchmark, label = 'benchmark') {
  if (!benchmark || analysis.symbol === benchmark.symbol) return null;
  const a = analysis.metrics?.returns || {};
  const b = benchmark.metrics?.returns || {};
  const rel = (k) => (a[k] != null && b[k] != null) ? round(a[k] - b[k]) : null;
  const relReturns = { w1: rel('w1'), m1: rel('m1'), m3: rel('m3'), m6: rel('m6'), y1: rel('y1') };
  const volDiff = (analysis.metrics?.annualizedVolPct != null && benchmark.metrics?.annualizedVolPct != null) ? round(analysis.metrics.annualizedVolPct - benchmark.metrics.annualizedVolPct) : null;
  const ddDiff = (analysis.metrics?.currentDrawdownPct != null && benchmark.metrics?.currentDrawdownPct != null) ? round(analysis.metrics.currentDrawdownPct - benchmark.metrics.currentDrawdownPct) : null;
  const notes = [];
  if (relReturns.m3 != null) {
    if (relReturns.m3 > 2) notes.push(`Outperforming ${label} over 3M by ${relReturns.m3} pp.`);
    else if (relReturns.m3 < -2) notes.push(`Underperforming ${label} over 3M by ${Math.abs(relReturns.m3)} pp.`);
    else notes.push(`Performing roughly in line with ${label} over 3M (${relReturns.m3} pp).`);
  }
  if (volDiff != null) notes.push(`${volDiff > 0 ? 'Higher' : 'Lower'} realized volatility than ${label} (${volDiff > 0 ? '+' : ''}${volDiff} pp annualized).`);
  if (ddDiff != null) {
    if (ddDiff < -5) notes.push(`Deeper drawdown than ${label} (${ddDiff} pp difference).`);
    else if (ddDiff > 5) notes.push(`Shallower drawdown than ${label} (+${ddDiff} pp), indicating relative resilience.`);
  }
  return { benchmark: benchmark.symbol, benchmarkName: benchmark.name || label, relativeReturns: relReturns, volatilityDiffPp: volDiff, drawdownDiffPp: ddDiff, notes };
}

function buildMarketNarrative(analysis, benchmark, macro, kind) {
  const m = analysis.metrics || {};
  const r = m.returns || {};
  const p = analysis.instrument || {};
  const isFx = kind === 'forex';
  const name = p.name || analysis.displaySymbol || analysis.symbol;
  const insights = [];
  const risks = [];
  const opportunities = [];
  const whatToWatch = [];
  insights.push(`${name} is in a ${humanMarketRegime(analysis.trend?.regime)} trend; 1M ${fmtPctText(r.m1)}, 3M ${fmtPctText(r.m3)}, annualized volatility ${m.annualizedVolPct != null ? round(m.annualizedVolPct, 1) + '%' : 'n/a'}.`);
  if (m.rsi14 != null) insights.push(`RSI(14) is ${round(m.rsi14, 1)}${m.rsi14 > 70 ? ' (stretched / overbought risk)' : m.rsi14 < 30 ? ' (washed out / oversold bounce risk)' : ''}.`);
  if (analysis.relative?.relativeReturns?.m3 != null && benchmark) insights.push(`Relative to ${benchmark.displaySymbol || benchmark.name || benchmark.symbol} over 3M: ${fmtPp(analysis.relative.relativeReturns.m3)} (1M ${fmtPp(analysis.relative.relativeReturns.m1)}).`);
  if (m.maxDrawdownPct != null) insights.push(`1Y max drawdown is ${round(m.maxDrawdownPct)}% (current ${m.currentDrawdownPct != null ? round(m.currentDrawdownPct) + '%' : 'n/a'}), framing downside risk.`);
  if (macro?.regime?.summary) insights.push(`Macro backdrop (context only): ${macro.regime.summary}`);
  for (const d of (p.riskDrivers || []).slice(0, 4)) risks.push(d);
  if ((m.annualizedVolPct ?? 0) > (isFx ? 12 : 35)) risks.push(`Elevated realized volatility (${round(m.annualizedVolPct, 1)}%) increases whipsaw risk.`);
  if ((m.currentDrawdownPct ?? 0) < -12) risks.push(`Currently ${round(m.currentDrawdownPct)}% below the recent peak; confirmation is needed before assuming mean reversion.`);
  if (isFx) risks.push('Central-bank surprises, intervention headlines, or data shocks can gap FX quickly.'); else risks.push('Inventories, geopolitics, weather, or supply disruptions can gap commodities quickly.');
  if ((analysis.trend?.regime || '').includes('uptrend') && (r.m1 ?? 0) < 0 && m.rsi14 != null && m.rsi14 < 45) opportunities.push(`Pullback within an uptrend (1M ${fmtPctText(r.m1)}, RSI ${round(m.rsi14,1)}): better risk/reward if support holds.`);
  if ((analysis.relative?.relativeReturns?.m3 ?? 0) > 2) opportunities.push('Positive relative strength versus benchmark suggests a supportive tailwind.');
  if (!opportunities.length) opportunities.push('No clear constructive setup from heuristics; wait for confirmation at support/resistance or a catalyst.');
  if (analysis.levels?.supports?.[0]) whatToWatch.push(`Support near ${analysis.levels.supports[0]}; break below weakens structure.`);
  if (analysis.levels?.resistances?.[0]) whatToWatch.push(`Resistance near ${analysis.levels.resistances[0]}; break above strengthens momentum case.`);
  if (isFx) { whatToWatch.push('Central-bank decisions, CPI/jobs data, and rate differentials for both legs.'); whatToWatch.push('Risk sentiment and USD funding conditions; watch safe-haven flows.'); }
  else { whatToWatch.push('USD, real yields, and global growth/PMI data.'); whatToWatch.push('Asset-specific drivers: inventories/OPEC/geopolitics (oil), China/mine supply (copper), real rates/central-bank buying (gold), solar/industry (silver).'); }
  if (macro?.regime?.riskScore != null) whatToWatch.push(`Macro risk score ${macro.regime.riskScore}/100 (${macro.regime.label || 'regime'}) is a backdrop input; use price structure and catalysts for timing.`);
  return { insights, risks, opportunities, whatToWatch };
}

function buildMarketDeepDive(analysis, benchmark, macro, kind) {
  const m = analysis.metrics || {};
  const r = m.returns || {};
  const p = analysis.instrument || {};
  const isFx = kind === 'forex';
  const name = p.name || analysis.displaySymbol || analysis.symbol;
  const supports = analysis.levels?.supports || [];
  const resistances = analysis.levels?.resistances || [];
  const items = [];
  items.push({ type: 'instrument', title: `${p.category || (isFx ? 'FX' : 'Commodity')} profile`, text: p.thesis || name });
  for (const implication of (p.rateContext?.implications || []).slice(0, 3)) items.push({ type: 'macro', title: 'Rates / macro transmission', text: implication });
  if (macro?.regime?.summary) {
    items.push({
      type: 'macro',
      title: 'Macro backdrop (not a trade signal)',
      text: `${macro.regime.summary}${macro.regime.drivers?.length ? ` Key drivers: ${macro.regime.drivers.slice(0, 3).join('; ')}.` : ''}`,
    });
  }
  if (benchmark && analysis.relative) {
    const label = benchmark.displaySymbol || benchmark.name || benchmark.symbol;
    const rel3 = analysis.relative.relativeReturns?.m3;
    items.push({ type: 'insight', title: `Benchmark context (${label})`, text: `${label} is ${fmtPriceText(benchmark.price)} in a ${humanMarketRegime(benchmark.trend?.regime)} trend. ${rel3 != null ? `${analysis.displaySymbol || analysis.symbol} is ${fmtPp(rel3)} vs ${label} over 3M.` : ''} ${(analysis.relative.notes || []).slice(0,2).join(' ')}` });
  }
  const news = analysis.news || [];
  if (news.length) items.push({ type: 'news', title: 'Recent headline flow (context only)', text: news.slice(0,3).map(n => `"${n.title}"${n.publisher ? ` (${n.publisher})` : ''}`).join(' ') });
  const price = analysis.price; const atr = m.atr14; const scenarios = [];
  if (price && atr) {
    scenarios.push({ name: 'Base (range / continuation)', range: `${fmtPriceText(price - atr * 2)} – ${fmtPriceText(price + atr * 2)}`, condition: isFx ? 'Rate differentials and risk sentiment stay stable; no major central-bank surprise.' : 'No major supply/demand shock; macro backdrop unchanged.' });
    scenarios.push({ name: 'Bull (momentum / tailwind)', range: `${fmtPriceText(price + atr * 2)} – ${fmtPriceText(price + atr * 5)}`, condition: isFx ? 'Supportive rate/macro surprise and breakout above resistance.' : 'Supply disruption or stronger demand plus breakout above resistance.' });
    scenarios.push({ name: 'Bear (reversal / shock)', range: `${fmtPriceText(price - atr * 5)} – ${fmtPriceText(price - atr * 2)}`, condition: isFx ? 'Adverse rate surprise / USD shock and loss of support.' : 'Demand slowdown, USD/rates headwind, or supply normalization with support break.' });
  }
  const invalidation = [];
  if (supports[0]) invalidation.push(`A decisive break below support near ${fmtPriceText(supports[0])} would weaken the setup.`);
  if (m.sma200) invalidation.push(`Sustained trading ${price > m.sma200 ? 'back below' : 'above'} the 200-day SMA (${fmtPriceText(m.sma200)}) would change the long-term trend read.`);
  if (isFx) invalidation.push('A central-bank surprise or sharp shift in rate expectations can invalidate technical structure quickly.');
  else invalidation.push('A major supply/demand or geopolitical shock can invalidate technical levels.');
  const keyQuestions = isFx
    ? ['Which central bank is more hawkish, and is that priced in?', 'Are rate differentials moving with the trend?', 'Is the move USD-driven or local-leg driven?', 'What upcoming CPI/jobs/central-bank events could reprice it?', 'Is positioning crowded (squeeze risk)?']
    : ['Is the move supply-driven, demand-driven, or financial (USD/rates)?', 'What do inventories/seasonality or supply constraints suggest?', 'Is USD/real-yield direction a headwind or tailwind?', 'How large is drawdown versus a normal cycle move?', 'What catalyst could change the balance next?'];
  const summary = `${name} is at ${fmtPriceText(price)} (${fmtPctText(analysis.change1dPct)} today) in a ${humanMarketRegime(analysis.trend?.regime)} trend. 1M ${fmtPctText(r.m1)}, 3M ${fmtPctText(r.m3)}, annualized volatility ${m.annualizedVolPct != null ? round(m.annualizedVolPct, 1) + '%' : 'n/a'}, max 1Y drawdown ${m.maxDrawdownPct != null ? round(m.maxDrawdownPct) + '%' : 'n/a'}${analysis.relative?.relativeReturns?.m3 != null ? `, and ${fmtPp(analysis.relative.relativeReturns.m3)} vs benchmark over 3M` : ''}. ${p.role || ''}`;
  return { summary, items, scenarios, scenarioLabel: 'Scenario map (heuristic, ATR-based)', keyLevels: { supports, resistances }, invalidation, keyQuestions };
}

function buildMarketPortfolioView(analyses, benchmark, kind) {
  if (!analyses.length) return null;
  const avg = arr => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : null;
  const scores = analyses.map(a => a.signal?.score).filter(n => n != null);
  const vols = analyses.map(a => a.metrics?.annualizedVolPct).filter(n => n != null);
  const m1s = analyses.map(a => a.metrics?.returns?.m1).filter(n => n != null);
  const m3s = analyses.map(a => a.metrics?.returns?.m3).filter(n => n != null);
  const dd = analyses.map(a => a.metrics?.currentDrawdownPct).filter(n => n != null);
  const up = analyses.filter(a => (a.trend?.regime || '').includes('uptrend')).length;
  const down = analyses.filter(a => (a.trend?.regime || '').includes('downtrend')).length;
  const catCounts = {};
  for (const a of analyses) { const cat = a.instrument?.category || (kind === 'forex' ? 'FX' : 'Commodity'); catCounts[cat] = (catCounts[cat] || 0) + 1; }
  const buckets = Object.entries(catCounts).sort((a,b)=>b[1]-a[1]).map(([sector,count])=>({sector,count,pct: round((count/analyses.length)*100)}));
  const warnings = [];
  if (analyses.length <= 2) warnings.push('Very small list (<=2 assets) — idiosyncratic risk dominates.');
  const avgVol = avg(vols);
  if (avgVol != null && avgVol > (kind === 'forex' ? 15 : 45)) warnings.push(`High average realized volatility (${round(avgVol)}%). Size positions accordingly.`);
  const benchmarkNote = benchmark ? `Benchmark context: ${benchmark.displaySymbol || benchmark.symbol} 1M ${round(benchmark.metrics?.returns?.m1)}%, 3M ${round(benchmark.metrics?.returns?.m3)}%, trend ${humanMarketRegime(benchmark.trend?.regime)}.` : 'Benchmark context unavailable.';
  return { count: analyses.length, averageSignalScore: round(avg(scores)), averageAnnualizedVolPct: round(avg(vols)), average1MReturnPct: round(avg(m1s)), average3MReturnPct: round(avg(m3s)), averageCurrentDrawdownPct: round(avg(dd)), trendBreadth: { uptrend: up, downtrend: down, mixed: analyses.length - up - down }, sectorExposure: buckets, concentrationWarnings: warnings, notes: ['Equal-weight summary of the symbols you entered (not your actual position sizes).', benchmarkNote, kind === 'forex' ? 'FX has no equity fundamentals; signals are price/risk/macro heuristics only.' : 'Commodities have no equity fundamentals; signals are price/risk/macro heuristics only.'] };
}

async function handleForex(req, res, urlObj) {
  let inputSymbols = [];
  if (req.method === 'GET') inputSymbols = urlObj.searchParams.get('symbols');
  else if (req.method === 'POST') {
    const body = await readBody(req);
    try { inputSymbols = (body ? JSON.parse(body) : {}).symbols; } catch { return sendJson(res, 400, { error: 'Invalid JSON body. Expected {"symbols":["EURUSD=X","USDJPY=X"]}.' }); }
  } else return sendJson(res, 405, { error: 'Method not allowed' });

  const symbols = parseForexSymbols(inputSymbols);
  if (symbols.length === 0) return sendJson(res, 400, { error: 'No valid FX symbols. Use G10 Yahoo FX tickers like EURUSD=X, USDJPY=X (or shorthand EURUSD).' });

  let benchmark = null; let macro = null;
  const [benchRes, macroRes] = await Promise.allSettled([
    (async () => {
      const [{ bars, meta }, news] = await Promise.all([fetchChart('DX-Y.NYB', '1y', '1d'), fetchNews('US dollar index DXY', 4)]);
      const a = analyzeSymbol({ symbol: 'DX-Y.NYB', bars, meta, summary: null, news });
      const p = buildForexProfile('DX-Y.NYB', meta);
      a.name = p.name; a.displaySymbol = p.displaySymbol; a.chartSymbol = p.chartSymbol; a.instrument = { ...p, rateContext: rateContextFor(p, macro) }; a.fundamentals = null; return a;
    })(),
    getMacroData(),
  ]);
  if (benchRes.status === 'fulfilled') benchmark = benchRes.value;
  if (macroRes.status === 'fulfilled') macro = macroRes.value;

  const results = [];
  for (const symbol of symbols) {
    try {
      const isBench = symbol === 'DX-Y.NYB';
      const profile = buildForexProfile(symbol);
      const [chart, news] = isBench && benchmark ? [{ bars: [], meta: null }, benchmark.news || []] : await Promise.all([fetchChart(symbol, '1y', '1d'), fetchNews(profile.newsQuery, 6)]);
      const analysis = isBench && benchmark ? benchmark : analyzeSymbol({ symbol, bars: chart.bars, meta: chart.meta, summary: null, macro, news });
      const p = buildForexProfile(symbol, chart.meta);
      analysis.name = p.name; analysis.displaySymbol = p.displaySymbol; analysis.chartSymbol = p.chartSymbol; analysis.instrument = { ...p, rateContext: rateContextFor(p, macro) }; analysis.fundamentals = null;
      analysis.relative = buildMarketRelativeContext(analysis, benchmark, 'DXY');
      analysis.narrative = buildMarketNarrative(analysis, benchmark, macro, 'forex');
      analysis.deepDive = buildMarketDeepDive(analysis, benchmark, macro, 'forex');
      results.push({ ok: true, ...analysis });
    } catch (e) { results.push({ ok: false, symbol, error: e.message || String(e) }); }
    if (symbols.length > 1) await sleep(120);
  }
  const portfolio = buildMarketPortfolioView(results.filter(r => r.ok), benchmark, 'forex');
  sendJson(res, 200, { asOf: new Date().toISOString(), symbols, benchmark: 'DX-Y.NYB', marketContext: benchmark ? { symbol: benchmark.symbol, name: benchmark.name, price: benchmark.price, change1dPct: benchmark.change1dPct, returns: benchmark.metrics.returns, trend: benchmark.trend.regime, annualizedVolPct: benchmark.metrics.annualizedVolPct, currentDrawdownPct: benchmark.metrics.currentDrawdownPct } : null, macroContext: macro ? { regime: macro.regime, rates: (macro.signals || []).filter(s => /yield|T-bill|Curve/i.test(s.name || '')), credit: (macro.signals || []).find(s => /Credit vs duration/i.test(s.name || '')) || null } : null, portfolio, results, disclaimer: 'FX analysis is informational and based on public price data and heuristics. It is not investment advice. Data may be delayed or incomplete.' });
}

async function handleCommodities(req, res, urlObj) {
  let inputSymbols = [];
  if (req.method === 'GET') inputSymbols = urlObj.searchParams.get('symbols');
  else if (req.method === 'POST') {
    const body = await readBody(req);
    try { inputSymbols = (body ? JSON.parse(body) : {}).symbols; } catch { return sendJson(res, 400, { error: 'Invalid JSON body. Expected {"symbols":["CL=F","GC=F","HG=F","SI=F"]}.' }); }
  } else return sendJson(res, 405, { error: 'Method not allowed' });

  const symbols = parseCommoditySymbols(inputSymbols);
  if (symbols.length === 0) return sendJson(res, 400, { error: 'No valid commodity symbols. Use tickers like CL=F, HG=F, GC=F, SI=F (or names like oil, copper, gold, silver).' });

  // benchmark: gold for metals context, else WTI
  const benchSymbol = symbols.includes('GC=F') ? 'GC=F' : 'CL=F';
  let benchmark = null; let macro = null;
  const [benchRes, macroRes] = await Promise.allSettled([
    (async () => {
      const p = buildCommodityProfile(benchSymbol);
      const [{ bars, meta }, news] = await Promise.all([fetchChart(benchSymbol, '1y', '1d'), fetchNews(p.newsQuery, 4)]);
      const a = analyzeSymbol({ symbol: benchSymbol, bars, meta, summary: null, news });
      a.name = p.name; a.displaySymbol = p.displaySymbol; a.chartSymbol = p.chartSymbol; a.instrument = { ...p, rateContext: rateContextFor(p, macro) }; a.fundamentals = null; return a;
    })(),
    getMacroData(),
  ]);
  if (benchRes.status === 'fulfilled') benchmark = benchRes.value;
  if (macroRes.status === 'fulfilled') macro = macroRes.value;

  const results = [];
  for (const symbol of symbols) {
    try {
      const isBench = symbol === benchSymbol && benchmark;
      const profile = buildCommodityProfile(symbol);
      const [chart, news] = isBench ? [{ bars: [], meta: null }, benchmark.news || []] : await Promise.all([fetchChart(symbol, '1y', '1d'), fetchNews(profile.newsQuery, 6)]);
      const analysis = isBench ? benchmark : analyzeSymbol({ symbol, bars: chart.bars, meta: chart.meta, summary: null, macro, news });
      const p = buildCommodityProfile(symbol, chart.meta);
      analysis.name = p.name; analysis.displaySymbol = p.displaySymbol; analysis.chartSymbol = p.chartSymbol; analysis.instrument = { ...p, rateContext: rateContextFor(p, macro) }; analysis.fundamentals = null;
      analysis.relative = buildMarketRelativeContext(analysis, benchmark, benchmark?.displaySymbol || benchSymbol);
      analysis.narrative = buildMarketNarrative(analysis, benchmark, macro, 'commodity');
      analysis.deepDive = buildMarketDeepDive(analysis, benchmark, macro, 'commodity');
      results.push({ ok: true, ...analysis });
    } catch (e) { results.push({ ok: false, symbol, error: e.message || String(e) }); }
    if (symbols.length > 1) await sleep(120);
  }
  const portfolio = buildMarketPortfolioView(results.filter(r => r.ok), benchmark, 'commodity');
  sendJson(res, 200, { asOf: new Date().toISOString(), symbols, benchmark: benchSymbol, marketContext: benchmark ? { symbol: benchmark.symbol, name: benchmark.name, price: benchmark.price, change1dPct: benchmark.change1dPct, returns: benchmark.metrics.returns, trend: benchmark.trend.regime, annualizedVolPct: benchmark.metrics.annualizedVolPct, currentDrawdownPct: benchmark.metrics.currentDrawdownPct } : null, macroContext: macro ? { regime: macro.regime, rates: (macro.signals || []).filter(s => /yield|T-bill|Curve/i.test(s.name || '')), credit: (macro.signals || []).find(s => /Credit vs duration/i.test(s.name || '')) || null } : null, portfolio, results, disclaimer: 'Commodity analysis is informational and based on public price data and heuristics. It is not investment advice. Data may be delayed or incomplete.' });
}

function buildRelativeContext(analysis, spy) {
  if (!spy) return null;
  const a = analysis.metrics?.returns || {};
  const b = spy.metrics?.returns || {};
  const rel = (k) => (a[k] != null && b[k] != null) ? round(a[k] - b[k]) : null;
  const relReturns = { w1: rel('w1'), m1: rel('m1'), m3: rel('m3'), m6: rel('m6'), y1: rel('y1') };
  const volDiff = (analysis.metrics?.annualizedVolPct != null && spy.metrics?.annualizedVolPct != null)
    ? round(analysis.metrics.annualizedVolPct - spy.metrics.annualizedVolPct)
    : null;
  const ddDiff = (analysis.metrics?.currentDrawdownPct != null && spy.metrics?.currentDrawdownPct != null)
    ? round(analysis.metrics.currentDrawdownPct - spy.metrics.currentDrawdownPct)
    : null;

  const notes = [];
  if (relReturns.m3 != null) {
    if (relReturns.m3 > 5) notes.push(`Outperforming SPY over 3M by ${relReturns.m3} pp.`);
    else if (relReturns.m3 < -5) notes.push(`Underperforming SPY over 3M by ${Math.abs(relReturns.m3)} pp.`);
    else notes.push(`Performing roughly in line with SPY over 3M (${relReturns.m3} pp).`);
  }
  if (volDiff != null) {
    notes.push(`${volDiff > 0 ? 'Higher' : 'Lower'} realized volatility than SPY (${volDiff > 0 ? '+' : ''}${volDiff} pp annualized).`);
  }
  if (ddDiff != null) {
    if (ddDiff < -5) notes.push(`Deeper drawdown than SPY (${ddDiff} pp difference), indicating weaker downside resilience.`);
    else if (ddDiff > 5) notes.push(`Shallower drawdown than SPY (+${ddDiff} pp), indicating relative resilience.`);
  }

  return { benchmark: 'SPY', relativeReturns: relReturns, volatilityDiffPp: volDiff, drawdownDiffPp: ddDiff, notes };
}

function round(n, d = 2) {
  if (n == null || Number.isNaN(n) || !Number.isFinite(n)) return null;
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
}

function buildDeepDive(analysis, spy, macro = null) {
  // This is the "beyond Yahoo/Google" layer: instrument role, macro/rate
  // transmission, tensions, and explicit what-matters-now.
  const m = analysis.metrics || {};
  const r = m.returns || {};
  const f = analysis.fundamentals;
  const rel = analysis.relative;
  const p = analysis.instrument || null;
  const asset = p?.assetClass || 'equity';
  const rateContext = p?.rateContext || null;
  const cashLike = isCashLike(p);
  const fixedIncome = isFixedIncome(p);
  const items = [];

  // 1) Instrument identity first — this prevents SGOV-style misclassification.
  if (p) {
    items.push({
      type: 'instrument',
      title: `${p.category || asset.replace(/_/g, ' ')} profile`,
      text: p.thesis || `This is a ${asset.replace(/_/g, ' ')} instrument whose role is ${p.role || 'unclassified'}. ${p.riskDrivers?.length ? 'Primary drivers: ' + p.riskDrivers.join('; ') + '.' : ''}`,
    });
  }

  // 2) Rate / macro transmission
  for (const implication of (rateContext?.implications || []).slice(0, 4)) {
    items.push({ type: 'macro', title: 'Rates / macro transmission', text: implication });
  }
  if (macro?.regime?.summary) {
    items.push({
      type: 'macro',
      title: 'Macro backdrop (not a trade signal)',
      text: `${macro.regime.summary}${macro.regime.drivers?.length ? ` Key drivers: ${macro.regime.drivers.slice(0, 3).join('; ')}.` : ''}`,
    });
  }

  // 3) Headlines as noisy context, never as a standalone signal
  const news = analysis.news || [];
  if (news.length) {
    const direct = news.filter(n => n.directlyRelated).length;
    const titles = news.slice(0, 3).map(n => `“${n.title}”${n.publisher ? ` (${n.publisher})` : ''}`).join(' ');
    items.push({
      type: 'news',
      title: 'Recent headline flow (context only)',
      text: `${direct}/${news.length} retrieved headlines explicitly reference ${analysis.symbol}; ETF-related search results can be broad. ${titles}`,
    });
  }

  // 4) Equity-specific tensions only when the instrument is equity-like.
  if (!cashLike && !fixedIncome) {
    if (f) {
      const growth = f.revenueGrowth != null ? f.revenueGrowth * 100 : null;
      const pm = f.profitMargins != null ? f.profitMargins * 100 : null;
      const pe = f.forwardPE ?? f.trailingPE;
      if (growth != null && r.m3 != null) {
        if (growth > 10 && r.m3 < -5) items.push({ type: 'tension', title: 'Fundamental/price tension', text: `Revenue growth looks solid (${round(growth)}%) but recent price momentum is weak (3M ${round(r.m3)}%). This can mean expectations were too high, macro pressure is dominating, or the market is pricing a slowdown ahead. The edge comes from identifying which one it is.` });
        if (growth < 0 && r.m3 > 10) items.push({ type: 'tension', title: 'Price/fundamental tension', text: `Price has been strong (3M ${round(r.m3)}%) despite weak/negative revenue growth (${round(growth)}%). That can work in a momentum market, but it raises fragility if the growth story doesn't improve.` });
      }
      if (pe != null && pe > 40 && (pm == null || pm < 15)) {
        items.push({ type: 'risk', title: 'Valuation requires execution', text: `Valuation is rich (P/E ${round(pe)}) relative to margins (${pm != null ? round(pm) + '%' : 'n/a'}). The market is pricing strong execution; any guidance miss can de-rate the multiple quickly.` });
      }
      if (f.freeCashflow != null && f.freeCashflow < 0 && (f.totalCash ?? 0) < Math.abs(f.freeCashflow) * 0.75) {
        items.push({ type: 'risk', title: 'Cash runway sensitivity', text: 'Free cash flow is negative and cash does not obviously cover a long runway. Watch dilution/refinancing risk and the timeline to positive FCF.' });
      }
      if (f.debtToEquity != null && f.debtToEquity > 150 && (rateContext?.tenYearYieldPct ?? 0) > 4) {
        items.push({ type: 'risk', title: 'Leverage + rate sensitivity', text: `Debt/equity is elevated (${round(f.debtToEquity)}). In a higher-rate regime, refinancing and interest burden can matter more than top-line growth.` });
      }
    }

    if (m.rsi14 != null && r.m1 != null) {
      if (r.m1 > 8 && m.rsi14 > 68) items.push({ type: 'setup', title: 'Extended after a run', text: `The instrument is up ${round(r.m1)}% over 1M with RSI ${round(m.rsi14, 1)}. Momentum is real, but fresh entries have worse asymmetry; better entries often come on pullbacks that hold structure.` });
      if (r.m1 < -8 && m.rsi14 < 38 && (analysis.trend?.regime || '').includes('uptrend')) items.push({ type: 'setup', title: 'Pullback in an uptrend', text: `Short-term weakness (1M ${round(r.m1)}%, RSI ${round(m.rsi14, 1)}) is occurring inside a broader uptrend. This is where risk/reward can improve — if support holds.` });
    }

    if (rel && rel.relativeReturns?.m3 != null && rel.relativeReturns?.m1 != null) {
      if (rel.relativeReturns.m3 > 5 && rel.relativeReturns.m1 < 0) items.push({ type: 'insight', title: 'Leader taking a breather', text: `It is outperforming SPY on 3M but lagging on 1M. That pattern often reflects profit-taking rather than thesis collapse — verify with volume and support.` });
      if (rel.relativeReturns.m3 < -5 && rel.relativeReturns.m1 > 3) items.push({ type: 'insight', title: 'Possible repair attempt', text: `It has underperformed over 3M but is showing near-term relative strength. Watch whether this becomes a higher-low base or just a countertrend bounce.` });
    }
  } else if (fixedIncome) {
    items.push({
      type: 'insight',
      title: 'Price move is not a fundamentals verdict',
      text: `The ${round(m.currentDrawdownPct, 2)}% current drawdown is consistent with yield/spread movement, not with a company thesis breaking. For ${p?.category || 'this bond fund'}, watch yields and credit spreads rather than moving averages.`,
    });
  }

  // 5) Scenarios matched to the instrument
  const price = analysis.price;
  const atr = m.atr14;
  const supports = analysis.levels?.supports || [];
  const resistances = analysis.levels?.resistances || [];
  const scenarios = [];
  let scenarioLabel = 'Scenario map (heuristic, ATR-based)';

  if (cashLike) {
    scenarioLabel = 'Scenario map (yield/role-based, not price-target based)';
    scenarios.push({ name: 'Base: liquidity reserve', range: 'Price near flat', condition: 'Short rates stay positive and you still need dry powder. Total return comes mainly from yield.' });
    scenarios.push({ name: 'Yield tailwind', range: 'Income rises over roll', condition: `Short T-bill yields rise further${rateContext?.shortRatePct != null ? ` (currently ~${rateContext.shortRatePct}%)` : ''}; fund yield resets higher as bills mature.` });
    scenarios.push({ name: 'Opportunity cost', range: 'Underperforms risk assets', condition: 'Rates fall and equities/credit rally strongly; the cost is forgone upside, not a broken balance sheet.' });
  } else if (fixedIncome) {
    scenarioLabel = 'Scenario map (yield/spread-based, not equity-target based)';
    const dur = p?.durationYears;
    const shock = dur != null ? `~${round(dur)}% price impact per 1pp yield move` : 'price impact scales with duration';
    scenarios.push({ name: 'Base: carry / income', range: 'Yield-driven returns', condition: `Yields and spreads stay near current levels (${shock}).` });
    scenarios.push({ name: 'Rates fall / risk-off', range: 'Price upside', condition: 'Growth scares or disinflation pull yields lower; longer duration benefits more.' });
    scenarios.push({ name: 'Rates rise / spread widening', range: 'Price downside', condition: 'Inflation surprise, supply pressure, or credit stress pushes yields/spreads wider.' });
  } else if (price && atr) {
    scenarios.push({ name: 'Base (range/continuation)', range: `${round(price - atr * 2)} – ${round(price + atr * 2)}`, condition: 'No major catalyst; market regime stays similar.' });
    scenarios.push({ name: 'Bull (momentum/positive catalyst)', range: `${round(price + atr * 2)} – ${round(price + atr * 5)}`, condition: 'Break above resistance with volume; positive earnings/guidance or macro tailwind.' });
    scenarios.push({ name: 'Bear (risk-off/negative catalyst)', range: `${round(price - atr * 5)} – ${round(price - atr * 2)}`, condition: 'Loss of support; earnings miss, guidance cut, or macro shock.' });
  }

  // 6) Invalidation / change-of-mind
  const invalidation = [];
  if (cashLike) {
    invalidation.push('The price chart breaking a moving average is not a thesis invalidation for a T-bill ETF.');
    invalidation.push('Your liquidity need changes (you need the cash), or a better risk-adjusted use for the capital appears.');
    invalidation.push('The fund changes structure/maturity policy or its short-rate exposure materially.');
  } else if (fixedIncome) {
    invalidation.push('A material change in fund duration or credit quality versus the assumed profile.');
    invalidation.push('A sustained yield/spread move that changes the role this fund plays in your portfolio.');
    invalidation.push('Inflation regime shift that makes duration a poor hedge.');
  } else {
    if (supports[0]) invalidation.push(`A decisive break below support near ${supports[0]} would weaken the setup.`);
    if (m.sma200) invalidation.push(`Sustained trading ${price > m.sma200 ? 'back below' : 'above'} the 200-day SMA (${m.sma200}) would change the long-term trend read.`);
    if (f?.revenueGrowth != null) invalidation.push('A material change in revenue growth / margin trajectory versus the current profile.');
    invalidation.push('A macro regime shift (rates/USD/volatility) that overrides company-specific drivers.');
  }

  const keyQuestions = buildInstrumentKeyQuestions(analysis, macro);

  return {
    summary: buildSynthesisSummary(analysis, spy, macro),
    items,
    scenarios,
    scenarioLabel,
    keyLevels: { supports, resistances },
    invalidation,
    keyQuestions,
  };
}

function tnxNote() { return true; }

function buildSynthesisSummary(analysis, spy, macro) {
  const m = analysis.metrics || {};
  const r = m.returns || {};
  const p = analysis.instrument;
  const rc = p?.rateContext;
  const parts = [];

  if (p?.assetClass === 'cash_equivalent') {
    const cat = p.category || 'cash-equivalent';
    const article = /^[aeiou]/i.test(cat) ? 'an' : 'a';
    parts.push(`${analysis.name} (${analysis.symbol}) is ${article} ${cat} ETF, not an equity thesis. Its job is capital preservation and liquidity; the chart should look almost flat.`);
    if (rc?.shortRatePct != null) parts.push(`The relevant rate is the ~${rc.shortRatePct}% 13-week T-bill proxy, not the S&P trend.`);
    if (m.currentDrawdownPct != null) parts.push(`The ${round(m.currentDrawdownPct, 2)}% current drawdown is within normal distribution/roll noise for a T-bill ETF and should not trigger a "reduce / thesis broken" call on its own.`);
    parts.push('The real risks are opportunity cost, yield resets as short rates fall, and whether this cash is intentional dry powder.');
  } else if (p?.assetClass === 'fixed_income') {
    parts.push(`${analysis.name} (${analysis.symbol}) is ${p.category || 'a fixed-income fund'} with ${p.rateSensitivity || 'rate-sensitive'} rate exposure${p.durationYears != null ? ` and ~${p.durationYears}y duration` : ''}.`);
    if (rc?.tenYearYieldPct != null) parts.push(`10Y yield is ~${rc.tenYearYieldPct}% (${rc.longDirection}); price is primarily a function of yields and, for credit funds, spreads.`);
    if (m.currentDrawdownPct != null) parts.push(`The ${round(m.currentDrawdownPct, 2)}% drawdown should be read through duration/credit, not equity trend logic.`);
  } else {
    parts.push(`${analysis.name} (${analysis.symbol}) is in a ${analysis.trend?.regime?.replace(/_/g, ' ')} regime with a heuristic signal score of ${analysis.signal?.score}/100 (${analysis.signal?.label?.replace(/_/g, ' ')}).`);
    if (r.m1 != null && r.m3 != null) parts.push(`Returns: 1M ${round(r.m1)}%, 3M ${round(r.m3)}%, 6M ${round(r.m6)}%.`);
    if (analysis.relative?.relativeReturns?.m3 != null) parts.push(`Versus SPY: ${analysis.relative.relativeReturns.m3 > 0 ? '+' : ''}${analysis.relative.relativeReturns.m3} pp over 3M.`);
    if (analysis.fundamentals?.forwardPE != null) parts.push(`Forward P/E ${round(analysis.fundamentals.forwardPE)}.`);
  }

  if (m.annualizedVolPct != null) parts.push(`Realized vol ${round(m.annualizedVolPct)}%, max drawdown ${round(m.maxDrawdownPct)}%.`);
  if (macro?.regime?.label) parts.push(`Macro backdrop: ${macro.regime.label} (risk score ${macro.regime.riskScore}/100).`);
  if (!analysis.fundamentals && p?.assetClass !== 'cash_equivalent' && p?.assetClass !== 'fixed_income') parts.push('Fundamental profile was unavailable from the live endpoint, so this read is primarily price/volume/risk based.');
  return parts.join(' ');
}

function buildKeyQuestions(analysis) {
  const f = analysis.fundamentals || {};
  const qs = [];
  const sector = (f.sector || '').toLowerCase();
  if (sector.includes('technology')) {
    qs.push('Is revenue growth being driven by durable demand or one-off cycles (AI/hardware refresh/pull-forward)?');
    qs.push('Are margins expanding because of operating leverage, or are they peaking?');
  } else if (sector.includes('financial')) {
    qs.push('How sensitive are earnings to rate cuts/rising credit losses?');
    qs.push('Is net interest margin stable or compressing?');
  } else if (sector.includes('energy')) {
    qs.push('Does free cash flow hold if commodity prices mean-revert?');
    qs.push('Is capital allocation favoring buybacks/balance sheet over risky growth?');
  } else if (sector.includes('consumer')) {
    qs.push('Is demand resilient or being propped up by promotions?');
    qs.push('Can pricing power offset input-cost/wage pressure?');
  } else if (sector.includes('health')) {
    qs.push('Are key products/pipeline exposed to regulatory or patent-cliff risk?');
    qs.push('Is growth organic or acquisition-driven?');
  } else {
    qs.push('What is the primary driver of the next 1-2 quarters: volume, price, or margin?');
    qs.push('Is the balance sheet strong enough to survive a macro slowdown?');
  }
  if (f.freeCashflow != null) qs.push(f.freeCashflow > 0 ? 'Is free cash flow being returned to shareholders or reinvested at attractive returns?' : 'What is the credible path to positive free cash flow and how is it funded?');
  if ((f.debtToEquity ?? 0) > 100) qs.push('How much debt matures in the next 24 months and at what refinancing rate?');
  qs.push('What would make the current market narrative wrong?');
  return [...new Set(qs)].slice(0, 6);
}

function buildInstrumentKeyQuestions(analysis, macro) {
  const p = analysis.instrument;
  const rc = p?.rateContext;
  if (p?.assetClass === 'cash_equivalent') {
    return [
      `Is the ~${rc?.shortRatePct ?? 'current'}% short-rate yield acceptable for the role this cash is playing?`,
      'Is this capital needed for liquidity/opportunity, or is it sitting idle by default?',
      'Would a money-market fund, different T-bill ETF, or direct Treasury bill be better after fees/taxes?',
      'If rates fall, what is the plan for reinvestment or deployment?',
      'What would have to happen in risk assets for you to deliberately reduce this cash position?',
    ];
  }
  if (p?.assetClass === 'fixed_income') {
    return [
      `Does the fund's ~${p.durationYears ?? 'current'}y duration match your view on rates?`,
      'Is the exposure Treasury duration, investment-grade credit, or high yield — and which driver dominates now?',
      `With 10Y near ${rc?.tenYearYieldPct ?? 'current levels'}, is the income cushion enough for the volatility?`,
      'What inflation or growth scenario would make this hedge work or fail?',
    ];
  }
  if (p?.assetClass === 'commodity') {
    return [
      'Is the move driven by real rates, USD, supply disruption, or demand?',
      'Is this a hedge or a tactical bet, and what is the exit condition?',
      'How does it behave if equities fall but the dollar rises?',
    ];
  }
  if (p?.assetClass === 'crypto') {
    return [
      'Is this behaving as a liquidity/speculative asset or a store-of-value narrative trade?',
      'What regulatory or market-structure headline would change the thesis?',
      'Is position size appropriate given the volatility?',
    ];
  }
  if (p?.assetClass === 'leveraged_inverse') {
    return [
      'Is this intended for a short horizon only?',
      'How much daily-reset decay has occurred versus the underlying move?',
      'What is the precise exit condition if the path is choppy?',
    ];
  }
  return [...buildKeyQuestions(analysis), `How does a ${macro?.regime?.label || 'changing'} macro regime affect this position?`].slice(0, 6);
}

function buildPortfolioView(analyses, spy) {
  if (!analyses.length) return null;
  const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const scores = analyses.map((a) => a.signal?.score).filter((n) => n != null);
  const vols = analyses.map((a) => a.metrics?.annualizedVolPct).filter((n) => n != null);
  const m3s = analyses.map((a) => a.metrics?.returns?.m3).filter((n) => n != null);
  const m1s = analyses.map((a) => a.metrics?.returns?.m1).filter((n) => n != null);
  const dd = analyses.map((a) => a.metrics?.currentDrawdownPct).filter((n) => n != null);
  const up = analyses.filter((a) => (a.trend?.regime || '').includes('uptrend')).length;
  const down = analyses.filter((a) => (a.trend?.regime || '').includes('downtrend')).length;

  const sectorCounts = {};
  for (const a of analyses) {
    const s = a.instrument ? classifyExposure(a) : (a.fundamentals?.sector || 'Unknown');
    sectorCounts[s] = (sectorCounts[s] || 0) + 1;
  }
  const sectors = Object.entries(sectorCounts).sort((a, b) => b[1] - a[1]).map(([sector, count]) => ({ sector, count, pct: round((count / analyses.length) * 100) }));

  const top = [...analyses].sort((a, b) => (b.signal?.score ?? 0) - (a.signal?.score ?? 0)).slice(0, 3).map(pickSummary);
  const weak = [...analyses].sort((a, b) => (a.signal?.score ?? 0) - (b.signal?.score ?? 0)).slice(0, 3).map(pickSummary);

  const concentrationWarnings = [];
  const maxSector = sectors[0];
  if (maxSector && maxSector.pct >= 50) concentrationWarnings.push(`High sector concentration: ${maxSector.sector} is ${maxSector.pct}% of the list.`);
  if (analyses.length <= 2) concentrationWarnings.push('Very small list (<=2 names) — idiosyncratic risk dominates.');
  const avgVol = avg(vols);
  if (avgVol != null && avgVol > 45) concentrationWarnings.push(`High average realized volatility (${round(avgVol)}%). Position sizing should be conservative.`);

  return {
    count: analyses.length,
    averageSignalScore: round(avg(scores)),
    averageAnnualizedVolPct: round(avg(vols)),
    average1MReturnPct: round(avg(m1s)),
    average3MReturnPct: round(avg(m3s)),
    averageCurrentDrawdownPct: round(avg(dd)),
    trendBreadth: { uptrend: up, downtrend: down, mixed: analyses.length - up - down },
    sectorExposure: sectors,
    strongestSignals: top,
    weakestSignals: weak,
    concentrationWarnings,
    notes: [
      'Portfolio view is an equal-weight summary of the provided symbols (not your actual position sizes).',
      spy ? `SPY context: 1M ${round(spy.metrics.returns.m1)}%, 3M ${round(spy.metrics.returns.m3)}%, trend ${spy.trend.regime}.` : 'SPY benchmark context unavailable.',
    ],
  };
}

function pickSummary(a) {
  return {
    symbol: a.symbol,
    name: a.name,
    score: a.signal?.score,
    label: a.signal?.label,
    price: a.price,
    m3: a.metrics?.returns?.m3,
    vol: a.metrics?.annualizedVolPct,
  };
}

async function handleMacro(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  try {
    const data = await getMacroData();
    sendJson(res, 200, data);
  } catch (e) {
    sendJson(res, 500, { error: e.message || String(e) });
  }
}

async function handleMacroRegime(req, res, urlObj) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  try {
    const force = urlObj.searchParams.get('force') === '1' || urlObj.searchParams.get('refresh') === '1';
    const state = await getMacroRegimeState({ force });
    sendJson(res, 200, state);
  } catch (e) {
    console.error('Macro regime error:', e);
    sendJson(res, 500, { error: e.message || String(e) });
  }
}

const DEFAULT_PORTFOLIO_CONFIG = {
  cashUsd: 0,
  holdings: [],
  options: [],
};

function getSupabaseConfig() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  return { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY };
}

function getBearerToken(req) {
  const header = String(req.headers?.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function supabaseFetch(pathname, { method = 'GET', token, body, query, prefer } = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('SUPABASE_NOT_CONFIGURED');
  const url = new URL(`${cfg.url}/rest/v1/${pathname.replace(/^\/+/, '')}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value != null) url.searchParams.set(key, String(value));
    }
  }
  const headers = {
    apikey: cfg.anonKey,
    Accept: 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (prefer) headers.Prefer = prefer;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }

  if (!response.ok) {
    const message = (data && typeof data === 'object' && (data.message || data.error_description || data.error))
      ? (data.message || data.error_description || data.error)
      : `Supabase request failed (${response.status})`;
    const err = new Error(message);
    err.status = response.status;
    err.details = data;
    throw err;
  }
  return data;
}

async function getSupabaseUser(req) {
  const token = getBearerToken(req);
  if (!token) return { token: null, user: null };

  const cfg = getSupabaseConfig();
  if (!cfg) {
    const err = new Error('Supabase is not configured on the server.');
    err.status = 503;
    throw err;
  }

  const response = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }

  if (!response.ok) {
    const err = new Error((data && (data.msg || data.error_description || data.message)) || 'Invalid or expired session.');
    err.status = response.status === 401 ? 401 : response.status;
    throw err;
  }

  return { token, user: data };
}

async function requireSupabaseUser(req, res) {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    sendJson(res, 503, { error: 'Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on the server.' });
    return null;
  }
  const token = getBearerToken(req);
  if (!token) {
    sendJson(res, 401, { error: 'Sign in required.' });
    return null;
  }
  try {
    const { user } = await getSupabaseUser(req);
    if (!user?.id) {
      sendJson(res, 401, { error: 'Sign in required.' });
      return null;
    }
    return { token, user };
  } catch (error) {
    const status = error.status === 401 ? 401 : 500;
    sendJson(res, status, { error: status === 401 ? 'Your session expired. Please sign in again.' : (error.message || 'Could not verify session.') });
    return null;
  }
}

function normalizeHoldingsConfig(value) {
  if (typeof value === 'string') return holdingsTextToConfig(value);
  if (!Array.isArray(value)) return DEFAULT_PORTFOLIO_CONFIG.holdings.map(h => ({ ...h }));
  const out = [];
  for (const item of value) {
    if (!item) continue;
    if (typeof item === 'string') {
      const parsed = parseHoldings(item)[0];
      if (parsed) out.push({ symbol: parsed.symbol, shares: parsed.shares, weight: parsed.weight ?? undefined });
      continue;
    }
    if (typeof item === 'object') {
      const symbol = String(item.symbol || item.ticker || '').trim().toUpperCase();
      if (!/^[A-Z0-9.^=\-]{1,15}$/.test(symbol)) continue;
      const sharesRaw = item.shares ?? item.qty ?? item.quantity ?? item.numShares ?? item.numberOfShares;
      const weightRaw = item.weight ?? item.allocation ?? item.percent ?? item.pct;
      const shares = sharesRaw != null && sharesRaw !== '' ? Number(String(sharesRaw).replace(/,/g, '')) : null;
      const weight = weightRaw != null && weightRaw !== '' ? Number(weightRaw) : null;
      const row = { symbol };
      if (Number.isFinite(shares) && shares > 0) row.shares = shares;
      else if (Number.isFinite(weight) && weight > 0) row.weight = weight;
      out.push(row);
    }
  }
  return mergeHoldingsConfig(out).slice(0, 100);
}

function mergeHoldingsConfig(rows) {
  const merged = new Map();
  for (const h of rows) {
    const prev = merged.get(h.symbol) || { symbol: h.symbol };
    if (h.shares != null) prev.shares = (Number(prev.shares) || 0) + Number(h.shares);
    if (h.weight != null && prev.shares == null) prev.weight = (Number(prev.weight) || 0) + Number(h.weight);
    merged.set(h.symbol, prev);
  }
  return [...merged.values()];
}

function holdingsTextToConfig(text) {
  return parseHoldings(text).map(h => {
    const row = { symbol: h.symbol };
    if (h.shares != null) row.shares = h.shares;
    else if (h.weight != null) row.weight = h.weight;
    return row;
  });
}

function normalizeOptionsConfig(value) {
  if (typeof value === 'string') return optionsTextToConfig(value);
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (!item) continue;
    if (typeof item === 'string') {
      const parsed = parseOptionHoldings(item)[0];
      if (parsed) out.push(optionConfigRow(parsed));
      continue;
    }
    if (typeof item === 'object') {
      const symbol = String(item.symbol || item.ticker || item.underlying || '').trim().toUpperCase();
      if (!/^[A-Z0-9.^=\-]{1,15}$/.test(symbol)) continue;
      const strike = Number(item.strike);
      if (!Number.isFinite(strike) || strike <= 0) continue;
      const right = String(item.right || item.type || 'call').toLowerCase().startsWith('p') ? 'put' : 'call';
      const expiry = normalizeExpiry(item.expiry || item.expiration || item.expiryDate) || null;
      const contractsRaw = Number(item.contracts ?? item.qty ?? item.quantity ?? 1);
      const direction = String(item.direction || '').toLowerCase().startsWith('s') || contractsRaw < 0 ? 'short' : 'long';
      const contracts = Number.isFinite(contractsRaw) && Math.abs(contractsRaw) > 0 ? Math.abs(contractsRaw) : 1;
      const row = { symbol, strike, right, contracts, direction };
      if (expiry) row.expiry = expiry;
      const premium = Number(item.premium ?? item.premiumPerShare);
      if (Number.isFinite(premium) && premium > 0) row.premium = premium;
      out.push(row);
    }
  }
  return mergeOptionsConfig(out).slice(0, 100);
}

function optionConfigRow(o) {
  const row = {
    symbol: o.symbol,
    strike: o.strike,
    right: o.right,
    contracts: o.contracts,
    direction: o.direction || 'long',
  };
  if (o.expiry) row.expiry = o.expiry;
  if (o.premium != null) row.premium = o.premium;
  return row;
}

function mergeOptionsConfig(rows) {
  const merged = new Map();
  for (const o of rows) {
    const key = [o.symbol, o.right, o.strike, o.expiry || 'none', o.direction || 'long', o.premium ?? ''].join('|');
    const prev = merged.get(key);
    if (prev) prev.contracts += o.contracts;
    else merged.set(key, { ...o });
  }
  return [...merged.values()];
}

function optionsTextToConfig(text) {
  return parseOptionHoldings(text).map(optionConfigRow);
}

function holdingsConfigToText(holdings) {
  return normalizeHoldingsConfig(holdings)
    .map(h => `${h.symbol} ${h.shares != null ? h.shares : (h.weight != null ? `${h.weight}%` : '')}`.trim())
    .join('\n');
}

function optionsConfigToText(options) {
  return normalizeOptionsConfig(options)
    .map(o => {
      const strike = Number.isInteger(o.strike) ? String(o.strike) : String(o.strike);
      const right = o.right === 'put' ? 'P' : 'C';
      const sign = o.direction === 'short' ? '-' : '';
      const parts = [o.symbol, `${strike}${right}`];
      if (o.expiry) parts.push(o.expiry);
      parts.push(`${sign}${o.contracts}`);
      if (o.premium != null) parts.push(`@${o.premium}`);
      return parts.join(' ');
    })
    .join('\n');
}

function normalizePortfolioConfig(value = {}) {
  const cashUsd = Number(value.cashUsd);
  const holdings = value.holdings == null ? DEFAULT_PORTFOLIO_CONFIG.holdings.map(h => ({ ...h })) : normalizeHoldingsConfig(value.holdings);
  const options = value.options == null ? [] : normalizeOptionsConfig(value.options);
  return {
    cashUsd: Number.isFinite(cashUsd) && cashUsd >= 0 ? cashUsd : 0,
    holdings,
    options,
  };
}

function portfolioRowToConfig(row) {
  const config = normalizePortfolioConfig(row?.holdings || DEFAULT_PORTFOLIO_CONFIG);
  return {
    ...config,
    updatedAt: row?.updated_at || null,
    name: row?.name || DEFAULT_PORTFOLIO_NAME,
  };
}

async function readPortfolioConfigForUser(auth) {
  const rows = await supabaseFetch(PORTFOLIO_TABLE, {
    token: auth.token,
    query: {
      select: 'id,name,holdings,updated_at',
      user_id: `eq.${auth.user.id}`,
      name: `eq.${DEFAULT_PORTFOLIO_NAME}`,
      limit: '1',
    },
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (row) return portfolioRowToConfig(row);

  // Create an empty default row on first access so future saves are a clean upsert.
  const created = await supabaseFetch(PORTFOLIO_TABLE, {
    method: 'POST',
    token: auth.token,
    prefer: 'return=representation',
    query: { select: 'id,name,holdings,updated_at' },
    body: {
      user_id: auth.user.id,
      name: DEFAULT_PORTFOLIO_NAME,
      holdings: DEFAULT_PORTFOLIO_CONFIG,
    },
  });
  const createdRow = Array.isArray(created) ? created[0] : created;
  return portfolioRowToConfig(createdRow);
}

async function savePortfolioConfigForUser(auth, config) {
  const rows = await supabaseFetch(PORTFOLIO_TABLE, {
    method: 'POST',
    token: auth.token,
    prefer: 'resolution=merge-duplicates,return=representation',
    query: {
      on_conflict: 'user_id,name',
      select: 'id,name,holdings,updated_at',
    },
    body: {
      user_id: auth.user.id,
      name: DEFAULT_PORTFOLIO_NAME,
      holdings: config,
    },
  });
  const row = Array.isArray(rows) ? rows[0] : rows;
  return portfolioRowToConfig(row);
}

async function handleAuthConfig(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  const cfg = getSupabaseConfig();
  return sendJson(res, 200, {
    configured: !!cfg,
    supabaseUrl: cfg?.url || null,
    supabaseAnonKey: cfg?.anonKey || null,
  });
}

async function handleAuthSession(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  const cfg = getSupabaseConfig();
  if (!cfg) return sendJson(res, 200, { configured: false, user: null });
  try {
    const { token, user } = await getSupabaseUser(req);
    if (!token || !user) return sendJson(res, 200, { configured: true, user: null });
    return sendJson(res, 200, {
      configured: true,
      user: {
        id: user.id,
        email: user.email || null,
        name: user.user_metadata?.full_name || user.user_metadata?.name || user.email || 'Signed in',
        avatarUrl: user.user_metadata?.avatar_url || user.user_metadata?.picture || null,
      },
    });
  } catch (error) {
    const status = error.status === 401 ? 200 : 500;
    return sendJson(res, status, status === 200
      ? { configured: true, user: null }
      : { error: error.message || 'Could not verify session.' });
  }
}

async function handlePortfolioConfig(req, res) {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    return sendJson(res, 405, { error: 'Method not allowed. Use GET or PUT.' });
  }

  const auth = await requireSupabaseUser(req, res);
  if (!auth) return;

  if (req.method === 'GET') {
    try {
      const config = await readPortfolioConfigForUser(auth);
      return sendJson(res, 200, config);
    } catch (error) {
      const status = error.status === 400 ? 400 : 500;
      return sendJson(res, status, { error: error.message || 'Could not load portfolio.' });
    }
  }

  try {
    const parsed = JSON.parse(await readBody(req));
    const config = normalizePortfolioConfig(parsed);
    const saved = await savePortfolioConfigForUser(auth, config);
    return sendJson(res, 200, { ok: true, config: saved });
  } catch (error) {
    const status = error instanceof SyntaxError ? 400 : 500;
    return sendJson(res, status, {
      error: status === 400 ? 'Invalid portfolio configuration.' : (error.message || 'Could not save portfolio.'),
    });
  }
}

async function handlePortfolio(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
  let holdingsInput;
  let optionsInput;
  let cashUsd = 0;
  let legacyCashPct = 0;
  try {
    const body = await readBody(req);
    const parsed = body ? JSON.parse(body) : {};
    holdingsInput = parsed.holdings;
    optionsInput = parsed.options;
    cashUsd = Number(parsed.cashUsd ?? parsed.cashAmountUsd ?? 0);
    if (!Number.isFinite(cashUsd) || cashUsd < 0) cashUsd = 0;
    legacyCashPct = Number(parsed.cashPct);
    if (!Number.isFinite(legacyCashPct) || legacyCashPct < 0) legacyCashPct = 0;
    if (legacyCashPct > 95) legacyCashPct = 95;
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body. Expected {"holdings":[{"symbol":"AAPL","shares":100}],"options":[{"symbol":"AAPL","strike":200,"right":"call","expiry":"2027-01-15","contracts":2}],"cashUsd":0}.' });
  }

  const holdings = parseHoldings(holdingsInput);
  const optionInputs = parseOptionHoldings(optionsInput);
  if (holdings.length === 0 && optionInputs.length === 0) {
    return sendJson(res, 400, { error: 'No valid holdings provided. Add shares like "AAPL 100" or option lines like "AAPL 200C 2026-12-18 2".' });
  }

  // Fetch SPY and macro context once; macro includes rates/credit/vol inputs.
  let spy = null;
  let macro = null;
  const [spyRes, macroRes] = await Promise.allSettled([
    (async () => {
      const { meta, bars } = await fetchChart('SPY', '1y', '1d');
      return analyzeSymbol({ symbol: 'SPY', bars, meta, summary: null });
    })(),
    getMacroData(),
  ]);
  if (spyRes.status === 'fulfilled') spy = spyRes.value;
  if (macroRes.status === 'fulfilled') macro = macroRes.value;

  // Fetch each underlying once. Share holdings and option holdings can point to
  // the same symbol, so the analysis is cached and reused.
  const analysisBySymbol = new Map();
  const fetchErrors = [];
  const allSymbols = [...new Set([
    ...holdings.map(h => h.symbol),
    ...optionInputs.map(o => o.symbol).filter(Boolean),
  ])];
  for (const symbol of allSymbols) {
    try {
      const [chart, summary, news] = await Promise.all([
        fetchChart(symbol, '1y', '1d'),
        fetchQuoteSummary(symbol),
        fetchNews(symbol, 6),
      ]);
      const analysis = analyzeSymbol({ symbol, bars: chart.bars, meta: chart.meta, summary, macro, news });
      analysis.relative = buildRelativeContext(analysis, spy);
      analysis.deepDive = buildDeepDive(analysis, spy, macro);
      analysisBySymbol.set(symbol, { ok: true, ...analysis });
    } catch (e) {
      analysisBySymbol.set(symbol, { ok: false, symbol, error: e.message || String(e) });
      fetchErrors.push({ symbol, error: e.message || String(e) });
    }
    if (allSymbols.length > 1) await sleep(120);
  }

  const ok = holdings
    .map(h => {
      const a = analysisBySymbol.get(h.symbol);
      return a?.ok ? { kind: 'share', ...a, inputWeight: h.weight, inputShares: h.shares } : null;
    })
    .filter(Boolean);

  // Fetch live option quotes from Yahoo (best-effort). Cache by symbol+expiry.
  const optionQuoteCache = new Map();
  async function getOptionQuote(o) {
    const sym = String(o?.symbol || '').trim().toUpperCase();
    if (!sym) return { quote: null, quoteError: 'Missing option symbol.' };
    const expiry = normalizeExpiry(o?.expiry);
    const key = `${sym}|${expiry || 'nearest'}`;
    if (!optionQuoteCache.has(key)) {
      optionQuoteCache.set(key, (async () => {
        try {
          const chain = await fetchOptionChain(sym, expiry);
          return { ok: true, chain };
        } catch (e) {
          return { ok: false, error: e?.message || String(e) };
        }
      })());
    }
    const res = await optionQuoteCache.get(key);
    if (!res.ok) return { quote: null, quoteError: res.error, chain: null };
    const quote = selectOptionQuote(res.chain, { right: o.right, strike: o.strike, expiry });
    return {
      quote,
      quoteError: null,
      chain: res.chain,
      requestedExpiry: expiry,
      requestedExpiryMatched: res.chain.requestedExpiryMatched !== false,
      availableExpiries: res.chain.expirationDates || [],
    };
  }

  const optionRows = [];
  for (const o of optionInputs) {
    const a = analysisBySymbol.get(o.symbol);
    const quoteResult = await getOptionQuote(o);
    const view = buildOptionView(a?.ok ? a : null, o, new Date(), quoteResult.quote);
    const label = optionLabel({ ...o, right: o.right, direction: o.direction, contracts: o.contracts });

    // Add transparent quote-matching notes
    const caveats = Array.isArray(view.caveats) ? [...view.caveats] : [];
    if (quoteResult.quoteError) {
      caveats.push(`Yahoo option quote unavailable (${quoteResult.quoteError}). Fell back to model estimate when needed.`);
    } else if (quoteResult.requestedExpiry && quoteResult.requestedExpiryMatched === false) {
      caveats.push(`Requested expiry ${quoteResult.requestedExpiry} was not available on Yahoo for ${o.symbol}; no market quote matched.`);
    } else if (!quoteResult.quote && (quoteResult.chain?.all?.length || 0) > 0) {
      caveats.push(`No matching Yahoo quote found for ${o.symbol} ${o.strike}${String(o.right || '').toUpperCase().startsWith('P') ? 'P' : 'C'} ${normalizeExpiry(o.expiry) || ''}.`.trim());
    }
    if (quoteResult.quote?.quoteAgeNote) caveats.push(quoteResult.quote.quoteAgeNote);

    optionRows.push({
      kind: 'option',
      ...view,
      caveats,
      quoteLookup: {
        source: 'Yahoo Finance option chain (unofficial)',
        requestedExpiry: quoteResult.requestedExpiry || null,
        matched: !!quoteResult.quote,
        expiryAvailable: quoteResult.requestedExpiryMatched !== false,
        availableExpiriesSample: (quoteResult.availableExpiries || []).slice(0, 8),
        error: quoteResult.quoteError || null,
      },
      label,
      input: o.input || null,
      instrument: a?.ok ? a.instrument : null,
      fundamentals: a?.ok ? a.fundamentals : null,
      underlying: a?.ok ? {
        symbol: a.symbol,
        name: a.name,
        price: a.price,
        score: a.signal?.score ?? null,
        regime: a.trend?.regime || null,
      } : null,
      error: a?.ok ? view.error || null : a?.error || 'Underlying analysis failed.',
    });

    if (optionInputs.length > 1) await sleep(60);
  }

  const enriched = computePortfolioWeights(ok, optionRows, legacyCashPct, cashUsd);
  const enrichedOptions = enriched.options;
  const cashPct = enriched.cashPct;
  const portfolio = buildHoldingsPortfolioView(enriched.holdings, enrichedOptions, spy, macro, cashPct, cashUsd, enriched.marketValue);
  const recommendations = buildPortfolioRecommendations(enriched.holdings, enrichedOptions, portfolio, macro, spy, cashPct);

  sendJson(res, 200, {
    asOf: new Date().toISOString(),
    marketContext: spy ? {
      symbol: 'SPY', name: spy.name, price: spy.price, change1dPct: spy.change1dPct,
      returns: spy.metrics.returns, trend: spy.trend.regime,
      annualizedVolPct: spy.metrics.annualizedVolPct, currentDrawdownPct: spy.metrics.currentDrawdownPct,
    } : null,
    macroContext: macro ? {
      regime: macro.regime,
      rates: (macro.signals || []).filter(s => /yield|T-bill|Curve/i.test(s.name || '')),
      credit: (macro.signals || []).find(s => /Credit vs duration/i.test(s.name || '')) || null,
      topRisks: (macro.risks || []).slice(0, 2),
      topOpportunities: (macro.opportunities || []).slice(0, 2),
    } : null,
    cash: {
      amountUsd: round(cashUsd, 2),
      derivedPct: cashPct,
      marketValue: enriched.marketValue,
      totalValue: enriched.totalValue,
    },
    portfolio,
    recommendations,
    holdings: enriched.holdings,
    options: enrichedOptions,
    errors: [
      ...fetchErrors,
      ...optionRows.filter(o => o.error).map(o => ({ symbol: o.symbol, option: o.label, error: o.error })),
    ],
    disclaimer: 'This app provides informational analysis based on public market data and heuristics. It is not investment advice, not a recommendation, and not a substitute for your own research. "Recommendations" are rule-based suggestions to help you frame decisions; option premiums prefer Yahoo Finance option-chain quotes (mid/last, unofficial) when a matching contract is found, and fall back to a Black-Scholes estimate (realized-vol proxy) when no quote is available.',
  });
}

function computePortfolioWeights(holdings, options = [], legacyCashPct = 0, cashUsd = 0) {
  const withShareValues = holdings.map(h => ({
    ...h,
    basisValue: h.inputShares != null && h.price != null ? h.inputShares * h.price : null,
  }));
  const withOptionValues = options.map(o => ({
    ...o,
    basisValue: Number.isFinite(o.absoluteValue) && o.absoluteValue > 0 ? o.absoluteValue : null,
  }));

  const shareValueTotal = withShareValues.reduce((s, h) => s + (h.basisValue || 0), 0);
  const optionValueTotal = withOptionValues.reduce((s, o) => s + (o.basisValue || 0), 0);
  const grossTotal = shareValueTotal + optionValueTotal;
  const usd = Number.isFinite(cashUsd) && cashUsd > 0 ? cashUsd : 0;
  const derivedCashPct = usd > 0
    ? (usd / (grossTotal + usd)) * 100
    : Math.max(0, Math.min(95, Number(legacyCashPct) || 0));
  const cash = Math.max(0, Math.min(99.9, derivedCashPct));
  const investable = 100 - cash;
  const anyLegacyWeights = holdings.some(h => h.inputWeight != null);

  let shareRows;
  let optionRows;

  if (grossTotal > 0) {
    shareRows = withShareValues.map(h => ({
      ...h,
      weightPct: h.basisValue != null ? (h.basisValue / grossTotal) * investable : 0,
      signedWeightPct: h.basisValue != null ? (h.basisValue / grossTotal) * investable : 0,
      weightSource: 'shares_x_price',
    }));
    optionRows = withOptionValues.map(o => ({
      ...o,
      weightPct: o.basisValue != null ? (o.basisValue / grossTotal) * investable : 0,
      signedWeightPct: o.basisValue != null && Number.isFinite(o.estimatedValue)
        ? (o.estimatedValue / grossTotal) * investable
        : 0,
      weightSource: o.premiumSource === 'user-provided premium' ? 'option_premium' : 'option_model_value',
    }));
  } else if (anyLegacyWeights) {
    const totalW = holdings.reduce((s, h) => s + (h.inputWeight || 0), 0) + optionValueTotal;
    shareRows = withShareValues.map(h => ({
      ...h,
      weightPct: totalW > 0 ? ((h.inputWeight || 0) / totalW) * investable : 0,
      signedWeightPct: totalW > 0 ? ((h.inputWeight || 0) / totalW) * investable : 0,
      weightSource: 'input_weight',
    }));
    optionRows = withOptionValues.map(o => ({
      ...o,
      weightPct: totalW > 0 ? ((o.basisValue || 0) / totalW) * investable : 0,
      signedWeightPct: totalW > 0 && Number.isFinite(o.estimatedValue) ? (o.estimatedValue / totalW) * investable : 0,
      weightSource: 'option_model_value',
    }));
  } else {
    const count = Math.max(1, holdings.length + options.length);
    shareRows = withShareValues.map(h => ({
      ...h,
      weightPct: investable / count,
      signedWeightPct: investable / count,
      weightSource: 'equal_weight',
    }));
    optionRows = withOptionValues.map(o => ({
      ...o,
      weightPct: investable / count,
      signedWeightPct: investable / count,
      weightSource: 'equal_weight',
    }));
  }

  const total = shareRows.reduce((s, h) => s + h.weightPct, 0)
    + optionRows.reduce((s, o) => s + o.weightPct, 0)
    + cash;

  const finalize = (row) => ({
    ...row,
    weightPct: round(row.weightPct, 2),
    signedWeightPct: round(row.signedWeightPct, 2),
    portfolioShare: total > 0 ? round((row.weightPct / total) * 100, 2) : 0,
    valueEstimate: row.basisValue != null ? round(row.basisValue) : null,
  });

  return {
    holdings: shareRows.map(finalize),
    options: optionRows.map(finalize),
    cashPct: round(cash, 2),
    cashUsd: round(usd, 2),
    marketValue: round(grossTotal, 2),
    totalValue: round(grossTotal + usd, 2),
  };
}

function buildHoldingsPortfolioView(holdings, options = [], spy, macro, cashPct, cashUsd = 0, marketValue = 0) {
  const shareRows = holdings.filter(h => h.kind !== 'option');
  const optionRows = options.filter(o => o.kind === 'option');
  const allRows = [
    ...shareRows.map(h => ({ ...h, positionLabel: h.symbol })),
    ...optionRows.map(o => ({ ...o, positionLabel: o.label || optionLabel(o) })),
  ];
  if (!allRows.length) return null;

  const wSum = (fn, rows = shareRows) => {
    let denom = 0, num = 0;
    for (const h of rows) { const v = fn(h); if (v != null && Number.isFinite(v)) { num += v * h.weightPct; denom += h.weightPct; } }
    return denom > 0 ? num / denom : null;
  };

  const cashLikes = shareRows.filter(h => isCashLike(h.instrument));
  const risky = shareRows.filter(h => !isCashLike(h.instrument));
  const cashEquivalentPct = cashLikes.reduce((s, h) => s + h.weightPct, 0);
  const totalCashLikePct = cashPct + cashEquivalentPct;

  const CASH_BUCKET = 'Cash & Treasuries';
  const sectorMap = {};
  const sectorSymbols = {};
  for (const h of allRows) {
    const s = h.kind === 'option' ? 'Options' : classifyExposure(h);
    sectorMap[s] = (sectorMap[s] || 0) + h.weightPct;
    const label = h.positionLabel || h.symbol || h.label;
    if (label) (sectorSymbols[s] ||= []).push(label);
  }
  // Merge uninvested cash with short-Treasury / cash-equivalent holdings into one bucket.
  const cashLikeSector = sectorMap['Cash / short Treasuries'] || 0;
  const cashSymbols = [...(sectorSymbols['Cash / short Treasuries'] || [])];
  delete sectorMap['Cash / short Treasuries'];
  delete sectorSymbols['Cash / short Treasuries'];
  const cashBucketWeight = cashLikeSector + cashPct;
  if (cashBucketWeight > 0) {
    sectorMap[CASH_BUCKET] = (sectorMap[CASH_BUCKET] || 0) + cashBucketWeight;
    if (cashPct > 0) cashSymbols.push('Cash input');
    sectorSymbols[CASH_BUCKET] = [...(sectorSymbols[CASH_BUCKET] || []), ...cashSymbols];
  }
  const sectorExposure = Object.entries(sectorMap)
    .sort((a,b)=>b[1]-a[1])
    .map(([sector, weight]) => ({ sector, weightPct: round(weight, 2), symbols: sectorSymbols[sector] || [] }));

  const riskySectors = sectorExposure.filter(s => s.sector !== CASH_BUCKET && s.sector !== 'Cash / short Treasuries');
  const maxSector = riskySectors[0];
  const maxPosition = [...allRows].sort((a,b)=>b.weightPct-a.weightPct)[0];
  const top3Weight = [...allRows].sort((a,b)=>b.weightPct-a.weightPct).slice(0,3).reduce((s,h)=>s+h.weightPct,0);

  const concentrationWarnings = [];
  if (maxPosition && maxPosition.weightPct > 30) concentrationWarnings.push(`${maxPosition.positionLabel} is ${round(maxPosition.weightPct,1)}% of the portfolio — ${maxPosition.kind === 'option' ? 'option exposure is' : 'single-name risk is'} high.`);
  if (maxSector && maxSector.weightPct > 45) concentrationWarnings.push(`${maxSector.sector} is ${round(maxSector.weightPct,1)}% of exposure — sector concentration is elevated.`);
  if (top3Weight > 75) concentrationWarnings.push(`Top 3 positions make up ${round(top3Weight,1)}% of the portfolio — limited diversification.`);
  if (risky.length > 0 && risky.length < 4 && optionRows.length === 0) concentrationWarnings.push('Fewer than 4 non-cash holdings — idiosyncratic risk is high.');
  const riskyVol = wSum(h => h.metrics?.annualizedVolPct, risky);
  const avgVol = wSum(h => h.metrics?.annualizedVolPct);
  if (riskyVol != null && riskyVol > 40) concentrationWarnings.push(`Weighted volatility of risk assets is ${round(riskyVol,1)}% — expect large swings.`);
  if (totalCashLikePct > 45 && (macro?.regime?.riskScore ?? 50) >= 60) concentrationWarnings.push(`Cash & Treasuries are ${round(totalCashLikePct,1)}% in a risk-on regime — check whether this is intentional dry powder or an opportunity cost.`);
  if (totalCashLikePct < 5 && (macro?.regime?.riskScore ?? 50) <= 40) concentrationWarnings.push('Very little Cash & Treasuries buffer in a risk-off regime.');

  const shortOptions = optionRows.filter(o => o.direction === 'short');
  const expiredOptions = optionRows.filter(o => o.expired);
  const nearExpiryOptions = optionRows.filter(o => !o.expired && o.daysToExpiry != null && o.daysToExpiry <= 14);
  const optionGrossValue = optionRows.reduce((s, o) => s + (o.absoluteValue || 0), 0);
  const optionNetValue = optionRows.reduce((s, o) => s + (o.estimatedValue || 0), 0);
  const optionDeltaShares = optionRows.reduce((s, o) => s + (o.deltaShares || 0), 0);
  const optionNotional = optionRows.reduce((s, o) => s + (o.notionalExposure || 0), 0);
  const optionWarnings = [];
  if (expiredOptions.length) optionWarnings.push(`${expiredOptions.length} option line${expiredOptions.length === 1 ? '' : 's'} have an expiry date that has already passed — verify the position or correct the date.`);
  if (shortOptions.length) optionWarnings.push(`${shortOptions.length} short option position${shortOptions.length === 1 ? '' : 's'} can have losses larger than the premium received.`);
  if (nearExpiryOptions.length) optionWarnings.push(`${nearExpiryOptions.length} option position${nearExpiryOptions.length === 1 ? '' : 's'} expire within 14 days — gamma/theta and assignment risk can dominate.`);
  if (optionNotional > optionGrossValue * 3 && optionGrossValue > 0) optionWarnings.push(`Option notional (${fmtPlainNumber(optionNotional)}) is more than 3× the estimated option market value — leverage is meaningful.`);

  const weightedScore = wSum(h => h.signal?.score);
  const weightedM1 = wSum(h => h.metrics?.returns?.m1);
  const weightedM3 = wSum(h => h.metrics?.returns?.m3);
  const weightedDD = wSum(h => h.metrics?.currentDrawdownPct);
  const up = risky.filter(h => (h.trend?.regime || '').includes('uptrend')).length;
  const down = risky.filter(h => (h.trend?.regime || '').includes('downtrend')).length;

  const riskLevel = (riskyVol != null && riskyVol > 45) || (maxPosition && maxPosition.weightPct > 35) || shortOptions.length > 0 || expiredOptions.length > 0 ? 'high'
    : (riskyVol != null && riskyVol > 30) || (maxPosition && maxPosition.weightPct > 20) || nearExpiryOptions.length > 0 ? 'moderate' : 'lower';

  const investedPct = allRows.reduce((s,h)=>s+h.weightPct,0);
  const weightNote = shareRows[0]?.weightSource === 'shares_x_price'
    ? 'based on shares × current price'
    : shareRows[0]?.weightSource === 'input_weight'
      ? 'based on legacy weights you provided (normalized)'
      : 'equal-weighted (no share counts provided)';

  return {
    holdingsCount: allRows.length,
    shareCount: shareRows.length,
    optionsCount: optionRows.length,
    cashPct: round(cashPct, 2),
    cashEquivalentPct: round(cashEquivalentPct, 2),
    totalCashLikePct: round(totalCashLikePct, 2),
    riskyAssetPct: round(investedPct - cashEquivalentPct, 2),
    investedPct: round(investedPct, 2),
    weightedSignalScore: round(weightedScore),
    weighted1MReturnPct: round(weightedM1),
    weighted3MReturnPct: round(weightedM3),
    weightedAnnualizedVolPct: round(avgVol),
    weightedRiskAssetVolPct: round(riskyVol),
    weightedCurrentDrawdownPct: round(weightedDD),
    optionGrossValue: round(optionGrossValue),
    optionNetValue: round(optionNetValue),
    optionDeltaShares: round(optionDeltaShares, 1),
    optionNotional: round(optionNotional),
    shortOptionCount: shortOptions.length,
    riskLevel,
    trendBreadth: { uptrend: up, downtrend: down, mixed: risky.length - up - down },
    sectorExposure,
    concentrationWarnings,
    optionWarnings,
    largestPosition: maxPosition ? { symbol: maxPosition.positionLabel, label: maxPosition.positionLabel, weightPct: maxPosition.weightPct, kind: maxPosition.kind || 'share' } : null,
    largestCashLike: cashLikes.length ? { symbol: [...cashLikes].sort((a,b)=>b.weightPct-a.weightPct)[0].symbol, weightPct: round(cashEquivalentPct, 2) } : null,
    top3WeightPct: round(top3Weight, 2),
    macroRegime: macro?.regime?.label || null,
    macroRiskScore: macro?.regime?.riskScore ?? null,
    notes: [
      `Share weights are ${weightNote}.`,
      optionRows.length
        ? `Option weights use ${optionRows.some(o => o.premiumSource === 'user-provided premium') ? 'your supplied premiums where available, otherwise estimated ' : 'estimated '}market value; short options are shown as gross exposure with a negative signed weight.`
        : null,
      'Cash-like ETFs (e.g., SGOV/BIL) are reported separately from risk assets and are not scored with equity trend logic.',
      spy ? `SPY context: 1M ${round(spy.metrics.returns.m1)}%, 3M ${round(spy.metrics.returns.m3)}%, trend ${spy.trend.regime}.` : 'SPY benchmark unavailable.',
      macro ? `Macro regime: ${macro.regime?.label} (risk score ${macro.regime?.riskScore}/100).` : 'Macro context unavailable.',
    ].filter(Boolean),
  };
}

function fmtPlainNumber(n) {
  if (n == null || !Number.isFinite(n)) return 'n/a';
  return Math.round(n).toLocaleString('en-US');
}

function buildPortfolioRecommendations(holdings, options = [], portfolio, macro, spy, cashPct) {
  const recs = [];
  const macroRisk = macro?.regime?.riskScore ?? 50;
  const macroLabel = macro?.regime?.label || 'mixed';
  const riskOn = macroRisk >= 58;
  const totalCashLike = portfolio?.totalCashLikePct ?? (cashPct || 0);

  // Portfolio-level recommendations
  if (portfolio) {
    const warnings = portfolio.concentrationWarnings || [];
    const hardWarnings = warnings.filter(w => /single-name|sector concentration|volatility|top 3|idiosyncratic/i.test(w));
    if (hardWarnings.length) {
      recs.push({
        scope: 'portfolio', action: 'Rebalance / diversify', priority: 'high',
        title: 'Reduce concentration / volatility risk',
        reason: hardWarnings[0],
        detail: 'Consider capping single-name exposure (often 5-15% depending on conviction/risk tolerance) and diversifying across sectors/factors. This applies to risk assets, not cash equivalents.',
      });
    } else if (warnings.length) {
      recs.push({
        scope: 'portfolio', action: 'Review allocation', priority: 'medium',
        title: 'Review cash / risk allocation',
        reason: warnings[0],
        detail: 'This is an allocation choice rather than a broken-security signal. Decide how much liquidity you intentionally want before changing it.',
      });
    }

    if ((portfolio.weightedRiskAssetVolPct ?? 0) > 45) {
      recs.push({
        scope: 'portfolio', action: 'Reduce risk', priority: 'high',
        title: 'Risk-asset volatility is elevated',
        reason: `Weighted volatility of non-cash holdings is ~${round(portfolio.weightedRiskAssetVolPct,1)}%.`,
        detail: 'Consider reducing position sizes in the most volatile names, adding cash/short-duration bonds, or balancing with lower-beta holdings.',
      });
    }
    if (!riskOn && totalCashLike < 5) {
      recs.push({
        scope: 'portfolio', action: 'Raise dry powder', priority: 'medium',
        title: 'Small cash buffer in a defensive macro regime',
        reason: `Macro regime is "${macroLabel}" (risk score ${macroRisk}/100) and cash + cash-equivalents are only ${round(totalCashLike,1)}%.`,
        detail: 'Consider a deliberate liquidity reserve (cash or short T-bills) to create optionality and reduce forced selling if volatility rises.',
      });
    } else if (riskOn && totalCashLike > 25) {
      recs.push({
        scope: 'portfolio', action: 'Consider staging into risk', priority: 'medium',
        title: 'Large cash allocation in a supportive macro regime',
        reason: `Macro risk score is ${macroRisk}/100 and cash + cash-equivalents are ${round(totalCashLike,1)}%.`,
        detail: 'If this cash is intended for deployment, consider staged entries into highest-conviction assets. This is about opportunity cost, not a defect in the cash-like holding.',
      });
    }
    if (portfolio.weightedCurrentDrawdownPct != null && portfolio.weightedCurrentDrawdownPct < -15) {
      recs.push({
        scope: 'portfolio', action: 'Review thesis', priority: 'high',
        title: 'Portfolio is in a meaningful drawdown',
        reason: `Weighted current drawdown is ${round(portfolio.weightedCurrentDrawdownPct,1)}%.`,
        detail: 'Review risk holdings individually: is the original thesis intact? Avoid averaging down purely because price is lower; add only where fundamentals/structure remain constructive.',
      });
    }
    for (const w of (portfolio.optionWarnings || [])) {
      recs.push({
        scope: 'options', action: 'Review options risk', priority: /short option|more than 3×/i.test(w) ? 'high' : 'medium',
        title: 'Options risk check',
        reason: w,
        detail: 'Options are not miniature shares: check expiry, strike, delta, theta, assignment/early-exercise mechanics, and whether the position is intentional hedge, income, or speculation.',
      });
    }
  }

  // Holding-level recommendations — instrument-aware
  for (const h of holdings) {
    const m = h.metrics || {};
    const r = m.returns || {};
    const sig = h.signal?.score ?? 50;
    const regime = h.trend?.regime || '';
    const weight = h.weightPct || 0;
    const dd = m.currentDrawdownPct;
    const rsi = m.rsi14;
    const rel3 = h.relative?.relativeReturns?.m3;
    const p = h.instrument || { assetClass: 'equity' };
    const rc = p.rateContext || {};

    // Cash equivalents: role, yield, and opportunity cost — not trend.
    if (isCashLike(p)) {
      if (riskOn && weight > 15) {
        recs.push({ scope: 'holding', symbol: h.symbol, action: 'Review cash drag', priority: 'medium',
          title: `${h.symbol}: decide if cash is intentional`,
          reason: `${p.category || 'T-bill ETF'} with ~${p.durationYears ?? 0.1}y duration; ${round(weight,1)}% weight; short-rate proxy ~${rc.shortRatePct ?? 'n/a'}%. The ${dd != null ? round(dd,2) + '%' : 'small'} price dip is roll/distribution noise, not a thesis break.`,
          detail: 'If you need liquidity or dry powder, keep it. If not, consider staged redeployment into higher-return assets based on your risk budget — not because the chart broke.' });
      } else {
        recs.push({ scope: 'holding', symbol: h.symbol, action: 'Keep / cash substitute', priority: 'low',
          title: `${h.symbol}: keep as liquidity reserve`,
          reason: `${p.category || 'Ultra-short Treasury ETF'} — capital preservation role, very low rate sensitivity, short-rate proxy ~${rc.shortRatePct ?? 'n/a'}%.`,
          detail: 'Compare yield after fees with money-market alternatives. The relevant risks are opportunity cost and future yield resets, not an equity-style drawdown or moving-average break.' });
      }
      continue;
    }

    // Fixed income: duration, rates, and spreads — not price trend.
    if (isFixedIncome(p)) {
      const dur = p.durationYears;
      const credit = /credit|corporate|high yield/i.test(p.category || '');
      const rising = rc.longDirection === 'rising';
      if (credit && macroRisk <= 45) {
        recs.push({ scope: 'holding', symbol: h.symbol, action: 'Review credit exposure', priority: weight > 10 ? 'high' : 'medium',
          title: `${h.symbol}: credit sensitivity in a defensive regime`,
          reason: `${p.category || 'Credit bond fund'} with ${p.rateSensitivity || 'rate/credit'} sensitivity; macro risk score ${macroRisk}/100.`,
          detail: 'Watch credit spreads and default risk (HYG vs TLT). A bond ETF drawdown here is a spread/rate signal, not an earnings thesis break.' });
      } else if ((dur != null && dur >= 6) && rising) {
        recs.push({ scope: 'holding', symbol: h.symbol, action: 'Review duration', priority: weight > 10 ? 'high' : 'medium',
          title: `${h.symbol}: long duration into rising yields`,
          reason: `~${dur}y duration; 10Y yield is ~${rc.tenYearYieldPct ?? 'n/a'}% and rising. Approx. ${round(dur)}% price impact per 1pp yield move.`,
          detail: 'If the position is a recession hedge, define the yield/regime condition that confirms or invalidates it. Avoid judging it only by a moving-average break.' });
      } else if (dur != null && dur < 3) {
        recs.push({ scope: 'holding', symbol: h.symbol, action: 'Hold / defensive ballast', priority: 'low',
          title: `${h.symbol}: short-duration ballast`,
          reason: `~${dur}y duration, ${p.rateSensitivity || 'low'} rate sensitivity; price stability is expected.`,
          detail: 'Watch reinvestment yield and opportunity cost versus cash. This is a defensive/income role, not a momentum trade.' });
      } else {
        recs.push({ scope: 'holding', symbol: h.symbol, action: 'Hold / income ballast', priority: 'low',
          title: `${h.symbol}: hold for yield/diversification`,
          reason: `${p.category || 'Bond fund'} with ${p.rateSensitivity || 'moderate'} rate sensitivity${dur != null ? ` and ~${dur}y duration` : ''}.`,
          detail: 'Track yields and spreads; the price path reflects discount rates and credit, not company fundamentals.' });
      }
      continue;
    }

    if (isLeveraged(p)) {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Tactical only / define exit', priority: weight > 10 ? 'high' : 'medium',
        title: `${h.symbol}: leveraged/inverse instrument`,
        reason: `${p.category || 'Leveraged/inverse ETF'} — daily reset, path dependency, and volatility decay matter more than long-term trend.`,
        detail: 'Use only with a defined short-horizon thesis and exit condition. A long-term "hold and hope" approach is usually mismatched to this instrument.' });
      continue;
    }

    if (p.assetClass === 'commodity') {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Hold / hedge or tactical', priority: 'low',
        title: `${h.symbol}: ${p.role || 'commodity exposure'}`,
        reason: `${p.category || 'Commodity'} exposure; rate sensitivity: ${p.rateSensitivity || 'macro-driven'}. Score ${sig} is secondary to real rates/USD/supply.`,
        detail: 'Clarify whether this is a portfolio hedge or a tactical trade, and define the macro condition that would make you exit.' });
      continue;
    }

    if (p.assetClass === 'crypto') {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Size for volatility', priority: weight > 10 ? 'medium' : 'low',
        title: `${h.symbol}: liquidity-sensitive speculative exposure`,
        reason: `${p.category || 'Crypto'} — score ${sig}, ${humanRegimeLabel(regime)}, ${round(weight,1)}% weight.`,
        detail: 'Treat headline/liquidity cycles as primary drivers. Keep position size consistent with the volatility and avoid adding solely because of a price breakout.' });
      continue;
    }

    // Equities / equity ETFs: existing score logic remains useful here.
    if (weight > 25 && sig >= 55 && (rsi != null && rsi > 70) && (r.m1 != null && r.m1 > 8)) {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Consider trimming', priority: 'medium',
        title: `Trim ${h.symbol} into strength`,
        reason: `Large position (${round(weight,1)}%) is extended (1M ${round(r.m1)}%, RSI ${round(rsi,1)}). ${p.role || ''}`,
        detail: 'Trimming a winner can reduce concentration and lock in some gains while keeping core exposure. Consider scaling out rather than exiting fully if the long-term thesis is intact.' });
      continue;
    }

    if (sig <= 40 || (regime.includes('strong_downtrend')) || ((dd ?? 0) < -25 && regime.includes('downtrend'))) {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Reduce / review', priority: weight > 10 ? 'high' : 'medium',
        title: `Review ${h.symbol} risk`,
        reason: `Weak setup (score ${sig}, ${humanRegimeLabel(regime)}${dd != null ? `, drawdown ${round(dd,1)}%` : ''}).`,
        detail: 'Check whether the equity thesis is broken. If fundamentals deteriorated or trend is broken below key support, reducing exposure can limit further downside. If thesis is intact, define a clear invalidation level.' });
      continue;
    }

    if (weight > 20 && sig >= 45 && sig <= 65) {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Hold / monitor', priority: 'medium',
        title: `Monitor ${h.symbol} concentration`,
        reason: `Position is sizable (${round(weight,1)}%) with a neutral signal (${sig}).`,
        detail: 'No urgent action implied, but watch key levels/earnings. Consider whether this weight matches your conviction and the position’s volatility.' });
      continue;
    }

    if (sig >= 62 && regime.includes('uptrend') && (r.m1 != null && r.m1 < 2) && (r.m3 != null && r.m3 > 0)) {
      recs.push({ scope: 'holding', symbol: h.symbol, action: 'Consider adding on pullback', priority: 'low',
        title: `${h.symbol} looks constructive on weakness`,
        reason: `Constructive score (${sig}) in an ${humanRegimeLabel(regime)} with a soft 1M (${round(r.m1)}%) but positive 3M (${round(r.m3)}%).`,
        detail: 'If you want more exposure, staged buys near support/SMA zones can improve risk/reward versus chasing. Only add if it does not worsen concentration.' });
      continue;
    }

    recs.push({ scope: 'holding', symbol: h.symbol, action: sig >= 58 ? 'Hold / constructive' : sig <= 45 ? 'Hold / cautious' : 'Hold / monitor', priority: 'low',
      title: `${h.symbol}: ${sig >= 58 ? 'constructive, hold' : sig <= 45 ? 'cautious, monitor' : 'neutral, monitor'}`,
      reason: `Score ${sig}, ${humanRegimeLabel(regime)}, 3M ${r.m3 != null ? round(r.m3)+'%' : 'n/a'}${rel3 != null ? `, vs SPY ${rel3 > 0 ? '+' : ''}${round(rel3,1)}pp` : ''}.`,
      detail: sig >= 58
        ? 'Trend/metrics are supportive. Keep monitoring earnings, macro sensitivity, and position size.'
        : sig <= 45
          ? 'Signals are soft. Avoid adding until price structure improves; define what would invalidate your thesis.'
          : 'Mixed signals. No strong action; let new data (earnings, trend break, macro shift) drive the next decision.' });
  }

  // Option-specific recommendations — Greeks and expiry matter more than the
  // underlying equity score alone.
  for (const o of options) {
    const label = o.label || optionLabel(o);
    const dte = o.daysToExpiry ?? 30;
    const absDelta = Math.abs(o.delta ?? 0);
    const short = o.direction === 'short';
    const near = /near the money/i.test(o.moneynessLabel || '');
    const context = `${o.contracts}x ${o.symbol} ${o.right}${short ? ' short' : ' long'}, ${dte}d to expiry, ${o.moneynessLabel || 'moneyness n/a'}, delta ${o.delta ?? 'n/a'}, est. premium ${o.estimatedPremiumPerShare ?? 'n/a'}, vol assumption ${o.volatilityAssumptionPct ?? 'n/a'}%.`;

    if (o.error) {
      recs.push({
        scope: 'options', symbol: o.symbol, action: 'Verify position', priority: 'medium',
        title: `${label}: incomplete valuation`,
        reason: o.error,
        detail: 'Check the option symbol, strike, expiry, and contracts. The position was included only after you correct the input.',
      });
      continue;
    }

    let decision;
    if (o.expired) {
      decision = {
        action: 'Verify / update expiry', priority: 'high',
        title: 'expiry date has passed',
        detail: 'An expired option should no longer be an open position. Confirm whether this is a closed trade, an assignment, or a typo in the expiry date before relying on any estimate.',
      };
    } else if (short && dte <= 21 && near) {
      decision = {
        action: 'Manage gamma / assignment', priority: 'high',
        title: 'short near-term near-money option',
        detail: `With ${dte} days left, small underlying moves can swing the value quickly. Decide whether you are comfortable with assignment/early exercise, or define a roll/close condition before expiry.`,
      };
    } else if (short) {
      decision = {
        action: 'Review short-option risk', priority: dte <= 45 ? 'medium' : 'low',
        title: 'short option needs an exit plan',
        detail: `Short ${o.right} exposure has capped premium but potentially larger downside. Define the underlying move or days-to-expiry condition that triggers a close or roll; do not treat it like a share position.`,
      };
    } else if (dte <= 14) {
      decision = {
        action: 'Decide before expiry', priority: 'high',
        title: 'long option is close to expiry',
        detail: `Theta accelerates into expiry. Either set an explicit close/roll rule or accept that this may expire worthless. Avoid holding by default.`,
      };
    } else if (absDelta > 0 && absDelta < 0.2) {
      decision = {
        action: 'Low-probability convex bet', priority: 'medium',
        title: 'low-delta long option',
        detail: `A low delta means the option needs a large move to pay off. Keep the size small relative to the speculative purpose and define the time horizon.`,
      };
    } else if (absDelta >= 0.65) {
      decision = {
        action: 'Equity-like exposure', priority: 'low',
        title: 'deep in-the-money long option',
        detail: `High delta makes this behave closer to the underlying shares, with less downside convexity and time decay. Compare with owning the shares directly before adding more.`,
      };
    } else {
      decision = {
        action: 'Hold / defined-risk view', priority: 'low',
        title: 'directional convex exposure',
        detail: 'Long option risk is generally limited to premium paid, but time decay is continuous. Tie the holding period to a catalyst or thesis rather than an open-ended share-style hold.',
      };
    }

    recs.push({
      scope: 'options', symbol: o.symbol, action: decision.action, priority: decision.priority,
      title: `${label}: ${decision.title}`,
      reason: context,
      detail: `${decision.detail} Model value uses ${o.premiumSource || 'estimated premium'}; no live chain or implied volatility is available.`,
    });
  }

  const prio = { high: 0, medium: 1, low: 2 };
  recs.sort((a,b) => (prio[a.priority] ?? 9) - (prio[b.priority] ?? 9) || (a.scope === 'portfolio' ? 0 : 1));
  return recs;
}

function humanRegimeLabel(regime) {
  return (regime || 'mixed/unknown').replace(/_/g, ' ');
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';
  const safePath = path.normalize(reqPath).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');

  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') return send(res, 404, 'Not found');
      return send(res, 500, 'Server error');
    }
    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
  try {
    if (urlObj.pathname === '/api/analyze') return await handleAnalyze(req, res, urlObj);
    if (urlObj.pathname === '/api/crypto') return await handleCrypto(req, res, urlObj);
    if (urlObj.pathname === '/api/forex') return await handleForex(req, res, urlObj);
    if (urlObj.pathname === '/api/commodities') return await handleCommodities(req, res, urlObj);
    if (urlObj.pathname === '/api/macro') return await handleMacro(req, res);
    if (urlObj.pathname === '/api/portfolio') return await handlePortfolio(req, res);
    if (urlObj.pathname === '/api/portfolio-config') return await handlePortfolioConfig(req, res);
    if (urlObj.pathname === '/api/auth-config') return await handleAuthConfig(req, res);
    if (urlObj.pathname === '/api/auth-session') return await handleAuthSession(req, res);
    if (urlObj.pathname === '/api/macro-regime') return await handleMacroRegime(req, res, urlObj);
    if (urlObj.pathname === '/api/health') return sendJson(res, 200, { ok: true });
    return serveStatic(req, res, urlObj);
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: e.message || String(e) });
  }
});

server.listen(PORT, () => {
  console.log(`Qorvex running at http://localhost:${PORT}`);
});
