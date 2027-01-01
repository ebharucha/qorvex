import { loadDotEnv } from '../env.mjs';
import { loadMacroRegimeData } from './data.mjs';
import { evaluateRegime, buildRegimeShiftDelta } from './engine.mjs';
import { buildDeterministicBriefing } from './briefing.mjs';
import { buildTickerBar } from './ticker-bar.mjs';
import { buildAssetClassBriefingPayload, generateAssetClassBriefings } from './asset-class-briefing.mjs';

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
      const assetClassBriefingPayload = buildAssetClassBriefingPayload(data, state);
      // A single cached LLM request produces the synchronized five-class banner.
      const assetClassBriefings = await generateAssetClassBriefings(assetClassBriefingPayload);
      const briefing = {
        ...buildDeterministicBriefing(state),
        source: 'deterministic-fallback',
        provider: assetClassBriefings.provider,
        model: null,
        warning: 'The unified Asset Class Briefing is generated separately from the structured market snapshot.',
        updatedAt: assetClassBriefings.updatedAt,
      };
      const shiftDirection = regimeShiftDelta.convictionDelta > 0 ? 'increased'
        : regimeShiftDelta.convictionDelta < 0 ? 'declined' : 'was unchanged';
      const regimeShiftSummary = {
        summary: `${regimeShiftDelta.shifted
          ? `The quadrant shifted from Q${regimeShiftDelta.priorQuadrant} ${regimeShiftDelta.priorRegimeName} to Q${regimeShiftDelta.currentQuadrant} ${regimeShiftDelta.currentRegimeName}.`
          : `The desk remains in Q${regimeShiftDelta.currentQuadrant} ${regimeShiftDelta.currentRegimeName}; the quadrant did not change.`} Conviction ${shiftDirection} by ${Math.abs(regimeShiftDelta.convictionDelta)} points, led by ${regimeShiftDelta.driver.name} moving from ${regimeShiftDelta.driver.priorDisplay} to ${regimeShiftDelta.driver.display}.`,
        source: 'deterministic-fallback',
        updatedAt: assetClassBriefings.updatedAt,
      };
      const fetchedAt = new Date().toISOString();
      const payload = {
        ...state,
        regimeShiftDelta,
        briefing,
        regimeShiftSummary,
        assetClassBriefingPayload,
        assetClassBriefings,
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

export { loadMacroRegimeData, evaluateRegime, buildRegimeShiftDelta, generateAssetClassBriefings };
export { generateBriefing, generateShiftSummary } from './briefing.mjs';
