(() => {
  const itemsEl = document.getElementById('tickerItems');
  const modal = document.getElementById('tickerDetailModal');
  const store = window.qorvexMacroRegimeStore;
  if (!itemsEl || !modal || !store) return;

  const titleEl = document.getElementById('tickerDetailTitle');
  const symbolEl = document.getElementById('tickerDetailSymbol');
  const valueEl = document.getElementById('tickerDetailValue');
  const badgesEl = document.getElementById('tickerDetailBadges');
  const toggleEl = document.getElementById('tickerRangeToggle');
  const chartWrap = document.getElementById('tickerChartWrap');
  const noteEl = document.getElementById('tickerDetailNote');
  const sourceEl = document.getElementById('tickerDetailSource');
  const externalEl = document.getElementById('tickerDetailExternal');
  const closeBtn = document.getElementById('tickerDetailClose');

  const ORDER = ['sp500', 'dfii10', 'dxy', 'vix', 'gold', 'btc'];
  const FALLBACK_META = {
    sp500: { label: 'S&P 500', symbol: 'SPY', source: 'Yahoo Finance · SPY', changeUnit: 'pct',
      note: 'Tracks large-cap US equities through SPY, the broadest real-time barometer of risk appetite.' },
    dfii10: { label: '10Y Real Yield', symbol: 'DFII10', source: 'FRED · DFII10', changeUnit: 'bps',
      note: 'The inflation-protected 10-year Treasury yield measures the real cost of capital after stripping out breakeven inflation.' },
    dxy: { label: 'US Dollar', symbol: 'DXY', source: 'Yahoo Finance · DX-Y.NYB', changeUnit: 'pct',
      note: 'The US Dollar Index measures the dollar against major peers and is a direct gauge of global dollar liquidity.' },
    vix: { label: 'Volatility', symbol: '^VIX', source: 'Yahoo Finance · ^VIX', changeUnit: 'pct',
      note: 'The CBOE Volatility Index prices 30-day implied volatility on S&P 500 options, serving as the market’s forward stress gauge.' },
    gold: { label: 'Gold', symbol: 'GC=F', source: 'Yahoo Finance · GC=F', changeUnit: 'pct',
      note: 'Gold futures track bullion prices, a safe-haven and inflation hedge sensitive to real yields, dollar liquidity and risk-off demand.' },
    btc: { label: 'Bitcoin', symbol: 'BTC-USD', source: 'Yahoo Finance · BTC-USD', changeUnit: 'pct',
      note: 'Bitcoin is a high-beta liquidity and risk-sentiment asset that often leads turns in global risk appetite.' },
  };
  const REGIME_NOTES = {
    1: 'Firm growth with easing inflation keeps financial conditions supportive for risk assets.',
    2: 'Rising inflation expectations alongside growth make real yields and dollar liquidity pivotal.',
    3: 'Restrictive real rates and sticky inflation pressure valuations and tighten global liquidity.',
    4: 'Falling demand and flight-to-safety flows dominate cross-asset positioning.',
  };
  let ticker = null;
  let activeId = null;
  let activeRange = 90;
  let closeTimer = null;

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function dirClass(direction) {
    return direction === 'up' ? 'pos' : direction === 'down' ? 'neg' : 'muted';
  }

  function fmtAxis(item, value) {
    if (!Number.isFinite(value)) return '—';
    if (item.id === 'btc') {
      if (Math.abs(value) >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
      return `$${(value / 1e3).toFixed(1)}k`;
    }
    if (item.id === 'gold') return `$${Math.round(value).toLocaleString('en-US')}`;
    if (item.changeUnit === 'bps' || item.id === 'dfii10') return `${value.toFixed(2)}%`;
    return value.toFixed(2);
  }

  function fmtDate(iso, withYear = false) {
    const d = new Date(iso + 'T00:00:00Z');
    if (Number.isNaN(d.getTime())) return String(iso || '');
    return d.toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', ...(withYear ? { year: '2-digit' } : {}), timeZone: 'UTC',
    });
  }

  function renderPlaceholders() {
    itemsEl.innerHTML = `
      <div class="ticker-pill ticker-pill-regime tone-neutral" aria-label="Regime loading">
        <span class="ticker-regime-dot"></span><span class="ticker-regime-text">REGIME · --</span>
      </div>
      ${ORDER.map((id) => `
        <div class="ticker-pill" aria-label="Market data loading">
          <span class="ticker-label">${esc({ sp500: 'S&P 500', dfii10: '10Y Real Yield', dxy: 'US Dollar', vix: 'Volatility', gold: 'Gold', btc: 'Bitcoin' }[id])}</span>
          <span class="ticker-value muted">--</span>
          <span class="ticker-delta muted">--</span>
        </div>`).join('')}`;
  }

  function fallbackItem(id, display, sparkline, change30d, change90d, regimeNote) {
    const meta = FALLBACK_META[id];
    const history = (Array.isArray(sparkline) ? sparkline : [])
      .filter((p) => p && Number.isFinite(p.value) && p.date)
      .map((p) => ({ date: String(p.date).slice(0, 10), value: p.value }));
    const available = Boolean(display) && display !== '—' && display !== '--' && history.length >= 2;
    const blank = { display: '--', value: null, direction: 'flat' };
    return {
      id,
      label: meta.label,
      symbol: meta.symbol,
      source: meta.source,
      changeUnit: meta.changeUnit,
      available,
      display: available ? display : '--',
      value: null,
      change1d: blank,
      change30d: change30d || blank,
      change90d: change90d || blank,
      change1y: blank,
      tooltip: `${meta.note} ${regimeNote}`,
      history,
    };
  }

  // Defensive fallback for a stale server process whose cached /api/macro-regime
  // payload predates the tickerBar field. Still renders live values and charts
  // for regime, DFII10, DXY and ^VIX from existing payload fields.
  function deriveFallbackBar(state) {
    const q = state?.regime || {};
    const shortName = { 1: 'Goldilocks', 2: 'Reflation', 3: 'Stagflation', 4: 'Deflation' }[q.quadrant] || q.name || 'Regime';
    const signals = Object.fromEntries((state?.tacticalInternals?.signals || []).map((s) => [s.id, s]));
    const dfii10 = (state?.indicators || []).find((i) => i.id === 'dfii10');
    const regimeNote = REGIME_NOTES[q.quadrant] || REGIME_NOTES[3];
    return {
      asOf: state?.asOf,
      dataMode: state?.dataMode || 'unknown',
      legacy: true,
      regime: {
        quadrant: q.quadrant ?? 3,
        shortName,
        tone: q.tone || 'neutral',
        confidenceScore: q.confidenceScore,
        display: `Q${q.quadrant ?? '—'} · ${shortName} (${q.confidenceScore ?? '—'})`,
      },
      items: {
        sp500: fallbackItem('sp500', null, [], null, null, regimeNote),
        dfii10: fallbackItem('dfii10', dfii10?.display, dfii10?.sparkline, dfii10?.change30d, dfii10?.change90d, regimeNote),
        dxy: fallbackItem('dxy', signals.dxy?.display, signals.dxy?.sparkline, signals.dxy?.change30d, signals.dxy?.change90d, regimeNote),
        vix: fallbackItem('vix', signals.vix?.display, signals.vix?.sparkline, signals.vix?.change30d, signals.vix?.change90d, regimeNote),
        gold: fallbackItem('gold', null, [], null, null, regimeNote),
        btc: fallbackItem('btc', null, [], null, null, regimeNote),
      },
    };
  }

  function renderBar(state) {
    ticker = state?.tickerBar || (state?.regime ? deriveFallbackBar(state) : null);
    if (!ticker) {
      renderPlaceholders();
      return;
    }
    const r = ticker.regime || {};
    const tone = ['good', 'bad', 'warn', 'cold'].includes(r.tone) ? r.tone : 'neutral';
    const regimeHtml = `
      <button type="button" class="ticker-pill ticker-pill-regime tone-${tone}" data-ticker="regime"
        title="Current macro regime · open Macro Regime tab"
        aria-label="Current macro regime ${esc(r.display || 'unavailable')}, go to Macro Regime tab">
        <span class="ticker-regime-dot"></span>
        <span class="ticker-regime-text">${esc(r.display || 'Regime · --')}</span>
      </button>`;

    const itemsHtml = ORDER.map((id) => {
      const item = ticker.items?.[id];
      const label = item?.label || id;
      const display = item?.display || '--';
      const delta = item?.change1d?.display || '--';
      const cls = item?.available ? dirClass(item.change1d?.direction) : 'muted';
      return `<button type="button" class="ticker-pill" data-ticker="${id}"
        title="${esc(label)} (${esc(item?.symbol || '')}) · click to inspect"
        aria-label="${esc(label)} ${esc(display)}, 1 day change ${esc(delta)}, click to inspect">
        <span class="ticker-label">${esc(label)}</span>
        <span class="ticker-value">${esc(display)}</span>
        <span class="ticker-delta ${cls}">${esc(delta)}</span>
      </button>`;
    }).join('');

    itemsEl.innerHTML = regimeHtml + itemsHtml;
    if (activeId && modal.open) renderModal(activeId);
  }

  function windowPoints(item, days) {
    const rows = item?.history || [];
    if (rows.length < 2) return [];
    const end = Date.parse(rows[rows.length - 1].date + 'T00:00:00Z');
    const start = end - days * 86400000;
    return rows.filter((r) => Date.parse(r.date + 'T00:00:00Z') >= start);
  }

  function renderChart(item) {
    const points = windowPoints(item, activeRange);
    if (points.length < 2) {
      chartWrap.innerHTML = '<div class="ticker-chart-empty">Historical series unavailable for this indicator.</div>';
      return;
    }

    const W = Math.max(320, Math.round(chartWrap.clientWidth || 640));
    const H = 220;
    const pad = { left: 58, right: 16, top: 14, bottom: 30 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const values = points.map((p) => p.value);
    let min = Math.min(...values);
    let max = Math.max(...values);
    const span = max - min || Math.abs(max) * 0.02 || 1;
    min -= span * 0.08;
    max += span * 0.08;
    const xOf = (i) => pad.left + (i / Math.max(1, points.length - 1)) * plotW;
    const yOf = (v) => pad.top + (1 - (v - min) / (max - min)) * plotH;
    const coords = points.map((p, i) => ({ x: xOf(i), y: yOf(p.value), ...p }));

    const changeKey = activeRange === 30 ? 'change30d' : activeRange === 90 ? 'change90d' : 'change1y';
    const direction = item[changeKey]?.direction || 'flat';
    const stroke = direction === 'up' ? 'var(--mr-good)' : direction === 'down' ? 'var(--mr-bad)' : 'var(--mr-accent)';
    const line = coords.map((c, i) => `${i ? 'L' : 'M'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const area = `${line} L ${coords[coords.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

    const grid = [0, 1, 2, 3].map((i) => {
      const v = max - (i / 3) * (max - min);
      const y = yOf(v);
      return `<line x1="${pad.left}" x2="${W - pad.right}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--mr-border-soft)" stroke-width="1" stroke-dasharray="3 4"/>
        <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="ticker-chart-axis">${esc(fmtAxis(item, v))}</text>`;
    }).join('');

    const mid = Math.floor((coords.length - 1) / 2);
    const xLabels = [0, mid, coords.length - 1].map((i) =>
      `<text x="${coords[i].x.toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === coords.length - 1 ? 'end' : 'middle'}" class="ticker-chart-axis">${esc(fmtDate(coords[i].date, activeRange === 365))}</text>`
    ).join('');

    const last = coords[coords.length - 1];
    chartWrap.innerHTML = `
      <svg class="ticker-chart-svg" viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img"
        aria-label="${esc(item.label)} ${activeRange}-day historical trend">
        <defs>
          <linearGradient id="tickerAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${stroke}" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="${stroke}" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${grid}
        <path d="${area}" fill="url(#tickerAreaGrad)"/>
        <path d="${line}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.5" fill="${stroke}" stroke="var(--mr-bg)" stroke-width="1.5"/>
        <g class="ticker-chart-hover" style="display:none">
          <line class="ticker-hover-line" y1="${pad.top}" y2="${pad.top + plotH}" stroke="var(--mr-muted)" stroke-width="1" stroke-dasharray="2 3"/>
          <circle class="ticker-hover-dot" r="4" fill="${stroke}" stroke="var(--mr-bg)" stroke-width="1.5"/>
        </g>
        <text x="${W - pad.right}" y="${H - 8}" text-anchor="end" class="ticker-chart-axis ticker-chart-range">${activeRange === 365 ? '1Y' : activeRange + 'D'}</text>
        ${xLabels}
      </svg>
      <div class="ticker-chart-tip" style="display:none;"></div>`;

    const svg = chartWrap.querySelector('.ticker-chart-svg');
    const hover = chartWrap.querySelector('.ticker-chart-hover');
    const hLine = chartWrap.querySelector('.ticker-hover-line');
    const hDot = chartWrap.querySelector('.ticker-hover-dot');
    const tip = chartWrap.querySelector('.ticker-chart-tip');

    svg.addEventListener('pointermove', (e) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const vx = (e.clientX - rect.left) * (W / rect.width);
      const ratio = (vx - pad.left) / plotW;
      const idx = Math.max(0, Math.min(coords.length - 1, Math.round(ratio * (coords.length - 1))));
      const c = coords[idx];
      hLine.setAttribute('x1', c.x.toFixed(1));
      hLine.setAttribute('x2', c.x.toFixed(1));
      hDot.setAttribute('cx', c.x.toFixed(1));
      hDot.setAttribute('cy', c.y.toFixed(1));
      hover.style.display = '';
      tip.innerHTML = `<span>${esc(fmtDate(c.date, activeRange === 365))}</span><strong>${esc(fmtAxis(item, c.value))}</strong>`;
      tip.style.display = 'block';
      const px = (c.x / W) * rect.width;
      const py = (c.y / H) * rect.height;
      tip.style.left = `${Math.max(4, Math.min(rect.width - tip.offsetWidth - 4, px - tip.offsetWidth / 2))}px`;
      tip.style.top = `${Math.max(4, py - tip.offsetHeight - 12)}px`;
    });
    svg.addEventListener('pointerleave', () => {
      hover.style.display = 'none';
      tip.style.display = 'none';
    });
  }

  function renderModal(id) {
    const item = ticker?.items?.[id];
    if (!item) return;
    activeId = id;
    titleEl.textContent = item.label || id;
    symbolEl.textContent = item.symbol || '';
    valueEl.textContent = item.display || '--';
    noteEl.textContent = item.tooltip || '';
    const mode = ticker.legacy ? 'Cached macro state' : (ticker.dataMode === 'live' ? 'Live data' : 'Mock fallback');
    sourceEl.textContent = `${item.source || ''} · ${mode} · As of ${ticker.asOf || '—'}`;
    externalEl.href = window.qorvexTradingViewChart?.tickerUrl(id) || '#';

    const entries = [
      ['1D', item.change1d, 1], ['30D', item.change30d, 30],
      ['90D', item.change90d, 90], ['1Y', item.change1y, 365],
    ];
    badgesEl.innerHTML = entries.map(([label, ch, days]) => `
      <div class="ticker-badge ${dirClass(ch?.direction)} ${activeRange === days ? 'active' : ''}">
        <span>${label}</span><strong>${esc(ch?.display || '--')}</strong>
      </div>`).join('');

    toggleEl.querySelectorAll('.ticker-range-btn').forEach((btn) => {
      const days = Number(btn.dataset.range);
      btn.classList.toggle('active', days === activeRange);
      btn.disabled = windowPoints(item, days).length < 2;
    });

    renderChart(item);
  }

  function openModal(id) {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    activeRange = 90;
    renderModal(id);
    modal.classList.remove('closing');
    if (!modal.open) modal.showModal();
  }

  function closeModal() {
    if (!modal.open || closeTimer) return;
    modal.classList.add('closing');
    closeTimer = setTimeout(() => {
      modal.close();
      modal.classList.remove('closing');
      closeTimer = null;
    }, 140);
  }

  itemsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ticker]');
    if (!btn) return;
    const id = btn.dataset.ticker;
    if (id === 'regime') {
      document.getElementById('tabBtnMacro')?.click();
      return;
    }
    openModal(id);
  });

  toggleEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-range]');
    if (!btn || btn.disabled) return;
    activeRange = Number(btn.dataset.range);
    if (activeId) renderModal(activeId);
  });

  closeBtn.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  modal.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeModal();
  });
  modal.addEventListener('close', () => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    modal.classList.remove('closing');
    activeId = null;
  });

  document.addEventListener('qorvex:macroregime', (e) => {
    renderBar(e.detail);
  });
  window.addEventListener('resize', () => {
    if (activeId && modal.open) renderChart(ticker?.items?.[activeId]);
  });

  renderPlaceholders();
  store.fetch().then(renderBar).catch(() => {
    // Ticker remains usable with '--' placeholders if the macro state is unavailable.
  });
})();
