// Instrument-aware classification. This is deliberately transparent and overridable:
// known ETFs get explicit profiles; everything else is inferred from symbol/name/profile text.

const KNOWN = {
  SGOV: {
    name: 'iShares 0-3 Month Treasury Bond ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short US Treasury / T-bills',
    durationYears: 0.12, rateSensitivity: 'very low', creditRisk: 'very low — US Treasury bills',
    liquidity: 'very high', expenseRatio: 0.09,
    role: 'Cash substitute / liquidity reserve',
    thesis: 'Holds US Treasury bills maturing in 0–3 months. Designed for capital preservation and liquidity, not capital appreciation. The price line should be almost flat; small dips are usually distribution/roll mechanics, not a broken thesis.',
    riskDrivers: ['Opportunity cost if held instead of higher-return assets', 'Yield resets with short rates', 'Tiny bid/ask or premium/discount effects', 'Not FDIC-insured; still an ETF'],
    useChartSignal: false, scoreOverride: 62, scoreLabel: 'cash substitute — chart score not applicable',
  },
  BIL: {
    name: 'SPDR 1-3 Month T-Bill ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short US Treasury / T-bills',
    durationYears: 0.18, rateSensitivity: 'very low', creditRisk: 'very low — US Treasury bills', liquidity: 'very high',
    role: 'Cash substitute / liquidity reserve',
    thesis: 'Short T-bill exposure with minimal duration. Price is expected to be stable; yield tracks short-term Treasury rates.',
    riskDrivers: ['Opportunity cost', 'Short-rate reset risk', 'ETF trading premium/discount'],
    useChartSignal: false, scoreOverride: 62, scoreLabel: 'cash substitute — chart score not applicable',
  },
  SHV: {
    name: 'iShares Short Treasury Bond ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short US Treasury',
    durationYears: 0.25, rateSensitivity: 'very low', creditRisk: 'very low — US Treasury', liquidity: 'very high',
    role: 'Cash substitute / liquidity reserve',
    thesis: 'Very short Treasury exposure; low price volatility and yield tied to short rates.',
    riskDrivers: ['Opportunity cost', 'Short-rate reset risk'],
    useChartSignal: false, scoreOverride: 62, scoreLabel: 'cash substitute — chart score not applicable',
  },
  GBIL: {
    name: 'Goldman Sachs Access Treasury 0-1 Year ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short US Treasury',
    durationYears: 0.3, rateSensitivity: 'very low', creditRisk: 'very low — US Treasury', liquidity: 'high',
    role: 'Cash substitute / liquidity reserve', useChartSignal: false, scoreOverride: 62, scoreLabel: 'cash substitute — chart score not applicable',
  },
  TBIL: {
    name: 'Invesco 0-3 Month T-Bill ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short US Treasury / T-bills',
    durationYears: 0.15, rateSensitivity: 'very low', creditRisk: 'very low — US Treasury bills', liquidity: 'high',
    role: 'Cash substitute / liquidity reserve', useChartSignal: false, scoreOverride: 62, scoreLabel: 'cash substitute — chart score not applicable',
  },
  ICSH: {
    name: 'iShares Ultra Short Duration Bond ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short investment-grade bonds',
    durationYears: 0.4, rateSensitivity: 'very low', creditRisk: 'low — investment grade, not pure Treasury', liquidity: 'high',
    role: 'Cash-plus / short-duration income', useChartSignal: false, scoreOverride: 60, scoreLabel: 'cash-like — chart score not applicable',
  },
  PULS: {
    name: 'PGIM Ultra Short Bond ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short investment-grade bonds',
    durationYears: 0.5, rateSensitivity: 'very low', creditRisk: 'low — investment grade', liquidity: 'high',
    role: 'Cash-plus / short-duration income', useChartSignal: false, scoreOverride: 60, scoreLabel: 'cash-like — chart score not applicable',
  },
  JPST: {
    name: 'JPMorgan Ultra-Short Income ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short investment-grade bonds',
    durationYears: 0.6, rateSensitivity: 'very low', creditRisk: 'low — investment grade', liquidity: 'high',
    role: 'Cash-plus / short-duration income', useChartSignal: false, scoreOverride: 60, scoreLabel: 'cash-like — chart score not applicable',
  },
  MINT: {
    name: 'PIMCO Enhanced Short Maturity Active ETF',
    kind: 'etf', assetClass: 'cash_equivalent', category: 'Ultra-short active bond',
    durationYears: 0.7, rateSensitivity: 'very low', creditRisk: 'low-to-moderate — active credit', liquidity: 'high',
    role: 'Cash-plus / short-duration income', useChartSignal: false, scoreOverride: 58, scoreLabel: 'cash-like — chart score not applicable',
  },
  SHY: {
    name: 'iShares 1-3 Year Treasury Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Short-duration US Treasury',
    durationYears: 1.7, rateSensitivity: 'low', creditRisk: 'very low — US Treasury', liquidity: 'very high',
    role: 'Low-duration defensive bond exposure',
    thesis: 'Short Treasuries provide modest rate sensitivity and a defensive ballast. Price moves inversely to yields, but much less than long-duration Treasuries.',
    riskDrivers: ['Rising short/intermediate yields', 'Opportunity cost vs cash if curve steepens'],
    useChartSignal: false, scoreOverride: 58, scoreLabel: 'short-duration bond — trend score secondary',
  },
  VGSH: {
    name: 'Vanguard Short-Term Treasury ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Short-duration US Treasury',
    durationYears: 1.8, rateSensitivity: 'low', creditRisk: 'very low — US Treasury', liquidity: 'very high',
    role: 'Low-duration defensive bond exposure', useChartSignal: false, scoreOverride: 58, scoreLabel: 'short-duration bond — trend score secondary',
  },
  IEI: {
    name: 'iShares 3-7 Year Treasury Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Intermediate US Treasury',
    durationYears: 3.8, rateSensitivity: 'moderate', creditRisk: 'very low — US Treasury', liquidity: 'high',
    role: 'Intermediate duration / recession hedge', useChartSignal: false, scoreOverride: 55, scoreLabel: 'bond duration — yield-driven',
  },
  IEF: {
    name: 'iShares 7-10 Year Treasury Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Intermediate-long US Treasury',
    durationYears: 7.6, rateSensitivity: 'high', creditRisk: 'very low — US Treasury', liquidity: 'high',
    role: 'Duration / recession hedge', useChartSignal: false, scoreOverride: 55, scoreLabel: 'bond duration — yield-driven',
  },
  TLT: {
    name: 'iShares 20+ Year Treasury Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Long-duration US Treasury',
    durationYears: 17, rateSensitivity: 'very high', creditRisk: 'very low — US Treasury', liquidity: 'very high',
    role: 'Long-duration recession/deflation hedge',
    thesis: 'TLT is primarily a bet on long yields falling. It can rally sharply in growth scares and fall materially when long yields rise, even with no credit deterioration.',
    riskDrivers: ['Rising 10Y/30Y yields', 'Term premium expansion', 'Inflation surprises', 'Treasury supply/auction stress'],
    useChartSignal: false, scoreOverride: 52, scoreLabel: 'long-duration bond — yield-driven',
  },
  EDV: {
    name: 'Vanguard Extended Duration Treasury ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Extended-duration US Treasury',
    durationYears: 20, rateSensitivity: 'extreme', creditRisk: 'very low — US Treasury', liquidity: 'high',
    role: 'High-convexity duration hedge', useChartSignal: false, scoreOverride: 50, scoreLabel: 'extended-duration bond — yield-driven',
  },
  GOVT: {
    name: 'iShares U.S. Treasury Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Broad US Treasury',
    durationYears: 7, rateSensitivity: 'high', creditRisk: 'very low — US Treasury', liquidity: 'high',
    role: 'Broad Treasury duration exposure', useChartSignal: false, scoreOverride: 54, scoreLabel: 'bond duration — yield-driven',
  },
  BND: {
    name: 'Vanguard Total Bond Market ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Broad US investment-grade bond',
    durationYears: 7, rateSensitivity: 'moderate-high', creditRisk: 'low-to-moderate — investment grade', liquidity: 'high',
    role: 'Core bond ballast', useChartSignal: false, scoreOverride: 55, scoreLabel: 'core bond — yield/credit-driven',
  },
  AGG: {
    name: 'iShares Core U.S. Aggregate Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Broad US investment-grade bond',
    durationYears: 7, rateSensitivity: 'moderate-high', creditRisk: 'low-to-moderate — investment grade', liquidity: 'high',
    role: 'Core bond ballast', useChartSignal: false, scoreOverride: 55, scoreLabel: 'core bond — yield/credit-driven',
  },
  LQD: {
    name: 'iShares Investment Grade Corporate Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'Investment-grade corporate bonds',
    durationYears: 8, rateSensitivity: 'high', creditRisk: 'moderate — corporate credit spreads', liquidity: 'high',
    role: 'Credit-sensitive bond income', useChartSignal: false, scoreOverride: 53, scoreLabel: 'credit bond — rates + spreads',
  },
  HYG: {
    name: 'iShares High Yield Corporate Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'High-yield corporate bonds',
    durationYears: 3.5, rateSensitivity: 'moderate', creditRisk: 'high — high-yield credit spreads', liquidity: 'high',
    role: 'Credit risk appetite / income',
    thesis: 'HYG is driven by credit spreads and default risk more than by Treasury duration alone. It behaves partly like risk assets in stress.',
    riskDrivers: ['Credit spread widening', 'Default rate rise', 'Growth slowdown', 'Liquidity stress'],
    useChartSignal: false, scoreOverride: 52, scoreLabel: 'credit ETF — spreads matter more than trend',
  },
  JNK: {
    name: 'SPDR Bloomberg High Yield Bond ETF',
    kind: 'etf', assetClass: 'fixed_income', category: 'High-yield corporate bonds',
    durationYears: 3.5, rateSensitivity: 'moderate', creditRisk: 'high — high-yield credit spreads', liquidity: 'high',
    role: 'Credit risk appetite / income', useChartSignal: false, scoreOverride: 52, scoreLabel: 'credit ETF — spreads matter more than trend',
  },
  SPY: { name: 'SPDR S&P 500 ETF Trust', kind: 'etf', assetClass: 'equity', category: 'Broad US large-cap equity', role: 'Core US equity beta', useChartSignal: true },
  TXN: { name: 'Texas Instruments Incorporated', kind: 'stock', assetClass: 'equity', category: 'Semiconductors', role: 'Individual company', rateSensitivity: 'company/sector dependent', useChartSignal: true },
  MU: { name: 'Micron Technology, Inc.', kind: 'stock', assetClass: 'equity', category: 'Semiconductors', role: 'Individual company', rateSensitivity: 'company/sector dependent', useChartSignal: true },
  VOO: { name: 'Vanguard S&P 500 ETF', kind: 'etf', assetClass: 'equity', category: 'Broad US large-cap equity', role: 'Core US equity beta', useChartSignal: true },
  IVV: { name: 'iShares Core S&P 500 ETF', kind: 'etf', assetClass: 'equity', category: 'Broad US large-cap equity', role: 'Core US equity beta', useChartSignal: true },
  VTI: { name: 'Vanguard Total Stock Market ETF', kind: 'etf', assetClass: 'equity', category: 'Broad US equity', role: 'Total US equity beta', useChartSignal: true },
  QQQ: { name: 'Invesco QQQ Trust', kind: 'etf', assetClass: 'equity', category: 'US large-cap growth/technology', role: 'Growth/tech beta, rate-sensitive', durationYears: null, rateSensitivity: 'equity-duration sensitive', useChartSignal: true },
  IWM: { name: 'iShares Russell 2000 ETF', kind: 'etf', assetClass: 'equity', category: 'US small-cap equity', role: 'Small-cap / domestic cyclical beta', useChartSignal: true },
  DIA: { name: 'SPDR Dow Jones Industrial Average ETF', kind: 'etf', assetClass: 'equity', category: 'US blue-chip equity', role: 'Blue-chip equity beta', useChartSignal: true },
  SCHD: { name: 'Schwab US Dividend Equity ETF', kind: 'etf', assetClass: 'equity', category: 'US dividend equity', role: 'Quality dividend equity', useChartSignal: true },
  GLD: { name: 'SPDR Gold Shares', kind: 'etf', assetClass: 'commodity', category: 'Gold', role: 'Inflation / real-rate / geopolitical hedge', rateSensitivity: 'inverse real-rate sensitive', useChartSignal: true },
  IAU: { name: 'iShares Gold Trust', kind: 'etf', assetClass: 'commodity', category: 'Gold', role: 'Inflation / real-rate / geopolitical hedge', rateSensitivity: 'inverse real-rate sensitive', useChartSignal: true },
  SLV: { name: 'iShares Silver Trust', kind: 'etf', assetClass: 'commodity', category: 'Silver', role: 'Precious metals / industrial cyclical', rateSensitivity: 'inverse real-rate sensitive', useChartSignal: true },
  USO: { name: 'United States Oil Fund', kind: 'etf', assetClass: 'commodity', category: 'Crude oil', role: 'Tactical oil price exposure', rateSensitivity: 'macro/inflation sensitive', useChartSignal: true },
  VNQ: { name: 'Vanguard Real Estate ETF', kind: 'etf', assetClass: 'real_estate', category: 'US REITs', role: 'Rate-sensitive real estate equity', rateSensitivity: 'high — equity REITs', useChartSignal: true },
  'BTC-USD': { name: 'Bitcoin', kind: 'crypto', assetClass: 'crypto', category: 'Cryptocurrency', role: 'Speculative liquidity / store-of-value narrative', rateSensitivity: 'liquidity/risk-appetite sensitive', useChartSignal: true },
  'ETH-USD': { name: 'Ethereum', kind: 'crypto', assetClass: 'crypto', category: 'Cryptocurrency', role: 'Speculative liquidity / smart-contract ecosystem', rateSensitivity: 'liquidity/risk-appetite sensitive', useChartSignal: true },
  IBIT: { name: 'iShares Bitcoin Trust', kind: 'etf', assetClass: 'crypto', category: 'Spot Bitcoin ETF', role: 'Bitcoin exposure in ETF wrapper', rateSensitivity: 'liquidity/risk-appetite sensitive', useChartSignal: true },
  FBTC: { name: 'Fidelity Wise Origin Bitcoin Fund', kind: 'etf', assetClass: 'crypto', category: 'Spot Bitcoin ETF', role: 'Bitcoin exposure in ETF wrapper', rateSensitivity: 'liquidity/risk-appetite sensitive', useChartSignal: true },
};

const CASH_PATTERN = /(0-?3\s*month|0-?1\s*year|t-?bill|treasury bill|ultra.?short|cash substitute|money market)/i;
const TREASURY_PATTERN = /(treasury|govt|government bond)/i;
const BOND_PATTERN = /(bond|fixed income|aggregate|credit|corporate|high yield|municipal| duration)/i;
const GOLD_PATTERN = /(gold|silver|precious metal)/i;
const OIL_PATTERN = /(oil|crude|energy commodity)/i;
const CRYPTO_PATTERN = /(bitcoin|crypto|ethereum)/i;
const REIT_PATTERN = /(real estate|reit)/i;
const INVERSE_PATTERN = /(inverse|bear|short [0-9]|ultrashort [0-9]|2x|3x|leveraged|proshares ultra)/i;
const EQUITY_ETF_PATTERN = /(etf|index fund|s&p 500|nasdaq|russell|total stock|dividend equity)/i;

function cleanName(name, symbol) {
  if (!name || name === symbol) return null;
  return String(name).replace(/\s*\(.*?\)\s*/g, ' ').trim();
}

export function buildInstrumentProfile(symbol, name, summary, meta = null) {
  const sym = String(symbol || '').toUpperCase();
  const known = KNOWN[sym];
  const longName = cleanName(name, sym) || cleanName(summary?.price?.longName, sym) || '';
  const fundName = summary?.fundProfile?.longName || summary?.fundProfile?.fundName || '';
  const category = summary?.fundProfile?.categoryName || summary?.assetProfile?.industry || '';
  const text = `${longName} ${fundName} ${category}`;
  const profileName = known?.name || longName || fundName || sym;

  if (known) {
    return { ...known, symbol: sym, name: profileName, source: 'known_profile' };
  }

  const base = {
    symbol: sym,
    name: profileName || sym,
    kind: 'unknown',
    assetClass: 'unknown',
    category: category || null,
    role: 'Unclassified security — defaulting to general analysis',
    thesis: 'No instrument-specific profile is available; analysis defaults to price/volume/risk heuristics plus any available fundamentals and news.',
    riskDrivers: [],
    rateSensitivity: 'unknown',
    creditRisk: 'unknown',
    liquidity: 'unknown',
    durationYears: null,
    useChartSignal: true,
    source: 'inferred',
  };
  const unwrapQuoteValue = (value) => value && typeof value === 'object'
    ? (value.raw ?? value.fmt ?? value.value ?? '')
    : value;
  const explicitQuoteType = String(
    unwrapQuoteValue(meta?.instrumentType)
      || unwrapQuoteValue(meta?.quoteType)
      || unwrapQuoteValue(summary?.price?.quoteType)
      || unwrapQuoteValue(summary?.quoteType)
      || unwrapQuoteValue(summary?.price?.typeDisp)
      || ''
  ).toUpperCase();
  if (explicitQuoteType === 'EQUITY' || explicitQuoteType === 'COMMON STOCK') {
    return {
      ...base,
      kind: 'stock', assetClass: 'equity', category: category || 'Individual equity',
      role: 'Individual company', rateSensitivity: 'company/sector dependent',
      thesis: 'Individual equity. Analysis should combine price/risk signals with company fundamentals, sector dynamics, news, and macro sensitivity.',
      riskDrivers: ['Company execution', 'Valuation', 'Earnings/guidance', 'Sector and macro sensitivity'],
    };
  }

  if (INVERSE_PATTERN.test(text) && /(etf|fund|proshares|direxion)/i.test(text)) {
    return {
      ...base,
      kind: 'etf', assetClass: 'leveraged_inverse', category: category || 'Leveraged/inverse ETF',
      role: 'Tactical leveraged/inverse exposure', rateSensitivity: 'derivative/leverage dependent',
      thesis: 'Leveraged and inverse funds are path-dependent and generally suited to short horizons. Daily reset decay can erode returns in choppy markets.',
      riskDrivers: ['Daily leverage reset/decay', 'Volatility drag', 'Path dependency', 'Compounding risk'],
      priorityHint: 'Do not treat a long-term drawdown as a normal value thesis; these are tactical instruments.',
    };
  }
  if (CRYPTO_PATTERN.test(text) || sym.includes('BTC') || sym.includes('ETH')) {
    return { ...base, kind: sym.includes('-USD') ? 'crypto' : 'etf', assetClass: 'crypto', category: category || 'Crypto', role: 'Speculative/liquidity-sensitive exposure', rateSensitivity: 'liquidity/risk-appetite sensitive', riskDrivers: ['Regulatory news', 'Liquidity cycles', 'Volatility', 'Custody/market structure'] };
  }
  // Yahoo sometimes includes words such as "duration" in an equity's
  // profile text. Trust an explicit equity quote type before applying
  // bond-name heuristics; otherwise ordinary stocks such as TXN can be
  // misclassified as fixed income.
  const quoteType = String(
    unwrapQuoteValue(meta?.instrumentType)
      || unwrapQuoteValue(meta?.quoteType)
      || unwrapQuoteValue(summary?.price?.quoteType)
      || unwrapQuoteValue(summary?.quoteType)
      || unwrapQuoteValue(summary?.price?.typeDisp)
      || ''
  ).toUpperCase();
  const equitySectorText = /(semiconductor|software|technology|electronic component|computer hardware|communication equipment|internet|biotech|pharmaceutical|healthcare|medical|retail|automotive|aerospace|defense|industrial machinery|consumer|bank|insurance|financial service|energy|oil & gas|utility)/i;
  if (equitySectorText.test(text)) {
    return {
      ...base,
      kind: 'stock', assetClass: 'equity', category: category || 'Individual equity',
      role: 'Individual company', rateSensitivity: 'company/sector dependent',
      thesis: 'Individual equity. Analysis should combine price/risk signals with company fundamentals, sector dynamics, news, and macro sensitivity.',
      riskDrivers: ['Company execution', 'Valuation', 'Earnings/guidance', 'Sector and macro sensitivity'],
    };
  }
  if (quoteType === 'EQUITY' || quoteType === 'COMMON STOCK') {
    return {
      ...base,
      kind: 'stock', assetClass: 'equity', category: category || 'Individual equity',
      role: 'Individual company', rateSensitivity: 'company/sector dependent',
      thesis: 'Individual equity. Analysis should combine price/risk signals with company fundamentals, sector dynamics, news, and macro sensitivity.',
      riskDrivers: ['Company execution', 'Valuation', 'Earnings/guidance', 'Sector and macro sensitivity'],
    };
  }
  if (GOLD_PATTERN.test(text)) {
    return { ...base, kind: 'etf', assetClass: 'commodity', category: category || 'Precious metals', role: 'Inflation / real-rate hedge', rateSensitivity: 'inverse real-rate sensitive', riskDrivers: ['Real yields', 'USD', 'Geopolitical demand'] };
  }
  if (OIL_PATTERN.test(text)) {
    return { ...base, kind: 'etf', assetClass: 'commodity', category: category || 'Energy commodity', role: 'Tactical commodity exposure', rateSensitivity: 'inflation/growth sensitive', riskDrivers: ['Supply disruptions', 'Global demand', 'Inventories', 'OPEC policy'] };
  }
  if (REIT_PATTERN.test(text)) {
    return { ...base, kind: 'etf', assetClass: 'real_estate', category: category || 'REITs', role: 'Rate-sensitive real estate equity', rateSensitivity: 'high — real estate discount rate', riskDrivers: ['Long yields', 'Cap rates', 'Property fundamentals', 'Financing costs'] };
  }
  if (CASH_PATTERN.test(text)) {
    return {
      ...base,
      kind: 'etf', assetClass: 'cash_equivalent', category: category || 'Ultra-short income',
      role: 'Cash substitute / short-duration income', rateSensitivity: 'very low', creditRisk: category ? 'depends on holdings' : 'low',
      useChartSignal: false, scoreOverride: 58, scoreLabel: 'cash-like — chart score not applicable',
      thesis: 'Cash-equivalent or ultra-short instrument. Price trend is not a thesis signal; income yield and role in the portfolio matter more.',
      riskDrivers: ['Opportunity cost', 'Yield reset with short rates', 'Expense ratio', 'Credit quality of underlying holdings'],
    };
  }
  if (TREASURY_PATTERN.test(text) || BOND_PATTERN.test(text)) {
    const isTreasury = TREASURY_PATTERN.test(text);
    return {
      ...base,
      kind: 'etf', assetClass: 'fixed_income', category: category || (isTreasury ? 'Treasury bonds' : 'Fixed income'),
      role: isTreasury ? 'Duration / defensive ballast' : 'Bond income / credit exposure',
      rateSensitivity: /(long|20\+|25\+)/i.test(text) ? 'very high' : /(short|1-3)/i.test(text) ? 'low' : 'moderate-to-high',
      creditRisk: isTreasury ? 'very low — Treasury' : 'depends on credit quality',
      useChartSignal: false, scoreOverride: 54, scoreLabel: 'bond/credit — yield-driven rather than chart-driven',
      thesis: 'Fixed-income instrument. Price is mostly driven by yields and, for credit funds, spreads — not by the same trend logic used for stocks.',
      riskDrivers: ['Interest-rate changes', 'Credit spreads', 'Duration', 'Inflation surprises'],
    };
  }
  if (EQUITY_ETF_PATTERN.test(text)) {
    return {
      ...base,
      kind: 'etf', assetClass: 'equity', category: category || 'Equity ETF',
      role: 'Diversified equity exposure', rateSensitivity: 'equity-duration sensitive',
      thesis: 'Diversified/equity fund. Trend and relative performance are useful, but holdings and sector concentration matter more than for a single stock.',
      riskDrivers: ['Benchmark/sector concentration', 'Market beta', 'Valuation of underlying holdings', 'Macro/rate sensitivity'],
    };
  }

  return {
    ...base,
    kind: 'stock',
    assetClass: 'equity',
    category: category || summary?.assetProfile?.sector || 'Individual equity',
    role: 'Individual company',
    rateSensitivity: 'company/sector dependent',
    thesis: 'Individual equity. Analysis should combine price/risk signals with company fundamentals, sector dynamics, news, and macro sensitivity.',
    riskDrivers: ['Company execution', 'Valuation', 'Earnings/guidance', 'Sector and macro sensitivity'],
  };
}

export function isCashLike(profile) {
  return profile?.assetClass === 'cash_equivalent';
}

export function isFixedIncome(profile) {
  return profile?.assetClass === 'fixed_income';
}

export function isLeveraged(profile) {
  return profile?.assetClass === 'leveraged_inverse';
}

export function rateContextFor(profile, macro) {
  const signals = macro?.signals || [];
  const find = (name) => signals.find((s) => s && s.name === name);
  const tnx = find('US 10Y yield');
  const irx = find('US 13W T-bill yield');
  const curve = find('Curve (10Y - 13W)');
  const credit = find('Credit vs duration (HYG-TLT 1M)');

  const shortRatePct = irx?.meta?.yieldPct ?? irx?.value ?? null;
  const tenYearYieldPct = tnx?.meta?.yieldPct ?? tnx?.value ?? null;
  const shortDirection = irx?.meta?.direction ?? 'unknown';
  const longDirection = tnx?.meta?.direction ?? 'unknown';
  const curveSpreadPp = curve?.meta?.spreadPp ?? curve?.value ?? null;
  const macroRiskScore = macro?.regime?.riskScore ?? null;
  const macroLabel = macro?.regime?.label || null;

  const implications = [];
  const asset = profile?.assetClass;

  if (asset === 'cash_equivalent') {
    if (shortRatePct != null) implications.push(`Short T-bill yield is ~${shortRatePct}%, so this fund's income should track that level as its holdings mature.`);
    if (shortDirection === 'rising') implications.push('Rising short rates are generally favourable for rolling T-bill income over time.');
    else if (shortDirection === 'falling') implications.push('Falling short rates mean future yield resets will likely be lower; price stability should not be confused with a broken thesis.');
    implications.push('Duration is near zero, so 10Y yield moves should have little direct price impact.');
  } else if (asset === 'fixed_income') {
    const dur = profile?.durationYears;
    if (dur != null) implications.push(`Approximate duration ${dur} years: a 1 pp yield move implies roughly a ${(dur * 1).toFixed(1)}% price move before convexity/credit effects.`);
    if (tenYearYieldPct != null) implications.push(`10Y yield is ~${tenYearYieldPct}% and ${longDirection} over the last month.`);
    if (profile?.category && /high yield|credit|corporate/i.test(profile.category)) {
      implications.push('For credit funds, spreads/default risk can dominate Treasury duration; watch HYG vs TLT.');
    }
  } else if (asset === 'commodity') {
    implications.push('Commodities respond more to real rates, USD, supply shocks, and growth expectations than to equity trend signals.');
    if (curveSpreadPp != null) implications.push(`Curve spread (10Y-13W) is ~${curveSpreadPp} pp, a rough growth/policy context input.`);
  } else if (asset === 'real_estate') {
    if (tenYearYieldPct != null) implications.push(`REIT discount rates are sensitive to long yields; 10Y is ~${tenYearYieldPct}% (${longDirection}).`);
  } else if (asset === 'equity' || asset === 'crypto') {
    if (tenYearYieldPct != null) implications.push(`10Y yield ~${tenYearYieldPct}% (${longDirection}) affects discount rates/valuation sensitivity (more important for long-duration growth names).`);
    if (macroLabel) implications.push(`Use macro as backdrop only: blended regime is "${macroLabel}"${macroRiskScore != null ? ` (${macroRiskScore}/100)` : ''}, which can conflict with single indicators.`);
  }

  if (credit?.detail) {
    const creditVal = Number(credit.value);
    const creditLean = creditVal > 1 ? 'supportive' : creditVal < -1 ? 'defensive' : 'neutral';
    const regime = String(macroLabel || '').toLowerCase();
    const regimeLean = regime.includes('risk-off') ? 'defensive' : regime.includes('risk-on') ? 'supportive' : 'mixed';
    const relation = (creditLean === 'neutral' || regimeLean === 'mixed')
      ? 'a secondary input'
      : (creditLean === regimeLean ? `aligned with the broader ${macroLabel} backdrop` : `a conflicting signal versus the broader ${macroLabel} backdrop`);
    implications.push(`Credit check (HYG vs TLT, 1M): ${credit.detail} This is ${relation}; use it as confirmation, not the main call.`);
  }

  return {
    shortRatePct: round(shortRatePct, 3),
    tenYearYieldPct: round(tenYearYieldPct, 3),
    shortDirection,
    longDirection,
    curveSpreadPp: round(curveSpreadPp, 3),
    macroRiskScore,
    macroLabel,
    creditSignal: credit ? { value: credit.value, detail: credit.detail, tone: credit.tone } : null,
    implications: [...new Set(implications.filter(Boolean))],
  };
}

function round(n, d = 2) {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

export function classifyExposure(holding) {
  const p = holding?.instrument;
  if (p?.assetClass === 'cash_equivalent') return 'Cash / short Treasuries';
  if (p?.assetClass === 'fixed_income') return p.category || 'Fixed income';
  if (p?.assetClass === 'commodity') return p.category || 'Commodities';
  if (p?.assetClass === 'crypto') return p.category || 'Crypto';
  if (p?.assetClass === 'real_estate') return p.category || 'Real estate';
  return holding?.fundamentals?.sector || p?.category || 'Unknown';
}
