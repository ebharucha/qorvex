import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_CLASS_BRIEFING_JSON_SCHEMA,
  buildAssetClassBriefingPayload,
  buildDeterministicAssetClassBriefings,
  validateAssetClassBriefings,
} from '../lib/macro-regime/asset-class-briefing.mjs';
import { evaluateRegime } from '../lib/macro-regime/engine.mjs';
import { loadMacroRegimeData } from '../lib/macro-regime/data.mjs';

test('cached asset-class snapshot contains five markets and the active regime', async () => {
  const data = await loadMacroRegimeData({ fredApiKey: '', tacticalLive: false });
  const state = evaluateRegime(data);
  const payload = buildAssetClassBriefingPayload(data, state);
  assert.deepEqual(Object.keys(payload).filter(key => key !== 'asOf'), [
    'macroRegime', 'equities', 'crypto', 'forex', 'commodities', 'macro',
  ]);
  assert.equal(payload.macroRegime.quadrant, state.regime.quadrant);
  assert.equal(payload.macro.regime, state.regime.name);
  assert.ok(payload.equities.sp500.price > 0);
  assert.ok(payload.crypto.bitcoin.price > 0);
  assert.ok(payload.commodities.gold.price > 0);
});

test('deterministic fallback conforms to strict five-class JSON schema and concise limits', async () => {
  const data = await loadMacroRegimeData({ fredApiKey: '', tacticalLive: false });
  const state = evaluateRegime(data);
  const payload = buildAssetClassBriefingPayload(data, state);
  const output = validateAssetClassBriefings(buildDeterministicAssetClassBriefings(payload));
  assert.deepEqual(Object.keys(output), ['equities', 'crypto', 'forex', 'commodities', 'macro']);
  assert.deepEqual(ASSET_CLASS_BRIEFING_JSON_SCHEMA.required, Object.keys(output));
  for (const item of Object.values(output)) {
    assert.ok(['Defensive', 'Neutral', 'Constructive', 'Bearish'].includes(item.bias));
    assert.ok(item.headline.split(/\s+/).length <= 14);
    assert.equal((item.summary.match(/[.!?](?:["')\]]*)?(?:\s|$)/g) || []).length, 2);
  }
});
