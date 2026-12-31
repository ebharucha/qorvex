import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMacroRegimeData } from '../lib/macro-regime/data.mjs';
import { evaluateRegime } from '../lib/macro-regime/engine.mjs';
import { buildTickerBar, TICKER_META } from '../lib/macro-regime/ticker-bar.mjs';

async function fixture() {
  const data = await loadMacroRegimeData({ fredApiKey: '', tacticalLive: false });
  return { data, state: evaluateRegime(data) };
}

test('ticker bar derives all 6 items from cached series with 1d/30d/90d/1y changes', async () => {
  const { data, state } = await fixture();
  const bar = buildTickerBar(data, state);

  assert.equal(bar.regime.display, `Q${state.regime.quadrant} · Goldilocks (${state.regime.confidenceScore})`);
  assert.equal(Object.keys(bar.items).length, 6);
  assert.deepEqual(Object.keys(TICKER_META), ['sp500', 'dfii10', 'dxy', 'vix', 'gold', 'btc']);

  for (const id of Object.keys(TICKER_META)) {
    const item = bar.items[id];
    assert.equal(item.available, true, id);
    assert.notEqual(item.display, '--', id);
    assert.match(item.change1d.display, /^[+-]/, id);
    assert.ok(item.history.length >= 90, `${id} history`);
    assert.ok(item.tooltip.length > 80, `${id} tooltip`);
  }

  assert.equal(bar.items.gold.display, '$3,586');
  assert.equal(bar.items.btc.display, '$94.1k');
  assert.equal(bar.items.dfii10.changeUnit, 'bps');
  assert.match(bar.items.dfii10.change1d.display, /bps$/);
  assert.match(bar.items.sp500.change1d.display, /%$/);
});

test('per-ticker failure degrades to -- without breaking other pills or regime', async () => {
  const { data, state } = await fixture();
  const broken = {
    ...data,
    btc: { series: [], dataMode: 'unavailable', error: 'BTC-USD failed' },
    gold: { series: [], dataMode: 'unavailable', error: 'GC=F failed' },
    tactical: { ...data.tactical, series: { ...data.tactical.series, vix: [] } },
  };
  const bar = buildTickerBar(broken, state);

  assert.equal(bar.items.btc.available, false);
  assert.equal(bar.items.btc.display, '--');
  assert.equal(bar.items.btc.change1d.display, '--');
  assert.deepEqual(bar.items.btc.history, []);
  assert.equal(bar.items.gold.available, false);
  assert.equal(bar.items.gold.display, '--');
  assert.equal(bar.items.vix.available, false);
  assert.equal(bar.items.vix.display, '--');
  assert.equal(bar.items.sp500.available, true);
  assert.equal(bar.items.dxy.available, true);
  assert.equal(bar.items.dfii10.available, true);
  assert.match(bar.regime.display, /^Q\d · /);
});

test('1-day delta compares the last two observations and 30d/90d use calendar lookbacks', async () => {
  const rows = [
    { date: '2026-11-30', value: 100 },
    { date: '2026-12-29', value: 110 },
    { date: '2026-12-30', value: 112 },
  ];
  const data = {
    asOf: '2026-12-30',
    dataMode: 'live',
    series: { dfii10: rows.map((r) => ({ date: r.date, value: r.value / 100 })) },
    tactical: { series: { spy: rows, dxy: rows, vix: rows } },
    btc: { series: rows.map((r) => ({ date: r.date, value: r.value * 1000 })) },
    gold: { series: rows.map((r) => ({ date: r.date, value: r.value * 20 })) },
  };
  const state = { regime: { quadrant: 3, name: 'Stagflationary Drift', tone: 'bad', confidenceScore: 60 } };
  const bar = buildTickerBar(data, state);

  assert.equal(bar.regime.display, 'Q3 · Stagflation (60)');
  assert.equal(bar.items.sp500.display, '112.00');
  assert.equal(bar.items.sp500.change1d.display, '+1.82%');
  assert.equal(bar.items.sp500.change30d.display, '+12.00%');
  assert.equal(bar.items.sp500.change1d.direction, 'up');
  assert.equal(bar.items.dfii10.display, '1.12%');
  assert.equal(bar.items.dfii10.change1d.display, '+2 bps');
  assert.equal(bar.items.gold.display, '$2,240');
  assert.equal(bar.items.btc.display, '$112.0k');
  assert.match(bar.items.btc.tooltip, /Stagflationary Drift/);
});
