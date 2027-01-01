import https from 'https';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode} for ${url}: ${data.slice(0, 120)}`));
        }
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Invalid JSON from ${url}: ${data.slice(0, 120)}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => {
      req.destroy(new Error(`Timeout fetching ${url}`));
    });
  });
}

export async function fetchChart(symbol, range = '1y', interval = '1d') {
  const encoded = encodeURIComponent(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=${interval}&range=${range}&includePrePost=false&events=div%7Csplit`;
  const json = await getJson(url);
  const result = json?.chart?.result?.[0];
  if (!result) {
    const err = json?.chart?.error;
    throw new Error(err?.description || err?.code || `No data for ${symbol}`);
  }
  const meta = result.meta || {};
  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const adj = result.indicators?.adjclose?.[0]?.adjclose || [];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const close = q.close?.[i];
    if (close == null) continue;
    bars.push({
      date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
      open: q.open?.[i] ?? null,
      high: q.high?.[i] ?? null,
      low: q.low?.[i] ?? null,
      close,
      volume: q.volume?.[i] ?? null,
      adjClose: adj[i] ?? close,
    });
  }
  return { meta, bars };
}

export async function fetchQuoteSummary(symbol) {
  // Best-effort: this endpoint may require crumb/cookie in some environments.
  // We try it and return null on failure so the app still works.
  const encoded = encodeURIComponent(symbol);
  const modules = [
    'price',
    'summaryDetail',
    'financialData',
    'defaultKeyStatistics',
    'assetProfile',
    'fundProfile',
    'topHoldings',
    'fundPerformance',
    'earningsTrend',
    'recommendationTrend',
    'calendarEvents',
    'indexTrend',
  ].join(',');
  const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encoded}?modules=${modules}`;
  try {
    const json = await getJson(url);
    return json?.quoteSummary?.result?.[0] || null;
  } catch {
    return null;
  }
}

export async function fetchNews(symbol, count = 6) {
  // Yahoo's public search endpoint is often available even when quoteSummary
  // requires a crumb/cookie. Treat results as noisy context, not as evidence.
  const query = encodeURIComponent(String(symbol || '').trim());
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${query}&quotesCount=1&newsCount=${Math.max(1, Math.min(12, count))}&enableFuzzyQuery=false`;
  try {
    const json = await getJson(url);
    const news = Array.isArray(json?.news) ? json.news : [];
    const sym = String(symbol || '').toUpperCase();
    return news.slice(0, count).map((n) => ({
      title: String(n.title || '').trim(),
      publisher: n.publisher || null,
      url: n.link || null,
      publishedAt: n.providerPublishTime
        ? new Date(n.providerPublishTime * 1000).toISOString()
        : null,
      relatedTickers: Array.isArray(n.relatedTickers) ? n.relatedTickers.slice(0, 8) : [],
      directlyRelated: (n.relatedTickers || []).some((t) => String(t).toUpperCase() === sym),
    })).filter((n) => n.title);
  } catch {
    return [];
  }
}

function toIsoDateFromUnix(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return null;
  // Yahoo option expiration dates are unix seconds (UTC midnight)
  return new Date(n * 1000).toISOString().slice(0, 10);
}

function normalizeYahooOptionContract(c, right) {
  if (!c || typeof c !== 'object') return null;
  const strike = Number(c.strike);
  if (!Number.isFinite(strike)) return null;
  const bid = Number(c.bid);
  const ask = Number(c.ask);
  const last = Number(c.lastPrice);
  const iv = Number(c.impliedVolatility); // decimal (e.g. 0.35)
  return {
    contractSymbol: c.contractSymbol || null,
    right,
    strike,
    expiry: toIsoDateFromUnix(c.expiration),
    bid: Number.isFinite(bid) && bid >= 0 ? bid : null,
    ask: Number.isFinite(ask) && ask >= 0 ? ask : null,
    lastPrice: Number.isFinite(last) && last >= 0 ? last : null,
    change: Number.isFinite(Number(c.change)) ? Number(c.change) : null,
    percentChange: Number.isFinite(Number(c.percentChange)) ? Number(c.percentChange) : null,
    volume: Number.isFinite(Number(c.volume)) ? Number(c.volume) : null,
    openInterest: Number.isFinite(Number(c.openInterest)) ? Number(c.openInterest) : null,
    impliedVolatility: Number.isFinite(iv) && iv > 0 ? iv : null, // decimal
    inTheMoney: !!c.inTheMoney,
    currency: c.currency || 'USD',
  };
}

export async function fetchOptionChain(symbol, expiry = null) {
  // Best-effort: Yahoo option endpoint is unofficial and may fail/rate-limit.
  // expiry can be YYYY-MM-DD; we map it to Yahoo's unix expiration date.
  const encoded = encodeURIComponent(String(symbol || '').trim().toUpperCase());
  const baseUrl = `https://query2.finance.yahoo.com/v7/finance/options/${encoded}`;
  const first = await getJson(baseUrl);
  const result = first?.optionChain?.result?.[0];
  if (!result) {
    const err = first?.optionChain?.error;
    throw new Error(err?.description || err?.code || `No options data for ${symbol}`);
  }

  const expirationDates = Array.isArray(result.expirationDates) ? result.expirationDates : [];
  const expirationDateSet = new Set(expirationDates.map(toIsoDateFromUnix).filter(Boolean));

  let chosen = result;
  let requestedExpiry = null;
  let requestedExpiryMatched = true;
  if (expiry) {
    requestedExpiry = String(expiry).slice(0, 10);
    const matchTs = expirationDates.find(ts => toIsoDateFromUnix(ts) === requestedExpiry);
    if (matchTs) {
      const byDate = await getJson(`${baseUrl}?date=${matchTs}`);
      chosen = byDate?.optionChain?.result?.[0] || chosen;
    } else {
      requestedExpiryMatched = false;
      chosen = null; // don't use a different expiry's chain
    }
  }

  const quote = (chosen?.quote || result.quote) || {};
  const optionsArr = Array.isArray(chosen?.options) ? chosen.options : [];
  const opt = optionsArr[0] || {};
  const calls = (Array.isArray(opt.calls) ? opt.calls : []).map(c => normalizeYahooOptionContract(c, 'call')).filter(Boolean);
  const puts = (Array.isArray(opt.puts) ? opt.puts : []).map(c => normalizeYahooOptionContract(c, 'put')).filter(Boolean);
  const actualExpiry = toIsoDateFromUnix(opt.expirationDate) || (requestedExpiryMatched ? (calls[0]?.expiry || puts[0]?.expiry || null) : null);

  return {
    symbol: String(symbol || '').trim().toUpperCase(),
    underlyingPrice: Number.isFinite(Number(quote.regularMarketPrice)) ? Number(quote.regularMarketPrice) : null,
    currency: quote.currency || 'USD',
    expirationDates: expirationDates.map(toIsoDateFromUnix).filter(Boolean),
    expirationDateSet: [...expirationDateSet],
    requestedExpiry,
    requestedExpiryMatched,
    expiry: actualExpiry,
    calls,
    puts,
    all: [...calls, ...puts],
  };
}

export function selectOptionQuote(chain, { right, strike, expiry = null }) {
  if (!chain) return null;
  const wantRight = String(right || '').toLowerCase().startsWith('p') ? 'put' : 'call';
  const wantStrike = Number(strike);
  const wantExpiry = expiry ? String(expiry).slice(0, 10) : (chain.expiry || null);
  const list = Array.isArray(chain.all) ? chain.all : [];
  // Do NOT fall back across expiries; a different expiry is a different contract.
  const pool = list.filter(c => c && c.right === wantRight && Number(c.strike) === wantStrike && (!wantExpiry || c.expiry === wantExpiry));
  if (!pool.length) return null;
  // Prefer contract with a usable quote, then higher open interest / volume
  pool.sort((a, b) => {
    const qa = (a.bid != null && a.ask != null) || a.lastPrice != null ? 1 : 0;
    const qb = (b.bid != null && b.ask != null) || b.lastPrice != null ? 1 : 0;
    if (qb !== qa) return qb - qa;
    return (Number(b.openInterest) || 0) - (Number(a.openInterest) || 0) || (Number(b.volume) || 0) - (Number(a.volume) || 0);
  });
  const c = pool[0];
  const bid = c.bid;
  const ask = c.ask;
  const mid = (bid != null && ask != null && ask >= bid) ? (bid + ask) / 2 : null;
  const premium = mid != null ? mid : (c.lastPrice != null ? c.lastPrice : null);
  const source = mid != null ? 'yahoo_mid' : (c.lastPrice != null ? 'yahoo_last' : null);
  return {
    ...c,
    mid,
    premium,
    premiumSource: source,
    quoteAgeNote: source === 'yahoo_last' ? 'Used last trade because bid/ask midpoint unavailable.' : null,
  };
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
