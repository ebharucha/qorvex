(() => {
  const TICKER_SYMBOLS = Object.freeze({
    sp500: 'AMEX:SPY',
    dfii10: 'FRED:DFII10',
    dxy: 'INDEX:DXY',
    vix: 'CAPITALCOM:VIX',
    gold: 'OANDA:XAUUSD',
    btc: 'BITSTAMP:BTCUSD',
  });

  const STUDIES = [
    { id: 'MASimple@tv-basicstudies', inputs: { length: 20 } },
    { id: 'MAExp@tv-basicstudies', inputs: { length: 50 } },
    { id: 'Volume@tv-basicstudies' },
    { id: 'RSI@tv-basicstudies', inputs: { length: 14 } },
  ];

  const STUDIES_OVERRIDES = {
    'Moving Average.styles.MovAvgSimple.color': '#f5a623',
    'Exponential moving average.styles.MovAvgExp.color': '#3b82f6',
  };

  function buildUrl(symbol) {
    const normalized = String(symbol || '').trim().toUpperCase();
    if (!normalized) return '#';

    const url = new URL('https://www.tradingview.com/widgetembed/');
    url.searchParams.set('symbol', normalized);
    url.searchParams.set('interval', 'D');
    url.searchParams.set('hidesidetoolbar', '0');
    url.searchParams.set('symboledit', '1');
    url.searchParams.set('saveimage', '0');
    url.searchParams.set('toolbarbg', '131722');
    url.searchParams.set('studies', JSON.stringify(STUDIES));
    url.searchParams.set('studies_overrides', JSON.stringify(STUDIES_OVERRIDES));
    url.searchParams.set('theme', 'dark');
    url.searchParams.set('style', '1');
    url.searchParams.set('timezone', 'Etc/UTC');
    url.searchParams.set('withdateranges', '1');
    url.searchParams.set('allow_symbol_change', '1');
    // Add the explicit Volume study above and hide the widget's built-in volume
    // to avoid rendering volume twice.
    url.searchParams.set('hide_volume', '1');
    return url.toString();
  }

  window.qorvexTradingViewChart = Object.freeze({
    url: buildUrl,
    tickerUrl(id) {
      return buildUrl(TICKER_SYMBOLS[id]);
    },
  });
})();
