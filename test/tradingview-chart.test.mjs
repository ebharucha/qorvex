import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../public/tradingview-chart.js', import.meta.url));
const context = { window: {}, URL };
vm.runInNewContext(fs.readFileSync(scriptPath, 'utf8'), context);

const chartLinks = context.window.qorvexTradingViewChart;
const expectedTickerSymbols = {
  sp500: 'AMEX:SPY',
  dfii10: 'FRED:DFII10',
  dxy: 'INDEX:DXY',
  vix: 'CAPITALCOM:VIX',
  gold: 'OANDA:XAUUSD',
  btc: 'BITSTAMP:BTCUSD',
};

test('ticker external charts use the shared TradingView chart configuration', () => {
  for (const [id, symbol] of Object.entries(expectedTickerSymbols)) {
    const url = new URL(chartLinks.tickerUrl(id));
    assert.equal(url.origin, 'https://www.tradingview.com');
    assert.equal(url.pathname, '/widgetembed/');
    assert.equal(url.searchParams.get('symbol'), symbol, id);
    assert.equal(url.searchParams.get('interval'), 'D', id);

    const studies = JSON.parse(url.searchParams.get('studies'));
    assert.deepEqual(studies.map(({ id: studyId, inputs }) => [
      studyId,
      inputs?.length ?? null,
    ]), [
      ['MASimple@tv-basicstudies', 20],
      ['MAExp@tv-basicstudies', 50],
      ['Volume@tv-basicstudies', null],
      ['RSI@tv-basicstudies', 14],
    ]);
    assert.equal(url.searchParams.get('hide_volume'), '1');
    assert.deepEqual(JSON.parse(url.searchParams.get('studies_overrides')), {
      'Moving Average.styles.MovAvgSimple.color': '#f5a623',
      'Exponential moving average.styles.MovAvgExp.color': '#3b82f6',
    });
  }
});

test('stock and portfolio links share the same chart configuration', () => {
  const url = new URL(chartLinks.url(' aapl '));
  assert.equal(url.searchParams.get('symbol'), 'AAPL');
  assert.equal(url.searchParams.get('studies'), new URL(chartLinks.tickerUrl('sp500')).searchParams.get('studies'));
  assert.equal(chartLinks.url('   '), '#');
  assert.equal(chartLinks.tickerUrl('unknown'), '#');
});
