import { fetchChart } from './yahoo.mjs';
import { analyzeSymbol } from './analyze.mjs';

function round(n, d = 2) {
  if (n == null || Number.isNaN(n) || !Number.isFinite(n)) return null;
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
}

function pct(a, b) {
  if (a == null || b == null || b === 0) return null;
  return ((a - b) / b) * 100;
}

function last(arr) { return arr[arr.length - 1]; }

function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

const MACRO_ASSETS = [
  { symbol: '^GSPC', label: 'S&P 500', role: 'US large-cap risk' },
  { symbol: '^NDX', label: 'Nasdaq 100', role: 'Growth/tech risk' },
  { symbol: '^RUT', label: 'Russell 2000', role: 'US small-cap/risk breadth' },
  { symbol: '^VIX', label: 'VIX', role: 'Implied equity volatility / fear gauge' },
  { symbol: '^TNX', label: 'US 10Y Yield', role: 'Long-term rates / discount rate' },
  { symbol: '^IRX', label: 'US 13W T-Bill', role: 'Cash rate / policy anchor' },
  { symbol: 'DX-Y.NYB', label: 'US Dollar Index', role: 'USD strength / global liquidity' },
  { symbol: 'GC=F', label: 'Gold', role: 'Defensive / inflation hedge / real-rate signal' },
  { symbol: 'CL=F', label: 'WTI Crude Oil', role: 'Energy / inflation input' },
  { symbol: 'BTC-USD', label: 'Bitcoin', role: 'Speculative liquidity / risk appetite' },
  { symbol: 'TLT', label: 'TLT (20Y+ Treasuries)', role: 'Duration / recession-hedge bid' },
  { symbol: 'HYG', label: 'HYG (High Yield Credit)', role: 'Credit risk appetite' },
];

export async function analyzeMacro() {
  const results = [];
  for (const asset of MACRO_ASSETS) {
    try {
      const { meta, bars } = await fetchChart(asset.symbol, '1y', '1d');
      const analysis = analyzeSymbol({ symbol: asset.symbol, bars, meta, summary: null });
      results.push({ ...asset, ok: true, analysis });
    } catch (e) {
      results.push({ ...asset, ok: false, error: e.message || String(e) });
    }
  }

  const by = Object.fromEntries(results.filter((r) => r.ok).map((r) => [r.symbol, r]));
  const get = (s) => by[s]?.analysis;
  const gspc = get('^GSPC');
  const ndx = get('^NDX');
  const rut = get('^RUT');
  const vix = get('^VIX');
  const tnx = get('^TNX');
  const irx = get('^IRX');
  const dxy = get('DX-Y.NYB');
  const gold = get('GC=F');
  const oil = get('CL=F');
  const btc = get('BTC-USD');
  const tlt = get('TLT');
  const hyg = get('HYG');

  const signals = buildMacroSignals({ gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, btc, tlt, hyg });
  const regime = buildRegime({ gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, tlt, hyg, signals });
  const opportunities = buildOpportunities({ gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, tlt, hyg, signals, regime });
  const risks = buildRisks({ gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, tlt, hyg, signals, regime });

  return {
    asOf: new Date().toISOString(),
    regime,
    signals,
    opportunities,
    risks,
    assets: results.map((r) => ({
      symbol: r.symbol,
      label: r.label,
      role: r.role,
      ok: r.ok,
      error: r.error || null,
      snapshot: r.ok ? snapshot(r.analysis) : null,
    })),
    methodology: {
      note: 'Macro view is a transparent heuristic synthesis of market proxies (equities, rates, dollar, commodities, credit, volatility). "Likelihood" values are scenario probabilities inferred from these signals, not forecasts or certainties. They are meant to prioritize attention, not to be used as precise probabilities.',
      inputs: MACRO_ASSETS.map((a) => `${a.symbol} (${a.label})`),
    },
  };
}

function snapshot(a) {
  return {
    price: a.price,
    change1dPct: a.change1dPct,
    returns: a.metrics?.returns,
    trend: a.trend?.regime,
    rsi14: a.metrics?.rsi14,
    annualizedVolPct: a.metrics?.annualizedVolPct,
    currentDrawdownPct: a.metrics?.currentDrawdownPct,
    distanceToSma200Pct: a.metrics?.distanceToSma200Pct,
  };
}

function buildMacroSignals({ gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, btc, tlt, hyg }) {
  const sig = [];

  // Equity trend / breadth
  if (gspc) {
    const up = gspc.price > (gspc.metrics.sma200 ?? Infinity);
    sig.push({
      name: 'US equity trend',
      value: gspc.trend?.regime,
      detail: `S&P 500 is ${up ? 'above' : 'below'} its 200-day SMA (${round(gspc.metrics.distanceToSma200Pct)}% distance), 1M ${round(gspc.metrics.returns.m1)}%, 3M ${round(gspc.metrics.returns.m3)}%.`,
      tone: up ? 'positive' : 'negative',
    });
  }
  if (rut && gspc) {
    const breadth = (rut.metrics.returns.m3 ?? 0) - (gspc.metrics.returns.m3 ?? 0);
    sig.push({
      name: 'Risk breadth (small vs large cap)',
      value: round(breadth),
      detail: `Russell 2000 3M return minus S&P 500 3M return = ${round(breadth)} pp. ${breadth > 1 ? 'Broader participation (healthier).' : breadth < -1 ? 'Narrow leadership (fragile).' : 'Neutral breadth.'}`,
      tone: breadth > 1 ? 'positive' : breadth < -1 ? 'caution' : 'neutral',
    });
  }
  if (ndx && gspc) {
    const growthTilt = (ndx.metrics.returns.m1 ?? 0) - (gspc.metrics.returns.m1 ?? 0);
    sig.push({
      name: 'Growth/tech leadership',
      value: round(growthTilt),
      detail: `Nasdaq 100 1M minus S&P 500 1M = ${round(growthTilt)} pp. ${growthTilt > 1 ? 'Growth leading (risk-on / duration-sensitive bid).' : growthTilt < -1 ? 'Growth lagging (rates/defensives pressure).' : 'No strong tilt.'}`,
      tone: growthTilt < -3 ? 'caution' : 'neutral',
    });
  }

  // Volatility
  if (vix) {
    const v = vix.price;
    const tone = v < 15 ? 'complacent' : v < 20 ? 'calm' : v < 28 ? 'elevated' : 'stressed';
    sig.push({
      name: 'Volatility regime (VIX)',
      value: round(v),
      detail: `VIX at ${round(v)} (${tone}). 1M change ${round(vix.metrics.returns.m1)}%. Higher VIX means options markets are pricing larger swings.`,
      tone: v > 25 ? 'caution' : v < 15 ? 'neutral' : 'neutral',
    });
  }

  // Rates
  if (tnx) {
    const level = tnx.price; // ^TNX is yield * 10 in some feeds? actually it's yield in percent units (e.g., 42.5 = 4.25%) in Yahoo chart; but meta shows regularMarketPrice in same units. We'll detect.
    // Yahoo ^TNX quotes are usually like 4.25 (percent) in recent API but sometimes 42.5 historically; normalize heuristically.
    const yieldPct = level > 20 ? level / 10 : level;
    const m1 = tnx.metrics.returns.m1;
    sig.push({
      name: 'US 10Y yield',
      value: round(yieldPct, 3),
      detail: `10Y yield ~${round(yieldPct, 2)}%. 1M move ${round(m1)}% (${m1 > 3 ? 'rising yields = tightening financial conditions' : m1 < -3 ? 'falling yields = easing/growth scare' : 'stable'}).`,
      tone: Math.abs(m1 ?? 0) > 8 ? 'caution' : 'neutral',
      meta: {
        yieldPct: round(yieldPct, 3),
        move1MPct: m1 == null ? null : round(m1, 2),
        direction: m1 == null ? 'unknown' : m1 > 3 ? 'rising' : m1 < -3 ? 'falling' : 'stable',
      },
    });
  }
  if (irx) {
    const shortPct = irx.price > 20 ? irx.price / 10 : irx.price;
    const m1 = irx.metrics.returns.m1;
    sig.push({
      name: 'US 13W T-bill yield',
      value: round(shortPct, 3),
      detail: `13-week T-bill yield ~${round(shortPct, 2)}%. 1M move ${round(m1)}%. This is the closest public proxy for the yield SGOV/BIL-style holdings roll into.`,
      tone: 'neutral',
      meta: {
        yieldPct: round(shortPct, 3),
        move1MPct: m1 == null ? null : round(m1, 2),
        direction: m1 == null ? 'unknown' : m1 > 5 ? 'rising' : m1 < -5 ? 'falling' : 'stable',
      },
    });
  }
  if (irx && tnx) {
    const shortPct = irx.price > 20 ? irx.price / 10 : irx.price;
    const longPct = tnx.price > 20 ? tnx.price / 10 : tnx.price;
    const spread = round(longPct - shortPct, 3);
    sig.push({
      name: 'Curve (10Y - 13W)',
      value: spread,
      detail: `Approx curve spread ${spread} pp. ${spread < 0 ? 'Inverted (recession risk elevated historically).' : spread < 0.5 ? 'Flat (late-cycle feel).' : 'Positively sloped (easier policy/expansion).'} `,
      tone: spread < 0 ? 'caution' : 'neutral',
      meta: { shortPct: round(shortPct, 3), longPct: round(longPct, 3), spreadPp: spread },
    });
  }

  // Dollar / gold / oil
  if (dxy) {
    const up = (dxy.metrics.returns.m3 ?? 0) > 2;
    const down = (dxy.metrics.returns.m3 ?? 0) < -2;
    sig.push({
      name: 'US Dollar (DXY)',
      value: round(dxy.metrics.returns.m3),
      detail: `DXY 3M ${round(dxy.metrics.returns.m3)}%. ${up ? 'Strong USD tightens global liquidity / pressures commodities & EM.' : down ? 'Softer USD supports commodities/EM/risk assets.' : 'USD range-bound.'}`,
      tone: up ? 'caution' : 'neutral',
    });
  }
  if (gold && tnx) {
    sig.push({
      name: 'Gold vs rates signal',
      value: round(gold.metrics.returns.m3),
      detail: `Gold 3M ${round(gold.metrics.returns.m3)}%. ${ (gold.metrics.returns.m3 ?? 0) > 5 && (gspc?.metrics.returns.m3 ?? 0) > 0 ? 'Gold and equities both rising can signal inflation-hedge demand or liquidity abundance.' : (gold.metrics.returns.m3 ?? 0) > 5 ? 'Gold strength suggests defensive/inflation hedging demand.' : 'No strong defensive-gold signal.'}`,
      tone: (gold.metrics.returns.m3 ?? 0) > 8 ? 'caution' : 'neutral',
    });
  }
  if (oil) {
    const m3 = oil.metrics.returns.m3 ?? 0;
    sig.push({
      name: 'Oil (inflation input)',
      value: round(m3),
      detail: `WTI 3M ${round(m3)}%. ${m3 > 15 ? 'Rising oil is an inflation/tax-on-consumer risk.' : m3 < -15 ? 'Falling oil eases inflation but can signal demand weakness.' : 'Oil range-bound.'}`,
      tone: Math.abs(m3) > 15 ? 'caution' : 'neutral',
    });
  }

  // Credit
  if (hyg && tlt) {
    const credit = (hyg.metrics.returns.m1 ?? 0) - (tlt.metrics.returns.m1 ?? 0);
    sig.push({
      name: 'Credit vs duration (HYG-TLT 1M)',
      value: round(credit),
      detail: `HYG 1M minus TLT 1M = ${round(credit)} pp. ${credit > 1 ? 'Credit is outperforming duration (supportive credit/risk-appetite input).' : credit < -1 ? 'Duration is outperforming credit (defensive credit input).' : 'Credit and duration are roughly balanced.'} This is one component; the overall macro regime may differ.`,
      tone: credit < -2 ? 'caution' : credit > 2 ? 'positive' : 'neutral',
    });
  }

  // Crypto speculative appetite
  if (btc && gspc) {
    sig.push({
      name: 'Speculative appetite (BTC)',
      value: round(btc.metrics.returns.m1),
      detail: `Bitcoin 1M ${round(btc.metrics.returns.m1)}%, 3M ${round(btc.metrics.returns.m3)}%. Useful as a liquidity/speculation thermometer, not a macro fundamental.`,
      tone: (btc.metrics.returns.m1 ?? 0) < -15 ? 'caution' : 'neutral',
    });
  }

  return sig;
}

function buildRegime({ gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, tlt, hyg, signals }) {
  let riskScore = 50; // 0 = risk-off, 100 = risk-on
  const drivers = [];

  if (gspc) {
    if (gspc.trend.regime.includes('uptrend')) { riskScore += 10; drivers.push('S&P 500 in uptrend'); }
    else if (gspc.trend.regime.includes('downtrend')) { riskScore -= 10; drivers.push('S&P 500 in downtrend'); }
    if ((gspc.metrics.returns.m3 ?? 0) > 5) { riskScore += 5; drivers.push('Positive 3M equity momentum'); }
    if ((gspc.metrics.returns.m3 ?? 0) < -5) { riskScore -= 5; drivers.push('Negative 3M equity momentum'); }
  }
  if (vix) {
    if (vix.price < 15) { riskScore += 5; drivers.push('Low VIX'); }
    else if (vix.price > 25) { riskScore -= 10; drivers.push('Elevated VIX'); }
    else if (vix.price > 20) { riskScore -= 4; drivers.push('Moderately elevated VIX'); }
  }
  if (hyg && tlt) {
    const credit = (hyg.metrics.returns.m1 ?? 0) - (tlt.metrics.returns.m1 ?? 0);
    if (credit > 1) { riskScore += 5; drivers.push('Credit outperforming duration'); }
    else if (credit < -1) { riskScore -= 6; drivers.push('Defensive duration bid'); }
  }
  if (dxy) {
    if ((dxy.metrics.returns.m3 ?? 0) > 3) { riskScore -= 3; drivers.push('Strong USD tightening'); }
    else if ((dxy.metrics.returns.m3 ?? 0) < -3) { riskScore += 2; drivers.push('Softer USD'); }
  }
  if (tnx) {
    const y = tnx.price > 20 ? tnx.price / 10 : tnx.price;
    if (y > 4.5 && (tnx.metrics.returns.m1 ?? 0) > 5) { riskScore -= 4; drivers.push('Rising long yields pressure valuations'); }
  }
  if (rut && gspc) {
    const breadth = (rut.metrics.returns.m3 ?? 0) - (gspc.metrics.returns.m3 ?? 0);
    if (breadth < -3) { riskScore -= 3; drivers.push('Narrow market breadth'); }
    if (breadth > 3) { riskScore += 3; drivers.push('Broadening participation'); }
  }

  riskScore = clamp(Math.round(riskScore), 0, 100);
  let label = 'mixed / selective risk-taking';
  if (riskScore >= 70) label = 'risk-on';
  else if (riskScore >= 58) label = 'cautiously risk-on';
  else if (riskScore <= 35) label = 'risk-off';
  else if (riskScore <= 45) label = 'cautiously risk-off';

  // Inflation/growth flavor
  const goldUp = (gold?.metrics.returns.m3 ?? 0) > 5;
  const oilUp = (oil?.metrics.returns.m3 ?? 0) > 10;
  const yieldsUp = (tnx?.metrics.returns.m1 ?? 0) > 5;
  const equitiesUp = (gspc?.metrics.returns.m3 ?? 0) > 0;
  let macroFlavor = 'mixed signals';
  if (equitiesUp && !yieldsUp && !oilUp) macroFlavor = 'disinflationary / goldilocks-leaning';
  else if (equitiesUp && (yieldsUp || oilUp)) macroFlavor = 'reflation / nominal-growth tilt';
  else if (!equitiesUp && yieldsUp) macroFlavor = 'inflation pressure / tightening shock risk';
  else if (!equitiesUp && !yieldsUp) macroFlavor = 'growth-scare / defensive tilt';

  return {
    label,
    riskScore,
    macroFlavor,
    summary: `Macro regime (blended): ${label} (risk score ${riskScore}/100, ${macroFlavor}). Read as a backdrop for positioning/sizing, not a standalone trade signal.`,
    drivers,
  };
}

function buildOpportunities({ signals, regime, gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, tlt, hyg }) {
  const opps = [];
  const tnxYield = tnx ? (tnx.price > 20 ? tnx.price / 10 : tnx.price) : null;
  const irxYield = irx ? (irx.price > 20 ? irx.price / 10 : irx.price) : null;

  // Always-available cash option when yields meaningful
  if (irxYield != null) {
    const p = clamp(Math.round(45 + (irxYield > 4 ? 20 : irxYield > 3 ? 10 : 0) + (regime.riskScore < 50 ? 10 : 0)), 35, 85);
    opps.push({
      name: 'Short-duration cash / T-bills as optionality',
      likelihood: p,
      horizon: '0-12 months',
      thesis: `With short rates around ${round(irxYield, 2)}%, cash yields provide a real competing return. This is useful when signal quality is mixed and lets you wait for better setups.`,
      whatWouldConfirm: 'Rates remain elevated; volatility spikes; better equity risk/reward appears after pullbacks.',
      whatWouldInvalidate: 'Rapid rate cuts plus a clean risk-on breakout that makes cash a drag.',
    });
  }

  // Quality/large-cap if trend positive
  if (gspc && gspc.trend.regime.includes('uptrend')) {
    const p = clamp(Math.round(50 + (regime.riskScore - 50) * 0.6 + ((gspc.metrics.returns.m3 ?? 0) > 0 ? 5 : -5)), 25, 80);
    opps.push({
      name: 'Quality large-cap compounders / broad US index exposure',
      likelihood: p,
      horizon: '3-18 months',
      thesis: 'The primary trend is constructive and broad US indices remain the cleanest expression of risk-on momentum. Prefer quality balance sheets and positive cash flow over speculative names when rates are still a factor.',
      whatWouldConfirm: 'S&P 500 holds above 200-day SMA; breadth improves; VIX stays below ~20.',
      whatWouldInvalidate: 'Break below 200-day SMA with rising VIX and credit underperformance.',
    });
  }

  // Small-cap breadth catch-up
  if (rut && gspc) {
    const breadth = (rut.metrics.returns.m3 ?? 0) - (gspc.metrics.returns.m3 ?? 0);
    if (breadth < 0 && regime.riskScore >= 50) {
      const p = clamp(Math.round(35 + (regime.riskScore - 50) * 0.4 + (breadth < -5 ? 8 : 3)), 20, 65);
      opps.push({
        name: 'Selective small-cap catch-up (breadth repair)',
        likelihood: p,
        horizon: '6-18 months',
        thesis: `Small caps have lagged large caps (${round(breadth)} pp over 3M). If rates stabilize/fall and growth holds, breadth can repair. This is higher beta and needs confirmation.`,
        whatWouldConfirm: 'Russell 2000 breaks above 200-day SMA and outperforms S&P for several weeks; credit spreads calm.',
        whatWouldInvalidate: 'Continued USD strength, rising yields, or renewed growth scare.',
      });
    }
  }

  // Gold/defensive
  if (gold) {
    const goldStrong = (gold.metrics.returns.m3 ?? 0) > 3;
    const p = clamp(Math.round(35 + (goldStrong ? 10 : 0) + (regime.riskScore < 45 ? 15 : 0) + ((dxy?.metrics.returns.m3 ?? 0) < 0 ? 5 : 0)), 20, 75);
    opps.push({
      name: 'Gold / defensive hedges',
      likelihood: p,
      horizon: '3-24 months',
      thesis: 'Gold can work as a hedge against policy error, geopolitical shocks, or falling real rates. It is especially useful when portfolios are equity-heavy.',
      whatWouldConfirm: 'Real yields fall, USD softens, or geopolitical/risk stress rises while gold holds above key averages.',
      whatWouldInvalidate: 'Rising real yields and strong USD with calm inflation.',
    });
  }

  // Duration / bonds
  if (tlt && tnxYield != null) {
    const p = clamp(Math.round(30 + (tnxYield > 4.2 ? 10 : 0) + (regime.riskScore < 45 ? 15 : 0) + ((tnx.metrics.returns.m1 ?? 0) < 0 ? 5 : 0)), 15, 70);
    opps.push({
      name: 'Duration (high-quality Treasuries) as recession hedge',
      likelihood: p,
      horizon: '6-24 months',
      thesis: `If growth slows, long-duration Treasuries can benefit from falling yields. Starting yields near ${round(tnxYield, 2)}% give more cushion than in prior low-yield regimes.`,
      whatWouldConfirm: 'Weaker labor/growth data, falling 10Y yield, equity drawdown with TLT rising.',
      whatWouldInvalidate: 'Re-acceleration of inflation forcing yields higher for longer.',
    });
  }

  // Energy/tactical
  if (oil) {
    const p = clamp(Math.round(30 + ((oil.metrics.returns.m3 ?? 0) > 0 ? 5 : -5) + (regime.macroFlavor.includes('reflation') ? 10 : 0)), 15, 60);
    opps.push({
      name: 'Selective energy / commodity exposure (tactical)',
      likelihood: p,
      horizon: '1-12 months',
      thesis: 'Energy can hedge inflation/supply shocks and sometimes benefits from reflation. But it is cyclical and headline-sensitive; size it tactically.',
      whatWouldConfirm: 'Oil holds trend, supply discipline holds, inflation surprises to upside.',
      whatWouldInvalidate: 'Demand destruction / global growth slowdown pushing oil below trend.',
    });
  }

  // Sort by likelihood
  opps.sort((a, b) => b.likelihood - a.likelihood);
  return opps.map((o) => ({ ...o, likelihoodLabel: `${o.likelihood}%` }));
}

function buildRisks({ signals, regime, gspc, ndx, rut, vix, tnx, irx, dxy, gold, oil, tlt, hyg }) {
  const risks = [];
  const tnxYield = tnx ? (tnx.price > 20 ? tnx.price / 10 : tnx.price) : null;
  const vixLevel = vix?.price ?? null;

  // Rates shock
  {
    const rising = (tnx?.metrics.returns.m1 ?? 0) > 3;
    const p = clamp(Math.round(25 + (rising ? 15 : 0) + (tnxYield != null && tnxYield > 4.25 ? 10 : 0) + (regime.macroFlavor.includes('inflation') ? 10 : 0)), 10, 75);
    risks.push({
      name: 'Rates re-acceleration / "higher for longer" shock',
      likelihood: p,
      horizon: '1-9 months',
      impact: 'High',
      thesis: 'A renewed rise in long yields would compress equity multiples (especially growth), pressure housing/credit, and raise funding costs.',
      watch: 'US 10Y yield, CPI/PPI prints, Treasury auction demand, Fed guidance.',
      hedge: 'Shorter duration, cash/T-bills, quality cash-flow stocks, avoid over-levered names.',
    });
  }

  // Equity drawdown / vol spike
  {
    const complacent = vixLevel != null && vixLevel < 15;
    const extended = (gspc?.metrics.rsi14 ?? 50) > 68;
    const p = clamp(Math.round(25 + (complacent ? 10 : 0) + (extended ? 8 : 0) + (regime.riskScore > 70 ? 5 : 0) + ((gspc?.metrics.currentDrawdownPct ?? 0) > -3 ? 5 : 0)), 15, 70);
    risks.push({
      name: 'Equity volatility spike / pullback',
      likelihood: p,
      horizon: '1-6 months',
      impact: 'Medium-High',
      thesis: `Markets can reprice quickly after complacency. ${vixLevel != null ? `VIX is ${round(vixLevel)}.` : ''} Even healthy uptrends experience 5-10% pullbacks regularly.`,
      watch: 'VIX term structure, credit spreads (HYG vs TLT), earnings revisions, index breadth.',
      hedge: 'Position sizing, staggered entries, diversify across factors, keep cash buffer.',
    });
  }

  // Growth slowdown / recession
  {
    const curveInv = (() => {
      if (!tnx || !irx) return false;
      const s = (tnx.price > 20 ? tnx.price / 10 : tnx.price) - (irx.price > 20 ? irx.price / 10 : irx.price);
      return s < 0;
    })();
    const defensive = (tlt?.metrics.returns.m1 ?? 0) - (hyg?.metrics.returns.m1 ?? 0) > 2;
    const p = clamp(Math.round(20 + (curveInv ? 15 : 0) + (defensive ? 10 : 0) + ((rut?.metrics.returns.m3 ?? 0) < -5 ? 8 : 0) + (regime.macroFlavor.includes('growth-scare') ? 12 : 0)), 10, 70);
    risks.push({
      name: 'Growth slowdown / recession scare',
      likelihood: p,
      horizon: '3-18 months',
      impact: 'High',
      thesis: 'A slowdown would hit cyclicals, small caps, and earnings expectations. Defensive assets and high-quality balance sheets tend to hold up better.',
      watch: 'Unemployment trend, PMIs, credit spreads, yield curve, earnings guidance.',
      hedge: 'Quality factor, Treasuries, cash, reduce cyclical leverage.',
    });
  }

  // Inflation / oil shock
  {
    const oilUp = (oil?.metrics.returns.m3 ?? 0) > 10;
    const p = clamp(Math.round(15 + (oilUp ? 15 : 0) + ((dxy?.metrics.returns.m3 ?? 0) < -3 ? 5 : 0) + (regime.macroFlavor.includes('reflation') ? 8 : 0)), 10, 65);
    risks.push({
      name: 'Inflation flare-up (energy/commodity driven)',
      likelihood: p,
      horizon: '1-12 months',
      impact: 'Medium-High',
      thesis: 'An oil or commodity spike acts like a tax on consumers and can force central banks to stay tight.',
      watch: 'WTI/Brent, gasoline, breakeven inflation, USD, geopolitical supply disruptions.',
      hedge: 'Energy exposure, inflation-resilient pricing power, avoid long-duration speculative assets.',
    });
  }

  // Concentration / narrative risk
  {
    const narrow = rut && gspc ? ((rut.metrics.returns.m3 ?? 0) - (gspc.metrics.returns.m3 ?? 0)) < -3 : false;
    const p = clamp(Math.round(25 + (narrow ? 15 : 0) + ((ndx?.metrics.returns.m3 ?? 0) > 10 ? 8 : 0)), 15, 70);
    risks.push({
      name: 'Market concentration / narrative unwind',
      likelihood: p,
      horizon: '1-12 months',
      impact: 'Medium',
      thesis: 'When leadership is narrow, index performance can hide weak breadth. A rotation or narrative break can cause outsized moves in crowded winners.',
      watch: 'Equal-weight vs cap-weight performance, breadth, mega-cap earnings, positioning.',
      hedge: 'Diversify across sectors/factors, avoid overcrowded single-theme bets.',
    });
  }

  risks.sort((a, b) => b.likelihood - a.likelihood);
  return risks.map((r) => ({ ...r, likelihoodLabel: `${r.likelihood}%` }));
}
