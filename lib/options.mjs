// Lightweight option analytics.
// Prefers a real market quote (e.g. Yahoo option chain bid/ask/last + IV) when provided,
// and falls back to a Black-Scholes approximation using realized underlying volatility.

const RISK_FREE_RATE = 0.042;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function round(n, d = 2) {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function erf(x) {
  // Abramowitz & Stegun 7.1.26
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

function normCdf(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

function normPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function normalizeExpiry(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  let date = null;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(raw)) {
    const [m, d, y] = raw.split('/').map(Number);
    date = new Date(Date.UTC(y < 100 ? 2000 + y : y, m - 1, d, 20, 0, 0));
  } else {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export function daysToExpiry(expiry, now = new Date()) {
  const normalized = normalizeExpiry(expiry);
  if (!normalized) return null;
  const target = new Date(`${normalized}T20:00:00Z`);
  return Math.max(1, Math.ceil((target.getTime() - now.getTime()) / MS_PER_DAY));
}

export function blackScholes({ spot, strike, days, sigma, type = 'call', rate = RISK_FREE_RATE, dividendYield = 0 }) {
  if (!(spot > 0) || !(strike > 0) || !(sigma > 0)) return null;
  const T = Math.max(1 / 365, (days || 30) / 365);
  const s = Math.max(0.02, Math.min(3, sigma));
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(spot / strike) + (rate - dividendYield + 0.5 * s * s) * T) / (s * sqrtT);
  const d2 = d1 - s * sqrtT;
  const discR = Math.exp(-rate * T);
  const discQ = Math.exp(-dividendYield * T);
  const pdf = normPdf(d1);
  const isCall = String(type).toLowerCase().startsWith('c');

  const price = isCall
    ? spot * discQ * normCdf(d1) - strike * discR * normCdf(d2)
    : strike * discR * normCdf(-d2) - spot * discQ * normCdf(-d1);
  const delta = isCall ? discQ * normCdf(d1) : -discQ * normCdf(-d1);
  const gamma = (discQ * pdf) / (spot * s * sqrtT);
  const vega = (spot * discQ * pdf * sqrtT) / 100;
  const thetaYear = isCall
    ? (-spot * discQ * pdf * s) / (2 * sqrtT) - rate * strike * discR * normCdf(d2) + dividendYield * spot * discQ * normCdf(d1)
    : (-spot * discQ * pdf * s) / (2 * sqrtT) + rate * strike * discR * normCdf(-d2) - dividendYield * spot * discQ * normCdf(-d1);
  const rho = isCall
    ? strike * T * discR * normCdf(d2)
    : -strike * T * discR * normCdf(-d2);

  return {
    price: Math.max(0, price),
    delta,
    gamma,
    vega,
    thetaPerDay: thetaYear / 365,
    rho,
    d1,
    d2,
  };
}

export function buildOptionView(analysis, option, now = new Date(), marketQuote = null) {
  const o = option || {};
  const right = String(o.type || o.right || 'call').toLowerCase().startsWith('p') ? 'put' : 'call';
  const contractsRaw = Number(o.contracts ?? o.quantity ?? 1);
  const direction = String(o.direction || '').toLowerCase() === 'short' || contractsRaw < 0 ? 'short' : 'long';
  const contracts = Math.abs(contractsRaw) || 1;
  const strike = Number(o.strike);
  const expiry = normalizeExpiry(o.expiry);
  const spot = Number(analysis?.price);
  const realizedSigmaPct = analysis?.metrics?.annualizedVolPct;
  const realizedSigma = realizedSigmaPct != null && Number.isFinite(realizedSigmaPct) ? realizedSigmaPct / 100 : 0.3;
  const rawDte = expiry ? Math.ceil((new Date(`${expiry}T20:00:00Z`).getTime() - now.getTime()) / MS_PER_DAY) : null;
  const expired = rawDte != null && Number.isFinite(rawDte) && rawDte <= 0;
  const dte = rawDte != null && Number.isFinite(rawDte) ? Math.max(1, rawDte) : 30;
  const rate = RISK_FREE_RATE;

  if (!(spot > 0) || !(strike > 0)) {
    return {
      symbol: o.symbol || analysis?.symbol,
      right, direction, contracts, strike, expiry,
      error: 'Underlying price or strike is missing; option could not be valued.',
    };
  }

  const premiumRaw = Number(o.premium ?? o.premiumPerShare);
  const premiumProvided = Number.isFinite(premiumRaw) && premiumRaw > 0;
  const marketPremium = Number(marketQuote?.premium);
  const marketPremiumOk = !premiumProvided && Number.isFinite(marketPremium) && marketPremium >= 0;
  const marketIv = Number(marketQuote?.impliedVolatility); // decimal
  const marketIvOk = Number.isFinite(marketIv) && marketIv > 0 && marketIv < 5;
  const sigma = marketIvOk ? marketIv : realizedSigma;
  const volSource = marketIvOk ? 'implied_volatility_market' : 'realized_volatility_proxy';

  const bs = blackScholes({ spot, strike, days: dte, sigma, type: right, rate });
  if (!bs) {
    return {
      symbol: o.symbol || analysis?.symbol,
      right, direction, contracts, strike, expiry,
      error: 'Option valuation inputs are invalid.',
    };
  }

  const multiplier = 100;
  const premiumPerShare = premiumProvided ? premiumRaw : (marketPremiumOk ? marketPremium : bs.price);
  const premiumSource = premiumProvided
    ? 'user-provided premium'
    : (marketPremiumOk ? (marketQuote?.premiumSource === 'yahoo_mid' ? 'Yahoo option chain (bid/ask mid)' : 'Yahoo option chain (last trade)') : 'Black-Scholes model estimate');
  const intrinsicPerShare = right === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  const timeValuePerShare = Math.max(0, premiumPerShare - intrinsicPerShare);
  const moneynessPct = ((spot - strike) / strike) * 100;
  const signedContracts = direction === 'short' ? -contracts : contracts;
  const estimatedValue = premiumPerShare * multiplier * signedContracts;

  return {
    symbol: o.symbol || analysis?.symbol,
    right,
    direction,
    contracts,
    signedContracts,
    strike: round(strike),
    expiry: expiry || null,
    daysToExpiry: dte,
    expired,
    multiplier,
    underlyingPrice: round(spot),
    moneynessPct: round(moneynessPct, 2),
    moneynessLabel: Math.abs(moneynessPct) < 2 ? 'near the money' : right === 'call' ? (spot > strike ? 'in the money' : 'out of the money') : (spot < strike ? 'in the money' : 'out of the money'),
    intrinsicPerShare: round(intrinsicPerShare),
    timeValuePerShare: round(timeValuePerShare),
    breakEven: round(right === 'call' ? strike + premiumPerShare : strike - premiumPerShare),
    estimatedPremiumPerShare: round(premiumPerShare),
    premiumSource,
    marketQuote: marketQuote ? {
      source: 'Yahoo Finance option chain (unofficial)',
      bid: marketQuote.bid ?? null,
      ask: marketQuote.ask ?? null,
      mid: marketQuote.mid ?? null,
      lastPrice: marketQuote.lastPrice ?? null,
      volume: marketQuote.volume ?? null,
      openInterest: marketQuote.openInterest ?? null,
      impliedVolatilityPct: marketIvOk ? round(marketIv * 100, 2) : null,
      contractSymbol: marketQuote.contractSymbol ?? null,
      expiry: marketQuote.expiry ?? null,
      inTheMoney: !!marketQuote.inTheMoney,
    } : null,
    estimatedValue: round(estimatedValue),
    absoluteValue: round(Math.abs(estimatedValue)),
    notionalExposure: round(spot * multiplier * contracts),
    delta: round(bs.delta, 3),
    deltaShares: round(bs.delta * multiplier * signedContracts, 1),
    gamma: round(bs.gamma, 4),
    thetaPerDay: round(bs.thetaPerDay),
    vegaPerPoint: round(bs.vega),
    rho: round(bs.rho),
    volatilityAssumptionPct: round(sigma * 100, 1),
    volatilitySource: volSource,
    riskFreeRatePct: round(rate * 100, 2),
    valuation: premiumProvided
      ? `Premium is user-provided; Greeks use a Black-Scholes approximation with ${marketIvOk ? 'market implied volatility' : 'realized annualized volatility'}.`
      : (marketPremiumOk
        ? `Premium uses Yahoo option chain quote (${marketQuote?.premiumSource === 'yahoo_mid' ? 'bid/ask mid' : 'last trade'}). Greeks use a Black-Scholes approximation with ${marketIvOk ? 'market implied volatility' : 'realized annualized volatility'}.`
        : 'Black-Scholes approximation using realized annualized volatility (no live option quote matched).'),
    caveats: [
      marketQuote ? 'Market option quote sourced from Yahoo Finance option chain (unofficial); quotes may be delayed or incomplete.' : 'No live options chain quote was matched for this contract; value is model-estimated.',
      (!marketIvOk && !premiumProvided) ? 'Realized volatility is a proxy for implied volatility; premium can differ materially.' : null,
      marketQuote && !marketIvOk ? 'Market implied volatility was unavailable; Greeks use realized volatility proxy.' : null,
      (marketQuote && marketQuote.mid == null && marketQuote.lastPrice != null) ? 'Bid/ask midpoint unavailable; used last trade price.' : null,
      'American-style early-exercise and assignment mechanics are not modeled.',
      direction === 'short' ? 'Short option risk can exceed the premium received; value shown is an estimate of the current obligation.' : 'Long option risk is generally limited to the premium paid.',
      expiry ? null : 'No expiry was parsed; a 30-day placeholder was used.',
    ].filter(Boolean),
  };
}

export function optionLabel(option) {
  if (!option) return null;
  const right = String(option.right || option.type || 'call').toUpperCase().startsWith('P') ? 'P' : 'C';
  const side = option.direction === 'short' ? 'SHORT ' : '';
  return `${side}${option.contracts || 0}x ${option.symbol || ''} ${option.strike || ''}${right} ${option.expiry || ''}`.trim();
}
