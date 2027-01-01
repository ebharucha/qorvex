import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INDICATORS, percentileOf, rateOfChange, sparklineWindow, calibrateSeriesTail,
  calibrateTacticalTail, normalizeSeries, alignForwardFill, loadMacroRegimeData,
  buildHy10yHistory, buildMockTactical,
} from '../lib/macro-regime/data.mjs';
import { evaluateRegime, evaluateTacticalInternals, QUADRANTS } from '../lib/macro-regime/engine.mjs';
import { generateBriefing, SYSTEM_PROMPT, detectProvider, buildRequest, validateBriefing } from '../lib/macro-regime/briefing.mjs';
import { getMacroRegimeState, clearMacroRegimeCache, MACRO_REGIME_CACHE_MS } from '../lib/macro-regime/index.mjs';

function syntheticSeries({ cg30 = 3, inf30 = -10, hy30 = -5, liq30 = 2, realPctAbove80 = false } = {}) {
  const dates = [];
  const end = Date.parse('2026-12-23T00:00:00Z');
  for (let i = 400; i >= 0; i--) {
    dates.push(new Date(end - i * 86400000).toISOString().slice(0, 10));
  }
  const mk = (level, delta30) => calibrateSeriesTail(
    dates.map((date) => ({ date, value: level })),
    level,
    delta30
  );
  return {
    asOf: '2026-12-23',
    dataMode: 'mock',
    series: {
      copper_gold: mk(1.5, cg30 / 100 * 1.5),
      t10y2y: mk(0.35, 0.05),
      dfii10: mk(2.2, realPctAbove80 ? 0.02 : -0.02),
      bamlh0a0hy: mk(0.032, hy30 / 100),
      net_liquidity: mk(6.5, liq30 / 100 * 6.5),
      t5yifr: mk(0.024, inf30 / 100),
    },
  };
}

function tacticalFixture(overrides = {}) {
  const cfg = {
    dxy: { end: 104, c30: 1, c90: 3 },
    hyg: { end: 80, c30: 2.45, c90: 4 },
    tlt: { end: 88, c30: 0.67, c90: 1.35 },
    vix: { end: 16.42, c30: -5.8, c90: -9.4 },
    iwm: { end: 224, c30: 3, c90: 5.4 },
    spy: { end: 612, c30: 2, c90: 2.6 },
    ...overrides,
  };
  const dates = Array.from({ length: 300 }, (_, i) =>
    new Date(Date.parse('2025-03-01T00:00:00Z') + i * 86400000).toISOString().slice(0, 10));
  const rows = ({ end, c30, c90 }) => calibrateTacticalTail(
    dates.map((date) => ({ date, value: end * 0.95 })),
    end, c30, c90
  );
  return {
    asOf: dates[dates.length - 1],
    dataMode: 'mock',
    series: Object.fromEntries(Object.entries(cfg).map(([key, v]) => [key, rows(v)])),
  };
}

test('normalizeSeries drops missing FRED values and sorts by date', () => {
  const out = normalizeSeries([
    { date: '2026-01-03', value: '.' },
    { date: '2026-01-02', value: '2.5' },
    { date: '2026-01-04', value: '' },
    { date: '2026-01-05', value: 2.7 },
  ]);
  assert.deepEqual(out, [
    { date: '2026-01-02', value: 2.5 },
    { date: '2026-01-05', value: 2.7 },
  ]);
});

test('percentileOf returns share of 10y history <= current value', () => {
  const s = Array.from({ length: 100 }, (_, i) => ({ date: '2026-01-01', value: i }));
  assert.equal(percentileOf(s, 50), 51);
  assert.equal(percentileOf(s, 99), 100);
  assert.equal(percentileOf(s, 0), 1);
});

test('alignForwardFill carries values across mismatched FRED cadences', () => {
  const out = alignForwardFill({
    walcl: [{ date: '2026-01-01', value: 100 }, { date: '2026-01-08', value: 110 }],
    rrp: [{ date: '2026-01-01', value: 20 }, { date: '2026-01-05', value: 25 }, { date: '2026-01-08', value: 30 }],
  });
  assert.deepEqual(out.dates, ['2026-01-01', '2026-01-05', '2026-01-08']);
  assert.equal(out.columns.walcl[1].value, 100);
  assert.equal(out.columns.walcl[2].value, 110);
  assert.equal(out.columns.rrp[1].value, 25);
});

test('sparklineWindow returns last ~90 days capped at maxPoints', () => {
  const dates = Array.from({ length: 400 }, (_, i) => {
    const d = new Date(Date.parse('2025-01-01T00:00:00Z') + i * 86400000);
    return { date: d.toISOString().slice(0, 10), value: i };
  });
  const out = sparklineWindow(dates, 90, 40);
  assert.ok(out.length <= 40 && out.length > 30);
  assert.equal(out[out.length - 1].value, 399);
  assert.ok(out[0].value >= 309);
});

test('mock fallback provides all 6 indicators with 10y history', async () => {
  const data = await loadMacroRegimeData({ fredApiKey: '' });
  assert.equal(data.dataMode, 'mock');
  for (const meta of INDICATORS) {
    const rows = data.series[meta.id];
    assert.ok(Array.isArray(rows) && rows.length > 1000, `${meta.id} missing history`);
    assert.ok(rows.every((r) => Number.isFinite(r.value)), `${meta.id} has non-finite values`);
  }
});

test('mock endpoints match late-Dec-2026 market reference levels', async () => {
  const state = evaluateRegime(await loadMacroRegimeData({ fredApiKey: '' }));
  const v = Object.fromEntries(state.indicators.map((i) => [i.id, i.value]));
  assert.equal(v.copper_gold, 1.5);
  assert.equal(v.t10y2y, 0.17);       // 17 bps
  assert.equal(v.dfii10, 2.87);
  assert.equal(v.bamlh0a0hy, 3.71);   // 371 bps
  assert.equal(v.net_liquidity, 5.83);
  assert.equal(v.t5yifr, 2.16);
  assert.equal(state.regime.fallbackUsed, false);
});

test('deterministic engine classifies Goldilocks, Reflation, Stagflation, Risk-Off', () => {
  const q1 = evaluateRegime(syntheticSeries({ cg30: 4, inf30: -10 }));
  assert.equal(q1.regime.quadrant, 1);
  assert.equal(q1.regime.code, QUADRANTS[1].code);

  const q2 = evaluateRegime(syntheticSeries({ cg30: 4, inf30: 12 }));
  assert.equal(q2.regime.quadrant, 2);

  const q3 = evaluateRegime(syntheticSeries({ cg30: -4, inf30: 12, realPctAbove80: true }));
  assert.equal(q3.regime.quadrant, 3);

  const q4 = evaluateRegime(syntheticSeries({ cg30: -4, inf30: -10 }));
  assert.equal(q4.regime.quadrant, 4);
});

test('engine flags Liquidity Tightening Divergence with exact evidence', () => {
  const state = evaluateRegime(syntheticSeries({ cg30: 4, inf30: -10, liq30: -3, realPctAbove80: true }));
  const div = state.divergences.find((d) => d.id === 'LIQUIDITY_TIGHTENING_DIVERGENCE');
  assert.ok(div, 'expected liquidity tightening divergence');
  assert.equal(div.severity, 'high');
  assert.ok(div.evidence.realYieldPercentile10y > 80);
  assert.ok(div.evidence.netLiquidityChange30dPct < -1);
});

test('engine flags Growth vs. Credit Divergence with masking note', () => {
  const state = evaluateRegime(syntheticSeries({ cg30: -3, hy30: -15, inf30: -10, liq30: 3 }));
  const div = state.divergences.find((d) => d.id === 'GROWTH_VS_CREDIT_DIVERGENCE');
  assert.ok(div, 'expected growth vs. credit divergence');
  assert.equal(div.severity, 'high');
  assert.equal(div.name, 'Growth vs. Credit Divergence');
  assert.match(div.description, /Net Liquidity.*masking|equity beta.*masking/);
  assert.ok(div.evidence.copperGoldChange30dPct < -1.0);
  assert.ok(div.evidence.hySpreadChange30dBps < -10);
});

test('HY 10y percentile is monotonically increasing and not skewed by FRED 3y truncation', () => {
  // Proxy has full 10y history; actual HY OAS only covers the most recent 3y.
  const dates = Array.from({ length: 2500 }, (_, i) =>
    new Date(Date.parse('2016-12-23T00:00:00Z') + i * 86400000).toISOString().slice(0, 10));
  const proxy = dates.map((date, i) => {
    const t = i / 2499;
    return {
      date,
      value: 1.25 + 0.35 * Math.sin(2 * Math.PI * t * 3)
        + 2.4 * Math.exp(-(((t - 0.35) / 0.065) ** 2))
        + 1.3 * Math.exp(-(((t - 0.03) / 0.06) ** 2)),
    };
  });
  const actual = proxy.slice(-750).map((r, i) => ({
    date: r.date,
    value: Math.max(0.5, 0.95 * r.value + 1.52 + 0.08 * Math.sin(i / 15)),
  }));
  const { series, backcast } = buildHy10yHistory(actual, proxy);
  assert.equal(backcast, true);
  assert.ok(series.length > 2000, 'expected reconstructed 10y history');
  // Actual observations are preserved verbatim.
  for (const r of actual) assert.ok(series.some((s) => s.date === r.date && s.value === r.value));
  const tight = percentileOf(series, 3.57);
  const stressed = percentileOf(series, 4.6);
  assert.ok(tight < 80, `357 bps should not rank as stressed (got P${tight})`);
  assert.ok(stressed > tight, 'higher spread must always map to a higher stress percentile');
  assert.equal(percentileOf(series, 5.5), 100);
});

test('provider auto-detection and strict JSON-state LLM request shape', () => {
  assert.equal(detectProvider('sk-ant-api03-xxx'), 'anthropic');
  assert.equal(detectProvider('AIzaSyExample'), 'gemini');
  assert.equal(detectProvider('sk-proj-Example'), 'openai');
  assert.equal(detectProvider('sk-proj-Example', 'anthropic'), 'anthropic');

  const state = { regime: { quadrant: 3 }, indicators: [], divergences: [] };
  const req = buildRequest({ provider: 'openai', apiKey: 'k', model: 'gpt-5.6-luna', state });
  assert.equal(req.body.messages.length, 2);
  assert.equal(req.body.messages[0].content, SYSTEM_PROMPT);
  assert.equal(req.body.messages[1].content, JSON.stringify(state));
  assert.match(SYSTEM_PROMPT, /senior global macro strategist/);
  assert.match(SYSTEM_PROMPT, /invalidationTriggers/);
});

test('briefing uses only JSON state and falls back cleanly without LLM key', async () => {
  const state = evaluateRegime(await loadMacroRegimeData({ fredApiKey: '' }));
  const briefing = await generateBriefing(state, { apiKey: '' });
  assert.equal(briefing.source, 'deterministic-fallback');
  assert.ok(briefing.verdict.length > 20);
  assert.ok(briefing.crossAssetTension.length > 40);
  assert.equal(briefing.invalidationTriggers.length, 2);
  assert.match(SYSTEM_PROMPT, /senior global macro strategist/);
});

test('4-hour cache is respected and force bypasses it', async () => {
  clearMacroRegimeCache();
  assert.equal(MACRO_REGIME_CACHE_MS, 4 * 60 * 60 * 1000);
  const first = await getMacroRegimeState();
  assert.equal(first.cache.hit, false);
  assert.deepEqual(Object.keys(first.assetClassBriefings.summaries), ['equities', 'crypto', 'forex', 'commodities', 'macro']);
  const second = await getMacroRegimeState();
  assert.equal(second.cache.hit, true);
  assert.deepEqual(second.assetClassBriefings.summaries, first.assetClassBriefings.summaries);
  const forced = await getMacroRegimeState({ force: true });
  assert.equal(forced.cache.hit, false);
});

test('tactical mock fallback computes 4 signals with exact cross-check math', async () => {
  const data = await loadMacroRegimeData({ fredApiKey: '', tacticalLive: false });
  assert.equal(data.tactical.dataMode, 'mock');
  const state = evaluateRegime(data);
  const t = state.tacticalInternals;
  assert.equal(t.signals.length, 4);
  assert.deepEqual(t.signals.map((s) => s.id), ['dxy', 'hyg_tlt', 'vix', 'iwm_spy']);

  const [dxy, hygTlt, vix, iwmSpy] = t.signals;
  assert.equal(dxy.status, 'Tightening');
  assert.equal(dxy.change90d.value, 2.65);
  assert.equal(hygTlt.status, 'Risk-On');
  assert.equal(hygTlt.change30d.value, 1.78); // HYG 2.45% − TLT 0.67%
  assert.equal(vix.status, 'Calm');
  assert.equal(vix.display, '16.42');
  assert.equal(iwmSpy.status, 'Broadening');
  assert.equal(iwmSpy.change90d.value, 2.80); // IWM 5.40% − SPY 2.60%
  assert.ok(t.signals.every((s) => s.sparkline.length > 20 && s.primary.display && s.secondary.display));
  assert.ok(buildMockTactical().series.dxy.length > 200);
});

test('tactical status thresholds classify all 4 signal bands', () => {
  const base = evaluateTacticalInternals(tacticalFixture());
  const byId = Object.fromEntries(base.signals.map((s) => [s.id, s]));
  assert.equal(byId.dxy.status, 'Tightening');     // +3% 90d > +2%
  assert.equal(byId.hyg_tlt.status, 'Risk-On');    // 1.78 pp > 0
  assert.equal(byId.vix.status, 'Calm');           // 16.42 < 18
  assert.equal(byId.iwm_spy.status, 'Broadening'); // 2.80 pp > 1.5

  const other = evaluateTacticalInternals(tacticalFixture({
    dxy: { end: 100, c30: -1, c90: -3 },
    hyg: { end: 80, c30: 0.5, c90: 1 },
    tlt: { end: 88, c30: 2.0, c90: 1.5 },
    vix: { end: 28.5, c30: 12, c90: 20 },
    iwm: { end: 224, c30: 1, c90: 1 },
    spy: { end: 612, c30: 2, c90: 3.5 },
  }));
  const otherById = Object.fromEntries(other.signals.map((s) => [s.id, s]));
  assert.equal(otherById.dxy.status, 'Easing');             // −3% 90d < −2%
  assert.equal(otherById.hyg_tlt.status, 'Flight to Safety'); // −1.5 pp < 0
  assert.equal(otherById.vix.status, 'Stressed');           // 28.5 > 25
  assert.equal(otherById.iwm_spy.status, 'Narrow/Stressed'); // −2.5 pp < −1.5

  const neutral = evaluateTacticalInternals(tacticalFixture({
    dxy: { end: 100, c30: 0, c90: 0.5 },
    hyg: { end: 80, c30: 1, c90: 1 },
    tlt: { end: 88, c30: 1, c90: 1 },
    vix: { end: 21.5, c30: 2, c90: 2 },
    iwm: { end: 224, c30: 1, c90: 2 },
    spy: { end: 612, c30: 1, c90: 2 },
  }));
  const neutralById = Object.fromEntries(neutral.signals.map((s) => [s.id, s]));
  assert.equal(neutralById.dxy.status, 'Neutral');
  assert.equal(neutralById.vix.status, 'Elevated'); // 18–25 band
  assert.equal(neutralById.iwm_spy.status, 'Neutral');
});

test('Growth vs. Credit Divergence fires on depressed 10Y percentile even with flat 30d window', () => {
  const base = syntheticSeries({ cg30: 3, inf30: -10, hy30: -15 });
  const dates = base.series.copper_gold.map((r) => r.date);
  // Low structural level for most of the 10y window, flat over the last 30 days.
  const split = dates.length - 60;
  base.series.copper_gold = dates.map((date, i) => ({ date, value: i < split ? 3.2 : 1.2 }));
  base.series.bamlh0a0hy = calibrateSeriesTail(
    dates.map((date) => ({ date, value: 0.037 })), 0.0371, -0.15
  );
  const state = evaluateRegime(base);
  const cg = state.indicators.find((i) => i.id === 'copper_gold');
  assert.ok(cg.percentile10y < 25, `expected depressed percentile, got P${cg.percentile10y}`);
  assert.ok(cg.change30d.value > -1.0, '30d window should be flat');
  const div = state.divergences.find((d) => d.id === 'GROWTH_VS_CREDIT_DIVERGENCE');
  assert.ok(div, 'expected divergence from structural percentile leg');
  assert.equal(div.evidence.copperGoldLowPercentile, true);
  assert.ok(div.evidence.hySpreadChange30dBps < -10);
  assert.match(div.description, /10-year percentile/);

  // Credit must also be tightening by more than 10 bps.
  base.series.bamlh0a0hy = calibrateSeriesTail(
    dates.map((date) => ({ date, value: 0.037 })), 0.0371, -0.05
  );
  assert.equal(
    evaluateRegime(base).divergences.some((d) => d.id === 'GROWTH_VS_CREDIT_DIVERGENCE'),
    false
  );
});

test('LLM request carries tacticalInternals and strict JSON requires confirmationCheck', async () => {
  assert.match(SYSTEM_PROMPT, /tacticalInternals/);
  assert.match(SYSTEM_PROMPT, /confirmationCheck/);
  const state = evaluateRegime(await loadMacroRegimeData({ fredApiKey: '', tacticalLive: false }));
  const req = buildRequest({ provider: 'openai', apiKey: 'k', model: 'gpt-5.6-luna', state });
  const sent = JSON.parse(req.body.messages[1].content);
  assert.ok(sent.tacticalInternals);
  assert.equal(sent.tacticalInternals.signals.length, 4);
  assert.deepEqual(sent.tacticalInternals.signals.map((s) => s.id), ['dxy', 'hyg_tlt', 'vix', 'iwm_spy']);

  assert.throws(() => validateBriefing({
    verdict: 'Q1', crossAssetTension: 'Tension', invalidationTriggers: ['a', 'b'],
  }), /missing required sections/);
  const valid = validateBriefing({
    verdict: 'Q1', crossAssetTension: 'Tension', invalidationTriggers: ['a', 'b'],
    confirmationCheck: 'Internals are confirming.',
  });
  assert.equal(valid.confirmationCheck, 'Internals are confirming.');

  const briefing = await generateBriefing(state, { apiKey: '' });
  assert.equal(briefing.source, 'deterministic-fallback');
  assert.match(briefing.confirmationCheck, /confirming|fighting|split on/);
  assert.match(briefing.confirmationCheck, /biggest tell to watch next/);
});
