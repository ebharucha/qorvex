import https from 'https';
import { fetchChart } from '../yahoo.mjs';

export const INDICATORS = [
  {
    id: 'copper_gold',
    name: 'Copper / Gold Ratio',
    label: 'Global Growth vs. Fear',
    unit: '×1000',
    display: 'ratio',
    changeUnit: 'pct',
    source: 'Yahoo Finance · HG=F / GC=F',
  },
  {
    id: 't10y2y',
    name: '10Y − 2Y Treasury Spread',
    label: 'Yield Curve & Cycle',
    unit: 'bps',
    display: 'bpsFromPct',
    changeUnit: 'bps',
    source: 'FRED · T10Y2Y',
  },
  {
    id: 'dfii10',
    name: '10Y Real Yield (TIPS)',
    label: 'True Cost of Capital',
    unit: '%',
    display: 'pct',
    changeUnit: 'bps',
    source: 'FRED · DFII10',
  },
  {
    id: 'bamlh0a0hy',
    name: 'High-Yield Credit Spreads',
    label: 'Corporate Default Stress',
    unit: 'bps',
    display: 'bpsFromPct',
    changeUnit: 'bps',
    source: 'FRED · BAMLH0A0HYM2',
  },
  {
    id: 'net_liquidity',
    name: 'US Net Liquidity',
    label: 'Market Plumbing',
    unit: '$T',
    display: 'trillions',
    changeUnit: 'pct',
    source: 'FRED · WALCL − WTREGEN − RRPONTSYD×1000',
  },
  {
    id: 't5yifr',
    name: '5Y5Y Forward Inflation',
    label: 'Anchored Inflation Exp.',
    unit: '%',
    display: 'pct',
    changeUnit: 'bps',
    source: 'FRED · T5YIFR',
  },
];

export const FRED_SERIES = {
  t10y2y: 'T10Y2Y',
  dfii10: 'DFII10',
  bamlh0a0hy: 'BAMLH0A0HYM2',
  baa10y: 'BAA10Y', // long-history credit spread proxy used to backcast truncated HY OAS
  walcl: 'WALCL',
  wtregen: 'WTREGEN',
  rrpontsyd: 'RRPONTSYD',
  t5yifr: 'T5YIFR',
};

// Tactical confirmation layer: free Yahoo Finance daily closes, cross-checked
// against the 6 forward-looking macro indicators. Deliberately excludes nominal
// 10Y, 13W bills, 10Y-13W curve and standalone gold (covered by the top ribbon).
export const TACTICAL_SERIES = {
  dxy: { symbols: ['DX-Y.NYB', 'DXY'], source: 'Yahoo Finance · DX-Y.NYB' },
  hyg: { symbols: ['HYG'], source: 'Yahoo Finance · HYG' },
  tlt: { symbols: ['TLT'], source: 'Yahoo Finance · TLT' },
  vix: { symbols: ['^VIX'], source: 'Yahoo Finance · ^VIX' },
  iwm: { symbols: ['IWM'], source: 'Yahoo Finance · IWM' },
  spy: { symbols: ['SPY'], source: 'Yahoo Finance · SPY' },
};

// FRED's edge blocks browser-style User-Agent strings from this host; a curl-style
// UA with Connection: close reliably reaches the API.
const UA = 'curl/8.23.0';

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function yearsAgoIso(years = 10) {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function httpsJson(url, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent: false, headers: { 'User-Agent': UA, Accept: 'application/json', Connection: 'close' } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode} for ${new URL(url).hostname}: ${data.slice(0, 140)}`));
        }
        try {
          resolve(JSON.parse(data));
        } catch {
          reject(new Error('Invalid JSON from upstream data provider'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Upstream data request timed out')));
  });
}

export function normalizeSeries(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const date = String(r?.date ?? '').slice(0, 10);
    const raw = typeof r?.value === 'number' ? r.value : String(r?.value ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || raw === '' || raw === '.') continue;
    const value = Number(raw);
    if (Number.isFinite(value)) out.push({ date, value });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export async function fetchFredSeries(seriesId, apiKey, start = yearsAgoIso(10)) {
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}`
    + `&api_key=${encodeURIComponent(apiKey)}&file_type=json&observation_start=${start}&sort_order=asc`;
  const json = await httpsJson(url);
  if (!Array.isArray(json?.observations)) throw new Error(`Unexpected FRED response for ${seriesId}`);
  return normalizeSeries(json.observations);
}

export async function fetchMarketCloses(symbol, start = yearsAgoIso(10), range = '10y') {
  const { bars } = await fetchChart(symbol, range, '1d');
  return normalizeSeries(bars.map((b) => ({ date: b.date, value: b.close })))
    .filter((r) => r.date >= start);
}

// Align multiple dated series on a union calendar with forward-fill (max 10 days).
// Returns { dates, columns } where columns[key][i] aligns with dates[i] (null if stale/missing).
export function alignForwardFill(seriesMap, minDate = null) {
  const dateSet = new Set();
  for (const rows of Object.values(seriesMap)) {
    for (const r of rows) if (!minDate || r.date >= minDate) dateSet.add(r.date);
  }
  const dates = [...dateSet].sort();
  const columns = Object.fromEntries(Object.keys(seriesMap).map((k) => [k, new Array(dates.length).fill(null)]));
  const idx = Object.fromEntries(Object.keys(seriesMap).map((k) => [k, 0]));
  const last = {};

  for (let di = 0; di < dates.length; di++) {
    const date = dates[di];
    for (const [key, rows] of Object.entries(seriesMap)) {
      let i = idx[key];
      while (i < rows.length && rows[i].date <= date) {
        last[key] = { value: rows[i].value, date: rows[i].date };
        i++;
      }
      idx[key] = i;
      if (last[key] && daysBetween(last[key].date, date) <= 10) {
        columns[key][di] = { date, value: last[key].value };
      }
    }
  }
  return { dates, columns };
}

// Align on intersection of dates (used for Copper / Gold futures)
export function alignIntersection(a, b) {
  const mapB = new Map(b.map((r) => [r.date, r.value]));
  const out = [];
  for (const r of a) {
    if (mapB.has(r.date)) out.push({ date: r.date, copper: r.value, gold: mapB.get(r.date) });
  }
  return out;
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function shiftIso(dateIso, days) {
  const d = new Date(dateIso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Historical percentile over the available ~10y window: share of observations <= value
export function percentileOf(series, value) {
  if (!series?.length || !Number.isFinite(value)) return null;
  const sorted = series.map((r) => r.value).sort((a, b) => a - b);
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return Math.round((lo / sorted.length) * 1000) / 10;
}

// Rate of change over a calendar-day lookback; returns both absolute and relative deltas
export function rateOfChange(series, days = 30) {
  if (!series?.length) return null;
  const last = series[series.length - 1];
  const targetDate = shiftIso(last.date, -days);
  let base = null;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].date <= targetDate) { base = series[i]; break; }
  }
  if (!base) base = series[0];
  const delta = last.value - base.value;
  return {
    days,
    fromDate: base.date,
    toDate: last.date,
    fromValue: base.value,
    toValue: last.value,
    delta,
    deltaPct: base.value !== 0 ? (delta / Math.abs(base.value)) * 100 : null,
    deltaBps: delta * 100,
  };
}

export function sparklineWindow(series, days = 90, maxPoints = 60) {
  if (!series?.length) return [];
  const end = series[series.length - 1].date;
  const start = shiftIso(end, -days);
  const window = series.filter((r) => r.date >= start);
  if (window.length <= maxPoints) return window.map((r) => ({ date: r.date, value: round(r.value, 6) }));
  const stride = window.length / maxPoints;
  const out = [];
  for (let i = 0; i < maxPoints; i++) out.push(window[Math.floor(i * stride)]);
  const last = window[window.length - 1];
  if (out[out.length - 1].date !== last.date) out[out.length - 1] = last;
  return out.map((r) => ({ date: r.date, value: round(r.value, 6) }));
}

function round(n, digits = 4) {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weekdayDates(start, end) {
  const out = [];
  let d = new Date(start + 'T00:00:00Z');
  const stop = new Date(end + 'T00:00:00Z');
  while (d <= stop) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

// Deterministic synthetic history with multi-year cycles and AR(1) noise.
function makeMockRawSeries({ dates, startValue, endValue, cycleAmp = 0, cycleYears = 3.7, phase = 0, noise = 0.01, seed = 1, weekly = false }) {
  const rand = mulberry32(seed);
  const n = dates.length;
  const out = [];
  let shock = 0;
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    const trend = startValue + (endValue - startValue) * t;
    const cycle = cycleAmp * Math.sin((2 * Math.PI * (t * 10)) / cycleYears + phase)
      + cycleAmp * 0.35 * Math.sin((2 * Math.PI * (t * 10)) / 1.6 + phase * 1.7);
    shock = shock * 0.94 + (rand() * 2 - 1) * noise * Math.max(0.2, Math.abs(trend));
    const value = trend + cycle + shock;
    // FRED WALCL is published weekly on Wednesdays.
    const dow = new Date(dates[i] + 'T00:00:00Z').getUTCDay();
    if (!weekly || dow === 3 || i === n - 1 || i === 0) {
      out.push({ date: dates[i], value });
    }
  }
  return out;
}

// Smoothly calibrate a synthetic series so its final value is exactly targetEnd
// and its 30-day change is exactly target30dDelta, without a discontinuity at the
// tail boundary. The last `tailDays` are linear; a smoothstep blend connects
// them to the generated history over `blendDays`.
export function calibrateSeriesTail(series, targetEnd, target30dDelta, tailDays = 120, blendDays = 180) {
  if (series.length < 60 || !Number.isFinite(targetEnd) || !Number.isFinite(target30dDelta)) return series;
  const end = series[series.length - 1].date;
  const tailStart = shiftIso(end, -tailDays);
  const blendStart = shiftIso(tailStart, -blendDays);
  const tailIdx = series.findIndex((r) => r.date >= tailStart);
  const blendIdx = series.findIndex((r) => r.date >= blendStart);
  if (blendIdx < 5 || tailIdx <= blendIdx) return series;

  const slope = target30dDelta / 30; // per calendar day
  const tailAt = (date) => targetEnd - slope * daysBetween(date, end);
  const gap = tailAt(series[tailIdx].date) - series[tailIdx].value;
  const span = Math.max(1, daysBetween(series[blendIdx].date, series[tailIdx].date));

  return series.map((r, i) => {
    if (i < blendIdx) return r;
    if (i >= tailIdx) return { date: r.date, value: tailAt(r.date) };
    const w = daysBetween(series[blendIdx].date, r.date) / span;
    const smooth = w * w * (3 - 2 * w);
    return { date: r.date, value: r.value + gap * smooth };
  });
}

// Mock endpoints are calibrated to late-Dec-2026 market reference levels so
// fallback values remain realistic until FRED_API_KEY is configured.
const MOCK_CALIBRATION = {
  copper_gold:       { end: 1.500, delta30: 0.026 },  // Copper ~$5.38/lb ÷ Gold ~$3,586/oz × 1000
  t10y2y:            { end: 0.17,  delta30: 0.02 },   // 17 bps (percent units)
  dfii10:            { end: 2.87,  delta30: 0.03 },   // 2.87%
  bamlh0a0hy:        { end: 3.71,  delta30: 0.06 },   // 371 bps
  net_liquidity:     { end: 5.83,  delta30: -0.065 }, // $5.83T
  t5yifr:            { end: 2.16,  delta30: -0.06 },  // 2.16%
};

function buildMockIndicators() {
  const end = todayIso();
  const start = yearsAgoIso(10);
  const dates = weekdayDates(start, end);
  const lastDate = dates[dates.length - 1];

  const raw = {
    hg: makeMockRawSeries({ dates, startValue: 2.20, endValue: 5.38, cycleAmp: 0.62, cycleYears: 4.2, phase: 0.4, noise: 0.012, seed: 101 }),
    gc: makeMockRawSeries({ dates, startValue: 1250, endValue: 3586, cycleAmp: 460, cycleYears: 5.1, phase: 1.1, noise: 0.008, seed: 202 }),
    t10y2y: makeMockRawSeries({ dates, startValue: 0.0090, endValue: 0.0017, cycleAmp: 0.0020, cycleYears: 3.3, phase: 2.2, noise: 0.025, seed: 303 }),
    dfii10: makeMockRawSeries({ dates, startValue: -0.0040, endValue: 0.0287, cycleAmp: 0.0024, cycleYears: 4.8, phase: 0.9, noise: 0.018, seed: 404 }),
    bamlh0a0hy: makeMockRawSeries({ dates, startValue: 0.0420, endValue: 0.0371, cycleAmp: 0.0065, cycleYears: 3.6, phase: 1.8, noise: 0.02, seed: 505 }),
    walcl: makeMockRawSeries({ dates, startValue: 4.25e6, endValue: 7.25e6, cycleAmp: 0.65e6, cycleYears: 5.4, phase: 0.7, noise: 0.004, seed: 606, weekly: true }),
    wtregen: makeMockRawSeries({ dates, startValue: 220e3, endValue: 900e3, cycleAmp: 190e3, cycleYears: 3.1, phase: 2.6, noise: 0.035, seed: 707 }),
    rrpontsyd: makeMockRawSeries({ dates, startValue: 310, endValue: 520, cycleAmp: 520, cycleYears: 3.9, phase: 1.4, noise: 0.04, seed: 808 }),
    t5yifr: makeMockRawSeries({ dates, startValue: 0.0178, endValue: 0.0216, cycleAmp: 0.0030, cycleYears: 4.5, phase: 0.5, noise: 0.01, seed: 909 }),
  };

  // Copper / Gold × 1000
  const cgAligned = alignIntersection(raw.hg, raw.gc);
  const copperGold = cgAligned.map((r) => ({ date: r.date, value: (r.copper / r.gold) * 1000 }));
  // Rate series mapped from decimal fraction to percent
  const toPct = (rows) => rows.map((r) => ({ date: r.date, value: r.value * 100 }));
  // Net liquidity in $T: (WALCL_millions - WTREGEN_millions - RRPONTSYD_billions*1000) / 1e6
  const alignedLiq = alignForwardFill({ walcl: raw.walcl, wtregen: raw.wtregen, rrpontsyd: raw.rrpontsyd });
  const netLiquidity = alignedLiq.dates.map((date, i) => {
    const w = alignedLiq.columns.walcl[i];
    const t = alignedLiq.columns.wtregen[i];
    const r = alignedLiq.columns.rrpontsyd[i];
    if (!w || !t || !r) return null;
    return { date, value: (w.value - t.value - r.value * 1000) / 1e6 };
  }).filter(Boolean);

  const calibrate = (id, rows) => calibrateSeriesTail(rows, MOCK_CALIBRATION[id].end, MOCK_CALIBRATION[id].delta30);
  const series = {
    copper_gold: calibrate('copper_gold', copperGold),
    t10y2y: calibrate('t10y2y', toPct(raw.t10y2y)),
    dfii10: calibrate('dfii10', toPct(raw.dfii10)),
    bamlh0a0hy: calibrate('bamlh0a0hy', toPct(raw.bamlh0a0hy)),
    net_liquidity: calibrate('net_liquidity', netLiquidity),
    t5yifr: calibrate('t5yifr', toPct(raw.t5yifr)),
  };

  return { series, lastDate };
}

// Deterministic mock calibration for the tactical internals layer, anchored to
// late-Dec-2026 market reference levels (end value, exact 30d % and 90d % RoC).
const MOCK_TACTICAL_CALIBRATION = {
  dxy: { end: 104.20, change30Pct: 0.85, change90Pct: 2.65 },
  hyg: { end: 79.40, change30Pct: 2.45, change90Pct: 4.10 },
  tlt: { end: 88.10, change30Pct: 0.67, change90Pct: 1.35 },
  vix: { end: 16.42, change30Pct: -5.80, change90Pct: -9.40 },
  iwm: { end: 224.60, change30Pct: 3.10, change90Pct: 5.40 },
  spy: { end: 612.30, change30Pct: 1.95, change90Pct: 2.60 },
};

// BTC-USD and Gold power the Global Ticker Bar only; they are kept outside
// TACTICAL_SERIES so an upstream failure cannot knock the tactical layer into mock.
const MOCK_BTC_CALIBRATION = { end: 94100, change30Pct: 4.20, change90Pct: 11.60 };
const MOCK_GOLD_CALIBRATION = { end: 3586, change30Pct: 2.80, change90Pct: 7.40 };

// Pin the last value plus the exact 30d and 90d base values used by rateOfChange,
// with a smoothstep blend back into the generated history to avoid a tail jump.
export function calibrateTacticalTail(rows, endValue, change30Pct, change90Pct) {
  if (rows.length < 60) return rows;
  const end = rows[rows.length - 1].date;
  const baseRow = (days) => {
    const target = shiftIso(end, -days);
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].date <= target) return rows[i];
    return rows[0];
  };
  const b30 = baseRow(30);
  const b90 = baseRow(90);
  const v30 = endValue / (1 + change30Pct / 100);
  const v90 = endValue / (1 + change90Pct / 100);
  const anchor = Math.max(0, rows.findIndex((r) => r.date <= shiftIso(end, -240)));
  const gap = v90 - rows.find((r) => r.date === b90.date).value;
  const span = Math.max(1, daysBetween(rows[anchor].date, b90.date));

  return rows.map((r, i) => {
    if (i < anchor) return r;
    if (r.date >= b90.date) {
      if (r.date >= b30.date) {
        const w = daysBetween(b30.date, r.date) / Math.max(1, daysBetween(b30.date, end));
        return { date: r.date, value: v30 + (endValue - v30) * w };
      }
      const w = daysBetween(b90.date, r.date) / Math.max(1, daysBetween(b90.date, b30.date));
      return { date: r.date, value: v90 + (v30 - v90) * w };
    }
    const w = daysBetween(rows[anchor].date, r.date) / span;
    const smooth = w * w * (3 - 2 * w);
    return { date: r.date, value: r.value + gap * smooth };
  });
}

export function buildMockTactical() {
  const end = todayIso();
  const dates = weekdayDates(shiftIso(end, -400), end);
  const seeds = { dxy: 1101, hyg: 1202, tlt: 1303, vix: 1404, iwm: 1505, spy: 1606 };
  const series = {};
  for (const [key, cfg] of Object.entries(MOCK_TACTICAL_CALIBRATION)) {
    const raw = makeMockRawSeries({
      dates,
      startValue: cfg.end * 0.92,
      endValue: cfg.end,
      cycleAmp: cfg.end * 0.025,
      cycleYears: 2.4,
      phase: seeds[key] % 6,
      noise: 0.008,
      seed: seeds[key],
    });
    series[key] = calibrateTacticalTail(raw, cfg.end, cfg.change30Pct, cfg.change90Pct);
  }
  return { asOf: end, series };
}

async function fetchTacticalCloses(spec) {
  const start = shiftIso(todayIso(), -400);
  let lastError = null;
  for (const symbol of spec.symbols) {
    try {
      const rows = await fetchMarketCloses(symbol, start, '1y');
      if (rows.length >= 95) return { rows, symbol };
      lastError = new Error(`Insufficient daily closes for ${symbol}`);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error(`Tactical closes unavailable for ${spec.symbols.join('/')}`);
}

/**
 * Load daily closes for the 4 tactical confirmation signals (6 underlying Yahoo
 * symbols). Falls back to a coherent deterministic mock if any symbol is
 * rate-limited or unreachable, so the entire tactical layer stays consistent.
 */
export async function loadTacticalSeries({ live = true } = {}) {
  const sources = Object.fromEntries(
    Object.entries(TACTICAL_SERIES).map(([key, spec]) => [key, spec.source])
  );
  if (live) {
    try {
      const entries = Object.entries(TACTICAL_SERIES);
      const results = await Promise.all(entries.map(([, spec]) => fetchTacticalCloses(spec)));
      const series = {};
      entries.forEach(([key], i) => {
        series[key] = results[i].rows;
        sources[key] = `Yahoo Finance · ${results[i].symbol}`;
      });
      return {
        asOf: todayIso(),
        dataMode: 'live',
        sourceDetail: 'Yahoo Finance daily closes',
        fallbackReason: null,
        sources,
        series,
      };
    } catch (e) {
      return {
        ...buildMockTactical(),
        dataMode: 'mock',
        sourceDetail: 'Deterministic mock (Yahoo Finance unavailable)',
        fallbackReason: e?.message || String(e),
        sources,
      };
    }
  }
  return {
    ...buildMockTactical(),
    dataMode: 'mock',
    sourceDetail: 'Deterministic mock (tactical live disabled)',
    fallbackReason: 'Tactical live fetch disabled',
    sources,
  };
}

function buildMockBtc() {
  const end = todayIso();
  const dates = [];
  const d = new Date(shiftIso(end, -400) + 'T00:00:00Z');
  const stop = new Date(end + 'T00:00:00Z');
  while (d <= stop) {
    dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const cfg = MOCK_BTC_CALIBRATION;
  const raw = makeMockRawSeries({
    dates,
    startValue: cfg.end * 0.86,
    endValue: cfg.end,
    cycleAmp: cfg.end * 0.04,
    cycleYears: 2.4,
    phase: 2.1,
    noise: 0.012,
    seed: 1707,
  });
  return calibrateTacticalTail(raw, cfg.end, cfg.change30Pct, cfg.change90Pct);
}

function buildMockGold() {
  const end = todayIso();
  const dates = weekdayDates(shiftIso(end, -400), end);
  const cfg = MOCK_GOLD_CALIBRATION;
  const raw = makeMockRawSeries({
    dates,
    startValue: cfg.end * 0.88,
    endValue: cfg.end,
    cycleAmp: cfg.end * 0.03,
    cycleYears: 2.8,
    phase: 1.3,
    noise: 0.007,
    seed: 1808,
  });
  return calibrateTacticalTail(raw, cfg.end, cfg.change30Pct, cfg.change90Pct);
}

/** Best-effort BTC-USD daily closes for the Global Ticker Bar. */
export async function loadBtcSeries({ live = true } = {}) {
  const source = 'Yahoo Finance · BTC-USD';
  if (live) {
    try {
      const rows = await fetchMarketCloses('BTC-USD', shiftIso(todayIso(), -400), '1y');
      if (rows.length < 2) throw new Error('Insufficient daily closes for BTC-USD');
      return { series: rows, source, dataMode: 'live', error: null };
    } catch (e) {
      return { series: [], source, dataMode: 'unavailable', error: e?.message || String(e) };
    }
  }
  return {
    series: buildMockBtc(),
    source: 'Deterministic mock (tactical live disabled)',
    dataMode: 'mock',
    error: null,
  };
}

/** Best-effort Gold (GC=F) daily closes for the Global Ticker Bar. */
export async function loadGoldSeries({ live = true } = {}) {
  const source = 'Yahoo Finance · GC=F';
  if (live) {
    try {
      const rows = await fetchMarketCloses('GC=F', shiftIso(todayIso(), -400), '1y');
      if (rows.length < 2) throw new Error('Insufficient daily closes for GC=F');
      return { series: rows, source, dataMode: 'live', error: null };
    } catch (e) {
      return { series: [], source, dataMode: 'unavailable', error: e?.message || String(e) };
    }
  }
  return {
    series: buildMockGold(),
    source: 'Deterministic mock (tactical live disabled)',
    dataMode: 'mock',
    error: null,
  };
}

const ASSET_CLASS_SERIES = {
  eth: { symbol: 'ETH-USD', source: 'Yahoo Finance · ETH-USD' },
  eurusd: { symbol: 'EURUSD=X', source: 'Yahoo Finance · EURUSD=X' },
  usdjpy: { symbol: 'USDJPY=X', source: 'Yahoo Finance · USDJPY=X' },
  wti: { symbol: 'CL=F', source: 'Yahoo Finance · CL=F' },
  copper: { symbol: 'HG=F', source: 'Yahoo Finance · HG=F' },
};

/** Best-effort daily closes used to build the cached multi-asset briefing. */
export async function loadAssetClassSeries({ live = true } = {}) {
  if (!live) return Object.fromEntries(Object.keys(ASSET_CLASS_SERIES).map((key) => [key, []]));
  const start = shiftIso(todayIso(), -400);
  const entries = Object.entries(ASSET_CLASS_SERIES);
  const results = await Promise.all(entries.map(async ([, spec]) => {
    try {
      const rows = await fetchMarketCloses(spec.symbol, start, '1y');
      return rows.length >= 2 ? rows : [];
    } catch {
      return [];
    }
  }));
  return Object.fromEntries(entries.map(([key], i) => [key, results[i]]));
}

/**
 * FRED truncated BAMLH0A0HYM2 to 3 years starting April 2026, which biases
 * a "10-year" HY spread percentile upward (e.g. 357 bps looks like P93 when
 * the sample contains only post-2023 tight spreads). Reconstruct the missing
 * early window with an OLS backcast on BAA10Y (full 10y history), fitted on
 * the overlapping period. Actual HY observations are always preserved verbatim,
 * and the result is monotonically ordered so higher spreads rank higher.
 */
export function buildHy10yHistory(actualHy, proxy) {
  const hy = normalizeSeries(actualHy);
  const px = normalizeSeries(proxy);
  if (hy.length < 30 || px.length < 30) return { series: hy, backcast: false };
  const firstHy = hy[0].date;
  const pxMap = new Map(px.map((r) => [r.date, r.value]));
  const pairs = [];
  for (let i = 0; i < hy.length; i += 5) {
    const x = pxMap.get(hy[i].date);
    if (Number.isFinite(x)) pairs.push([x, hy[i].value]);
  }
  if (pairs.length < 30) return { series: hy, backcast: false };

  const n = pairs.length;
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of pairs) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
  }
  if (sxx <= 0) return { series: hy, backcast: false };
  const slope = Math.max(0.3, Math.min(2.0, sxy / sxx));
  const intercept = my - slope * mx;

  const backcast = px
    .filter((r) => r.date < firstHy)
    .map((r) => ({ date: r.date, value: Math.max(0.5, slope * r.value + intercept) }));
  if (!backcast.length) return { series: hy, backcast: false };

  return {
    series: [...backcast, ...hy].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    backcast: true,
    actualFrom: firstHy,
    backcastDays: backcast.length,
    slope: round(slope, 4),
    intercept: round(intercept, 4),
  };
}

async function buildLiveIndicators(apiKey) {
  const start = yearsAgoIso(10);
  const fredEntries = Object.entries(FRED_SERIES);
  const fredResults = await Promise.allSettled(
    fredEntries.map(([, id]) => fetchFredSeries(id, apiKey, start))
  );
  const fred = {};
  const failures = [];
  fredEntries.forEach(([key, id], i) => {
    const r = fredResults[i];
    if (r.status === 'fulfilled' && r.value.length > 10) fred[key] = r.value;
    else failures.push(`${id}: ${r.status === 'fulfilled' ? 'insufficient data' : r.reason?.message || 'failed'}`);
  });
  if (failures.length) throw new Error(`FRED fetch incomplete — ${failures.join('; ')}`);

  const [hg, gc] = await Promise.all([fetchMarketCloses('HG=F', start), fetchMarketCloses('GC=F', start)]);
  if (hg.length < 10 || gc.length < 10) throw new Error('Copper/Gold market data unavailable');

  const cgAligned = alignIntersection(hg, gc);
  const copperGold = cgAligned.map((r) => ({ date: r.date, value: (r.copper / r.gold) * 1000 }));
  // FRED publishes these four rate series directly in percent (e.g. 0.17 = 17 bps),
  // so they need no rescaling; display/engine convert percent deltas to bps.
  const asPct = (rows) => rows.map((r) => ({ date: r.date, value: r.value }));
  const hyHistory = buildHy10yHistory(fred.bamlh0a0hy, fred.baa10y);
  const alignedLiq = alignForwardFill({ walcl: fred.walcl, wtregen: fred.wtregen, rrpontsyd: fred.rrpontsyd });
  const netLiquidity = alignedLiq.dates.map((date, i) => {
    const w = alignedLiq.columns.walcl[i];
    const t = alignedLiq.columns.wtregen[i];
    const r = alignedLiq.columns.rrpontsyd[i];
    if (!w || !t || !r) return null;
    const value = (w.value - t.value - r.value * 1000) / 1e6;
    return Number.isFinite(value) ? { date, value } : null;
  }).filter(Boolean);

  return {
    series: {
      copper_gold: copperGold,
      t10y2y: asPct(fred.t10y2y),
      dfii10: asPct(fred.dfii10),
      bamlh0a0hy: asPct(hyHistory.series),
      net_liquidity: netLiquidity,
      t5yifr: asPct(fred.t5yifr),
    },
    historyNotes: hyHistory.backcast
      ? { bamlh0a0hy: `10Y percentile backcast via BAA10Y for ${hyHistory.backcastDays} sessions before ${hyHistory.actualFrom} (FRED limits BAMLH0A0HYM2 to 3y).` }
      : {},
  };
}

/**
 * Fetch and normalize all 6 indicator series (10y history).
 * Live when FRED_API_KEY is set and upstream succeeds; otherwise deterministic
 * mock fallback so the dashboard runs out of the box.
 */
export async function loadMacroRegimeData({ fredApiKey = process.env.FRED_API_KEY, tacticalLive = true } = {}) {
  const [tactical, btc, gold, assetClassSeries] = await Promise.all([
    loadTacticalSeries({ live: tacticalLive }),
    loadBtcSeries({ live: tacticalLive }),
    loadGoldSeries({ live: tacticalLive }),
    loadAssetClassSeries({ live: tacticalLive }),
  ]);
  let dataMode = 'live';
  let sourceDetail = 'FRED + Yahoo Finance';
  let series;
  let fallbackReason = null;
  let historyNotes = {};

  if (fredApiKey) {
    try {
      ({ series, historyNotes = {} } = await buildLiveIndicators(fredApiKey));
    } catch (e) {
      fallbackReason = e.message || String(e);
      ({ series } = buildMockIndicators());
      dataMode = 'mock';
      sourceDetail = 'Deterministic mock (FRED/Yahoo unavailable)';
    }
  } else {
    ({ series } = buildMockIndicators());
    dataMode = 'mock';
    sourceDetail = 'Deterministic mock (set FRED_API_KEY for live data)';
    fallbackReason = 'FRED_API_KEY not configured';
  }

  // Ensure trailing 90-day sparklines and 30/90d RoC always have data
  const normalized = {};
  for (const meta of INDICATORS) {
    const rows = normalizeSeries(series[meta.id] || []);
    normalized[meta.id] = rows.filter((r) => Number.isFinite(r.value));
  }

  return {
    asOf: todayIso(),
    dataMode,
    sourceDetail,
    fallbackReason,
    historyNotes,
    series: normalized,
    tactical,
    btc,
    gold,
    assetClassSeries,
  };
}
