import { rateOfChange } from './data.mjs';

const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const r4 = (n) => (n == null ? null : Math.round(n * 10000) / 10000);

const SHORT_REGIME_NAMES = {
  Goldilocks: 'Goldilocks',
  Reflation: 'Reflation',
  'Stagflationary Drift': 'Stagflation',
  'Deflation / Risk-Off': 'Deflation',
};

export const TICKER_META = {
  sp500: {
    label: 'S&P 500',
    symbol: 'SPY',
    source: 'Yahoo Finance · SPY',
    changeUnit: 'pct',
    description: 'Tracks large-cap US equities through SPY, the broadest real-time barometer of risk appetite and forward earnings expectations.',
    regimeContext: {
      1: 'Firm equities corroborate a Goldilocks backdrop where growth is strengthening without an inflation scare.',
      2: 'In Reflation, equity gains can coexist with rising yields as nominal growth lifts earnings.',
      3: 'In Stagflationary Drift, equity strength is vulnerable to restrictive real rates and margin pressure.',
      4: 'In Deflation / Risk-Off, falling equities typically signal contracting demand and lower earnings estimates.',
    },
  },
  dfii10: {
    label: '10Y Real Yield',
    symbol: 'DFII10',
    source: 'FRED · DFII10',
    changeUnit: 'bps',
    description: 'The inflation-protected 10-year Treasury yield measures the real cost of capital after stripping out breakeven inflation.',
    regimeContext: {
      1: 'Stable real yields in Goldilocks keep discount rates supportive for duration and growth assets.',
      2: 'Rising real yields in Reflation raise the hurdle rate for valuations even as nominal growth improves.',
      3: 'Elevated real yields are a core stagflationary headwind, compressing multiples and tightening financial conditions.',
      4: 'Falling real yields in Deflation / Risk-Off reflect flight-to-safety demand and weakening growth expectations.',
    },
  },
  dxy: {
    label: 'US Dollar',
    symbol: 'DXY',
    source: 'Yahoo Finance · DX-Y.NYB',
    changeUnit: 'pct',
    description: 'The US Dollar Index measures the dollar against major peers and is a direct gauge of global dollar liquidity.',
    regimeContext: {
      1: 'A softening dollar in Goldilocks eases global financial conditions and supports cross-asset risk-taking.',
      2: 'A firm dollar alongside reflation often reflects US growth leadership and tightening global liquidity.',
      3: 'Dollar strength amplifies stagflationary pressure by tightening global liquidity and weighing on commodities and EM.',
      4: 'In Deflation / Risk-Off, a rising dollar usually marks a scramble for safe-haven cash.',
    },
  },
  vix: {
    label: 'Volatility',
    symbol: '^VIX',
    source: 'Yahoo Finance · ^VIX',
    changeUnit: 'pct',
    description: 'The CBOE Volatility Index prices 30-day implied volatility on S&P 500 options, serving as the market’s forward stress gauge.',
    regimeContext: {
      1: 'Subdued VIX readings in Goldilocks confirm low perceived tail risk beneath steady equity trends.',
      2: 'In Reflation, a calm VIX suggests markets are digesting higher rates without acute stress.',
      3: 'A rising VIX in Stagflationary Drift warns that equity risk is being repriced as real rates and margins bite.',
      4: 'Elevated VIX levels in Deflation / Risk-Off flag heightened hedging demand and balance-sheet stress.',
    },
  },
  gold: {
    label: 'Gold',
    symbol: 'GC=F',
    source: 'Yahoo Finance · GC=F',
    changeUnit: 'pct',
    description: 'Gold futures track bullion prices, a safe-haven and inflation hedge sensitive to real yields, dollar liquidity and risk-off demand.',
    regimeContext: {
      1: 'In Goldilocks, easing real yields and a softer dollar reduce headwinds for gold while calm markets limit safe-haven flows.',
      2: 'In Reflation, gold can act as an inflation hedge but competes with rising real yields and stronger growth.',
      3: 'In Stagflationary Drift, sticky inflation with softening growth typically makes gold a favored hedge against purchasing-power erosion.',
      4: 'In Deflation / Risk-Off, falling real yields and flight-to-safety demand tend to support gold as a defensive store of value.',
    },
  },
  btc: {
    label: 'Bitcoin',
    symbol: 'BTC-USD',
    source: 'Yahoo Finance · BTC-USD',
    changeUnit: 'pct',
    description: 'Bitcoin is a high-beta liquidity and risk-sentiment asset that often leads turns in global risk appetite.',
    regimeContext: {
      1: 'In Goldilocks, easing liquidity and firm risk appetite tend to support Bitcoin as a high-beta growth proxy.',
      2: 'In Reflation, Bitcoin can rally on reflationary liquidity but stays sensitive to rising real yields.',
      3: 'In Stagflationary Drift, Bitcoin’s sensitivity to real rates and dollar liquidity makes it a fast barometer of tightening conditions.',
      4: 'In Deflation / Risk-Off, Bitcoin typically behaves as a high-beta risk asset and sells off alongside equities.',
    },
  },
};

function compactUsd(value) {
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}k`;
  return `$${value.toFixed(0)}`;
}

function formatUsd(value) {
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function formatLevel(id, value) {
  if (!Number.isFinite(value)) return '—';
  if (id === 'btc') return compactUsd(value);
  if (id === 'gold') return formatUsd(value);
  if (id === 'dfii10') return `${value.toFixed(2)}%`;
  return value.toFixed(2);
}

function formatDelta(delta, unit) {
  if (delta == null || !Number.isFinite(delta)) return '—';
  const sign = delta > 0 ? '+' : '';
  if (unit === 'bps') {
    const mag = Math.abs(delta);
    const text = mag < 1 && mag > 0 ? delta.toFixed(1) : String(Math.round(delta));
    return `${sign}${text} bps`;
  }
  return `${sign}${r2(delta).toFixed(2)}%`;
}

function changeOf(rows, days, unit) {
  const roc = rateOfChange(rows, days);
  if (!roc) return { display: '—', value: null, direction: 'flat' };
  const raw = unit === 'bps' ? roc.deltaBps : roc.deltaPct;
  const value = r2(raw);
  return {
    display: formatDelta(raw, unit),
    value,
    direction: value > 0 ? 'up' : value < 0 ? 'down' : 'flat',
  };
}

function oneYearWindow(rows = []) {
  if (!rows.length) return [];
  const end = rows[rows.length - 1].date;
  const start = new Date(Date.parse(end + 'T00:00:00Z') - 370 * 86400000).toISOString().slice(0, 10);
  return rows
    .filter((r) => r.date >= start && Number.isFinite(r.value))
    .map((r) => ({ date: r.date, value: r4(r.value) }));
}

function buildItem(id, rows, quadrant) {
  const meta = TICKER_META[id];
  const history = oneYearWindow(rows);
  const available = history.length >= 2;
  const last = available ? history[history.length - 1].value : null;
  return {
    id,
    label: meta.label,
    symbol: meta.symbol,
    source: meta.source,
    changeUnit: meta.changeUnit,
    available,
    display: available ? formatLevel(id, last) : '--',
    value: available ? r4(last) : null,
    change1d: available ? changeOf(history, 1, meta.changeUnit) : { display: '--', value: null, direction: 'flat' },
    change30d: available ? changeOf(history, 30, meta.changeUnit) : { display: '--', value: null, direction: 'flat' },
    change90d: available ? changeOf(history, 90, meta.changeUnit) : { display: '--', value: null, direction: 'flat' },
    change1y: available ? changeOf(history, 365, meta.changeUnit) : { display: '--', value: null, direction: 'flat' },
    tooltip: available
      ? `${meta.description} ${meta.regimeContext[quadrant] || meta.regimeContext[1]}`
      : `${meta.description} Historical data is temporarily unavailable.`,
    history,
  };
}

/**
 * Compact market-pulse payload for the persistent Global Ticker Bar.
 * Derived strictly from series already loaded for the 4-hour macro regime
 * cache (plus the best-effort BTC-USD and Gold series), so no extra upstream calls.
 * Any missing or empty series degrades to `available: false` / '--' without
 * affecting the rest of the bar or the regime engine.
 */
export function buildTickerBar(data, state) {
  const quadrant = state?.regime?.quadrant ?? 3;
  const regime = state?.regime || {};
  const name = regime.name || 'Unavailable';
  const shortName = SHORT_REGIME_NAMES[name] || name;
  const score = regime.confidenceScore;

  const tactical = data?.tactical?.series || {};
  const indicators = data?.series || {};
  const btc = data?.btc?.series || [];
  const gold = data?.gold?.series || [];

  const byId = {
    sp500: buildItem('sp500', tactical.spy, quadrant),
    dfii10: buildItem('dfii10', indicators.dfii10, quadrant),
    dxy: buildItem('dxy', tactical.dxy, quadrant),
    vix: buildItem('vix', tactical.vix, quadrant),
    gold: buildItem('gold', gold, quadrant),
    btc: buildItem('btc', btc, quadrant),
  };

  return {
    asOf: data?.asOf || state?.asOf || null,
    dataMode: data?.dataMode || state?.dataMode || 'unknown',
    regime: {
      quadrant,
      code: regime.code || null,
      name,
      shortName,
      tone: regime.tone || 'neutral',
      confidenceScore: score,
      display: `Q${quadrant} · ${shortName} (${score != null ? score : '—'})`,
    },
    items: byId,
  };
}
