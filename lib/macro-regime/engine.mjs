import { INDICATORS, percentileOf, rateOfChange, sparklineWindow, daysBetween, shiftIso } from './data.mjs';

export const ENGINE_VERSION = '1.1.0';

export const QUADRANTS = {
  1: {
    code: 'Q1_GOLDOLOCKS',
    name: 'Goldilocks',
    subtitle: 'Growth firming, inflation expectations easing',
    tone: 'good',
  },
  2: {
    code: 'Q2_REFLATION',
    name: 'Reflation',
    subtitle: 'Growth and inflation expectations rising together',
    tone: 'warn',
  },
  3: {
    code: 'Q3_STAGFLATIONARY_DRIFT',
    name: 'Stagflationary Drift',
    subtitle: 'Growth or credit deteriorating with sticky inflation / restrictive real rates',
    tone: 'bad',
  },
  4: {
    code: 'Q4_DEFLATION_RISK_OFF',
    name: 'Deflation / Risk-Off',
    subtitle: 'Growth and inflation expectations both falling',
    tone: 'cold',
  },
};

export const THRESHOLDS = {
  copperGoldRise30dPct: 1.0,
  copperGoldRise90dPct: 2.0,
  copperGoldFall30dPct: -1.0,
  copperGoldFall90dPct: -2.0,
  copperGoldLowPercentile: 25,
  inflationRise30dBps: 5,
  inflationRise90dBps: 10,
  inflationFall30dBps: -5,
  inflationFall90dBps: -10,
  creditWiden30dBps: 10,
  creditWiden90dBps: 20,
  creditTighten30dBps: -10,
  realYieldHighPercentile: 80,
  liquidityContract30dPct: -1.0,
  liquidityExpand90dPct: 2.0,
  curveSteepen90dBps: 15,
};

const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);

export function formatDisplayValue(id, value) {
  if (value == null || !Number.isFinite(value)) return '—';
  switch (id) {
    case 'copper_gold': return `${value.toFixed(3)}×`;
    case 't10y2y': return `${Math.round(value * 100)} bps`;
    case 'dfii10': return `${value.toFixed(2)}%`;
    case 'bamlh0a0hy': return `${Math.round(value * 100)} bps`;
    case 'net_liquidity': return `$${value.toFixed(2)}T`;
    case 't5yifr': return `${value.toFixed(2)}%`;
    default: return String(r2(value));
  }
}

export function formatChange(id, change) {
  if (!change) return '—';
  const meta = INDICATORS.find((m) => m.id === id);
  if (meta.changeUnit === 'bps') {
    const bps = change.deltaBps;
    if (bps == null) return '—';
    return `${bps > 0 ? '+' : ''}${Math.round(bps)} bps`;
  }
  const pct = change.deltaPct;
  if (pct == null) return '—';
  return `${pct > 0 ? '+' : ''}${r2(pct)}%`;
}

function signOf(value, pos, neg) {
  if (value > pos) return 'rising';
  if (value < neg) return 'falling';
  return 'flat';
}

const ppStr = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${r2(v)} pp`);
const pctStr = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${r2(v)}%`);

function ratioSeries(a = [], b = []) {
  const mapB = new Map(b.map((r) => [r.date, r.value]));
  return a
    .filter((r) => mapB.has(r.date) && mapB.get(r.date) > 0)
    .map((r) => ({ date: r.date, value: r.value / mapB.get(r.date) }));
}

const TACTICAL_TONE = {
  Tightening: 'warn',
  Easing: 'good',
  'Risk-On': 'good',
  'Flight to Safety': 'bad',
  Calm: 'good',
  Elevated: 'warn',
  Stressed: 'bad',
  Broadening: 'good',
  'Narrow/Stressed': 'bad',
  Neutral: 'neutral',
};

/**
 * Evaluate the 4 secondary tactical confirmation signals from daily closes.
 * Pure and deterministic — no network or LLM calls.
 */
export function evaluateTacticalInternals(data) {
  const s = data?.series || {};
  const sources = data?.sources || {};
  const asOf = data?.asOf || new Date().toISOString().slice(0, 10);
  const spark = (rows) => sparklineWindow(rows, 90, 36);

  // 1. US Dollar — 90d rate of change classifies liquidity tightening / easing
  const dxyRows = s.dxy || [];
  const dxyLast = dxyRows.length ? r2(dxyRows[dxyRows.length - 1].value) : null;
  const dxy30 = rateOfChange(dxyRows, 30)?.deltaPct ?? null;
  const dxy90 = rateOfChange(dxyRows, 90)?.deltaPct ?? null;
  const dxyStatus = dxy90 == null ? 'Neutral'
    : dxy90 > 2 ? 'Tightening' : dxy90 < -2 ? 'Easing' : 'Neutral';

  // 2. Credit vs. Duration — HYG 30d return minus TLT 30d return (percentage points)
  const hyg30 = rateOfChange(s.hyg || [], 30)?.deltaPct ?? null;
  const tlt30 = rateOfChange(s.tlt || [], 30)?.deltaPct ?? null;
  const hyg90 = rateOfChange(s.hyg || [], 90)?.deltaPct ?? null;
  const tlt90 = rateOfChange(s.tlt || [], 90)?.deltaPct ?? null;
  const riskAppetite30 = hyg30 != null && tlt30 != null ? r2(hyg30 - tlt30) : null;
  const riskAppetite90 = hyg90 != null && tlt90 != null ? r2(hyg90 - tlt90) : null;
  const hyTltRatio = ratioSeries(s.hyg, s.tlt);
  const hyTltLast = hyTltRatio.length ? r2(hyTltRatio[hyTltRatio.length - 1].value) : null;
  const riskStatus = riskAppetite30 == null ? 'Neutral'
    : riskAppetite30 > 0 ? 'Risk-On' : riskAppetite30 < 0 ? 'Flight to Safety' : 'Neutral';

  // 3. Volatility Regime — VIX level + 30d % change
  const vixRows = s.vix || [];
  const vixLast = vixRows.length ? r2(vixRows[vixRows.length - 1].value) : null;
  const vix30 = rateOfChange(vixRows, 30)?.deltaPct ?? null;
  const vix90 = rateOfChange(vixRows, 90)?.deltaPct ?? null;
  const vixStatus = vixLast == null ? 'Neutral'
    : vixLast < 18 ? 'Calm' : vixLast <= 25 ? 'Elevated' : 'Stressed';

  // 4. Risk Breadth — IWM 90d return minus SPY 90d return (percentage points)
  const iwm90 = rateOfChange(s.iwm || [], 90)?.deltaPct ?? null;
  const spy90 = rateOfChange(s.spy || [], 90)?.deltaPct ?? null;
  const iwm30 = rateOfChange(s.iwm || [], 30)?.deltaPct ?? null;
  const spy30 = rateOfChange(s.spy || [], 30)?.deltaPct ?? null;
  const breadth90 = iwm90 != null && spy90 != null ? r2(iwm90 - spy90) : null;
  const breadth30 = iwm30 != null && spy30 != null ? r2(iwm30 - spy30) : null;
  const iwmSpyRatio = ratioSeries(s.iwm, s.spy);
  const iwmSpyLast = iwmSpyRatio.length ? r2(iwmSpyRatio[iwmSpyRatio.length - 1].value) : null;
  const breadthStatus = breadth90 == null ? 'Neutral'
    : breadth90 > 1.5 ? 'Broadening' : breadth90 < -1.5 ? 'Narrow/Stressed' : 'Neutral';

  const signal = (o) => ({ ...o, tone: TACTICAL_TONE[o.status] || 'neutral' });

  return {
    asOf,
    dataMode: data?.dataMode || 'unknown',
    sourceDetail: data?.sourceDetail || null,
    fallbackReason: data?.fallbackReason || null,
    signals: [
      signal({
        id: 'dxy',
        name: 'US Dollar (DXY)',
        label: 'Global Liquidity Tightening',
        display: dxyLast == null ? '—' : dxyLast.toFixed(2),
        value: dxyLast,
        status: dxyStatus,
        source: sources.dxy || 'Yahoo Finance · DX-Y.NYB',
        detail: `90d RoC ${pctStr(dxy90)} · 30d RoC ${pctStr(dxy30)}`,
        primary: { label: '30D', display: pctStr(dxy30), value: dxy30 == null ? null : r2(dxy30) },
        secondary: { label: '90D', display: pctStr(dxy90), value: dxy90 == null ? null : r2(dxy90) },
        change30d: { display: pctStr(dxy30), value: dxy30 == null ? null : r2(dxy30) },
        change90d: { display: pctStr(dxy90), value: dxy90 == null ? null : r2(dxy90) },
        evidence: { dxy: dxyLast, change30dPct: dxy30 == null ? null : r2(dxy30), change90dPct: dxy90 == null ? null : r2(dxy90) },
        sparkline: spark(dxyRows),
      }),
      signal({
        id: 'hyg_tlt',
        name: 'HYG / TLT Ratio',
        label: 'Risk Appetite vs. Safety',
        display: hyTltLast == null ? '—' : `${hyTltLast.toFixed(3)}×`,
        value: hyTltLast,
        status: riskStatus,
        source: 'Yahoo Finance · HYG / TLT',
        detail: `HYG ${pctStr(hyg30)} vs TLT ${pctStr(tlt30)} (30d)`,
        primary: { label: '30D', display: ppStr(riskAppetite30), value: riskAppetite30 },
        secondary: { label: '90D', display: ppStr(riskAppetite90), value: riskAppetite90 },
        change30d: { display: ppStr(riskAppetite30), value: riskAppetite30 },
        change90d: { display: ppStr(riskAppetite90), value: riskAppetite90 },
        evidence: { hygReturn30dPct: hyg30 == null ? null : r2(hyg30), tltReturn30dPct: tlt30 == null ? null : r2(tlt30), spread30dPp: riskAppetite30 },
        sparkline: spark(hyTltRatio),
      }),
      signal({
        id: 'vix',
        name: 'Volatility Regime (^VIX)',
        label: 'Options-Implied Stress',
        display: vixLast == null ? '—' : vixLast.toFixed(2),
        value: vixLast,
        status: vixStatus,
        source: 'Yahoo Finance · ^VIX',
        detail: `Level ${vixLast?.toFixed(2) ?? '—'} · 30d RoC ${pctStr(vix30)}`,
        primary: { label: '30D', display: pctStr(vix30), value: vix30 == null ? null : r2(vix30) },
        secondary: { label: '90D', display: pctStr(vix90), value: vix90 == null ? null : r2(vix90) },
        change30d: { display: pctStr(vix30), value: vix30 == null ? null : r2(vix30) },
        change90d: { display: pctStr(vix90), value: vix90 == null ? null : r2(vix90) },
        evidence: { vix: vixLast, change30dPct: vix30 == null ? null : r2(vix30) },
        sparkline: spark(vixRows),
      }),
      signal({
        id: 'iwm_spy',
        name: 'IWM / SPY Ratio',
        label: 'Small vs. Large Cap',
        display: iwmSpyLast == null ? '—' : `${iwmSpyLast.toFixed(3)}×`,
        value: iwmSpyLast,
        status: breadthStatus,
        source: 'Yahoo Finance · IWM / SPY',
        detail: `IWM ${pctStr(iwm90)} vs SPY ${pctStr(spy90)} (90d)`,
        primary: { label: '90D', display: ppStr(breadth90), value: breadth90 },
        secondary: { label: '30D', display: ppStr(breadth30), value: breadth30 },
        change30d: { display: ppStr(breadth30), value: breadth30 },
        change90d: { display: ppStr(breadth90), value: breadth90 },
        evidence: { iwmReturn90dPct: iwm90 == null ? null : r2(iwm90), spyReturn90dPct: spy90 == null ? null : r2(spy90), spread90dPp: breadth90 },
        sparkline: spark(iwmSpyRatio),
      }),
    ],
  };
}

/**
 * Pure, deterministic regime evaluation. No network calls, no LLM calls.
 * Input: normalized 10y indicator series from data.mjs (or fixtures in tests).
 * Output: structured JSON state consumed by both the UI and the briefing LLM.
 */
export function evaluateRegime(data) {
  const series = data?.series || {};
  const asOf = data?.asOf || new Date().toISOString().slice(0, 10);
  const indicators = [];
  const m = {};

  for (const meta of INDICATORS) {
    const rows = series[meta.id] || [];
    const last = rows.length ? rows[rows.length - 1] : null;
    const value = last?.value ?? null;
    const change30d = rateOfChange(rows, 30);
    const change90d = rateOfChange(rows, 90);
    const percentile10y = percentileOf(rows, value);
    const direction = meta.changeUnit === 'bps'
      ? signOf(change30d?.deltaBps ?? 0, 4, -4)
      : signOf(change30d?.deltaPct ?? 0, 1, -1);
    const item = {
      id: meta.id,
      name: meta.name,
      label: meta.label,
      source: meta.source,
      unit: meta.unit,
      display: formatDisplayValue(meta.id, value),
      value: r2(value),
      changeUnit: meta.changeUnit,
      change30d: {
        display: formatChange(meta.id, change30d),
        value: meta.changeUnit === 'bps' ? r1(change30d?.deltaBps) : r2(change30d?.deltaPct),
        fromDate: change30d?.fromDate ?? null,
        toDate: change30d?.toDate ?? null,
      },
      change90d: {
        display: formatChange(meta.id, change90d),
        value: meta.changeUnit === 'bps' ? r1(change90d?.deltaBps) : r2(change90d?.deltaPct),
        fromDate: change90d?.fromDate ?? null,
        toDate: change90d?.toDate ?? null,
      },
      percentile10y,
      percentileBand: percentile10y == null ? 'n/a'
        : percentile10y >= 80 ? 'elevated'
        : percentile10y <= 20 ? 'depressed'
        : 'neutral',
      direction,
      historyNote: data?.historyNotes?.[meta.id] || null,
      sparkline: sparklineWindow(rows, 90, 60),
    };
    indicators.push(item);
    m[meta.id] = item;
  }

  const cg30 = m.copper_gold.change30d.value;
  const cg90 = m.copper_gold.change90d.value;
  const inf30 = m.t5yifr.change30d.value;
  const inf90 = m.t5yifr.change90d.value;
  const hy30 = m.bamlh0a0hy.change30d.value;
  const hy90 = m.bamlh0a0hy.change90d.value;
  const curve90 = m.t10y2y.change90d.value;
  const liq30 = m.net_liquidity.change30d.value;
  const liq90 = m.net_liquidity.change90d.value;
  const realPct = m.dfii10.percentile10y;

  const T = THRESHOLDS;
  const cgRising = cg30 > T.copperGoldRise30dPct || cg90 > T.copperGoldRise90dPct;
  const cgFalling = cg30 < T.copperGoldFall30dPct || cg90 < T.copperGoldFall90dPct;
  const infRising = inf30 > T.inflationRise30dBps || inf90 > T.inflationRise90dBps;
  const infFalling = inf30 < T.inflationFall30dBps || inf90 < T.inflationFall90dBps;
  const creditWidening = hy30 > T.creditWiden30dBps || hy90 > T.creditWiden90dBps;
  const realYieldHigh = realPct != null && realPct > T.realYieldHighPercentile;

  // Quadrant evaluation in priority order: Q3 (risk/stagflation) first.
  const rulesFired = [];
  let quadrant = null;
  let fallbackUsed = false;

  if ((cgFalling || creditWidening) && (infRising || realYieldHigh)) {
    quadrant = 3;
    rulesFired.push('(Copper/Gold falling OR HY spreads widening) AND (5Y5Y rising OR 10Y real yield > 80th pct)');
  } else if (cgRising && infFalling) {
    quadrant = 1;
    rulesFired.push('Copper/Gold rising AND 5Y5Y inflation falling');
  } else if (cgRising && infRising) {
    quadrant = 2;
    rulesFired.push('Copper/Gold rising AND 5Y5Y inflation rising');
  } else if (cgFalling && infFalling) {
    quadrant = 4;
    rulesFired.push('Copper/Gold falling AND 5Y5Y inflation falling');
  } else {
    // Signals are mixed: pick the closest quadrant deterministically.
    fallbackUsed = true;
    if (creditWidening || realYieldHigh) quadrant = 3;
    else if (infRising) quadrant = 2;
    else if (cgFalling) quadrant = 4;
    else quadrant = 1;
    rulesFired.push(`Mixed primary signals — nearest quadrant by stress/inflation priority (${QUADRANTS[quadrant].name})`);
  }

  const divergences = detectDivergences({ m, cg30, cg90, inf30, inf90, hy30, hy90, curve90, liq30, liq90, realPct, T });

  // Confidence: direction agreement across 30d/90d + corroborating plumbing/credit/curve signals.
  const breakdown = confidenceBreakdown(quadrant, m, divergences, fallbackUsed, T);
  const confidenceScore = breakdown.score;

  const q = QUADRANTS[quadrant];
  const regime = {
    quadrant,
    code: q.code,
    name: q.name,
    subtitle: q.subtitle,
    tone: q.tone,
    confidenceScore,
    confidenceLabel: confidenceScore >= 75 ? 'High' : confidenceScore >= 60 ? 'Moderate' : 'Low',
    fallbackUsed,
    rulesFired,
    rationale: buildRationale(quadrant, m, realYieldHigh),
    invalidationThresholds: buildInvalidationThresholds(quadrant, m, T),
  };

  return {
    engineVersion: ENGINE_VERSION,
    evaluatedAt: new Date().toISOString(),
    asOf,
    dataMode: data?.dataMode || 'unknown',
    sourceDetail: data?.sourceDetail || null,
    fallbackReason: data?.fallbackReason || null,
    historyNotes: data?.historyNotes || {},
    thresholds: T,
    indicators,
    tacticalInternals: evaluateTacticalInternals(data.tactical),
    regime,
    divergences,
  };
}

function detectDivergences(ctx) {
  const { m, cg30, cg90, inf30, inf90, hy30, hy90, curve90, liq30, liq90, realPct, T } = ctx;
  const out = [];

  if (liq30 < T.liquidityContract30dPct && realPct > T.realYieldHighPercentile) {
    out.push({
      id: 'LIQUIDITY_TIGHTENING_DIVERGENCE',
      name: 'Liquidity Tightening Divergence',
      severity: 'high',
      description: `Net liquidity is contracting (${m.net_liquidity.change30d.display} 30d) while 10Y real yields sit at the ${realPct}th percentile — restrictive plumbing against a ${m.copper_gold.direction} growth proxy.`,
      evidence: { netLiquidityChange30dPct: liq30, realYieldPercentile10y: realPct },
    });
  }
  // Growth is structurally weak (30d RoC OR depressed 10Y percentile) while credit
  // is tightening — liquidity / equity beta masking industrial softness. The
  // percentile leg prevents a flattened 30d rolling window from hiding the base effect.
  const cgLowPercentile = m.copper_gold.percentile10y != null
    && m.copper_gold.percentile10y < T.copperGoldLowPercentile;
  if ((cg30 < T.copperGoldFall30dPct || cgLowPercentile) && hy30 < T.creditTighten30dBps) {
    const growthEvidence = cg30 < T.copperGoldFall30dPct
      ? `Copper/Gold is falling (${m.copper_gold.change30d.display} 30d)`
      : `Copper/Gold sits at the P${m.copper_gold.percentile10y} 10-year percentile despite a flat 30d window (${m.copper_gold.change30d.display})`;
    out.push({
      id: 'GROWTH_VS_CREDIT_DIVERGENCE',
      name: 'Growth vs. Credit Divergence',
      severity: 'high',
      description: `${growthEvidence} while HY spreads tighten (${m.bamlh0a0hy.change30d.display} 30d) — credit is refusing to confirm industrial weakness. Expanding Net Liquidity (${m.net_liquidity.change30d.display} 30d) or equity beta may be temporarily masking the deterioration.`,
      evidence: {
        copperGoldChange30dPct: cg30,
        copperGoldPercentile10y: m.copper_gold.percentile10y,
        copperGoldLowPercentile: cgLowPercentile,
        hySpreadChange30dBps: hy30,
        netLiquidityChange30dPct: liq30,
      },
    });
  }
  if (hy30 > T.creditWiden30dBps && (cg30 > T.copperGoldRise30dPct || cg90 > T.copperGoldRise90dPct)) {
    out.push({
      id: 'CREDIT_VS_GROWTH_DIVERGENCE',
      name: 'Credit vs. Growth Divergence',
      severity: 'high',
      description: `HY spreads are widening (${m.bamlh0a0hy.change30d.display} 30d) even as Copper/Gold rises (${m.copper_gold.change30d.display} 30d) — default stress is not confirming the growth signal.`,
      evidence: { hySpreadChange30dBps: hy30, copperGoldChange30dPct: cg30 },
    });
  }
  if (curve90 > T.curveSteepen90dBps && (cg30 < T.copperGoldFall30dPct || cg90 < T.copperGoldFall90dPct)) {
    out.push({
      id: 'CURVE_VS_GROWTH_DIVERGENCE',
      name: 'Curve vs. Growth Divergence',
      severity: 'medium',
      description: `The 10Y−2Y curve steepened ${m.t10y2y.change90d.display} over 90d while Copper/Gold fell (${m.copper_gold.change90d.display}) — curve bull steepening may be discounting slowdown rather than re-acceleration.`,
      evidence: { curveChange90dBps: curve90, copperGoldChange90dPct: cg90 },
    });
  }
  if (liq90 > T.liquidityExpand90dPct && hy30 > T.creditWiden30dBps) {
    out.push({
      id: 'LIQUIDITY_VS_CREDIT_DIVERGENCE',
      name: 'Liquidity vs. Credit Divergence',
      severity: 'medium',
      description: `Net liquidity expanded ${m.net_liquidity.change90d.display} over 90d while HY spreads widened ${m.bamlh0a0hy.change30d.display} over 30d — incremental reserves are not reaching risk credit.`,
      evidence: { netLiquidityChange90dPct: liq90, hySpreadChange30dBps: hy30 },
    });
  }
  if (inf90 > T.inflationRise90dBps && realPct > T.realYieldHighPercentile) {
    out.push({
      id: 'INFLATION_PREMIUM_STRESS',
      name: 'Inflation Premium Stress',
      severity: 'medium',
      description: `5Y5Y forward inflation rose ${m.t5yifr.change90d.display} over 90d with 10Y real yields at the ${realPct}th percentile — term premium and inflation risk are being repriced simultaneously.`,
      evidence: { inflationChange90dBps: inf90, realYieldPercentile10y: realPct },
    });
  }
  if (inf30 > T.inflationRise30dBps && inf90 < T.inflationFall90dBps) {
    out.push({
      id: 'INFLATION_WHIPSANT',
      name: 'Inflation Expectation Whipsaw',
      severity: 'low',
      description: `5Y5Y is up ${m.t5yifr.change30d.display} over 30d after falling ${m.t5yifr.change90d.display} over 90d — the inflation anchor is unstable near the turn.`,
      evidence: { inflationChange30dBps: inf30, inflationChange90dBps: inf90 },
    });
  }
  return out;
}

function buildRationale(quadrant, m, realYieldHigh) {
  const cg = `${m.copper_gold.name} ${m.copper_gold.change30d.display} (30d), ${m.copper_gold.change90d.display} (90d)`;
  const inf = `${m.t5yifr.name} ${m.t5yifr.change30d.display} (30d), ${m.t5yifr.change90d.display} (90d)`;
  const hy = `HY spreads ${m.bamlh0a0hy.change30d.display} (30d)`;
  const real = `10Y real yield ${m.dfii10.display} at ${m.dfii10.percentile10y}th 10y percentile`;
  if (quadrant === 1) return [cg, inf, hy, real];
  if (quadrant === 2) return [cg, inf, `Net liquidity ${m.net_liquidity.change30d.display} (30d)`, hy];
  if (quadrant === 3) return [cg, inf, hy, realYieldHigh ? real : `10Y−2Y curve ${m.t10y2y.display}`];
  return [cg, inf, hy, `10Y−2Y curve ${m.t10y2y.change90d.display} (90d)`];
}

function buildInvalidationThresholds(quadrant, m, T) {
  const cgNow = m.copper_gold.change30d.display;
  const infNow = m.t5yifr.change30d.display;
  const hyNow = m.bamlh0a0hy.change30d.display;
  if (quadrant === 1) return [
    `Copper/Gold 30d RoC falls below ${T.copperGoldFall30dPct}% (currently ${cgNow}) — growth leadership breaks`,
    `5Y5Y 30d RoC rises above +${T.inflationRise30dBps} bps (currently ${infNow}) — shifts to Reflation`,
  ];
  if (quadrant === 2) return [
    `5Y5Y 30d RoC falls below ${T.inflationFall30dBps} bps (currently ${infNow}) — shifts to Goldilocks`,
    `HY spread 30d RoC widens beyond +${T.creditWiden30dBps} bps (currently ${hyNow}) with Copper/Gold below ${T.copperGoldFall30dPct}% — shifts to Stagflationary Drift`,
  ];
  if (quadrant === 3) return [
    `Copper/Gold 30d RoC exceeds +${T.copperGoldRise30dPct}% AND HY spreads tighten more than ${T.creditWiden30dBps} bps — stress unwinds`,
    `10Y real yield percentile drops below ${T.realYieldHighPercentile} (currently ${m.dfii10.percentile10y}) AND 5Y5Y 30d RoC below ${T.inflationFall30dBps} bps — restraint eases`,
  ];
  return [
    `Copper/Gold 30d RoC rises above +${T.copperGoldRise30dPct}% (currently ${cgNow}) — growth re-accelerates`,
    `5Y5Y 30d RoC rises above +${T.inflationRise30dBps} bps (currently ${infNow}) — deflation call invalidated`,
  ];
}

/**
 * Attribute the confidence score to individual indicators so a 7-day delta can
 * identify which specific series drove the largest conviction change.
 */
export function confidenceBreakdown(quadrant, m, divergences = [], fallbackUsed = false, T = THRESHOLDS) {
  const contributions = Object.fromEntries(INDICATORS.map((meta) => [meta.id, 0]));
  const cg30 = m.copper_gold.change30d.value;
  const cg90 = m.copper_gold.change90d.value;
  const inf30 = m.t5yifr.change30d.value;
  const inf90 = m.t5yifr.change90d.value;
  const hy30 = m.bamlh0a0hy.change30d.value;
  const curve90 = m.t10y2y.change90d.value;
  const liq30 = m.net_liquidity.change30d.value;
  const realPct = m.dfii10.percentile10y;

  if (cg30 != null && cg90 != null && Math.sign(cg30) === Math.sign(cg90) && Math.abs(cg30) >= 1) {
    contributions.copper_gold += 10;
  }
  if (inf30 != null && inf90 != null && Math.sign(inf30) === Math.sign(inf90) && Math.abs(inf30) >= 5) {
    contributions.t5yifr += 10;
  }
  if (quadrant === 1) {
    if (hy30 < -5) contributions.bamlh0a0hy += 8;
    if (curve90 > 5) contributions.t10y2y += 6;
    if (liq30 > 0) contributions.net_liquidity += 4;
    if (realPct < 80) contributions.dfii10 += 5;
  } else if (quadrant === 2) {
    if (hy30 < 5) contributions.bamlh0a0hy += 7;
    if (curve90 > 5) contributions.t10y2y += 6;
    if (liq30 > 0) contributions.net_liquidity += 4;
  } else if (quadrant === 3) {
    if (hy30 > 5) contributions.bamlh0a0hy += 8;
    if (realPct > T.realYieldHighPercentile) contributions.dfii10 += 8;
    if (liq30 < 0) contributions.net_liquidity += 6;
  } else {
    if (hy30 > 5) contributions.bamlh0a0hy += 7;
    if (curve90 < -5) contributions.t10y2y += 6;
    if (realPct < 60) contributions.dfii10 += 4;
  }

  const divergencePenalty = Math.min(12, divergences.reduce((s, d) => s + (d.severity === 'high' ? 5 : 3), 0));
  const fallbackPenalty = fallbackUsed ? 10 : 0;
  const score = Math.max(35, Math.min(96, Math.round(
    52 + Object.values(contributions).reduce((a, b) => a + b, 0) - divergencePenalty - fallbackPenalty
  )));
  return { contributions, divergencePenalty, fallbackPenalty, score };
}

// Rebuild a historical input snapshot by cutting each fetched series at `days` ago.
export function sliceDataAsOf(data, days = 7) {
  const cutoff = shiftIso(data?.asOf || new Date().toISOString().slice(0, 10), -days);
  const series = {};
  for (const [id, rows] of Object.entries(data?.series || {})) {
    series[id] = (rows || []).filter((r) => r.date <= cutoff);
  }
  return { ...data, asOf: cutoff, series };
}

/**
 * Compare the current regime state against the same deterministic engine run
 * on history truncated 7 days earlier. Returns a compact structured delta for
 * the UI pill and the LLM shift-summary call.
 */
export function buildRegimeShiftDelta(data, currentState, days = 7) {
  const priorData = sliceDataAsOf(data, days);
  const priorState = evaluateRegime(priorData);
  const cur = currentState.regime;
  const prev = priorState.regime;
  const priorInd = Object.fromEntries(priorState.indicators.map((i) => [i.id, i]));
  const curM = Object.fromEntries(currentState.indicators.map((i) => [i.id, i]));
  const prevM = priorInd;

  const curBreak = confidenceBreakdown(cur.quadrant, curM, currentState.divergences, cur.fallbackUsed);
  const prevBreak = confidenceBreakdown(prev.quadrant, prevM, priorState.divergences, prev.fallbackUsed);

  let driverId = INDICATORS[0].id;
  let driverContributionDelta = 0;
  for (const meta of INDICATORS) {
    const d = curBreak.contributions[meta.id] - prevBreak.contributions[meta.id];
    if (Math.abs(d) > Math.abs(driverContributionDelta)) {
      driverContributionDelta = d;
      driverId = meta.id;
    }
  }
  // Tie-break on largest 30d RoC move when no confidence rule crossed.
  if (driverContributionDelta === 0) {
    let bestMove = -Infinity;
    for (const meta of INDICATORS) {
      const curVal = curM[meta.id]?.change30d?.value ?? 0;
      const prevVal = prevM[meta.id]?.change30d?.value ?? 0;
      const move = Math.abs(curVal - prevVal);
      if (move > bestMove) { bestMove = move; driverId = meta.id; }
    }
  }

  const d = curM[driverId];
  const p = prevM[driverId];
  return {
    days,
    asOf: currentState.asOf,
    priorAsOf: priorData.asOf,
    currentQuadrant: cur.quadrant,
    currentRegimeName: cur.name,
    priorQuadrant: prev.quadrant,
    priorRegimeName: prev.name,
    shifted: cur.quadrant !== prev.quadrant,
    currentConfidence: cur.confidenceScore,
    priorConfidence: prev.confidenceScore,
    convictionDelta: cur.confidenceScore - prev.confidenceScore,
    driver: {
      id: driverId,
      name: d.name,
      display: d.display,
      priorDisplay: p.display,
      change30dDisplay: d.change30d.display,
      priorChange30dDisplay: p.change30d.display,
      percentile10y: d.percentile10y,
      priorPercentile10y: p.percentile10y,
      contributionDelta: driverContributionDelta,
    },
    divergenceCountDelta: currentState.divergences.length - priorState.divergences.length,
    priorDivergences: priorState.divergences.map((x) => x.name),
  };
}
