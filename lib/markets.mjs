// Forex and commodities profiles/normalization for deep-dive tabs.
// Uses Yahoo Finance chart symbols (e.g. EURUSD=X, CL=F).

const FX_ALIASES = {
  DXY: 'DX-Y.NYB',
  USDINDEX: 'DX-Y.NYB',
  DOLLAR: 'DX-Y.NYB',
};

const G10 = new Set(['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'CAD', 'AUD', 'NZD', 'SEK', 'NOK']);

const FX_INFO = {
  EUR: { name: 'Euro', centralBank: 'ECB', region: 'Euro area' },
  USD: { name: 'US Dollar', centralBank: 'Federal Reserve', region: 'United States' },
  JPY: { name: 'Japanese Yen', centralBank: 'BoJ', region: 'Japan' },
  GBP: { name: 'British Pound', centralBank: 'BoE', region: 'United Kingdom' },
  CHF: { name: 'Swiss Franc', centralBank: 'SNB', region: 'Switzerland' },
  CAD: { name: 'Canadian Dollar', centralBank: 'BoC', region: 'Canada' },
  AUD: { name: 'Australian Dollar', centralBank: 'RBA', region: 'Australia' },
  NZD: { name: 'New Zealand Dollar', centralBank: 'RBNZ', region: 'New Zealand' },
  SEK: { name: 'Swedish Krona', centralBank: 'Riksbank', region: 'Sweden' },
  NOK: { name: 'Norwegian Krone', centralBank: 'Norges Bank', region: 'Norway' },
  SGD: { name: 'Singapore Dollar', centralBank: 'MAS', region: 'Singapore' },
  HKD: { name: 'Hong Kong Dollar', centralBank: 'HKMA', region: 'Hong Kong' },
  CNY: { name: 'Chinese Yuan', centralBank: 'PBoC', region: 'China' },
  CNH: { name: 'Chinese Yuan (Offshore)', centralBank: 'PBoC', region: 'China (offshore)' },
  MXN: { name: 'Mexican Peso', centralBank: 'Banxico', region: 'Mexico' },
  ZAR: { name: 'South African Rand', centralBank: 'SARB', region: 'South Africa' },
  INR: { name: 'Indian Rupee', centralBank: 'RBI', region: 'India' },
  KRW: { name: 'South Korean Won', centralBank: 'BoK', region: 'South Korea' },
  TWD: { name: 'Taiwan Dollar', centralBank: 'CBC', region: 'Taiwan' },
  THB: { name: 'Thai Baht', centralBank: 'BoT', region: 'Thailand' },
  MYR: { name: 'Malaysian Ringgit', centralBank: 'BNM', region: 'Malaysia' },
  IDR: { name: 'Indonesian Rupiah', centralBank: 'BI', region: 'Indonesia' },
  PHP: { name: 'Philippine Peso', centralBank: 'BSP', region: 'Philippines' },
  DKK: { name: 'Danish Krone', centralBank: 'Danmarks Nationalbank', region: 'Denmark' },
  PLN: { name: 'Polish Zloty', centralBank: 'NBP', region: 'Poland' },
  CZK: { name: 'Czech Koruna', centralBank: 'CNB', region: 'Czechia' },
  HUF: { name: 'Hungarian Forint', centralBank: 'MNB', region: 'Hungary' },
  TRY: { name: 'Turkish Lira', centralBank: 'CBRT', region: 'Turkey' },
  BRL: { name: 'Brazilian Real', centralBank: 'BCB', region: 'Brazil' },
  ILS: { name: 'Israeli Shekel', centralBank: 'BoI', region: 'Israel' },
};

export function normalizeForexSymbol(input) {
  let s = String(input || '').trim().toUpperCase().replace(/\//g, '');
  if (!s) return null;
  s = FX_ALIASES[s] || s;
  if (s === 'DX-Y.NYB') return s;
  // Common Yahoo shorthand like SGD=X (USD/SGD) or JPY=X (USD/JPY)
  if (/^[A-Z]{3}=X$/.test(s)) return s;
  if (/^[A-Z]{6}$/.test(s)) s = `${s}=X`;
  // Accept Yahoo FX symbols like EURUSD=X, USDSGD=X, etc.
  if (/^[A-Z]{6}=X$/.test(s)) return s;
  // Allow other Yahoo-style FX/index symbols that include '=' (defensive)
  if (/^[A-Z0-9.^=\-]{2,20}$/.test(s) && s.includes('=')) return s;
  return null;
}

export function parseForexSymbols(input) {
  const parts = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const sym = normalizeForexSymbol(part);
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
    }
    if (out.length >= 20) break;
  }
  // default G10 view when nothing valid provided? caller decides
  return out;
}

export function forexDisplaySymbol(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s === 'DX-Y.NYB') return 'DXY';
  // Yahoo shorthand like SGD=X means USD/SGD
  if (/^[A-Z]{3}=X$/.test(s)) return `USD${s.slice(0, 3)}`;
  return s.replace(/=X$/, '');
}

export function forexBaseQuote(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s === 'DX-Y.NYB') return { base: 'USD', quote: 'Basket' };
  if (/^[A-Z]{3}=X$/.test(s)) return { base: 'USD', quote: s.slice(0, 3) };
  const d = s.replace(/=X$/, '').replace(/[^A-Z]/g, '');
  return { base: d.slice(0, 3), quote: d.slice(3, 6) };
}

export function buildForexProfile(symbol, meta = null) {
  const canonical = normalizeForexSymbol(symbol) || String(symbol || '').toUpperCase();
  const display = forexDisplaySymbol(canonical);
  const { base, quote } = forexBaseQuote(canonical);
  const b = FX_INFO[base];
  const q = FX_INFO[quote];
  const isDxy = canonical === 'DX-Y.NYB';
  const isG10Pair = G10.has(base) && G10.has(quote);
  const name = isDxy
    ? 'US Dollar Index'
    : (meta?.shortName || meta?.longName || `${b?.name || base} / ${q?.name || quote}`);
  const pairRole = isDxy
    ? 'Broad USD benchmark versus major currencies'
    : `${isG10Pair ? 'G10' : 'Global'} FX pair: ${base} priced in ${quote}`;
  const rateDiff = (!isDxy && b && q)
    ? `Policy-rate differential (${b.centralBank} vs ${q.centralBank}), inflation surprises, and growth momentum.`
    : 'Relative rates, inflation/growth surprises, and risk sentiment.';
  return {
    symbol: canonical,
    displaySymbol: display,
    name,
    kind: 'forex',
    assetClass: 'forex',
    category: isDxy ? 'Dollar index' : (isG10Pair ? 'G10 FX' : 'FX'),
    role: pairRole,
    thesis: isDxy
      ? 'The US Dollar Index tracks USD strength against a major-currency basket. It is a macro barometer for global risk appetite, relative rates, and USD funding conditions — not a cash-flow asset.'
      : `${display} reflects the relative macro and rate path of ${b?.name || base} versus ${q?.name || quote}. FX trends are driven by rate differentials, inflation/growth surprises, central-bank guidance, terms of trade, and risk sentiment rather than equity fundamentals.`,
    rateSensitivity: 'high — rate differentials and central-bank expectations are primary drivers',
    creditRisk: 'sovereign / central-bank policy risk (not corporate credit)',
    liquidity: isDxy ? 'index proxy (futures/ETF liquidity varies)' : (isG10Pair ? 'typically very high in G10 spot/futures markets' : 'varies by pair (majors/liquid crosses higher; EM/local pairs can gap wider)'),
    riskDrivers: isDxy
      ? ['US rate expectations and real yields', 'Global risk-off/risk-on flows', 'Relative growth surprises', 'Fed communication']
      : [rateDiff, `${b?.centralBank || base} / ${q?.centralBank || quote} guidance and policy`, 'Risk sentiment (carry vs safe-haven flows)', 'Terms-of-trade and growth data surprises'],
    useChartSignal: true,
    scoreLabel: 'FX technical/risk heuristic (not advice)',
    // TradingView's FX_IDC namespace is broadly available for spot FX pairs (incl. USDSGD).
    chartSymbol: isDxy ? 'TVC:DXY' : `FX_IDC:${display}`,
    newsQuery: isDxy ? 'US dollar index DXY forex' : `${base} ${quote} forex currency pair`,
    benchmarkSymbol: 'DX-Y.NYB',
  };
}

const COMMODITY_ALIASES = {
  CL: 'CL=F', OIL: 'CL=F', WTI: 'CL=F', CRUDE: 'CL=F', CRUDEOIL: 'CL=F',
  BZ: 'BZ=F', BRENT: 'BZ=F',
  GC: 'GC=F', GOLD: 'GC=F', XAU: 'GC=F',
  SI: 'SI=F', SILVER: 'SI=F', XAG: 'SI=F',
  HG: 'HG=F', COPPER: 'HG=F',
  NG: 'NG=F', NATGAS: 'NG=F', GAS: 'NG=F',
};

const COMMODITY_INFO = {
  'CL=F': {
    name: 'Crude Oil (WTI)',
    category: 'Energy',
    role: 'Global growth / inflation / geopolitical risk barometer',
    thesis: 'WTI crude prices reflect the balance of global supply, OPEC+ policy, inventories, and demand tied to growth and transport. It is highly sensitive to geopolitics and macro cycles.',
    riskDrivers: ['OPEC+ supply decisions and spare capacity', 'Global growth / demand slowdown', 'Inventory and refinery dynamics', 'Geopolitical supply disruptions', 'USD and rates'],
    chartSymbol: 'TVC:USOIL',
    newsQuery: 'WTI crude oil market',
    benchmark: 'CL=F',
  },
  'BZ=F': {
    name: 'Brent Crude Oil',
    category: 'Energy',
    role: 'Global oil benchmark',
    thesis: 'Brent is the global seaborne crude benchmark. It responds to supply/demand balance, OPEC+ policy, and geopolitical risk premia.',
    riskDrivers: ['OPEC+ policy', 'Global demand', 'Geopolitics', 'Inventories', 'USD'],
    chartSymbol: 'TVC:UKOIL',
    newsQuery: 'Brent crude oil market',
    benchmark: 'CL=F',
  },
  'HG=F': {
    name: 'Copper',
    category: 'Industrial metal',
    role: 'Global growth / electrification bellwether ("Dr. Copper")',
    thesis: 'Copper prices are a real-time read on global industrial activity, China demand, and electrification/grid investment. Supply is constrained by long mine lead times.',
    riskDrivers: ['China/property and manufacturing demand', 'Global growth momentum', 'Mine supply disruptions and inventories', 'USD and real rates', 'Energy/input costs'],
    chartSymbol: 'COMEX:HG1!',
    newsQuery: 'copper price market',
    benchmark: 'HG=F',
  },
  'GC=F': {
    name: 'Gold',
    category: 'Precious metal',
    role: 'Real-rate hedge / safe haven / reserve asset',
    thesis: 'Gold is driven primarily by real yields, USD, central-bank buying, and safe-haven demand. It has no cash flows; opportunity cost rises when real rates are high.',
    riskDrivers: ['Real yields and Fed policy', 'USD strength', 'Central-bank buying', 'Geopolitical/risk-off demand', 'ETF flows'],
    chartSymbol: 'TVC:GOLD',
    newsQuery: 'gold price market',
    benchmark: 'GC=F',
  },
  'SI=F': {
    name: 'Silver',
    category: 'Precious / industrial metal',
    role: 'Hybrid monetary metal + industrial/solar demand',
    thesis: 'Silver combines gold-like monetary sensitivity with industrial demand (solar, electronics). It is usually more volatile than gold and can amplify precious-metals moves.',
    riskDrivers: ['Real yields and USD (like gold)', 'Industrial/solar demand', 'Gold-silver ratio mean reversion', 'Inventory and mine supply', 'Risk sentiment / volatility'],
    chartSymbol: 'TVC:SILVER',
    newsQuery: 'silver price market',
    benchmark: 'GC=F',
  },
  'NG=F': {
    name: 'Natural Gas',
    category: 'Energy',
    role: 'Weather/storage-driven energy commodity',
    thesis: 'Natural gas is dominated by weather, storage levels, LNG flows, and regional supply constraints. It is structurally more volatile and seasonal than oil.',
    riskDrivers: ['Weather and heating/cooling demand', 'Storage inventories', 'LNG export flows', 'Supply disruptions', 'Seasonality and volatility spikes'],
    chartSymbol: 'TVC:NATURALGAS',
    newsQuery: 'natural gas price market',
    benchmark: 'CL=F',
  },
};

export function normalizeCommoditySymbol(input) {
  let s = String(input || '').trim().toUpperCase();
  if (!s) return null;
  s = s.replace(/\s+/g, '');
  s = COMMODITY_ALIASES[s] || s;
  // common futures form already
  if (/^[A-Z]{1,3}=F$/.test(s)) return s;
  // allow some other yahoo commodity tickers
  if (/^[A-Z0-9.^=\-]{2,20}$/.test(s)) return COMMODITY_ALIASES[s] || s;
  return null;
}

export function parseCommoditySymbols(input) {
  const rawParts = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  // handle "crude oil" / "natural gas" two-word tokens in string input
  let parts = rawParts;
  if (!Array.isArray(input)) {
    const tokens = String(input || '').split(/[\n,;]+/).flatMap(chunk => chunk.trim().split(/\s+/)).map(x => x.trim()).filter(Boolean);
    const merged = [];
    for (let i = 0; i < tokens.length; i++) {
      const a = tokens[i].toUpperCase();
      const b = (tokens[i + 1] || '').toUpperCase();
      if (a === 'CRUDE' && b === 'OIL') { merged.push('CRUDEOIL'); i++; continue; }
      if (a === 'NATURAL' && b === 'GAS') { merged.push('NATGAS'); i++; continue; }
      merged.push(tokens[i]);
    }
    parts = merged;
  }
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const sym = normalizeCommoditySymbol(part);
    if (sym && !seen.has(sym)) { seen.add(sym); out.push(sym); }
    if (out.length >= 20) break;
  }
  return out;
}

export function commodityDisplaySymbol(symbol) {
  const s = String(symbol || '').toUpperCase();
  const map = { 'CL=F': 'WTI Crude', 'BZ=F': 'Brent', 'GC=F': 'Gold', 'SI=F': 'Silver', 'HG=F': 'Copper', 'NG=F': 'Nat Gas' };
  return map[s] || s.replace(/=F$/, '');
}

export function buildCommodityProfile(symbol, meta = null) {
  const canonical = normalizeCommoditySymbol(symbol) || String(symbol || '').toUpperCase();
  const info = COMMODITY_INFO[canonical];
  const name = info?.name || meta?.shortName || meta?.longName || canonical;
  return {
    symbol: canonical,
    displaySymbol: commodityDisplaySymbol(canonical),
    name,
    kind: 'commodity',
    assetClass: 'commodity',
    category: info?.category || 'Commodity',
    role: info?.role || 'Commodity price exposure',
    thesis: info?.thesis || 'Commodity prices are driven by supply/demand balances, inventories, macro growth, USD, and rates. There are no equity fundamentals; use trend, volatility, and macro context.',
    rateSensitivity: /Gold|Silver|Precious/i.test(info?.category || '') ? 'inverse real-rate sensitive' : 'macro/growth/USD sensitive',
    creditRisk: 'n/a — futures/spot proxy (roll/contract risk applies)',
    liquidity: 'futures-market dependent (front-month liquidity usually high)',
    riskDrivers: info?.riskDrivers || ['Supply/demand balance', 'USD and rates', 'Inventories', 'Macro growth'],
    useChartSignal: true,
    scoreLabel: 'Commodity technical/risk heuristic (not advice)',
    chartSymbol: info?.chartSymbol || canonical,
    newsQuery: info?.newsQuery || `${name} commodity market`,
    benchmarkSymbol: info?.benchmark || null,
  };
}
