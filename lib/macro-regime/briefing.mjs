import https from 'https';

export const SYSTEM_PROMPT = `You are a senior global macro strategist writing an internal morning briefing for a multi-asset trading desk. You are given a structured JSON snapshot of forward-looking macro indicators, 30d/90d rates of change, 10-year percentiles, active divergences, and a \`tacticalInternals\` array with 4 real-time market-internal confirmation signals (DXY, HYG-TLT, VIX, IWM-SPY).

Rules:
- Never just repeat the raw numbers back to the reader in list form. Synthesize what the tension between them means for markets.
- Do not repeat or paraphrase the wording inside the active \`divergences\` array verbatim. The user already sees the divergence card right next to your briefing; focus your \`crossAssetTension\` text on the broader implication for positioning and which signal is likely mispriced.
- No retail fluff, no disclaimers, no hedging cliches (avoid phrases like 'investors are weighing' or 'markets remain cautious').
- Write directly and decisively. Be concise.

Respond strictly in valid JSON with these four fields:
1. \`verdict\`: One punchy sentence naming the active quadrant and the primary force driving it.
2. \`crossAssetTension\`: 2 to 3 crisp sentences explaining the biggest disagreement between growth (Copper/Gold), credit (HY spreads), real rates (10Y TIPS), and liquidity (Net Liquidity). Highlight who is likely wrong or what liquidity is masking.
3. \`invalidationTriggers\`: An array of 2 concise strings, each specifying an exact metric threshold (bps, %, or percentile) that would force a regime shift or unwind the current thesis.
4. \`confirmationCheck\`: 1 to 2 crisp sentences stating directly whether market internals (DXY, HYG-TLT, VIX, IWM-SPY) are confirming or fighting the primary macro regime, and naming the single biggest tell to watch next.`;

export function detectProvider(apiKey, explicit = process.env.LLM_PROVIDER) {
  const p = String(explicit || '').trim().toLowerCase();
  if (p === 'openai' || p === 'anthropic' || p === 'gemini') return p;
  if (/^sk-ant-/.test(apiKey || '')) return 'anthropic';
  if (/^AIza/.test(apiKey || '')) return 'gemini';
  return 'openai';
}

function httpsPostJson(url, headers, body, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = JSON.stringify(body);
    const req = https.request(u, {
      method: 'POST',
      agent: false,
      headers: {
        'User-Agent': 'curl/8.23.0',
        Connection: 'close',
        ...headers,
        'Content-Length': Buffer.byteLength(payload),
      },
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`LLM HTTP ${res.statusCode}: ${data.slice(0, 220)}`));
        }
        try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON from LLM endpoint')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('LLM request timed out')));
    req.end(payload);
  });
}

export function buildRequest({ provider, apiKey, model, baseUrl, state }) {
  const stateJson = JSON.stringify(state); // ONLY the structured regime state
  const base = String(baseUrl || '').replace(/\/+$/, '');

  if (provider === 'anthropic') {
    const root = base || 'https://api.anthropic.com/v1';
    return {
      url: `${root}/messages`,
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: {
        model,
        max_tokens: 1100,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: stateJson }],
      },
      extract: (json) => {
        const parts = json?.content || [];
        return parts.filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
      },
    };
  }

  if (provider === 'gemini') {
    const root = base || 'https://generativelanguage.googleapis.com/v1beta';
    return {
      url: `${root}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      headers: { 'Content-Type': 'application/json' },
      body: {
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: stateJson }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 1100 },
      },
      extract: (json) => (json?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('\n'),
    };
  }

  const root = base || 'https://api.openai.com/v1';
  const body = {
    model,
    max_completion_tokens: 1100,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: stateJson },
    ],
  };
  // Reasoning-class models reject the temperature parameter.
  if (!/^(gpt-5|o[134])/i.test(model)) body.temperature = 0.2;
  return {
    url: `${root}/chat/completions`,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body,
    extract: (json) => json?.choices?.[0]?.message?.content,
  };
}

function extractJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first < 0 || last <= first) throw new Error('No JSON object in LLM response');
  return JSON.parse(s.slice(first, last + 1));
}

export function validateBriefing(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid briefing shape');
  const clean = (x) => String(x || '').replace(/`/g, '').trim();
  const verdict = clean(parsed.verdict);
  const crossAssetTension = clean(parsed.crossAssetTension);
  const invalidationTriggers = Array.isArray(parsed.invalidationTriggers)
    ? parsed.invalidationTriggers.map(clean).filter(Boolean).slice(0, 2)
    : [];
  const confirmationCheck = clean(parsed.confirmationCheck);
  if (!verdict || !crossAssetTension || invalidationTriggers.length < 2 || !confirmationCheck) {
    throw new Error('LLM briefing missing required sections');
  }
  return { verdict, crossAssetTension, invalidationTriggers, confirmationCheck };
}

export function buildDeterministicBriefing(state) {
  const byId = Object.fromEntries((state.indicators || []).map((i) => [i.id, i]));
  const q = state.regime;
  const top = (state.divergences || [])[0];
  const cg = byId.copper_gold;
  const inf = byId.t5yifr;
  const liq = byId.net_liquidity;
  const real = byId.dfii10;
  const hy = byId.bamlh0a0hy;
  const curve = byId.t10y2y;

  const verdict = `Q${q.quadrant} ${q.name} (${q.confidenceScore}/100 conviction): Copper/Gold ${cg.change30d.display} over 30d against 5Y5Y ${inf.change30d.display} — ${q.subtitle.toLowerCase()}.`
    + (top ? ` ${top.name} is the live tension.` : '');

  const crossAssetTension = top
    ? `${top.description} Meanwhile the 10Y−2Y curve is ${curve.display} and HY spreads moved ${hy.change30d.display} over 30d. Net liquidity stands at ${liq.display} (${liq.change30d.display} 30d) against a 10Y real yield of ${real.display} at the ${real.percentile10y}th 10-year percentile — policy restraint is doing the work, not a broad risk-on impulse.`
    : `Net liquidity is ${liq.display} (${liq.change30d.display} 30d) while 10Y real yields sit at ${real.display}, the ${real.percentile10y}th 10-year percentile. HY spreads moved ${hy.change30d.display} and the 10Y−2Y curve is ${curve.display}; no single cross-asset divergence dominates, so the quadrant read leans on the 30d/90d growth-inflation rates of change.`;

  return {
    verdict,
    crossAssetTension,
    invalidationTriggers: q.invalidationThresholds.slice(0, 2),
    confirmationCheck: buildDeterministicConfirmationCheck(state),
  };
}

function buildDeterministicConfirmationCheck(state) {
  const signals = state?.tacticalInternals?.signals || [];
  if (signals.length < 4) {
    return 'Tactical market internals unavailable — verify DXY, HYG-TLT, VIX and IWM-SPY before acting.';
  }
  const confirming = new Set(['Easing', 'Risk-On', 'Calm', 'Broadening']);
  const fighting = new Set(['Tightening', 'Flight to Safety', 'Stressed', 'Narrow/Stressed']);
  const aligned = signals.filter((s) => confirming.has(s.status));
  const against = signals.filter((s) => fighting.has(s.status));
  const score = aligned.length - against.length;
  const stance = score > 0 ? 'confirming' : score < 0 ? 'fighting' : 'split on';
  const q = state.regime;
  const lead = (score >= 0 ? aligned : against).length ? (score >= 0 ? aligned : against) : signals;
  const leadText = lead.slice(0, 3)
    .map((s) => `${s.label} ${s.status.toLowerCase()} (${s.primary?.display || s.display})`)
    .join(', ');
  const tell = (score >= 0 ? against : aligned)[0] || lead[0];
  const tellNotes = {
    dxy: 'a persistent dollar bid would tighten global liquidity and cap breadth',
    hyg_tlt: 'credit vs. duration is the earliest recall of risk appetite',
    vix: 'an options stress spike would invalidate the calm tape',
    iwm_spy: 'a narrowing small-cap tape would expose concentrated large-cap leadership',
  };
  return `Market internals are ${stance} Q${q.quadrant} ${q.name}: ${leadText}. The single biggest tell to watch next is ${tell.name} (${tell.status}, ${tell.primary?.display || tell.display}) — ${tellNotes[tell.id] || 'watch for a break in this signal'}.`;
}

function buildDeterministicShiftSummary(delta) {
  const direction = delta.convictionDelta > 0 ? 'increased' : delta.convictionDelta < 0 ? 'declined' : 'was unchanged';
  const shift = delta.shifted
    ? `The quadrant shifted from Q${delta.priorQuadrant} ${delta.priorRegimeName} to Q${delta.currentQuadrant} ${delta.currentRegimeName}.`
    : `The desk remains in Q${delta.currentQuadrant} ${delta.currentRegimeName}; the quadrant did not change.`;
  return `${shift} Conviction ${direction} by ${Math.abs(delta.convictionDelta)} points, led by ${delta.driver.name} moving from ${delta.driver.priorDisplay} to ${delta.driver.display}.`;
}

const SHIFT_SYSTEM_PROMPT = `You are a senior global macro strategist. Using only the structured 7-day regime delta JSON supplied by the user, write exactly two crisp sentences for a multi-asset trading desk. State whether the quadrant changed, quantify the conviction change, and identify the specific indicator that drove it. Do not repeat divergence-card wording, do not use disclaimers, and return only valid JSON with one field: "summary".`;

export async function generateShiftSummary(delta, {
  apiKey = process.env.LLM_API_KEY,
  provider = process.env.LLM_PROVIDER,
  baseUrl = process.env.LLM_BASE_URL,
  model = process.env.LLM_MODEL,
} = {}) {
  const updatedAt = new Date().toISOString();
  const resolvedProvider = detectProvider(apiKey, provider);
  const fallback = {
    summary: buildDeterministicShiftSummary(delta),
    source: 'deterministic-fallback',
    provider: resolvedProvider,
    model: null,
    warning: apiKey ? null : 'LLM_API_KEY not configured.',
    updatedAt,
  };
  if (!apiKey) return fallback;
  if (!model) return { ...fallback, warning: 'LLM_MODEL not configured. Set LLM_MODEL in .env to enable LLM briefings.' };
  try {
    const prompt = `${SHIFT_SYSTEM_PROMPT}\n\nStructured 7-day regime delta JSON:`;
    const req = buildRequest({
      provider: resolvedProvider,
      apiKey,
      model,
      baseUrl,
      state: delta,
    });
    // Keep the same provider transport, but replace the main briefing system prompt.
    if (resolvedProvider === 'anthropic') req.body.system = prompt;
    else if (resolvedProvider === 'gemini') req.body.systemInstruction = { parts: [{ text: prompt }] };
    else req.body.messages[0].content = prompt;
    const json = await httpsPostJson(req.url, req.headers, req.body);
    const parsed = extractJson(req.extract(json));
    const summary = String(parsed?.summary || '').trim();
    if (!summary || summary.split(/[.!?]+/).filter(Boolean).length < 2) throw new Error('LLM shift summary must contain two sentences');
    return { summary, source: 'llm', provider: resolvedProvider, model, warning: null, updatedAt };
  } catch (e) {
    console.error(`[macro-regime] LLM shift summary failed (${resolvedProvider}/${model}):`, e?.message || e);
    return { ...fallback, warning: `LLM unavailable (${e?.message || String(e)}).` };
  }
}

/**
 * Generate the institutional briefing from ONLY the structured regime JSON state.
 * Supports OpenAI, Anthropic and Gemini (auto-detected from key prefix or
 * LLM_PROVIDER). Deterministic template is strictly an error/no-key fallback.
 */
export async function generateBriefing(state, {
  apiKey = process.env.LLM_API_KEY,
  provider = process.env.LLM_PROVIDER,
  baseUrl = process.env.LLM_BASE_URL,
  model = process.env.LLM_MODEL,
} = {}) {
  const updatedAt = new Date().toISOString();
  const resolvedProvider = detectProvider(apiKey, provider);

  if (!apiKey) {
    return {
      ...buildDeterministicBriefing(state),
      source: 'deterministic-fallback',
      provider: resolvedProvider,
      model: null,
      warning: 'LLM_API_KEY not configured — generated from quantitative state.',
      updatedAt,
    };
  }
  if (!model) {
    return {
      ...buildDeterministicBriefing(state),
      source: 'deterministic-fallback',
      provider: resolvedProvider,
      model: null,
      warning: 'LLM_MODEL not configured. Set LLM_MODEL in .env to enable LLM briefings.',
      updatedAt,
    };
  }

  try {
    const req = buildRequest({ provider: resolvedProvider, apiKey, model, baseUrl, state });
    const json = await httpsPostJson(req.url, req.headers, req.body);
    const sections = validateBriefing(extractJson(req.extract(json)));
    return {
      ...sections,
      source: 'llm',
      provider: resolvedProvider,
      model,
      warning: null,
      updatedAt,
    };
  } catch (e) {
    console.error(`[macro-regime] LLM briefing failed (${resolvedProvider}/${model}):`, e?.message || e);
    return {
      ...buildDeterministicBriefing(state),
      source: 'deterministic-fallback',
      provider: resolvedProvider,
      model: null,
      warning: `LLM unavailable (${e?.message || String(e)}) — generated from quantitative state.`,
      updatedAt,
    };
  }
}
