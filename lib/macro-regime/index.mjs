import { loadDotEnv } from '../env.mjs';
import { loadMacroRegimeData } from './data.mjs';
import { evaluateRegime, buildRegimeShiftDelta } from './engine.mjs';
import { generateBriefing, generateShiftSummary } from './briefing.mjs';
import { buildTickerBar } from './ticker-bar.mjs';

loadDotEnv();

export const MACRO_REGIME_CACHE_MS = Number(process.env.MACRO_REGIME_CACHE_MS) > 0
  ? Number(process.env.MACRO_REGIME_CACHE_MS)
  : 4 * 60 * 60 * 1000; // 4 hours

let cached = null;
let inFlight = null;

export function clearMacroRegimeCache() {
  cached = null;
}

/**
 * Full macro intelligence pipeline with 4-hour server-side caching.
 * force=true bypasses the cache (used by the manual Refresh button).
 */
export async function getMacroRegimeState({ force = false } = {}) {
  if (!force && cached && Date.now() - cached.at < MACRO_REGIME_CACHE_MS) {
    return { ...cached.payload, cache: { ...cached.payload.cache, hit: true } };
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const data = await loadMacroRegimeData();
      const state = evaluateRegime(data);
      const regimeShiftDelta = buildRegimeShiftDelta(data, state, 7);
      const briefing = await generateBriefing(state, { shiftDelta: regimeShiftDelta });
      const regimeShiftSummary = await generateShiftSummary(regimeShiftDelta);
      const fetchedAt = new Date().toISOString();
      const payload = {
        ...state,
        regimeShiftDelta,
        briefing,
        regimeShiftSummary,
        tickerBar: buildTickerBar(data, state),
        cache: {
          ttlMs: MACRO_REGIME_CACHE_MS,
          fetchedAt,
          expiresAt: new Date(Date.now() + MACRO_REGIME_CACHE_MS).toISOString(),
          hit: false,
        },
      };
      cached = { at: Date.now(), payload };
      return payload;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

export { loadMacroRegimeData, evaluateRegime, buildRegimeShiftDelta, generateBriefing, generateShiftSummary };
