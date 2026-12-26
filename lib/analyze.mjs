import { buildInstrumentProfile, rateContextFor } from './instrument.mjs';

function mean(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function std(arr) {
  if (arr.length < 2) return null;
  const m = mean(arr);
  const v = arr.reduce((s, x) => s + (x - m) * (x - m), 0) / (arr.length - 1);
  return Math.sqrt(v);
}

function pct(a, b) {
  if (a == null || b == null || b === 0) return null;
  return ((a - b) / b) * 100;
}

function round(n, d = 2) {
  if (n == null || Number.isNaN(n) || !Number.isFinite(n)) return null;
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
}

function sma(values, period) {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return mean(slice);
}

function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let e = mean(values.slice(0, period));
  for (let i = period; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

function returns(closes) {
  const r = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] != null) r.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  }
  return r;
}

function annualizedVol(dailyReturns) {
  const s = std(dailyReturns);
  if (s == null) return null;
  return s * Math.sqrt(252) * 100;
}

function downsideVol(dailyReturns) {
  const neg = dailyReturns.filter((r) => r < 0);
  if (neg.length < 5) return null;
  const m = 0;
  const v = neg.reduce((s, x) => s + (x - m) * (x - m), 0) / neg.length;
  return Math.sqrt(v) * Math.sqrt(252) * 100;
}

function maxDrawdown(closes) {
  let peak = -Infinity;
  let maxDd = 0;
  let peakIdx = 0;
  let troughIdx = 0;
  let curPeakIdx = 0;
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i];
    if (c > peak) {
      peak = c;
      curPeakIdx = i;
    }
    const dd = (c - peak) / peak;
    if (dd < maxDd) {
      maxDd = dd;
      peakIdx = curPeakIdx;
      troughIdx = i;
    }
  }
  const last = closes[closes.length - 1];
  const currentPeak = Math.max(...closes);
  const currentDd = currentPeak > 0 ? (last - currentPeak) / currentPeak : 0;
  return {
    maxDrawdownPct: maxDd * 100,
    currentDrawdownPct: currentDd * 100,
    peakIdx,
    troughIdx,
  };
}

function rsi(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atr(bars, period = 14) {
  if (bars.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].high ?? bars[i].close;
    const l = bars[i].low ?? bars[i].close;
    const pc = bars[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  if (trs.length < period) return null;
  return mean(trs.slice(-period));
}

function slope(values, lookback = 30) {
  const slice = values.slice(-lookback);
  if (slice.length < 5) return null;
  const n = slice.length;
  const xMean = (n - 1) / 2;
  const yMean = mean(slice);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xMean) * (slice[i] - yMean);
    den += (i - xMean) * (i - xMean);
  }
  if (den === 0) return null;
  // normalize as % of price per day
  return (num / den / yMean) * 100;
}

function findLevels(bars, lookback = 120) {
  const slice = bars.slice(-lookback);
  if (slice.length < 20) return { supports: [], resistances: [] };
  const closes = slice.map((b) => b.close);
  const current = closes[closes.length - 1];
  const highs = [];
  const lows = [];
  for (let i = 2; i < slice.length - 2; i++) {
    const h = slice[i].high ?? slice[i].close;
    const l = slice[i].low ?? slice[i].close;
    const isHigh = h >= (slice[i - 1].high ?? slice[i - 1].close) && h >= (slice[i - 2].high ?? slice[i - 2].close) && h >= (slice[i + 1].high ?? slice[i + 1].close) && h >= (slice[i + 2].high ?? slice[i + 2].close);
    const isLow = l <= (slice[i - 1].low ?? slice[i - 1].close) && l <= (slice[i - 2].low ?? slice[i - 2].close) && l <= (slice[i + 1].low ?? slice[i + 1].close) && l <= (slice[i + 2].low ?? slice[i + 2].close);
    if (isHigh) highs.push(h);
    if (isLow) lows.push(l);
  }
  const cluster = (levels, type) => {
    const sorted = [...levels].sort((a, b) => a - b);
    const clusters = [];
    for (const lvl of sorted) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(lvl - last.value) / last.value < 0.02) {
        last.value = (last.value * last.count + lvl) / (last.count + 1);
        last.count += 1;
      } else {
        clusters.push({ value: lvl, count: 1 });
      }
    }
    return clusters
      .filter((c) => (type === 'support' ? c.value <= current * 1.01 : c.value >= current * 0.99))
      .sort((a, b) => b.count - a.count || (type === 'support' ? b.value - a.value : a.value - b.value))
      .slice(0, 3)
      .map((c) => round(c.value));
  };
  // Always include recent 20d high/low as context
  const recent20 = slice.slice(-20);
  const r20High = Math.max(...recent20.map((b) => b.high ?? b.close));
  const r20Low = Math.min(...recent20.map((b) => b.low ?? b.close));
  const supports = cluster([...lows, r20Low], 'support');
  const resistances = cluster([...highs, r20High], 'resistance');
  return { supports, resistances };
}

function perfReturn(closes, tradingDays) {
  if (closes.length <= tradingDays) return null;
  const now = closes[closes.length - 1];
  const then = closes[closes.length - 1 - tradingDays];
  return pct(now, then);
}

function volumeSignal(bars) {
  const vols = bars.map((b) => b.volume).filter((v) => v != null && v > 0);
  if (vols.length < 30) return { signal: 'unknown', detail: 'Insufficient volume data.' };
  const avg30 = mean(vols.slice(-30));
  const avg10 = mean(vols.slice(-10));
  const last = vols[vols.length - 1];
  const ratio = avg30 > 0 ? last / avg30 : null;
  const trendRatio = avg30 > 0 ? avg10 / avg30 : null;
  let signal = 'neutral';
  let detail = `Last day volume is ${round(ratio, 2)}x the 30-day average; 10-day average is ${round(trendRatio, 2)}x the 30-day average.`;
  if (ratio > 1.5 && trendRatio > 1.1) signal = 'elevated';
  else if (ratio < 0.6 && trendRatio < 0.9) signal = 'drying_up';
  return { last, avg30: round(avg30), avg10: round(avg10), ratio: round(ratio, 2), trendRatio: round(trendRatio, 2), signal, detail };
}

function trendRegime(price, sma50, sma200, slope30) {
  let regime = 'mixed';
  const points = [];
  if (sma50 != null) points.push(price > sma50 ? 1 : -1);
  if (sma200 != null) points.push(price > sma200 ? 1 : -1);
  if (sma50 != null && sma200 != null) points.push(sma50 > sma200 ? 1 : -1);
  if (slope30 != null) points.push(slope30 > 0.02 ? 1 : slope30 < -0.02 ? -1 : 0);
  const score = points.reduce((a, b) => a + b, 0);
  if (score >= 3) regime = 'strong_uptrend';
  else if (score >= 1) regime = 'uptrend';
  else if (score <= -3) regime = 'strong_downtrend';
  else if (score <= -1) regime = 'downtrend';
  else regime = 'range_bound';
  return { regime, score, maxScore: 4 };
}

function riskAdjusted(dailyRets, annVol) {
  if (!dailyRets.length || annVol == null || annVol === 0) return { sharpeLike: null, sortinoLike: null };
  const avgDaily = mean(dailyRets);
  const annReturn = avgDaily * 252 * 100;
  const rf = 4.2; // rough cash/yield anchor; used as a transparent heuristic
  const sharpeLike = (annReturn - rf) / annVol;
  const downside = downsideVol(dailyRets);
  const sortinoLike = downside && downside > 0 ? (annReturn - rf) / downside : null;
  return { annReturnProxy: round(annReturn), rfAssumption: rf, sharpeLike: round(sharpeLike, 2), sortinoLike: round(sortinoLike, 2) };
}

function confidenceAndQuality(bars, summary) {
  let score = 0;
  const notes = [];
  if (bars.length >= 250) { score += 40; notes.push('1y+ price history available.'); }
  else if (bars.length >= 120) { score += 25; notes.push('Moderate price history available.'); }
  else { score += 10; notes.push('Limited price history; signals less reliable.'); }
  const vols = bars.filter((b) => b.volume != null).length;
  if (vols > bars.length * 0.8) { score += 20; notes.push('Volume data is mostly complete.'); }
  else { notes.push('Volume data is incomplete.'); }
  if (summary) { score += 25; notes.push('Fundamental/profile context available from Yahoo quote summary.'); }
  else { notes.push('Fundamental/profile context unavailable; analysis is price-action heavy.'); }
  const missing = bars.filter((b) => b.open == null || b.high == null || b.low == null).length;
  if (missing === 0) { score += 15; notes.push('OHLC data complete.'); }
  else { notes.push(`Some OHLC gaps (${missing} bars).`); }
  return { score: Math.min(100, score), notes };
}

function buildInsights(ctx) {
  const {
    symbol, meta, price, change1dPct, sma20, sma50, sma200, rsi14, regime, slope30,
    volAnn, dd, returnsMap, volume, levels, risk, summary, atr14,
  } = ctx;

  const insights = [];
  const risks = [];
  const opportunities = [];
  const whatToWatch = [];

  // Trend
  if (regime.regime.includes('uptrend')) {
    insights.push(`Trend regime is ${regime.regime.replace(/_/g, ' ')} (score ${regime.score}/${regime.maxScore}). Price is ${sma200 ? (price > sma200 ? 'above' : 'below') : 'near'} the 200-day average, which frames the long-term bias.`);
    opportunities.push('Trend-following setups are favored while price holds above key moving averages; pullbacks toward rising averages may offer better risk/reward than chasing extensions.');
  } else if (regime.regime.includes('downtrend')) {
    insights.push(`Trend regime is ${regime.regime.replace(/_/g, ' ')} (score ${regime.score}/${regime.maxScore}). Price remains under pressure relative to its key averages.`);
    risks.push('Catching a falling trend can be costly; wait for evidence of base-building (higher lows, reclaiming SMA50/200) before assuming reversal.');
  } else {
    insights.push('Trend regime is range-bound/mixed. Directional signals conflict, which usually means mean-reversion and level-trading dominate over momentum.');
    whatToWatch.push('Watch for a range break with volume expansion to confirm the next directional move.');
  }

  // Momentum
  const m1 = returnsMap.m1;
  const m3 = returnsMap.m3;
  const m6 = returnsMap.m6;
  if (m1 != null && m3 != null) {
    if (m1 > 0 && m3 > 0 && (m6 == null || m6 > 0)) {
      insights.push(`Momentum is constructive across timeframes (1M ${round(m1)}%, 3M ${round(m3)}%, 6M ${round(m6)}%). This suggests broad participation rather than a single short squeeze.`);
    } else if (m1 < 0 && m3 > 0) {
      insights.push(`Short-term momentum is cooling (1M ${round(m1)}%) while the 3M trend is still positive (${round(m3)}%). This is typical of a pullback within a larger move — the key question is whether support holds.`);
      whatToWatch.push('See if the 1M pullback stabilizes above SMA50 / recent support; failure there would weaken the medium-term setup.');
    } else if (m1 < 0 && m3 < 0) {
      insights.push(`Momentum is negative across 1M (${round(m1)}%) and 3M (${round(m3)}%), indicating sellers have been in control recently.`);
      risks.push('Negative multi-timeframe momentum raises the odds of further downside or prolonged consolidation.');
    } else {
      insights.push(`Momentum is mixed (1M ${round(m1)}%, 3M ${round(m3)}%, 6M ${round(m6)}%). Cross-timeframe disagreement warrants smaller position sizing.`);
    }
  }

  // RSI / extension
  if (rsi14 != null) {
    if (rsi14 >= 70) {
      insights.push(`RSI(14) is ${round(rsi14)}, which is extended. Strong trends can stay overbought, but entry risk/reward is less favorable here.`);
      risks.push('Overbought RSI increases sensitivity to any negative surprise; consider waiting for a reset.');
    } else if (rsi14 <= 30) {
      insights.push(`RSI(14) is ${round(rsi14)}, which is oversold. This can precede bounces, but oversold conditions can persist in downtrends.`);
      opportunities.push('Oversold readings may create tactical bounce opportunities, but confirm with price stabilization.');
    } else {
      insights.push(`RSI(14) is ${round(rsi14)}, in a neutral zone — no immediate exhaustion signal from this indicator.`);
    }
  }

  // Volatility / drawdown
  if (volAnn != null) {
    const volLabel = volAnn > 60 ? 'very high' : volAnn > 40 ? 'high' : volAnn > 25 ? 'moderate' : 'low';
    insights.push(`Annualized volatility is ${round(volAnn)}% (${volLabel}). This frames position sizing: higher vol means wider swings and smaller position sizes for the same risk.`);
    if (volAnn > 45) risks.push('High volatility amplifies both gains and losses; risk management (position size, stops) matters more than entry precision.');
  }
  if (dd.maxDrawdownPct != null) {
    insights.push(`Max drawdown over the observed window is ${round(dd.maxDrawdownPct)}%, and current drawdown from the window peak is ${round(dd.currentDrawdownPct)}%.`);
    if (dd.currentDrawdownPct < -20) {
      opportunities.push(`The stock is ${round(Math.abs(dd.currentDrawdownPct))}% off its peak, which may offer value if the underlying thesis is intact — but "cheap" can get cheaper.`);
      risks.push('Deep drawdowns often reflect real fundamental or macro deterioration; verify the cause before averaging in.');
    }
  }

  // Risk-adjusted
  if (risk.sharpeLike != null) {
    const q = risk.sharpeLike > 1 ? 'attractive' : risk.sharpeLike > 0 ? 'modestly positive' : 'poor';
    insights.push(`Return/volatility profile is ${q} on a simple Sharpe-like measure (${round(risk.sharpeLike, 2)}, using a ${risk.rfAssumption}% cash-yield assumption). This is a heuristic, not a forecast.`);
  }

  // Volume
  if (volume.signal === 'elevated') {
    insights.push(`Volume is elevated versus its 30-day average (${volume.ratio}x). Moves on high volume carry more informational weight.`);
    whatToWatch.push('Check whether elevated volume is driven by earnings, news, or institutional rebalancing — the cause changes the signal.');
  } else if (volume.signal === 'drying_up') {
    insights.push(`Volume is drying up (${volume.ratio}x 30-day average). Low-conviction moves are more prone to reversal.`);
  }

  // Levels / scenarios
  if (atr14 && price) {
    const bull = price + atr14 * 3;
    const bear = price - atr14 * 3;
    insights.push(`ATR(14) is ${round(atr14)} (~${round((atr14 / price) * 100)}% of price). A rough 1-3 month scenario band (±3 ATR, not a prediction) is ${round(bear)} to ${round(bull)}.`);
  }

  // Fundamentals from summary when available
  const fin = summary?.financialData || {};
  const detail = summary?.summaryDetail || {};
  const stats = summary?.defaultKeyStatistics || {};
  const profile = summary?.assetProfile || {};
  const rec = summary?.recommendationTrend?.trend?.[0];
  const target = fin.targetMeanPrice?.raw;
  const recKey = fin.recommendationKey;
  const margin = fin.profitMargins?.raw;
  const roe = fin.returnOnEquity?.raw;
  const debtToEquity = fin.debtToEquity?.raw;
  const fcf = fin.freeCashflow?.raw;
  const revenueGrowth = fin.revenueGrowth?.raw;
  const earningsGrowth = fin.earningsGrowth?.raw;
  const forwardPE = detail.forwardPE?.raw || stats.forwardPE?.raw;
  const trailingPE = detail.trailingPE?.raw || stats.trailingPE?.raw;
  const beta = detail.beta?.raw || stats.beta?.raw;

  if (profile.sector || profile.industry) {
    insights.push(`Business context: ${profile.sector || 'Unknown sector'} / ${profile.industry || 'Unknown industry'}. ${profile.longBusinessSummary ? profile.longBusinessSummary.slice(0, 220).trim() + (profile.longBusinessSummary.length > 220 ? '…' : '') : ''}`);
  }

  if (trailingPE != null || forwardPE != null) {
    const peNote = `Valuation: trailing P/E ${trailingPE != null ? round(trailingPE) : 'n/a'}, forward P/E ${forwardPE != null ? round(forwardPE) : 'n/a'}.`;
    insights.push(peNote);
    if (forwardPE != null && trailingPE != null && forwardPE < trailingPE * 0.85) {
      opportunities.push('Forward P/E is meaningfully below trailing P/E, implying the market expects earnings growth; confirm that expectation is realistic.');
    } else if (forwardPE != null && trailingPE != null && forwardPE > trailingPE * 1.15) {
      risks.push('Forward P/E is above trailing P/E, implying expected earnings compression — understand why before paying up.');
    }
  }
  if (revenueGrowth != null || earningsGrowth != null) {
    insights.push(`Growth: revenue growth ${revenueGrowth != null ? round(revenueGrowth * 100) + '%' : 'n/a'}, earnings growth ${earningsGrowth != null ? round(earningsGrowth * 100) + '%' : 'n/a'}.`);
  }
  if (margin != null || roe != null) {
    insights.push(`Profitability: net margin ${margin != null ? round(margin * 100) + '%' : 'n/a'}, ROE ${roe != null ? round(roe * 100) + '%' : 'n/a'}.`);
    if (margin != null && margin > 0.2) opportunities.push('High margins can indicate pricing power or a durable moat, but verify they are stable.');
    if (margin != null && margin < 0) risks.push('Negative margins mean the business is currently unprofitable; check cash runway and path to profitability.');
  }
  if (debtToEquity != null) {
    insights.push(`Balance-sheet leverage: debt/equity ${round(debtToEquity)}.`);
    if (debtToEquity > 150) risks.push('Elevated leverage increases downside risk if rates stay high or revenue softens.');
  }
  if (fcf != null) {
    insights.push(`Free cash flow: ${formatMoney(fcf)}. ${fcf > 0 ? 'Positive FCF gives flexibility for buybacks/dividends/debt paydown.' : 'Negative FCF means the company is consuming cash.'}`);
    if (fcf < 0) risks.push('Negative free cash flow raises dilution or refinancing risk depending on the balance sheet.');
  }
  if (beta != null) {
    insights.push(`Beta is ${round(beta, 2)} (${beta > 1.2 ? 'more volatile than the market' : beta < 0.8 ? 'less volatile than the market' : 'close to market volatility'}).`);
  }
  if (target != null && price) {
    const upside = pct(target, price);
    insights.push(`Analyst mean target is ${round(target)} (${round(upside)}% vs current price). Consensus targets are often lagging/anchored; treat as sentiment context, not a fair-value estimate.`);
  }
  if (recKey || rec) {
    const summaryRec = rec ? `(${rec.strongBuy || 0} strong buy, ${rec.buy || 0} buy, ${rec.hold || 0} hold, ${rec.sell || 0} sell, ${rec.strongSell || 0} strong sell)` : '';
    insights.push(`Consensus stance: ${recKey || 'n/a'} ${summaryRec}.`);
  }

  // Generic watch items
  whatToWatch.push('Next earnings report and guidance: confirm whether revenue/margin trends match the narrative.');
  whatToWatch.push('Macro sensitivity: watch rates (US 10Y), USD, and sector risk appetite for tailwinds/headwinds.');
  if (profile.sector) whatToWatch.push(`Sector-specific catalyst/risk: track ${profile.sector} peers and any regulatory or commodity input affecting the group.`);

  // De-duplicate
  const uniq = (arr) => [...new Set(arr.filter(Boolean))];
  return {
    insights: uniq(insights),
    risks: uniq(risks),
    opportunities: uniq(opportunities),
    whatToWatch: uniq(whatToWatch),
  };
}

function formatMoney(n) {
  if (n == null || !Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e12) return sign + '$' + round(abs / 1e12, 2) + 'T';
  if (abs >= 1e9) return sign + '$' + round(abs / 1e9, 2) + 'B';
  if (abs >= 1e6) return sign + '$' + round(abs / 1e6, 2) + 'M';
  return sign + '$' + round(abs, 0);
}

function instrumentInsights(profile, rateContext, news) {
  const out = [];
  if (profile?.thesis) out.push(`Instrument read: ${profile.thesis}`);
  if (profile?.role) out.push(`Portfolio role: ${profile.role}.`);
  if (profile?.rateSensitivity) out.push(`Rate sensitivity: ${profile.rateSensitivity}${profile.durationYears != null ? ` (approx. duration ${profile.durationYears}y)` : ''}.`);
  if (profile?.creditRisk) out.push(`Credit risk: ${profile.creditRisk}.`);
  for (const implication of (rateContext?.implications || [])) out.push(implication);
  if (profile?.riskDrivers?.length) out.push(`Primary risk drivers: ${profile.riskDrivers.join('; ')}.`);
  if (news?.length) {
    const direct = news.filter(n => n.directlyRelated).length;
    out.push(`Recent headlines are used only as context: ${direct} of ${news.length} retrieved items explicitly reference ${profile?.symbol || symbol}. Headline flow can be noisy for ETFs.`);
  }
  return [...new Set(out.filter(Boolean))];
}

function buildCashLikeNarrative(profile, rateContext, summary, news) {
  const short = rateContext?.shortRatePct != null ? ` Short T-bill proxy is ~${rateContext.shortRatePct}%.` : '';
  return {
    insights: [
      ...instrumentInsights(profile, rateContext, news),
      `Price trend is deliberately near-flat for this instrument; a small dip is usually distribution/roll noise, not a broken equity-style thesis.${short}`,
    ],
    risks: [
      ...(profile?.riskDrivers || []),
      'The main risk is opportunity cost versus equities/other assets, not capital impairment from an equity-style trend break.',
      'If short rates fall, the fund yield resets lower over time.',
      'An ETF is not FDIC-insured and can trade at a small premium/discount to NAV.',
    ],
    opportunities: [
      'Use as liquidity reserve / dry powder while waiting for better risk-adjusted setups.',
      `Compare the fund's yield to money-market rates and similar T-bill ETFs after fees (expense ratio ${profile?.expenseRatio != null ? profile.expenseRatio + '%' : 'n/a'}).`,
      'In a risk-off regime, this role can be deliberate defensive positioning rather than a missed opportunity.',
    ],
    whatToWatch: [
      '13-week T-bill yield and Fed policy expectations.',
      'Whether the cash position is intentional (liquidity/dry powder) or an unintended drag.',
      'Tax treatment of Treasury income in your jurisdiction.',
      'Bid/ask spread and premium/discount if trading large size.',
    ].concat(summary ? [] : []),
  };
}

function buildFixedIncomeNarrative(profile, rateContext, summary, news) {
  return {
    insights: [
      ...instrumentInsights(profile, rateContext, news),
      'Bond ETF price action reflects yields and spreads; do not read a drawdown the same way you would for a company with deteriorating earnings.',
    ],
    risks: [
      ...(profile?.riskDrivers || []),
      'Rising yields reduce bond prices, with impact scaling by duration.',
      'Credit funds can weaken from spread widening even when Treasury yields fall.',
    ],
    opportunities: [
      'If growth slows and yields fall, duration can provide diversification versus equities.',
      'Higher starting yields improve forward income cushion versus the zero-rate era.',
    ],
    whatToWatch: [
      '10Y yield direction, inflation prints, and central-bank guidance.',
      'Credit spreads (HYG vs TLT) if the fund holds corporate credit.',
      'Fund duration and composition if the issuer changes the index.',
    ],
  };
}

export function analyzeSymbol({ symbol, bars, meta, summary, macro = null, news = [] }) {
  if (!bars || bars.length < 20) {
    return {
      symbol,
      error: 'Not enough price history to analyze.',
      meta: meta || {},
    };
  }
  const closes = bars.map((b) => b.close);
  const price = closes[closes.length - 1];
  const prev = closes[closes.length - 2] ?? price;
  const change1dPct = pct(price, prev);
  const sma20 = sma(closes, 20);
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const rsi14 = rsi(closes, 14);
  const atr14 = atr(bars, 14);
  const slope30 = slope(closes, 30);
  const slope90 = slope(closes, 90);
  const volAnn = annualizedVol(returns(closes));
  const dd = maxDrawdown(closes);
  const returnsMap = {
    w1: perfReturn(closes, 5),
    m1: perfReturn(closes, 21),
    m3: perfReturn(closes, 63),
    m6: perfReturn(closes, 126),
    y1: perfReturn(closes, 252),
  };
  const volume = volumeSignal(bars);
  const levels = findLevels(bars, 160);
  const regime = trendRegime(price, sma50, sma200, slope30);
  const risk = riskAdjusted(returns(closes), volAnn);
  const quality = confidenceAndQuality(bars, summary);
  const instrument = buildInstrumentProfile(symbol, meta.longName || meta.shortName || summary?.price?.longName, summary, meta);
  const rateContext = rateContextFor(instrument, macro);

  const ctx = { symbol, meta, price, change1dPct, sma20, sma50, sma200, ema12, ema26, rsi14, regime, slope30, slope90, volAnn, dd, returnsMap, volume, levels, risk, summary, atr14, instrument, rateContext, news };
  let narrative;
  if (instrument.assetClass === 'cash_equivalent') {
    narrative = buildCashLikeNarrative(instrument, rateContext, summary, news);
  } else if (instrument.assetClass === 'fixed_income') {
    narrative = buildFixedIncomeNarrative(instrument, rateContext, summary, news);
  } else {
    narrative = buildInsights(ctx);
    narrative.insights.unshift(...instrumentInsights(instrument, rateContext, news));
    narrative.insights = [...new Set(narrative.insights)];
  }

  // Compose a signal summary (not advice). For cash-like/bond instruments, the
  // price-trend score is explicitly not treated as the thesis.
  let signal = buildSignal({ regime, rsi14, returnsMap, volAnn, dd, risk, price, sma50, sma200 });
  if (instrument.useChartSignal === false && instrument.scoreOverride != null) {
    signal = {
      ...signal,
      score: instrument.scoreOverride,
      label: 'role_based',
      note: instrument.scoreLabel || 'Role-based score; chart trend is secondary.',
      reasons: [
        instrument.scoreLabel || 'Role-based score',
        `Asset class: ${instrument.assetClass.replace(/_/g, ' ')}`,
        `Rate sensitivity: ${instrument.rateSensitivity}`,
        'Chart trend/drawdown excluded from the thesis score',
      ],
      chartScore: signal.score,
    };
  }

  return {
    symbol,
    name: instrument.name || meta.longName || meta.shortName || summary?.price?.longName || summary?.price?.shortName || symbol,
    exchange: meta.exchangeName || summary?.price?.exchangeName || null,
    currency: meta.currency || summary?.price?.currency || 'USD',
    instrumentType: meta.instrumentType || null,
    price: round(price),
    change1dPct: round(change1dPct),
    asOf: bars[bars.length - 1].date,
    metrics: {
      sma20: round(sma20),
      sma50: round(sma50),
      sma200: round(sma200),
      ema12: round(ema12),
      ema26: round(ema26),
      rsi14: round(rsi14, 1),
      atr14: round(atr14),
      atrPct: atr14 && price ? round((atr14 / price) * 100) : null,
      slope30PctPerDay: round(slope30, 3),
      slope90PctPerDay: round(slope90, 3),
      annualizedVolPct: round(volAnn),
      maxDrawdownPct: round(dd.maxDrawdownPct),
      currentDrawdownPct: round(dd.currentDrawdownPct),
      returns: {
        w1: round(returnsMap.w1),
        m1: round(returnsMap.m1),
        m3: round(returnsMap.m3),
        m6: round(returnsMap.m6),
        y1: round(returnsMap.y1),
      },
      distanceToSma50Pct: sma50 ? round(pct(price, sma50)) : null,
      distanceToSma200Pct: sma200 ? round(pct(price, sma200)) : null,
    },
    trend: regime,
    volume,
    levels,
    risk,
    signal,
    narrative,
    instrument: {
      ...instrument,
      rateContext,
      chartScoreApplicable: instrument.useChartSignal !== false,
      chartScore: signal.chartScore ?? null,
    },
    news: (news || []).slice(0, 5),
    fundamentals: extractFundamentals(summary),
    dataQuality: quality,
    meta: {
      symbol: meta.symbol || symbol,
      timezone: meta.exchangeTimezoneName || null,
      regularMarketPrice: meta.regularMarketPrice ?? null,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ?? summary?.summaryDetail?.fiftyTwoWeekHigh?.raw ?? null,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow ?? summary?.summaryDetail?.fiftyTwoWeekLow?.raw ?? null,
    },
  };
}

function buildSignal({ regime, rsi14, returnsMap, volAnn, dd, risk, price, sma50, sma200 }) {
  // Transparent heuristic score (0-100), not investment advice.
  let score = 50;
  const reasons = [];
  if (regime.regime === 'strong_uptrend') { score += 15; reasons.push('Strong uptrend structure (+15)'); }
  else if (regime.regime === 'uptrend') { score += 8; reasons.push('Uptrend structure (+8)'); }
  else if (regime.regime === 'downtrend') { score -= 8; reasons.push('Downtrend structure (-8)'); }
  else if (regime.regime === 'strong_downtrend') { score -= 15; reasons.push('Strong downtrend structure (-15)'); }
  else { reasons.push('Mixed/range regime (0)'); }

  if (returnsMap.m3 != null) {
    if (returnsMap.m3 > 10) { score += 7; reasons.push('Positive 3M momentum (+7)'); }
    else if (returnsMap.m3 < -10) { score -= 7; reasons.push('Negative 3M momentum (-7)'); }
  }
  if (returnsMap.m1 != null && returnsMap.m3 != null) {
    if (returnsMap.m1 < -5 && returnsMap.m3 > 5) { score -= 2; reasons.push('Short-term pullback against medium-term up-move (-2)'); }
  }
  if (rsi14 != null) {
    if (rsi14 > 75) { score -= 5; reasons.push('Overextended RSI (-5)'); }
    else if (rsi14 < 25) { score -= 2; reasons.push('Oversold/weak RSI (-2)'); }
    else if (rsi14 >= 45 && rsi14 <= 65) { score += 2; reasons.push('Healthy RSI range (+2)'); }
  }
  if (volAnn != null) {
    if (volAnn > 60) { score -= 6; reasons.push('Very high volatility (-6)'); }
    else if (volAnn < 25) { score += 2; reasons.push('Lower volatility (+2)'); }
  }
  if (dd.currentDrawdownPct != null && dd.currentDrawdownPct < -25) { score -= 4; reasons.push('Deep current drawdown (-4)'); }
  if (risk.sharpeLike != null) {
    if (risk.sharpeLike > 1) { score += 5; reasons.push('Attractive return/vol profile (+5)'); }
    else if (risk.sharpeLike < 0) { score -= 5; reasons.push('Poor return/vol profile (-5)'); }
  }
  if (sma200 != null && price != null) {
    if (price > sma200) { score += 3; reasons.push('Above 200-day SMA (+3)'); }
    else { score -= 3; reasons.push('Below 200-day SMA (-3)'); }
  }

  score = Math.max(0, Math.min(100, score));
  let label = 'neutral';
  if (score >= 70) label = 'constructive';
  else if (score >= 58) label = 'moderately_constructive';
  else if (score <= 35) label = 'cautious';
  else if (score <= 45) label = 'moderately_cautious';

  return {
    score,
    label,
    note: 'Heuristic score based on price action/risk metrics. Not investment advice.',
    reasons,
  };
}

function extractFundamentals(summary) {
  if (!summary) return null;
  const p = summary.price || {};
  const d = summary.summaryDetail || {};
  const f = summary.financialData || {};
  const k = summary.defaultKeyStatistics || {};
  const profile = summary.assetProfile || {};
  const raw = (obj, key) => obj?.[key]?.raw ?? obj?.[key] ?? null;
  return {
    sector: profile.sector || null,
    industry: profile.industry || null,
    website: profile.website || null,
    fullTimeEmployees: profile.fullTimeEmployees || null,
    businessSummary: profile.longBusinessSummary || null,
    marketCap: raw(p, 'marketCap') ?? raw(d, 'marketCap'),
    trailingPE: raw(d, 'trailingPE') ?? raw(k, 'trailingPE'),
    forwardPE: raw(d, 'forwardPE') ?? raw(k, 'forwardPE'),
    pegRatio: raw(k, 'pegRatio'),
    priceToSales: raw(d, 'priceToSalesTrailing12Months') ?? raw(k, 'priceToSalesTrailing12Months'),
    priceToBook: raw(k, 'priceToBook'),
    dividendYield: raw(d, 'dividendYield'),
    beta: raw(d, 'beta') ?? raw(k, 'beta'),
    profitMargins: raw(f, 'profitMargins'),
    operatingMargins: raw(f, 'operatingMargins'),
    grossMargins: raw(f, 'grossMargins'),
    returnOnEquity: raw(f, 'returnOnEquity'),
    returnOnAssets: raw(f, 'returnOnAssets'),
    revenueGrowth: raw(f, 'revenueGrowth'),
    earningsGrowth: raw(f, 'earningsGrowth'),
    totalRevenue: raw(f, 'totalRevenue'),
    grossProfits: raw(f, 'grossProfits'),
    ebitda: raw(f, 'ebitda'),
    freeCashflow: raw(f, 'freeCashflow'),
    operatingCashflow: raw(f, 'operatingCashflow'),
    totalDebt: raw(f, 'totalDebt'),
    totalCash: raw(f, 'totalCash'),
    debtToEquity: raw(f, 'debtToEquity'),
    currentRatio: raw(f, 'currentRatio'),
    quickRatio: raw(f, 'quickRatio'),
    targetMeanPrice: raw(f, 'targetMeanPrice'),
    recommendationKey: f.recommendationKey || null,
    numberOfAnalystOpinions: raw(f, 'numberOfAnalystOpinions'),
  };
}
