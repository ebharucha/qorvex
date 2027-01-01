import https from 'https';
import { detectProvider } from './briefing.mjs';

const ASSET_CLASSES = ['equities', 'crypto', 'forex', 'commodities', 'macro'];
const BIASES = ['Defensive', 'Neutral', 'Constructive', 'Bearish'];

export const ASSET_CLASS_BRIEFING_SYSTEM_PROMPT = `You are the institutional multi-asset strategist for Qorvex. Write a synchronized Asset Class Briefing for a trading desk using ONLY the supplied structured JSON metrics and active Macro Regime.

Return strict JSON with exactly five keys: equities, crypto, forex, commodities, macro. Each value must have exactly: bias, headline, summary.
- bias must be exactly one of: Defensive, Neutral, Constructive, Bearish.
- headline: maximum 14 words; crisp, institutional, and captures the primary direction and tension.
- summary: exactly 2 concise sentences. Cite specific figures/metrics from the payload, interpret the tension rather than listing data, and name a concrete level, threshold, or observable trigger to watch.
- All five summaries must use the same macro regime context and must not contradict one another. Distinguish a local asset-class signal from the blended regime when they diverge.
- Do not invent facts, technical levels, or forecasts. If a metric is unavailable, state that plainly and use an available metric as the trigger.
- No disclaimers, generic filler, or investment instructions.`;

const CLASS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['bias', 'headline', 'summary'],
  properties: {
    bias: { type: 'string', enum: BIASES },
    headline: { type: 'string' },
    summary: { type: 'string' },
  },
};

export const ASSET_CLASS_BRIEFING_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ASSET_CLASSES,
  properties: Object.fromEntries(ASSET_CLASSES.map(key => [key, CLASS_SCHEMA])),
};

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function calcSeriesStats(rows) {
  const values = (Array.isArray(rows) ? rows : [])
    .map(row => Number(typeof row === 'number' ? row : row?.value))
    .filter(Number.isFinite);
  if (!values.length) return { price: null, return1mPct: null, return3mPct: null, sma200: null, vsSma200Pct: null };
  const price = values.at(-1);
  const returnFor = (days) => {
    const start = values[Math.max(0, values.length - 1 - days)];
    return Number.isFinite(start) && start !== 0 ? (price / start - 1) * 100 : null;
  };
  const tail200 = values.slice(-200);
  const sma200 = tail200.length === 200 ? tail200.reduce((sum, value) => sum + value, 0) / 200 : null;
  return {
    price: round(price, 4),
    return1mPct: round(returnFor(21)),
    return3mPct: round(returnFor(63)),
    sma200: round(sma200, 4),
    vsSma200Pct: sma200 ? round((price / sma200 - 1) * 100) : null,
  };
}

function indicatorById(state, id) {
  return (state?.indicators || []).find(item => item.id === id) || null;
}

export function buildAssetClassBriefingPayload(data, state) {
  const tactical = data?.tactical?.series || {};
  const assets = data?.assetClassSeries || {};
  const btc = data?.btc?.series || [];
  const gold = data?.gold?.series || [];
  const copper = assets.copper || [];
  const macroRealYield = indicatorById(state, 'dfii10');
  const macroCredit = indicatorById(state, 'bamlh0a0hy');
  const macroLiquidity = indicatorById(state, 'net_liquidity');
  const macroInflation = indicatorById(state, 't5yifr');
  const macroCurve = indicatorById(state, 't10y2y');
  const copperGold = indicatorById(state, 'copper_gold');
  const internals = Object.fromEntries((state?.tacticalInternals?.signals || []).map(item => [item.id, item]));

  return {
    asOf: state?.asOf || data?.asOf || null,
    macroRegime: {
      quadrant: state?.regime?.quadrant ?? null,
      name: state?.regime?.name || 'Unavailable',
      subtitle: state?.regime?.subtitle || null,
      confidenceScore: state?.regime?.confidenceScore ?? null,
      invalidationThresholds: state?.regime?.invalidationThresholds || [],
    },
    equities: {
      sp500: calcSeriesStats(tactical.spy),
      smallCaps: calcSeriesStats(tactical.iwm),
      iwmMinusSpy90dPp: internals.iwm_spy?.change90d?.value ?? null,
      realYield: macroRealYield ? {
        levelPct: macroRealYield.value,
        change30dBps: macroRealYield.change30d?.value ?? null,
        percentile10y: macroRealYield.percentile10y,
      } : null,
    },
    crypto: {
      bitcoin: calcSeriesStats(btc),
      ethereum: calcSeriesStats(assets.eth),
      bitcoinMinusEthereum1mPp: (() => {
        const b = calcSeriesStats(btc).return1mPct;
        const e = calcSeriesStats(assets.eth).return1mPct;
        return b == null || e == null ? null : round(b - e);
      })(),
    },
    forex: {
      dollarIndex: calcSeriesStats(tactical.dxy),
      eurUsd: calcSeriesStats(assets.eurusd),
      usdJpy: calcSeriesStats(assets.usdjpy),
    },
    commodities: {
      wtiCrude: calcSeriesStats(assets.wti),
      copper: calcSeriesStats(copper),
      gold: calcSeriesStats(gold),
      copperGoldRatioChange30dPct: copperGold?.change30d?.value ?? null,
    },
    macro: {
      regime: state?.regime?.name || 'Unavailable',
      realYield10y: macroRealYield ? {
        levelPct: macroRealYield.value,
        change30dBps: macroRealYield.change30d?.value ?? null,
        percentile10y: macroRealYield.percentile10y,
      } : null,
      highYieldSpread: macroCredit ? {
        levelBps: round(macroCredit.value * 100, 1),
        change30dBps: macroCredit.change30d?.value ?? null,
      } : null,
      netLiquidity: macroLiquidity ? {
        levelTrillions: macroLiquidity.value,
        change30dPct: macroLiquidity.change30d?.value ?? null,
      } : null,
      forwardInflation5y5y: macroInflation ? {
        levelPct: macroInflation.value,
        change30dBps: macroInflation.change30d?.value ?? null,
      } : null,
      curve10y2y: macroCurve ? {
        levelBps: round(macroCurve.value * 100, 1),
        change30dBps: macroCurve.change30d?.value ?? null,
      } : null,
      internals: Object.fromEntries(Object.entries(internals).map(([id, item]) => [id, {
        status: item.status,
        primary: item.primary?.value ?? item.value ?? null,
      }])),
    },
  };
}

function pct(value) {
  return value == null ? 'unavailable' : `${value > 0 ? '+' : ''}${value}%`;
}
function pp(value) {
  return value == null ? 'unavailable' : `${value > 0 ? '+' : ''}${value} pp`;
}
function price(value, digits = 2) {
  return value == null ? 'unavailable' : Number(value).toLocaleString('en-US', { maximumFractionDigits: digits });
}
function statsText(label, stats) {
  return `${label} ${stats?.price == null ? 'quote unavailable' : `at ${price(stats.price)}; 1M ${pct(stats.return1mPct)}, 3M ${pct(stats.return3mPct)}`}`;
}

export function buildDeterministicAssetClassBriefings(payload) {
  const eq = payload.equities || {};
  const crypto = payload.crypto || {};
  const fx = payload.forex || {};
  const cmdty = payload.commodities || {};
  const macro = payload.macro || {};
  const regime = payload.macroRegime || {};

  const spy = eq.sp500 || {};
  const small = eq.smallCaps || {};
  const btc = crypto.bitcoin || {};
  const dxy = fx.dollarIndex || {};
  const wti = cmdty.wtiCrude || {};
  const real = macro.realYield10y || {};
  const spread = macro.highYieldSpread || {};
  const breadth = eq.iwmMinusSpy90dPp;

  const equitiesBias = spy.vsSma200Pct != null && spy.vsSma200Pct < -3 && (spy.return1mPct ?? 0) < 0
    ? 'Bearish'
    : spy.vsSma200Pct != null && spy.vsSma200Pct > 1 && (breadth ?? 0) > 0 ? 'Constructive'
    : spy.return1mPct != null && spy.return1mPct < -3 ? 'Defensive' : 'Neutral';
  const cryptoBias = btc.return1mPct != null && btc.return1mPct < -8 ? 'Bearish'
    : btc.return1mPct != null && btc.return1mPct > 5 && (btc.vsSma200Pct == null || btc.vsSma200Pct > 0) ? 'Constructive'
    : btc.return1mPct != null && btc.return1mPct < 0 ? 'Defensive' : 'Neutral';
  const forexBias = dxy.return1mPct != null && dxy.return1mPct > 2 ? 'Defensive'
    : dxy.return1mPct != null && dxy.return1mPct < -2 ? 'Constructive' : 'Neutral';
  const copperGoldChange = cmdty.copperGoldRatioChange30dPct;
  const commoditiesBias = copperGoldChange != null && copperGoldChange < -3 ? 'Defensive'
    : wti.return1mPct != null && wti.return1mPct < -8 ? 'Bearish'
    : copperGoldChange != null && copperGoldChange > 3 ? 'Constructive' : 'Neutral';
  const macroBias = regime.quadrant === 3 || regime.quadrant === 4 ? 'Defensive'
    : regime.quadrant === 1 ? 'Constructive' : 'Neutral';
  const invalidation = regime.invalidationThresholds?.[0] || 'a sustained reversal in the regime’s primary indicators';

  return {
    equities: {
      bias: equitiesBias,
      headline: equitiesBias === 'Constructive' ? 'Large-cap trend holds; small-cap breadth remains the test'
        : equitiesBias === 'Bearish' ? 'Trend damage deepens as breadth fails to confirm'
        : 'Index trend and market breadth remain the key cross-check',
      summary: `${statsText('S&P 500', spy)}; IWM minus SPY 90-day breadth is ${pp(breadth)}${spy.vsSma200Pct == null ? '' : `, with SPY ${pct(spy.vsSma200Pct)} versus its 200-day average`}. Watch the S&P 500 ${spy.sma200 == null ? '200-day average when available' : `200-day level near ${price(spy.sma200)}`} and whether small caps continue to confirm.`,
    },
    crypto: {
      bias: cryptoBias,
      headline: cryptoBias === 'Constructive' ? 'Bitcoin momentum improves; confirmation remains essential'
        : cryptoBias === 'Bearish' ? 'Bitcoin weakness keeps crypto risk skewed lower'
        : 'Crypto direction hinges on Bitcoin trend persistence',
      summary: `${statsText('Bitcoin', btc)}; BTC minus ETH 1-month relative return is ${pct(crypto.bitcoinMinusEthereum1mPp)}. Watch Bitcoin ${btc.sma200 == null ? '1-month momentum for a sustained turn' : `against its 200-day level near ${price(btc.sma200)}`} for confirmation.`,
    },
    forex: {
      bias: forexBias,
      headline: forexBias === 'Defensive' ? 'Dollar strength tightens conditions across major FX'
        : forexBias === 'Constructive' ? 'Dollar softness eases the broad FX backdrop'
        : 'Dollar direction is mixed; rate differentials remain decisive',
      summary: `${statsText('DXY', dxy)}; EUR/USD is ${fx.eurUsd?.price == null ? 'unavailable' : `${price(fx.eurUsd.price, 4)} with a 1-month move of ${pct(fx.eurUsd.return1mPct)}`} and USD/JPY is ${fx.usdJpy?.price == null ? 'unavailable' : `${price(fx.usdJpy.price, 2)} (${pct(fx.usdJpy.return1mPct)} 1M)`}. Watch DXY near ${price(dxy.price)} for a sustained break in its 1-month direction.`,
    },
    commodities: {
      bias: commoditiesBias,
      headline: commoditiesBias === 'Constructive' ? 'Industrial metals firm; energy remains the swing factor'
        : commoditiesBias === 'Bearish' ? 'Energy weakness pressures the broad commodity tape'
        : 'Growth-sensitive metals and energy send a mixed signal',
      summary: `${statsText('WTI crude', wti)}; copper is ${pct(cmdty.copper?.return1mPct)} over 1 month, the copper/gold ratio is ${pct(copperGoldChange)} over 30 days, and gold is ${pct(cmdty.gold?.return1mPct)} 1M. Watch WTI near ${price(wti.price)} and whether copper/gold confirms or diverges from the active regime.`,
    },
    macro: {
      bias: macroBias,
      headline: `${regime.name || 'Macro regime'}: rates and credit set the risk budget`,
      summary: `The active regime is ${regime.name || 'unavailable'} (Q${regime.quadrant ?? '—'}, confidence ${regime.confidenceScore ?? '—'}/100); 10-year real yield is ${real.levelPct == null ? 'unavailable' : `${real.levelPct}% at P${real.percentile10y ?? '—'}`} and HY spreads are ${spread.levelBps == null ? 'unavailable' : `${spread.levelBps} bps`}. Watch ${invalidation} as the explicit regime invalidation trigger.`,
    },
  };
}

function exactKeys(obj, keys) {
  return obj && typeof obj === 'object' && !Array.isArray(obj)
    && Object.keys(obj).length === keys.length
    && keys.every(key => Object.hasOwn(obj, key));
}

function sentenceCount(text) {
  return (String(text).match(/[.!?](?:["')\]]*)?(?:\s|$)/g) || []).length;
}

export function validateAssetClassBriefings(parsed) {
  if (!exactKeys(parsed, ASSET_CLASSES)) throw new Error('Asset class briefing must contain exactly the five required keys');
  const cleaned = {};
  for (const key of ASSET_CLASSES) {
    const item = parsed[key];
    if (!exactKeys(item, ['bias', 'headline', 'summary'])) throw new Error(`Invalid ${key} briefing shape`);
    const bias = String(item.bias || '').trim();
    const headline = String(item.headline || '').replace(/\s+/g, ' ').trim();
    const summary = String(item.summary || '').replace(/\s+/g, ' ').trim();
    if (!BIASES.includes(bias)) throw new Error(`Invalid ${key} bias`);
    if (!headline || headline.split(/\s+/).length > 14) throw new Error(`${key} headline exceeds 14 words or is empty`);
    if (!summary || sentenceCount(summary) !== 2) throw new Error(`${key} summary must contain exactly two sentences`);
    cleaned[key] = { bias, headline, summary };
  }
  return cleaned;
}

function requestFor({ provider, apiKey, model, baseUrl, payload }) {
  const jsonPayload = JSON.stringify(payload);
  const root = String(baseUrl || '').replace(/\/+$/, '');
  if (provider === 'anthropic') {
    const endpoint = root || 'https://api.anthropic.com/v1';
    return {
      url: `${endpoint}/messages`,
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: {
        model, max_tokens: 1800, system: ASSET_CLASS_BRIEFING_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: jsonPayload }],
      },
      extract: json => (json?.content || []).filter(item => item?.type === 'text').map(item => item.text).join('\n'),
    };
  }
  if (provider === 'gemini') {
    const endpoint = root || 'https://generativelanguage.googleapis.com/v1beta';
    return {
      url: `${endpoint}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      headers: { 'Content-Type': 'application/json' },
      body: {
        systemInstruction: { parts: [{ text: ASSET_CLASS_BRIEFING_SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: jsonPayload }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 1800 },
      },
      extract: json => (json?.candidates?.[0]?.content?.parts || []).map(part => part?.text || '').join('\n'),
    };
  }
  const endpoint = root || 'https://api.openai.com/v1';
  return {
    url: `${endpoint}/chat/completions`,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: {
      model,
      max_completion_tokens: 1800,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'qorvex_asset_class_briefing', strict: true, schema: ASSET_CLASS_BRIEFING_JSON_SCHEMA },
      },
      messages: [
        { role: 'system', content: ASSET_CLASS_BRIEFING_SYSTEM_PROMPT },
        { role: 'user', content: jsonPayload },
      ],
    },
    extract: json => json?.choices?.[0]?.message?.content,
  };
}

function postJson(url, headers, body) {
  return new Promise((resolve, reject) => {
    const requestUrl = new URL(url);
    const payload = JSON.stringify(body);
    const req = https.request(requestUrl, {
      method: 'POST',
      agent: false,
      headers: { 'User-Agent': 'curl/8.23.0', Connection: 'close', ...headers, 'Content-Length': Buffer.byteLength(payload) },
    }, response => {
      let data = '';
      response.on('data', chunk => { data += chunk; });
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`LLM HTTP ${response.statusCode}: ${data.slice(0, 220)}`));
          return;
        }
        try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON from LLM endpoint')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('LLM request timed out')));
    req.end(payload);
  });
}

function parseResponse(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('LLM did not return a JSON object');
  return JSON.parse(raw.slice(start, end + 1));
}

function fallbackBriefing(payload, reason = null, provider = detectProvider(process.env.LLM_API_KEY, process.env.LLM_PROVIDER)) {
  return {
    summaries: buildDeterministicAssetClassBriefings(payload),
    source: 'deterministic-fallback',
    provider,
    model: null,
    warning: reason || (!process.env.LLM_API_KEY ? 'LLM_API_KEY not configured.' : 'LLM unavailable.'),
    updatedAt: new Date().toISOString(),
  };
}

/** Exactly one LLM request for all five summaries; all failures use deterministic output. */
export async function generateAssetClassBriefings(payload, {
  apiKey = process.env.LLM_API_KEY,
  provider = process.env.LLM_PROVIDER,
  baseUrl = process.env.LLM_BASE_URL,
  model = process.env.LLM_MODEL,
} = {}) {
  const resolvedProvider = detectProvider(apiKey, provider);
  if (!apiKey) return fallbackBriefing(payload, 'LLM_API_KEY not configured; generated from cached market metrics.', resolvedProvider);
  if (!model) return fallbackBriefing(payload, 'LLM_MODEL not configured; generated from cached market metrics.', resolvedProvider);
  try {
    const request = requestFor({ provider: resolvedProvider, apiKey, model, baseUrl, payload });
    const response = await postJson(request.url, request.headers, request.body);
    const summaries = validateAssetClassBriefings(parseResponse(request.extract(response)));
    return { summaries, source: 'llm', provider: resolvedProvider, model, warning: null, updatedAt: new Date().toISOString() };
  } catch (error) {
    console.error(`[asset-class-briefing] LLM failed (${resolvedProvider}/${model}):`, error?.message || error);
    return fallbackBriefing(payload, `LLM unavailable (${error?.message || String(error)}); generated from cached market metrics.`, resolvedProvider);
  }
}
