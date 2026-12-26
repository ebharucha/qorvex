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

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
