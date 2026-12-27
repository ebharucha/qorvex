(() => {
  const symbolsInput = document.getElementById('symbolsInput');
  const analyzeBtn = document.getElementById('analyzeBtn');
  const statusPill = document.getElementById('statusPill');
  const statusText = statusPill.querySelector('.status-text');

  const tabButtons = Array.from(document.querySelectorAll('[data-tab]'));
  const tabPanels = Array.from(document.querySelectorAll('[data-tab-panel]'));

  // Portfolio tab elements
  const analyzePortfolioBtn = document.getElementById('analyzePortfolioBtn');
  const holdingsInput = document.getElementById('holdingsInput');
  const optionsInput = document.getElementById('optionsInput');
  const cashInput = document.getElementById('cashInput');
  const portfolioError = document.getElementById('portfolioError');
  const portfolioLoading = document.getElementById('portfolioLoading');
  const portfolioLoadingText = document.getElementById('portfolioLoadingText');
  const portfolioErrors = document.getElementById('portfolioErrors');
  const portfolioSummaryCard = document.getElementById('portfolioSummaryCard');
  const portfolioWorkspace = document.getElementById('portfolioWorkspace');
  const portfolioHoldingsCount = document.getElementById('portfolioHoldingsCount');
  const portfolioTableBody = document.getElementById('portfolioTableBody');
  const portfolioDetailPanel = document.getElementById('portfolioDetailPanel');
  const portfolioHoverTip = document.getElementById('portfolioHoverTip');
  const portfolioInfoTip = document.getElementById('pfInfoTip');
  const optionsCaveat = document.getElementById('optionsCaveat');
  const portfolioMeta = document.getElementById('portfolioMeta');
  const portfolioSubtitle = document.getElementById('portfolioSubtitle');

  let portfolioRows = [];
  let selectedPortfolioKey = null;
  let hoveredPortfolioKey = null;
  let portfolioConfigSaveTimer = null;
  let portfolioConfigRevision = 0;
  let portfolioConfigDirty = false;
  let lastSavedPortfolioFingerprint = null;
  let portfolioLoadedForUserId = null;
  let portfolioSort = { key: 'weight', direction: 'desc' };

  const auth = window.qorvexAuth || null;
  let authState = auth?.getState?.() || { configured: false, ready: false, user: null };
  const portfolioSyncStatus = document.getElementById('portfolioSyncStatus');
  const portfolioEntrySection = document.getElementById('portfolioEntrySection');
  const portfolioResultsSection = document.getElementById('portfolioResultsSection');
  const portfolioAuthGate = document.getElementById('portfolioAuthGate');

  const SIGNAL_SCORE_INFO = `
    <div class="pf-tip-head">Signal Score <span>0–100 technical heuristic · Not advice</span></div>
    <p class="pf-info-desc">Each share holding starts at <b>50</b> and gains or loses points from price-action and risk checks. The overview shows the position-weighted average across share holdings; options and cash are excluded.</p>
    <div class="pf-info-grid">
      <span>Strong uptrend / downtrend</span><b>+15 / −15</b>
      <span>Uptrend / downtrend</span><b>+8 / −8</b>
      <span>3M momentum &gt;+10% / &lt;−10%</span><b>+7 / −7</b>
      <span>RSI 45–65 / &gt;75 / &lt;25</span><b>+2 / −5 / −2</b>
      <span>Ann. vol &lt;25% / &gt;60%</span><b>+2 / −6</b>
      <span>Drawdown &lt;−25%</span><b>−4</b>
      <span>Return/vol &gt;1 / &lt;0</span><b>+5 / −5</b>
      <span>Price vs. 200-day SMA</span><b>+3 / −3</b>
    </div>
    <div class="pf-info-foot">Clamped 0–100 · Green ≥58, Red ≤45 · Click a holding for its exact point breakdown.</div>`;

  const analysisError = document.getElementById('analysisError');
  const portfolioCard = document.getElementById('portfolioCard');
  const comparisonWrap = document.getElementById('comparisonWrap');
  const comparisonBody = document.getElementById('comparisonBody');
  const stockCards = document.getElementById('stockCards');
  const stockDetailModal = document.getElementById('stockDetailModal');
  const stockDetailTitle = document.getElementById('stockDetailTitle');
  const stockDetailMeta = document.getElementById('stockDetailMeta');
  const stockDetailChart = document.getElementById('stockDetailChart');
  const stockDetailBody = document.getElementById('stockDetailBody');
  const stockDetailClose = document.getElementById('stockDetailClose');
  const resultsMeta = document.getElementById('resultsMeta');
  const resultsSubtitle = document.getElementById('resultsSubtitle');
  let analyzedStocks = [];
  let lastStockTrigger = null;

  // Crypto tab elements
  const cryptoInput = document.getElementById('cryptoInput');
  const cryptoAnalyzeBtn = document.getElementById('cryptoAnalyzeBtn');
  const cryptoAnalysisError = document.getElementById('cryptoAnalysisError');
  const cryptoPortfolioCard = document.getElementById('cryptoPortfolioCard');
  const cryptoComparisonWrap = document.getElementById('cryptoComparisonWrap');
  const cryptoComparisonBody = document.getElementById('cryptoComparisonBody');
  const cryptoCards = document.getElementById('cryptoCards');
  const cryptoResultsMeta = document.getElementById('cryptoResultsMeta');
  const cryptoResultsSubtitle = document.getElementById('cryptoResultsSubtitle');
  const cryptoDetailModal = document.getElementById('cryptoDetailModal');
  const cryptoDetailTitle = document.getElementById('cryptoDetailTitle');
  const cryptoDetailMeta = document.getElementById('cryptoDetailMeta');
  const cryptoDetailChart = document.getElementById('cryptoDetailChart');
  const cryptoDetailBody = document.getElementById('cryptoDetailBody');
  const cryptoDetailClose = document.getElementById('cryptoDetailClose');
  let analyzedCryptos = [];
  let lastCryptoTrigger = null;

  function setStatus(text, mode) {
    statusText.textContent = text;
    statusPill.className = 'status-pill ' + (mode || '');
  }

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n, digits = 2) {
    if (n == null || Number.isNaN(n)) return '—';
    const abs = Math.abs(n);
    const opts = { minimumFractionDigits: digits, maximumFractionDigits: digits };
    return Number(n).toLocaleString('en-US', opts);
  }

  function fmtPrice(n, currency) {
    if (n == null || Number.isNaN(n)) return '—';
    const digits = Math.abs(n) >= 1 ? 2 : 4;
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
    } catch {
      return '$' + fmtNum(n, digits);
    }
  }

  function fmtPct(n, digits = 2, showSign = true) {
    if (n == null || Number.isNaN(n)) return '—';
    const sign = showSign && n > 0 ? '+' : '';
    return sign + fmtNum(n, digits) + '%';
  }

  function fmtCompact(n) {
    if (n == null || Number.isNaN(n)) return '—';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1e12) return sign + fmtNum(abs / 1e12, 2) + 'T';
    if (abs >= 1e9) return sign + fmtNum(abs / 1e9, 2) + 'B';
    if (abs >= 1e6) return sign + fmtNum(abs / 1e6, 2) + 'M';
    if (abs >= 1e3) return sign + fmtNum(abs / 1e3, 1) + 'K';
    return sign + fmtNum(abs, 0);
  }

  function fmtMoney(n, currency) {
    if (n == null || Number.isNaN(n)) return '—';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    const sym = currency === 'USD' || !currency ? '$' : '';
    if (abs >= 1e12) return sign + sym + fmtNum(abs / 1e12, 2) + 'T';
    if (abs >= 1e9) return sign + sym + fmtNum(abs / 1e9, 2) + 'B';
    if (abs >= 1e6) return sign + sym + fmtNum(abs / 1e6, 2) + 'M';
    return sign + sym + fmtNum(abs, 0);
  }

  function colorClass(n) {
    if (n == null || Number.isNaN(n)) return 'muted';
    if (n > 0) return 'pos';
    if (n < 0) return 'neg';
    return 'muted';
  }

  function regimePill(regime) {
    const r = (regime || '').toLowerCase();
    if (r.includes('strong_uptrend')) return '<span class="pill pill-good">Strong uptrend</span>';
    if (r.includes('uptrend')) return '<span class="pill pill-good">Uptrend</span>';
    if (r.includes('strong_downtrend')) return '<span class="pill pill-bad">Strong downtrend</span>';
    if (r.includes('downtrend')) return '<span class="pill pill-bad">Downtrend</span>';
    if (r.includes('range')) return '<span class="pill pill-warn">Range / mixed</span>';
    return '<span class="pill pill-neutral">Unknown</span>';
  }

  function scoreBadge(score) {
    if (score == null) return '<span class="score-badge score-neutral">—</span>';
    const cls = score >= 58 ? 'score-good' : score <= 45 ? 'score-bad' : 'score-neutral';
    return `<span class="score-badge ${cls}">${esc(score)}</span>`;
  }

  function scoreColor(score) {
    if (score == null) return 'var(--mr-dim)';
    if (score >= 58) return 'var(--mr-good)';
    if (score <= 45) return 'var(--mr-bad)';
    return 'var(--mr-warn)';
  }

  function safe(v, fallback = '—') {
    return (v == null || v === '') ? fallback : v;
  }

  function humanRegime(regime) {
    return (regime || 'unknown').replace(/_/g, ' ');
  }

  function renderInstrumentBlock(a) {
    const p = a.instrument;
    if (!p) return '';
    const rc = p.rateContext || {};
    const rows = [
      ['Asset class', humanRegime(p.assetClass || 'unknown')],
      ['Category', p.category || '—'],
      ['Role', p.role || '—'],
      ['Rate sensitivity', p.rateSensitivity || '—'],
      ['Duration', p.durationYears != null ? `${fmtNum(p.durationYears, 2)}y` : '—'],
      ['Credit risk', p.creditRisk || '—'],
      ['13W T-bill', rc.shortRatePct != null ? `${fmtNum(rc.shortRatePct, 2)}%` : '—'],
      ['10Y yield', rc.tenYearYieldPct != null ? `${fmtNum(rc.tenYearYieldPct, 2)}% (${rc.longDirection || 'n/a'})` : '—'],
    ].filter(([, v]) => v && v !== '—');
    return `
      <div class="insight-block instrument-block">
        <h4 class="block-title">Instrument lens <span class="count">${esc(humanRegime(p.assetClass || 'unknown'))}</span></h4>
        <p class="instrument-thesis">${esc(p.thesis || 'No instrument-specific thesis available.')}</p>
        <div class="instrument-facts">
          ${rows.map(([k, v]) => `<div class="instrument-fact"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}
        </div>
        ${(rc.implications || []).length ? `<ul class="bullet-list">${rc.implications.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${a.signal?.chartScore != null ? `<div class="instrument-note">Chart/trend score ${esc(a.signal.chartScore)} is shown for transparency but was excluded from the role-based score.</div>` : ''}
      </div>`;
  }

  function renderNewsBlock(a) {
    const news = a.news || [];
    if (!news.length) return '';
    return `
      <div class="insight-block news-block">
        <h4 class="block-title">Recent headlines <span class="count">context only</span></h4>
        <ul class="news-list">
          ${news.map(n => `
            <li>
              ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title)}
              <div class="news-meta">${esc(n.publisher || 'Unknown source')}${n.publishedAt ? ` · ${esc(formatAsOf(n.publishedAt))}` : ''}${n.directlyRelated ? ' · directly related' : ''}</div>
            </li>`).join('')}
        </ul>
      </div>`;
  }

  // ---------- Analysis ----------
  async function runAnalysis() {
    const raw = symbolsInput.value.trim();
    const symbols = parseSymbols(raw);
    if (symbols.length === 0) {
      analysisError.style.display = 'block';
      analysisError.textContent = 'Enter at least one valid symbol (letters/numbers like AAPL, MSFT, BRK.B).';
      return;
    }

    // Update URL for shareability
    const url = new URL(window.location.href);
    url.searchParams.set('symbols', symbols.join(','));
    window.history.replaceState({}, '', url);

    analysisError.style.display = 'none';
    portfolioCard.style.display = 'none';
    comparisonWrap.style.display = 'none';
    stockCards.innerHTML = `
      <div class="card loading-card">
        <div class="spinner"></div>
        <div>Analyzing ${symbols.map(esc).join(', ')}…</div>
        <div style="font-size:12px;color:var(--mr-dim);margin-top:6px;">Fetching price history and building insights.</div>
      </div>`;
    analyzeBtn.disabled = true;
    setStatus('Analyzing...', 'loading');

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');
      renderAnalysis(data);
      setStatus('Analysis ready', 'ok');
    } catch (err) {
      stockCards.innerHTML = '';
      analysisError.style.display = 'block';
      analysisError.textContent = 'Analysis failed: ' + (err.message || String(err));
      setStatus('Error', 'error');
    } finally {
      analyzeBtn.disabled = false;
    }
  }

  function parseSymbols(input) {
    if (!input) return [];
    const parts = input.split(/[\s,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
    const valid = parts.filter(s => /^[A-Z0-9.^=\-]{1,15}$/.test(s));
    return [...new Set(valid)].slice(0, 20);
  }

  function renderAnalysis(data) {
    const results = data.results || [];
    const ok = results.filter(r => r.ok);
    const failed = results.filter(r => !r.ok);

    resultsMeta.textContent = data.asOf ? `Updated ${formatAsOf(data.asOf)}` : '';
    resultsSubtitle.textContent = ok.length
      ? `Synthesized view for ${ok.length} symbol${ok.length === 1 ? '' : 's'}${data.marketContext ? ' with SPY benchmark context.' : '.'} Metrics are calculated from recent price history; fundamentals are shown when available.`
      : 'No symbols could be analyzed.';

    // Portfolio
    if (data.portfolio && ok.length > 0) {
      portfolioCard.style.display = 'block';
      portfolioCard.innerHTML = renderPortfolio(data.portfolio, data.marketContext);
    } else {
      portfolioCard.style.display = 'none';
    }

    // Comparison
    if (ok.length > 1) {
      comparisonWrap.style.display = 'block';
      comparisonBody.innerHTML = ok.map(renderComparisonRow).join('');
    } else {
      comparisonWrap.style.display = 'none';
      comparisonBody.innerHTML = '';
    }

    // Cards
    let html = '';
    if (failed.length > 0) {
      html += failed.map(f => `
        <div class="card error-card">
          <div class="error-card-title">${esc(f.symbol)} — could not analyze</div>
          <div class="error-card-msg">${esc(f.error || 'Unknown error')}</div>
        </div>`).join('');
    }
    analyzedStocks = ok;
    html += ok.map(renderStockListItem).join('');
    stockCards.innerHTML = html || '<div class="card loading-card">No results.</div>';
  }

  function renderStockListItem(a) {
    const m = a.metrics || {};
    const returns = m.returns || {};
    const score = a.signal?.score;
    const thesis = (a.deepDive?.summary || buildFallbackSummary(a)).split(/(?<=[.!?])\s/)[0];
    return `
      <button type="button" class="card stock-list-item" data-stock-symbol="${esc(a.symbol)}" aria-haspopup="dialog" aria-label="View full analysis for ${esc(a.symbol)}">
        <span class="stock-list-main">
          <span class="stock-list-identity">
            <strong>${esc(a.symbol)}</strong>
            <span>${esc(a.name || a.symbol)}${a.exchange ? ` · ${esc(a.exchange)}` : ''}</span>
          </span>
          <span class="stock-list-thesis">${esc(truncate(thesis, 170))}</span>
        </span>
        <span class="stock-list-data">
          <span class="stock-list-price">${esc(fmtPrice(a.price, a.currency || 'USD'))}</span>
          <span class="stock-list-change ${colorClass(a.change1dPct)}">${esc(fmtPct(a.change1dPct))} today</span>
          <span class="stock-list-meta">
            ${scoreBadge(score)}
            ${regimePill(a.trend?.regime)}
          </span>
          <span class="stock-list-return">1M ${esc(fmtPct(returns.m1, 1))} · 3M ${esc(fmtPct(returns.m3, 1))}</span>
        </span>
        <span class="stock-list-open" aria-hidden="true">View details&nbsp; →</span>
      </button>`;
  }

  function openStockDetail(symbol, trigger) {
    const stock = analyzedStocks.find(a => a.symbol === symbol);
    if (!stock) return;
    lastStockTrigger = trigger || document.activeElement;
    stockDetailTitle.textContent = `${stock.symbol} · ${stock.name || stock.symbol}`;
    stockDetailMeta.textContent = `${fmtPrice(stock.price, stock.currency || 'USD')} · ${fmtPct(stock.change1dPct)} today · ${stock.asOf || '—'}`;
    stockDetailMeta.className = `stock-modal-meta ${colorClass(stock.change1dPct)}`;
    stockDetailChart.href = tradingViewUrl(stock.symbol);
    stockDetailChart.title = `Open ${stock.symbol} chart in TradingView (20 SMA, 50 SMA, RSI)`;
    stockDetailBody.innerHTML = renderStockCard(stock);
    stockDetailModal.showModal();
    stockDetailClose.focus();
  }

  function closeStockDetail() {
    if (stockDetailModal.open) stockDetailModal.close();
  }

  // ---------- Crypto Analysis ----------
  function parseCryptoSymbols(input) {
    if (!input) return [];
    const parts = String(input).split(/[\s,;]+/).map(s => s.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '')).filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const part of parts) {
      let base = part.replace(/-USD$/, '').replace(/USD$/, '');
      if (base === 'XBT') base = 'BTC';
      if (!/^[A-Z0-9]{2,12}$/.test(base)) continue;
      const sym = base + '-USD';
      if (!seen.has(sym)) {
        seen.add(sym);
        out.push(sym);
      }
      if (out.length >= 20) break;
    }
    return out;
  }

  async function runCryptoAnalysis() {
    const symbols = parseCryptoSymbols(cryptoInput.value.trim());
    if (symbols.length === 0) {
      cryptoAnalysisError.style.display = 'block';
      cryptoAnalysisError.textContent = 'Enter at least one crypto symbol (e.g. BTC-USD, ETH-USD, SOL-USD, or shorthand BTC, ETH, SOL).';
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.set('cryptos', symbols.join(','));
    window.history.replaceState({}, '', url);

    cryptoAnalysisError.style.display = 'none';
    cryptoPortfolioCard.style.display = 'none';
    cryptoComparisonWrap.style.display = 'none';
    cryptoCards.innerHTML = `
      <div class="card loading-card">
        <div class="spinner"></div>
        <div>Analyzing ${symbols.map(esc).join(', ')}…</div>
        <div style="font-size:12px;color:var(--mr-dim);margin-top:6px;">Fetching price history, volume and Bitcoin benchmark context.</div>
      </div>`;
    cryptoAnalyzeBtn.disabled = true;
    setStatus('Analyzing crypto...', 'loading');

    try {
      const res = await fetch('/api/crypto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Crypto analysis failed');
      renderCryptoAnalysis(data);
      setStatus('Crypto analysis ready', 'ok');
    } catch (err) {
      cryptoCards.innerHTML = '';
      cryptoAnalysisError.style.display = 'block';
      cryptoAnalysisError.textContent = 'Crypto analysis failed: ' + (err.message || String(err));
      setStatus('Error', 'error');
    } finally {
      cryptoAnalyzeBtn.disabled = false;
    }
  }

  function renderCryptoAnalysis(data) {
    const results = data.results || [];
    const ok = results.filter(r => r.ok);
    const failed = results.filter(r => !r.ok);

    cryptoResultsMeta.textContent = data.asOf ? `Updated ${formatAsOf(data.asOf)}` : '';
    cryptoResultsSubtitle.textContent = ok.length
      ? `Synthesized view for ${ok.length} crypto asset${ok.length === 1 ? '' : 's'}${data.marketContext ? ' with Bitcoin benchmark context.' : '.'} Metrics come from recent price and volume history; no equity fundamentals apply.`
      : 'No crypto assets could be analyzed.';

    if (data.portfolio && ok.length > 0) {
      cryptoPortfolioCard.style.display = 'block';
      cryptoPortfolioCard.innerHTML = renderPortfolio(data.portfolio, data.marketContext);
    } else {
      cryptoPortfolioCard.style.display = 'none';
    }

    if (ok.length > 1) {
      cryptoComparisonWrap.style.display = 'block';
      cryptoComparisonBody.innerHTML = ok.map(renderComparisonRow).join('');
    } else {
      cryptoComparisonWrap.style.display = 'none';
      cryptoComparisonBody.innerHTML = '';
    }

    let html = '';
    if (failed.length > 0) {
      html += failed.map(f => `
        <div class="card error-card">
          <div class="error-card-title">${esc(f.symbol)} — could not analyze</div>
          <div class="error-card-msg">${esc(f.error || 'Unknown error')}</div>
        </div>`).join('');
    }
    analyzedCryptos = ok;
    html += ok.map(renderCryptoListItem).join('');
    cryptoCards.innerHTML = html || '<div class="card loading-card">No results.</div>';
  }

  function renderCryptoListItem(a) {
    const m = a.metrics || {};
    const returns = m.returns || {};
    const score = a.signal?.score;
    const thesis = (a.deepDive?.summary || buildFallbackSummary(a)).split(/(?<=[.!?])\s/)[0];
    return `
      <button type="button" class="card stock-list-item" data-crypto-symbol="${esc(a.symbol)}" aria-haspopup="dialog" aria-label="View full crypto analysis for ${esc(a.displaySymbol || a.symbol)}">
        <span class="stock-list-main">
          <span class="stock-list-identity">
            <strong>${esc(a.displaySymbol || a.symbol)}</strong>
            <span>${esc(a.name || a.displaySymbol || a.symbol)}${a.instrument?.category ? ` · ${esc(a.instrument.category)}` : ''}</span>
          </span>
          <span class="stock-list-thesis">${esc(truncate(thesis, 170))}</span>
        </span>
        <span class="stock-list-data">
          <span class="stock-list-price">${esc(fmtPrice(a.price, a.currency || 'USD'))}</span>
          <span class="stock-list-change ${colorClass(a.change1dPct)}">${esc(fmtPct(a.change1dPct))} today</span>
          <span class="stock-list-meta">
            ${scoreBadge(score)}
            ${regimePill(a.trend?.regime)}
          </span>
          <span class="stock-list-return">1M ${esc(fmtPct(returns.m1, 1))} · 3M ${esc(fmtPct(returns.m3, 1))}</span>
        </span>
        <span class="stock-list-open" aria-hidden="true">View details&nbsp; →</span>
      </button>`;
  }

  function openCryptoDetail(symbol, trigger) {
    const asset = analyzedCryptos.find(a => a.symbol === symbol);
    if (!asset) return;
    lastCryptoTrigger = trigger || document.activeElement;
    cryptoDetailTitle.textContent = `${asset.displaySymbol || asset.symbol} · ${asset.name || asset.displaySymbol || asset.symbol}`;
    cryptoDetailMeta.textContent = `${fmtPrice(asset.price, asset.currency || 'USD')} · ${fmtPct(asset.change1dPct)} today · ${asset.asOf || '—'}`;
    cryptoDetailMeta.className = `stock-modal-meta ${colorClass(asset.change1dPct)}`;
    cryptoDetailChart.href = tradingViewUrl(asset.chartSymbol || asset.symbol);
    cryptoDetailChart.title = `Open ${asset.displaySymbol || asset.symbol} chart in TradingView (20 SMA, 50 SMA, RSI)`;
    cryptoDetailBody.innerHTML = renderStockCard(asset, { crypto: true });
    cryptoDetailModal.showModal();
    cryptoDetailClose.focus();
  }

  function closeCryptoDetail() {
    if (cryptoDetailModal.open) cryptoDetailModal.close();
  }

  function formatAsOf(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch { return iso; }
  }

  function renderPortfolio(p, market) {
    const stats = [
      { label: 'Symbols analyzed', value: p.count, cls: '' },
      { label: 'Avg signal score', value: p.averageSignalScore != null ? fmtNum(p.averageSignalScore, 0) : '—', cls: scoreClass(p.averageSignalScore) },
      { label: 'Avg 1M return', value: fmtPct(p.average1MReturnPct), cls: colorClass(p.average1MReturnPct) },
      { label: 'Avg 3M return', value: fmtPct(p.average3MReturnPct), cls: colorClass(p.average3MReturnPct) },
      { label: 'Avg ann. volatility', value: p.averageAnnualizedVolPct != null ? fmtNum(p.averageAnnualizedVolPct, 1) + '%' : '—', cls: '' },
    ];

    const notes = [];
    if (p.trendBreadth) {
      notes.push(`<span class="portfolio-note">Trend breadth: ${p.trendBreadth.uptrend} uptrend, ${p.trendBreadth.downtrend} downtrend, ${p.trendBreadth.mixed} mixed.</span>`);
    }
    if (p.sectorExposure && p.sectorExposure.length) {
      const topSectors = p.sectorExposure.slice(0, 4).map(s => `${esc(s.sector)} ${s.pct}%`).join(' · ');
      notes.push(`<span class="portfolio-note">Sector mix: ${topSectors}</span>`);
    }
    (p.concentrationWarnings || []).forEach(w => notes.push(`<span class="portfolio-note warn">⚠ ${esc(w)}</span>`));
    (p.notes || []).forEach(n => notes.push(`<span class="portfolio-note">${esc(n)}</span>`));

    return `
      <div class="card-label-row">
        <div class="card-label">Portfolio snapshot (equal-weight view)</div>
        <div class="card-label-note">Based on the symbols you entered</div>
      </div>
      <div class="portfolio-grid">
        ${stats.map(s => `
          <div class="portfolio-stat">
            <div class="portfolio-stat-label">${esc(s.label)}</div>
            <div class="portfolio-stat-value ${s.cls}">${esc(String(s.value))}</div>
          </div>`).join('')}
      </div>
      <div class="portfolio-notes">${notes.join('')}</div>`;
  }

  function scoreClass(score) {
    if (score == null) return '';
    if (score >= 58) return 'good';
    if (score <= 45) return 'bad';
    return '';
  }

  function renderComparisonRow(a) {
    const m = a.metrics || {};
    const r = m.returns || {};
    return `
      <tr>
        <td class="sym-cell">${esc(a.displaySymbol || a.symbol)}<span class="sym-name">${esc(a.name || '')}</span></td>
        <td class="num">${esc(fmtPrice(a.price, a.currency))}</td>
        <td class="num ${colorClass(a.change1dPct)}">${esc(fmtPct(a.change1dPct))}</td>
        <td class="num ${colorClass(r.m1)}">${esc(fmtPct(r.m1))}</td>
        <td class="num ${colorClass(r.m3)}">${esc(fmtPct(r.m3))}</td>
        <td class="num ${colorClass(r.m6)}">${esc(fmtPct(r.m6))}</td>
        <td class="num">${m.annualizedVolPct != null ? esc(fmtNum(m.annualizedVolPct, 1) + '%') : '—'}</td>
        <td class="num ${colorClass(m.maxDrawdownPct)}">${m.maxDrawdownPct != null ? esc(fmtNum(m.maxDrawdownPct, 1) + '%') : '—'}</td>
        <td class="num">${m.rsi14 != null ? esc(fmtNum(m.rsi14, 1)) : '—'}</td>
        <td class="num ${colorClass(m.distanceToSma200Pct)}">${esc(fmtPct(m.distanceToSma200Pct))}</td>
        <td>${scoreBadge(a.signal?.score)}</td>
        <td>${regimePill(a.trend?.regime)}</td>
      </tr>`;
  }

  function renderStockCard(a, opts = {}) {
    const isCrypto = !!opts.crypto;
    const m = a.metrics || {};
    const r = m.returns || {};
    const f = a.fundamentals;
    const rel = a.relative;
    const dd = a.deepDive || {};
    const sig = a.signal || {};
    const currency = a.currency || 'USD';

    const changeCls = colorClass(a.change1dPct);
    const reasons = (sig.reasons || []).slice(0, 8).map(x => `<span class="reason-chip">${esc(x)}</span>`).join('');

    const metrics = [
      { label: '1W return', value: fmtPct(r.w1), cls: colorClass(r.w1) },
      { label: '1M return', value: fmtPct(r.m1), cls: colorClass(r.m1) },
      { label: '3M return', value: fmtPct(r.m3), cls: colorClass(r.m3) },
      { label: '6M return', value: fmtPct(r.m6), cls: colorClass(r.m6) },
      { label: '1Y return', value: fmtPct(r.y1), cls: colorClass(r.y1) },
      { label: 'RSI (14)', value: m.rsi14 != null ? fmtNum(m.rsi14, 1) : '—', cls: m.rsi14 > 70 ? 'neg' : m.rsi14 < 30 ? 'pos' : '' },
      { label: 'Ann. volatility', value: m.annualizedVolPct != null ? fmtNum(m.annualizedVolPct, 1) + '%' : '—', cls: '' },
      { label: 'Max drawdown', value: m.maxDrawdownPct != null ? fmtNum(m.maxDrawdownPct, 1) + '%' : '—', cls: 'neg' },
      { label: 'Current drawdown', value: m.currentDrawdownPct != null ? fmtNum(m.currentDrawdownPct, 1) + '%' : '—', cls: colorClass(m.currentDrawdownPct) },
      { label: 'vs SMA 50', value: fmtPct(m.distanceToSma50Pct), cls: colorClass(m.distanceToSma50Pct) },
      { label: 'vs SMA 200', value: fmtPct(m.distanceToSma200Pct), cls: colorClass(m.distanceToSma200Pct) },
      { label: 'ATR (14)', value: m.atr14 != null ? fmtNum(m.atr14, 2) + (m.atrPct != null ? ` (${fmtNum(m.atrPct, 1)}%)` : '') : '—', cls: '' },
    ];
    if (isCrypto) {
      const c = a.crypto || {};
      metrics.push(
        { label: 'vs 1Y high', value: c.pctFrom1yHigh != null ? fmtPct(c.pctFrom1yHigh) : '—', cls: colorClass(c.pctFrom1yHigh) },
        { label: 'Vol vs BTC', value: c.volatilityVsBtcPp != null ? fmtSigned(c.volatilityVsBtcPp) + ' pp' : '—', cls: '' },
        { label: 'BTC correlation', value: c.correlationToBtc != null ? fmtNum(c.correlationToBtc, 2) : '—', cls: '' },
        { label: 'BTC beta', value: c.betaToBtc != null ? fmtNum(c.betaToBtc, 2) : '—', cls: '' },
        { label: 'Volume 7D/30D', value: c.volumeRatio7dVsPrior30d != null ? fmtNum(c.volumeRatio7dVsPrior30d, 2) + 'x' : '—', cls: '' },
        { label: 'Last 1D volume', value: c.lastVolumeUsd != null ? fmtCompact(c.lastVolumeUsd) : '—', cls: '' },
      );
    }

    const relBlock = rel ? `
      <div class="insight-block">
        <h4 class="block-title">Relative to ${esc(rel.benchmark || 'SPY')}</h4>
        <ul class="bullet-list">
          ${(rel.notes || []).map(n => `<li>${esc(n)}</li>`).join('')}
          <li>Relative return (pp): 1M ${esc(fmtSigned(rel.relativeReturns?.m1))}, 3M ${esc(fmtSigned(rel.relativeReturns?.m3))}, 6M ${esc(fmtSigned(rel.relativeReturns?.m6))}, 1Y ${esc(fmtSigned(rel.relativeReturns?.y1))}.</li>
        </ul>
      </div>` : '';

    const ddItems = (dd.items || []).map(item => `
      <div class="dd-item">
        <div class="dd-item-type">${esc(item.type || 'insight')}</div>
        <div class="dd-item-title">${esc(item.title || '')}</div>
        <p class="dd-item-text">${esc(item.text || '')}</p>
      </div>`).join('');

    const scenarios = (dd.scenarios || []).length ? `
      <div class="insight-block">
        <h4 class="block-title">${esc(dd.scenarioLabel || 'Scenario map (heuristic, ATR-based)')}</h4>
        <div class="table-wrap">
          <table class="scenario-table">
            <thead><tr><th>Scenario</th><th>Range</th><th>Condition</th></tr></thead>
            <tbody>
              ${(dd.scenarios || []).map(s => `
                <tr>
                  <td style="font-weight:600;color:var(--mr-ink);">${esc(s.name)}</td>
                  <td class="num" style="white-space:nowrap;">${esc(s.range)}</td>
                  <td>${esc(s.condition)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : '';

    const levels = dd.keyLevels || a.levels || {};
    const levelsBlock = (levels.supports?.length || levels.resistances?.length) ? `
      <div class="insight-block">
        <h4 class="block-title">Reference levels</h4>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
          <div>
            <div style="font-size:11px;color:var(--mr-dim);margin-bottom:6px;">Support zones</div>
            <div class="level-chips">${(levels.supports && levels.supports.length) ? levels.supports.map(v => `<span class="level-chip level-support">${esc(fmtNum(v, 2))}</span>`).join('') : '<span class="muted" style="font-size:12px;">None detected</span>'}</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--mr-dim);margin-bottom:6px;">Resistance zones</div>
            <div class="level-chips">${(levels.resistances && levels.resistances.length) ? levels.resistances.map(v => `<span class="level-chip level-resist">${esc(fmtNum(v, 2))}</span>`).join('') : '<span class="muted" style="font-size:12px;">None detected</span>'}</div>
          </div>
        </div>
      </div>` : '';

    const keyQuestions = (dd.keyQuestions || []).length ? `
      <div class="insight-block">
        <h4 class="block-title">${isCrypto ? 'Questions that matter (beyond the chart)' : 'Questions that matter (beyond the quote page)'}</h4>
        <ul class="kq-list">
          ${dd.keyQuestions.map(q => `<li>${esc(q)}</li>`).join('')}
        </ul>
      </div>` : '';

    const invalidation = (dd.invalidation || []).length ? `
      <div class="insight-block">
        <h4 class="block-title">What would change this read</h4>
        <ul class="bullet-list watch">
          ${dd.invalidation.map(x => `<li>${esc(x)}</li>`).join('')}
        </ul>
      </div>` : '';

    const nonEquity = ['cash_equivalent', 'fixed_income'].includes(a.instrument?.assetClass);
    const fundamentalsBlock = isCrypto
      ? `<div class="no-fundamentals">Equity fundamentals such as P/E, earnings, margins, and revenue growth do not apply to crypto assets. Focus instead on liquidity, volume and participation, realized volatility, Bitcoin-relative strength, token emissions/unlocks, network or protocol usage, and custody/regulatory risk. The figures above are derived from public price and volume history only.</div>`
      : nonEquity
        ? `<div class="no-fundamentals">${a.instrument?.assetClass === 'cash_equivalent'
            ? 'Equity fundamentals such as P/E, margins, and revenue growth do not apply to a Treasury-bill ETF. Focus on yield, duration, liquidity role, and credit quality of the underlying holdings.'
            : 'Equity fundamentals such as P/E and margins do not apply to this bond fund. Focus on duration, yield, credit quality, and rate/spread sensitivity.'}</div>`
        : renderFundamentals(f, currency);

    return `
      <article class="card stock-card">
        <div class="stock-card-header">
          <div>
            <div class="stock-title-row">
              <div class="stock-symbol">${esc(a.displaySymbol || a.symbol)}</div>
              <div class="stock-name">${esc(a.name || a.symbol)}</div>
              ${a.exchange ? `<span class="stock-exchange">${esc(a.exchange)}</span>` : ''}
            </div>
            <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              ${regimePill(a.trend?.regime)}
              ${a.fundamentals?.sector ? `<span class="pill pill-neutral">${esc(a.fundamentals.sector)}</span>` : ''}
              ${a.fundamentals?.industry ? `<span class="pill pill-neutral">${esc(a.fundamentals.industry)}</span>` : ''}
            </div>
          </div>
          <div class="stock-price-block">
            <div class="stock-price">${esc(fmtPrice(a.price, currency))}</div>
            <div class="stock-change ${changeCls}">${esc(fmtPct(a.change1dPct))} today</div>
            <div class="stock-asof">As of ${esc(a.asOf || '—')} · ${esc(currency)}</div>
          </div>
        </div>

        <div class="stock-card-body">
          <div class="signal-strip">
            <div class="signal-score-block">
              <div class="signal-score-label">Heuristic signal score</div>
              <div class="signal-score-value">
                <span class="signal-score-num" style="color:${scoreColor(sig.score)}">${sig.score != null ? esc(sig.score) : '—'}</span>
                <span class="signal-score-word">${esc(humanRegime(sig.label || 'neutral'))}</span>
              </div>
              <div style="font-size:11px;color:var(--mr-dim);margin-top:8px;line-height:1.5;">${esc(sig.note || 'Not advice. A transparent score from trend, momentum, vol, and risk.')}</div>
            </div>
            <div>
              <div class="signal-score-label" style="margin-bottom:8px;">Why this score</div>
              <div class="signal-reasons">${reasons || '<span class="muted" style="font-size:12px;">No signal components available.</span>'}</div>
            </div>
          </div>

          <div class="metrics-grid">
            ${metrics.map(m => `
              <div class="metric-cell">
                <div class="metric-label" title="${esc(m.label)}">${esc(m.label)}</div>
                <div class="metric-value ${m.cls || ''}">${esc(m.value)}</div>
              </div>`).join('')}
          </div>

          <div class="deep-dive">
            <div class="deep-dive-header">
              <h3 class="deep-dive-title">The deeper read</h3>
              <span class="deep-dive-badge">${isCrypto ? 'Liquidity & flow context' : 'Beyond a quote page'}</span>
            </div>
            <p class="deep-dive-summary">${esc(dd.summary || buildFallbackSummary(a))}</p>
            ${ddItems ? `<div class="deep-dive-grid">${ddItems}</div>` : ''}
          </div>

          <div class="stock-content-grid">
            <div>
              ${renderInstrumentBlock(a)}
              <div class="insight-block">
                <h4 class="block-title">Key insights <span class="count">${(a.narrative?.insights || []).length}</span></h4>
                <ul class="bullet-list">
                  ${(a.narrative?.insights || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>No insights available.</li>'}
                </ul>
              </div>
              ${relBlock}
              ${keyQuestions}
            </div>
            <div>
              <div class="insight-block">
                <h4 class="block-title">Risks</h4>
                <ul class="bullet-list risks">
                  ${(a.narrative?.risks || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li class="muted">No major risk flags from the heuristic checks.</li>'}
                </ul>
              </div>
              <div class="insight-block">
                <h4 class="block-title">Opportunities / constructive setups</h4>
                <ul class="bullet-list opps">
                  ${(a.narrative?.opportunities || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li class="muted">No clear constructive setup flagged by the heuristics.</li>'}
                </ul>
              </div>
              <div class="insight-block">
                <h4 class="block-title">What to watch next</h4>
                <ul class="bullet-list watch">
                  ${(a.narrative?.whatToWatch || []).map(x => `<li>${esc(x)}</li>`).join('') || '<li>No watch items.</li>'}
                </ul>
              </div>
              ${renderNewsBlock(a)}
            </div>
          </div>

          ${scenarios}
          ${levelsBlock}
          ${invalidation}

          <div class="fundamentals-block">
            <h4 class="block-title" style="margin-bottom:12px;">${isCrypto ? 'Market structure & token context' : 'Fundamental snapshot'}${isCrypto || !f ? ' <span class="count">(no equity fundamentals)</span>' : ''}</h4>
            ${fundamentalsBlock}
          </div>

          <div style="margin-top:18px;padding-top:14px;border-top:1px dashed var(--mr-border-soft);font-size:11px;color:var(--mr-dim);line-height:1.7;">
            Data quality: ${esc(String(a.dataQuality?.score ?? '—'))}/100. ${(a.dataQuality?.notes || []).map(esc).join(' ')}
          </div>
        </div>
      </article>`;
  }

  function buildFallbackSummary(a) {
    const m = a.metrics || {};
    const r = m.returns || {};
    return `${a.name || a.symbol} is trading at ${fmtPrice(a.price, a.currency)} with a ${humanRegime(a.trend?.regime)} trend. 1M return ${fmtPct(r.m1)}, 3M ${fmtPct(r.m3)}, annualized volatility ${m.annualizedVolPct != null ? fmtNum(m.annualizedVolPct,1)+'%' : 'n/a'}.`;
  }

  function renderFundamentals(f, currency) {
    if (!f) {
      return `<div class="no-fundamentals">Fundamental/profile data was not available from the live quote endpoint for this symbol. The analysis above is based on price action, trend, volatility, and volume behavior. (This can happen when the upstream endpoint rate-limits or requires session cookies.)</div>`;
    }
    const cells = [
      { label: 'Market cap', value: fmtMoney(f.marketCap, currency) },
      { label: 'Trailing P/E', value: f.trailingPE != null ? fmtNum(f.trailingPE, 2) : '—' },
      { label: 'Forward P/E', value: f.forwardPE != null ? fmtNum(f.forwardPE, 2) : '—' },
      { label: 'PEG ratio', value: f.pegRatio != null ? fmtNum(f.pegRatio, 2) : '—' },
      { label: 'Price/Sales', value: f.priceToSales != null ? fmtNum(f.priceToSales, 2) : '—' },
      { label: 'Price/Book', value: f.priceToBook != null ? fmtNum(f.priceToBook, 2) : '—' },
      { label: 'Revenue growth', value: f.revenueGrowth != null ? fmtPct(f.revenueGrowth * 100) : '—' },
      { label: 'Earnings growth', value: f.earningsGrowth != null ? fmtPct(f.earningsGrowth * 100) : '—' },
      { label: 'Profit margin', value: f.profitMargins != null ? fmtPct(f.profitMargins * 100) : '—' },
      { label: 'Operating margin', value: f.operatingMargins != null ? fmtPct(f.operatingMargins * 100) : '—' },
      { label: 'ROE', value: f.returnOnEquity != null ? fmtPct(f.returnOnEquity * 100) : '—' },
      { label: 'Free cash flow', value: fmtMoney(f.freeCashflow, currency) },
      { label: 'Debt/Equity', value: f.debtToEquity != null ? fmtNum(f.debtToEquity, 1) : '—' },
      { label: 'Current ratio', value: f.currentRatio != null ? fmtNum(f.currentRatio, 2) : '—' },
      { label: 'Beta', value: f.beta != null ? fmtNum(f.beta, 2) : '—' },
      { label: 'Dividend yield', value: f.dividendYield != null ? fmtPct(f.dividendYield * 100) : '—' },
      { label: 'Target mean price', value: f.targetMeanPrice != null ? fmtNum(f.targetMeanPrice, 2) : '—' },
      { label: 'Analyst consensus', value: f.recommendationKey ? humanRegime(f.recommendationKey) : '—' },
    ];
    return `
      <div class="fundamentals-grid">
        ${cells.map(c => `
          <div class="fund-cell">
            <div class="fund-label" title="${esc(c.label)}">${esc(c.label)}</div>
            <div class="fund-value">${esc(c.value)}</div>
          </div>`).join('')}
      </div>
      ${f.businessSummary ? `<p style="margin:14px 0 0;font-size:12px;line-height:1.75;color:var(--mr-muted);">${esc(truncate(f.businessSummary, 320))}</p>` : ''}`;
  }

  function truncate(str, n) {
    if (!str) return '';
    if (str.length <= n) return str;
    return str.slice(0, n).trim() + '…';
  }

  function fmtSigned(n) {
    if (n == null || Number.isNaN(n)) return '—';
    const sign = n > 0 ? '+' : '';
    return sign + fmtNum(n, 2);
  }

  // ---------- Portfolio ----------
  function parseHoldingsInput(text) {
    const parseLine = (line) => {
      // Numbers are share counts. A trailing % is legacy weight input.
      const m = line.match(/^([A-Za-z0-9.^=\-]{1,15})(?:[\s,:;]+([+-]?[\d,]+(?:\.\d+)?))?\s*(%)?(?:\s+(?:shares|sh|qty))?$/i);
      if (!m) return null;
      const num = m[2] != null ? Number(m[2].replace(/,/g, '')) : null;
      return {
        symbol: m[1].toUpperCase(),
        shares: m[3] !== '%' && num != null && num > 0 ? num : null,
        weight: m[3] === '%' && num != null && num > 0 ? num : null,
      };
    };

    const holdings = [];
    for (const raw of String(text || '').split(/[\n;]+/)) {
      const line = raw.trim();
      if (!line) continue;
      const parsed = parseLine(line);
      if (parsed) holdings.push(parsed);
      else if (line.includes(',')) {
        for (const part of line.split(',')) {
          const p = parseLine(part.trim());
          if (p) holdings.push(p);
        }
      } else {
        const sym = line.split(/[\s,:=]+/)[0];
        if (sym && /^[A-Za-z0-9.^=\-]{1,15}$/.test(sym)) holdings.push({ symbol: sym.toUpperCase(), shares: null, weight: null });
      }
    }

    // merge duplicates
    const merged = new Map();
    for (const h of holdings) {
      const prev = merged.get(h.symbol) || { symbol: h.symbol, shares: null, weight: null };
      if (h.weight != null) prev.weight = (prev.weight || 0) + h.weight;
      if (h.shares != null) prev.shares = (prev.shares || 0) + h.shares;
      merged.set(h.symbol, prev);
    }
    return [...merged.values()].slice(0, 100);
  }

  function parseOptionsInput(text) {
    const out = [];
    const numeric = /^[+-]?\d+(?:\.\d+)?$/;
    const looksLikeExpiry = (t) => (
      /^\d{4}-\d{2}-\d{2}$/.test(t)
      || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(t)
      || /^[A-Za-z]{3,}/.test(t)
    );
    const push = (symbol, strike, right, expiry, contracts, direction, premium) => {
      const sym = String(symbol || '').trim().toUpperCase();
      if (!/^[A-Z0-9.^=\-]{1,15}$/.test(sym)) return;
      const k = Number(strike);
      const c = Number(contracts ?? 1);
      const prem = Number(premium);
      if (!Number.isFinite(k) || k <= 0) return;
      const rightNorm = String(right || 'call').toLowerCase().startsWith('p') ? 'put' : 'call';
      const dirNorm = String(direction || '').toLowerCase().startsWith('s') || c < 0 ? 'short' : 'long';
      const row = {
        symbol: sym,
        strike: k,
        right: rightNorm,
        expiry: expiry || null,
        contracts: Number.isFinite(c) && Math.abs(c) > 0 ? Math.abs(c) : 1,
        direction: dirNorm,
      };
      if (Number.isFinite(prem) && prem > 0) row.premium = prem;
      out.push(row);
    };

    for (const raw of String(text || '').split(/[\n;]+/)) {
      const tokens = raw.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length) continue;
      const symbol = tokens.shift().toUpperCase();
      if (!/^[A-Z0-9.^=\-]{1,15}$/.test(symbol)) continue;
      let right = null;
      let strike = null;
      let expiry = null;
      let contracts = null;
      let direction = null;
      let premium = null;
      const leftover = [];
      for (const token of tokens) {
        const attached = token.match(/^([+-]?\d+(?:\.\d+)?)([CP])$/i) || token.match(/^([CP])([+-]?\d+(?:\.\d+)?)$/i);
        if (attached) {
          if (/^[CP]$/i.test(attached[1])) { right = attached[1]; strike = attached[2]; }
          else { strike = attached[1]; right = attached[2]; }
        } else if (/^(CALL|PUT|C|P)$/i.test(token)) {
          right = token;
        } else if (/^(LONG|SHORT|L|S)$/i.test(token)) {
          direction = token;
        } else if (/^@[+-]?\d+(?:\.\d+)?$/.test(token)) {
          premium = token.slice(1);
        } else if (looksLikeExpiry(token)) {
          expiry = token;
        } else {
          leftover.push(token);
        }
      }
      const nums = leftover.filter(t => numeric.test(t));
      if (strike == null) strike = nums[0] != null ? nums[0] : null;
      if (contracts == null) contracts = nums.length > 1 ? nums[nums.length - 1] : null;
      if (contracts == null && nums[0] != null && strike !== nums[0]) contracts = nums[0];
      const contractNum = Number(contracts ?? 1);
      if (!direction && contractNum < 0) direction = 'short';
      push(symbol, strike, right || 'call', expiry, contracts ?? 1, direction, premium);
    }

    const merged = new Map();
    for (const o of out) {
      const key = [o.symbol, o.right, o.strike, o.expiry || 'none', o.direction, o.premium ?? ''].join('|');
      const prev = merged.get(key);
      if (prev) prev.contracts += o.contracts;
      else merged.set(key, { ...o });
    }
    return [...merged.values()].slice(0, 100);
  }

  async function runPortfolioAnalysis() {
    if (!isSignedIn()) {
      portfolioError.style.display = 'block';
      portfolioError.textContent = 'Sign in with Google to analyze and save your private portfolio.';
      setPortfolioSyncStatus('Sign in required', 'warn');
      return;
    }

    clearTimeout(portfolioConfigSaveTimer);
    await persistPortfolioConfig();
    const holdings = parseHoldingsInput(holdingsInput.value);
    const options = parseOptionsInput(optionsInput.value);
    const cashUsd = Math.max(0, Number(cashInput.value) || 0);

    if (holdings.length === 0 && options.length === 0) {
      portfolioError.style.display = 'block';
      portfolioError.textContent = 'Enter at least one holding (e.g., "AAPL 100") or an option line (e.g., "AAPL 200C 2026-12-18 2").';
      return;
    }

    const positionCount = holdings.length + options.length;
    portfolioError.style.display = 'none';
    portfolioLoadingText.textContent = `Analyzing portfolio (${positionCount} position${positionCount === 1 ? '' : 's'})…`;
    portfolioLoading.style.display = 'flex';
    portfolioErrors.innerHTML = '';
    portfolioSummaryCard.style.display = 'none';
    portfolioWorkspace.style.display = 'none';
    hidePortfolioHover();
    closePortfolioDetail();
    analyzePortfolioBtn.disabled = true;
    setStatus('Analyzing portfolio...', 'loading');

    try {
      const res = await fetch('/api/portfolio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holdings, options, cashUsd })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Portfolio analysis failed');
      renderPortfolioAnalysis(data);
      setStatus('Portfolio ready', 'ok');
    } catch (err) {
      portfolioErrors.innerHTML = '';
      portfolioError.style.display = 'block';
      portfolioError.textContent = 'Portfolio analysis failed: ' + (err.message || String(err));
      setStatus('Error', 'error');
    } finally {
      portfolioLoading.style.display = 'none';
      analyzePortfolioBtn.disabled = false;
    }
  }

  function renderPortfolioAnalysis(data) {
    const holdings = data.holdings || [];
    const options = data.options || [];
    const portfolio = data.portfolio;
    const recs = data.recommendations || [];
    const derivedMarketValue = [...holdings, ...options]
      .reduce((sum, row) => sum + (Number(row.valueEstimate) || 0), 0);
    const cash = {
      amountUsd: 0,
      marketValue: derivedMarketValue,
      totalValue: derivedMarketValue,
      ...(data.cash || {}),
    };
    if (cash.totalValue == null) cash.totalValue = (Number(cash.marketValue) || derivedMarketValue) + (Number(cash.amountUsd) || 0);
    const totalPositions = holdings.length + options.length;

    portfolioMeta.textContent = data.asOf ? `Updated ${formatAsOf(data.asOf)}` : '';
    portfolioSubtitle.textContent = totalPositions
      ? `${totalPositions} position${totalPositions === 1 ? '' : 's'} · ${fmtMoney(cash.totalValue, 'USD')} total value · ${humanRegime(portfolio?.macroRegime || 'unknown')} regime. Hover a holding for quick stats, click for the full read.`
      : 'No holdings analyzed.';

    const shareRows = holdings.map((h, i) => ({
      key: `share:${h.symbol}:${i}`,
      kind: 'share',
      data: h,
      rec: recs.find(x => x.scope === 'holding' && x.symbol === h.symbol),
    }));
    const optionRows = options.map((o, i) => ({
      key: `option:${o.label || o.symbol}:${i}`,
      kind: 'option',
      data: o,
      rec: recs.find(x => x.scope === 'options' && x.symbol === o.symbol && x.title && x.title.startsWith(o.label || '')),
    }));
    const byWeight = (a, b) => (b.data.weightPct || 0) - (a.data.weightPct || 0);
    shareRows.sort(byWeight);
    optionRows.sort(byWeight);

    portfolioRows = [...shareRows, ...optionRows];
    const cashUsd = Number(cash.amountUsd) || 0;
    if (cashUsd > 0) {
      portfolioRows.push({
        key: 'cash',
        kind: 'cash',
        data: {
          amountUsd: cashUsd,
          weightPct: portfolio?.cashPct ?? cash.derivedPct ?? 0,
          cashLikePct: portfolio?.totalCashLikePct ?? null,
          totalValue: cash.totalValue,
        },
        rec: null,
      });
    }

    if (portfolio) {
      portfolioSummaryCard.style.display = 'block';
      portfolioSummaryCard.innerHTML = renderPortfolioSummary(portfolio, cash);
    } else {
      portfolioSummaryCard.style.display = 'none';
    }

    if (portfolioRows.length) {
      portfolioWorkspace.style.display = 'grid';
      portfolioHoldingsCount.textContent = `${portfolioRows.length} total`;
      const colCount = document.querySelectorAll('#portfolioTable thead th').length || 11;
      portfolioTableBody.innerHTML = sortedPortfolioRows()
        .map(row => row.kind === 'section' ? renderPortfolioSectionRow(row.section, row.count, colCount) : renderPortfolioRow(row))
        .join('');
      const caveats = [...new Set(options.flatMap(o => o.caveats || []))];
      optionsCaveat.innerHTML = caveats.length
        ? `<strong>Option assumptions:</strong> ${caveats.map(esc).join(' ')}`
        : '';
    } else {
      portfolioWorkspace.style.display = 'none';
      portfolioTableBody.innerHTML = '';
      optionsCaveat.innerHTML = '';
    }
    hidePortfolioHover();
    closePortfolioDetail();

    const errs = data.errors || [];
    portfolioErrors.innerHTML = errs.map(e => `
      <div class="card error-card">
        <div class="error-card-title">${esc(e.option || e.symbol)} — could not analyze</div>
        <div class="error-card-msg">${esc(e.error || 'Unknown error')}</div>
      </div>`).join('');
  }

  function renderPortfolioSummary(p, cash) {
    const stats = [
      { label: 'Portfolio value', value: cash?.totalValue != null ? fmtMoney(cash.totalValue, 'USD') : '—', cls: '' },
      { label: 'Positions', value: `${p.holdingsCount ?? 0} share · ${p.optionsCount ?? 0} opt`, cls: '' },
      { label: 'Signal Score', value: p.weightedSignalScore != null ? fmtNum(p.weightedSignalScore, 0) : '—', cls: scoreClass(p.weightedSignalScore), info: true },
      { label: '1M / 3M', value: `${fmtPct(p.weighted1MReturnPct, 1)} / ${fmtPct(p.weighted3MReturnPct, 1)}`, cls: colorClass(p.weighted3MReturnPct) },
      { label: 'Ann. vol', value: p.weightedAnnualizedVolPct != null ? fmtNum(p.weightedAnnualizedVolPct, 1) + '%' : '—', cls: '' },
      { label: 'Cash & Treasuries', value: fmtNum(p.totalCashLikePct ?? p.cashPct, 1) + '%', cls: '' },
    ];
    const chips = [
      `Risk <strong>${esc((p.riskLevel || '—').toUpperCase())}</strong>`,
      `Drawdown <strong>${esc(fmtPct(p.weightedCurrentDrawdownPct, 1))}</strong>`,
      `Top 3 <strong>${p.top3WeightPct != null ? esc(fmtNum(p.top3WeightPct, 1) + '%') : '—'}</strong>`,
      `Regime <strong>${esc(p.macroRegime ? humanRegime(p.macroRegime) : '—')}</strong>`,
      p.trendBreadth ? `Trend <strong>${p.trendBreadth.uptrend}↑ ${p.trendBreadth.downtrend}↓ ${p.trendBreadth.mixed}~</strong>` : null,
      p.optionNetValue != null && p.optionsCount > 0 ? `Net options <strong>${esc(fmtMoney(p.optionNetValue, 'USD'))}</strong>` : null,
    ].filter(Boolean);
    const warnings = [...(p.concentrationWarnings || []), ...(p.optionWarnings || [])].slice(0, 2);
    const sectorList = (p.sectorExposure || []).filter(s => (s.weightPct || 0) > 0);
    const cashBucket = sectorList.find(s => s.sector === 'Cash & Treasuries');
    const otherSectors = sectorList.filter(s => s !== cashBucket);
    const sectors = [...otherSectors];
    if (cashBucket) sectors.push({ ...cashBucket, isCash: true });
    const maxSector = Math.max(1, ...sectors.map(s => s.weightPct || 0));

    return `
      <div class="card-label-row pf-summary-head">
        <div class="card-label">Portfolio overview</div>
        <div class="card-label-note">Weighted by your holdings</div>
      </div>
      <div class="pf-kpi-strip">
        ${stats.map(s => `
          <div class="pf-kpi">
            <div class="pf-kpi-label${s.info ? ' pf-info-trigger' : ''}"${s.info ? ' data-pf-info="signal-score" tabindex="0" aria-label="Signal Score — hover or focus for explanation"' : ''}>${esc(s.label)}${s.info ? '<span class="pf-info-icon" aria-hidden="true">?</span>' : ''}</div>
            <div class="pf-kpi-value ${s.cls || ''}">${esc(String(s.value))}</div>
          </div>`).join('')}
      </div>
      <div class="pf-kpi-meta">${chips.map(c => `<span class="pf-meta-chip">${c}</span>`).join('')}</div>
      ${sectors.length ? `
        <div class="pf-sector-row">
          <div class="pf-sector-label">Sector exposure</div>
          <div class="pf-sector-list">
            ${sectors.map(s => `
              <div class="pf-sector${s.isCash ? ' is-cash' : ''}" title="${esc((s.isCash ? 'Cash & Treasuries: ' : (s.sector || '') + ': ') + ((s.symbols || []).join(', ') || 'none'))}">
                <div class="pf-sector-top"><span>${esc(s.sector)}</span><b>${esc(fmtNum(s.weightPct, 1))}%</b></div>
                <div class="pf-sector-bar"><i style="width:${Math.max(2, Math.min(100, ((s.weightPct || 0) / maxSector) * 100))}%"></i></div>
              </div>`).join('')}
          </div>
        </div>` : ''}
      ${warnings.length ? `<div class="pf-warnings">${warnings.map(w => `<span class="pf-warn-chip">⚠ ${esc(w)}</span>`).join('')}</div>` : ''}`;
  }

  function actionPill(action) {
    const text = (action || '').toLowerCase();
    const cls = text.includes('reduce') || text.includes('trim') || text.includes('manage') || text.includes('assignment') ? 'pill-bad'
      : text.includes('add') || text.includes('constructive') || text.includes('keep') ? 'pill-good'
      : text.includes('cautious') || text.includes('review') ? 'pill-warn' : 'pill-neutral';
    return `<span class="pill ${cls}">${esc(action || '—')}</span>`;
  }

  function holdingTypeLabel(h) {
    const sector = h.fundamentals?.sector;
    if (sector) return String(sector).slice(0, 18);
    const t = String(h.instrumentType || 'Share').toUpperCase();
    return t === 'EQUITY' ? 'Equity' : t;
  }

  function renderPortfolioRow(row) {
    const sel = selectedPortfolioKey === row.key ? ' selected' : '';
    if (row.kind === 'cash') {
      const c = row.data;
      return `
        <tr class="pf-row pf-cash-row${sel}" data-row-key="cash" tabindex="0">
          <td class="sym-cell">Cash<span class="sym-name">Uninvested USD balance</span></td>
          <td><span class="pill pill-neutral">Cash</span></td>
          <td class="num muted">—</td>
          <td class="num muted">—</td>
          <td class="num">${esc(fmtMoney(c.amountUsd, 'USD'))}</td>
          <td class="num">${esc(fmtNum(c.weightPct, 1))}%</td>
          <td class="num muted">—</td>
          <td class="num muted">—</td>
          <td class="muted">—</td>
          <td class="muted">—</td>
          <td class="muted">—</td>
        </tr>`;
    }
    if (row.kind === 'share') {
      const h = row.data;
      const r = h.metrics?.returns || {};
      const shareText = h.inputShares != null
        ? fmtNum(h.inputShares, Number.isInteger(h.inputShares) ? 0 : 2)
        : '—';
      return `
        <tr class="pf-row${sel}" data-row-key="${esc(row.key)}" tabindex="0">
          <td class="sym-cell">${esc(h.symbol)}<span class="sym-name">${esc(h.name || '')}</span></td>
          <td><span class="pill pill-neutral">${esc(holdingTypeLabel(h))}</span></td>
          <td class="num">${esc(fmtPrice(h.price, h.currency))}<span class="sym-name ${colorClass(h.change1dPct)}">${esc(fmtPct(h.change1dPct, 2))}</span></td>
          <td class="num">${esc(shareText)}</td>
          <td class="num">${esc(fmtMoney(h.valueEstimate, h.currency))}</td>
          <td class="num">${h.weightPct != null ? esc(fmtNum(h.weightPct, 1) + '%') : '—'}</td>
          <td class="num ${colorClass(r.m1)}">${esc(fmtPct(r.m1, 1))}</td>
          <td class="num ${colorClass(r.m3)}">${esc(fmtPct(r.m3, 1))}</td>
          <td>${scoreBadge(h.signal?.score)}</td>
          <td>${regimePill(h.trend?.regime)}</td>
          <td>${actionPill(row.rec ? row.rec.action : '—')}</td>
        </tr>`;
    }
    const o = row.data;
    const u = o.underlying || {};
    return `
      <tr class="pf-row pf-option-row${sel}" data-row-key="${esc(row.key)}" tabindex="0">
        <td class="sym-cell">${esc(o.label || o.symbol)}<span class="sym-name">${esc(o.underlying?.name || '')}</span></td>
        <td><span class="pill pill-neutral">${esc((o.right || 'call').toUpperCase())}</span> <span class="pill ${o.direction === 'short' ? 'pill-bad' : 'pill-neutral'}">${esc(o.direction || 'long')}</span></td>
        <td class="num">${esc(fmtPrice(o.underlyingPrice, 'USD'))}<span class="sym-name">underlying</span></td>
        <td class="num">${esc(o.contracts != null ? o.contracts + 'x' : '—')}<span class="sym-name">${o.expired ? 'EXPIRED' : o.daysToExpiry != null ? esc(o.daysToExpiry + 'd') : ''}</span></td>
        <td class="num ${colorClass(o.estimatedValue)}">${esc(fmtMoney(o.estimatedValue, 'USD'))}</td>
        <td class="num">${o.weightPct != null ? esc(fmtNum(o.weightPct, 1) + '%') : '—'}</td>
        <td class="num muted">—</td>
        <td class="num muted">—</td>
        <td>${scoreBadge(u.score)}</td>
        <td>${regimePill(u.regime)}</td>
        <td>${actionPill(row.rec ? row.rec.action : '—')}</td>
      </tr>`;
  }

  function portfolioSortValue(row, key) {
    const d = row.data || {};
    if (key === 'position') return row.kind === 'cash' ? 'Cash' : String(d.symbol || d.label || '');
    if (key === 'type') return row.kind === 'cash' ? 'Cash' : row.kind === 'option' ? String(d.right || 'option') : holdingTypeLabel(d);
    if (key === 'price') return row.kind === 'share' ? (d.price ?? -Infinity) : row.kind === 'option' ? (d.underlyingPrice ?? -Infinity) : -Infinity;
    if (key === 'size') return row.kind === 'share' ? (d.inputShares ?? -Infinity) : row.kind === 'option' ? (d.contracts ?? -Infinity) : -Infinity;
    if (key === 'value') return d.valueEstimate ?? d.amountUsd ?? -Infinity;
    if (key === 'weight') return d.weightPct ?? -Infinity;
    if (key === 'm1') return d.metrics?.returns?.m1 ?? -Infinity;
    if (key === 'm3') return d.metrics?.returns?.m3 ?? -Infinity;
    if (key === 'score') return row.kind === 'share' ? (d.signal?.score ?? -Infinity) : row.kind === 'option' ? (d.underlying?.score ?? -Infinity) : -Infinity;
    if (key === 'trend') return row.kind === 'share' ? (d.trend?.regime || '') : row.kind === 'option' ? (d.underlying?.regime || '') : '';
    if (key === 'action') return row.rec?.action || '';
    return '';
  }

  function sortPortfolioRows(rows) {
    const multiplier = portfolioSort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = portfolioSortValue(a, portfolioSort.key);
      const bv = portfolioSortValue(b, portfolioSort.key);
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * multiplier;
      return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * multiplier;
    });
  }

  function portfolioGroupLabel(kind) {
    if (kind === 'share') return 'Holdings';
    if (kind === 'option') return 'Options';
    return 'Cash';
  }

  function renderPortfolioSectionRow(kind, count, colSpan) {
    return `
      <tr class="pf-section-row pf-section-${esc(kind)}">
        <td colspan="${colSpan}">
          <div class="pf-section-head">
            <span class="pf-section-title">${esc(portfolioGroupLabel(kind))}</span>
            <span class="pf-section-count">${count}</span>
          </div>
        </td>
      </tr>`;
  }

  function sortedPortfolioRows() {
    const shareRows = sortPortfolioRows(portfolioRows.filter(r => r.kind === 'share'));
    const optionRows = sortPortfolioRows(portfolioRows.filter(r => r.kind === 'option'));
    const cashRows = sortPortfolioRows(portfolioRows.filter(r => r.kind === 'cash'));
    const out = [];
    if (shareRows.length) {
      out.push({ kind: 'section', section: 'share', count: shareRows.length, key: 'section:share' });
      out.push(...shareRows);
    }
    if (optionRows.length) {
      out.push({ kind: 'section', section: 'option', count: optionRows.length, key: 'section:option' });
      out.push(...optionRows);
    }
    if (cashRows.length) {
      out.push({ kind: 'section', section: 'cash', count: cashRows.length, key: 'section:cash' });
      out.push(...cashRows);
    }
    return out;
  }

  function buildPortfolioHover(row) {
    if (row.kind === 'cash') {
      const c = row.data;
      return `<div class="pf-tip-head">Cash <span>Uninvested USD balance</span></div>
        <div class="pf-tip-grid">
          <span>Balance</span><b>${esc(fmtMoney(c.amountUsd, 'USD'))}</b>
          <span>Portfolio weight</span><b>${esc(fmtNum(c.weightPct, 2))}%</b>
          <span>Cash &amp; Treasuries</span><b>${c.cashLikePct != null ? esc(fmtNum(c.cashLikePct, 1) + '%') : '—'}</b>
          <span>Total value</span><b>${esc(fmtMoney(c.totalValue, 'USD'))}</b>
          <span class="pf-tip-note">Included in total value and weight denominator; excluded from Signal Score and return averages.</span>
        </div>`;
    }
    if (row.kind === 'share') {
      const h = row.data;
      const m = h.metrics || {};
      const r = m.returns || {};
      const rel3 = h.relative?.relativeReturns?.m3;
      return `<div class="pf-tip-head">${esc(h.symbol)} <span>${esc(h.name || '')}</span></div>
        <div class="pf-tip-grid">
          <span>Price</span><b>${esc(fmtPrice(h.price, h.currency))} · ${esc(fmtPct(h.change1dPct, 2))}</b>
          <span>6M / 1Y</span><b>${esc(fmtPct(r.m6, 1))} / ${esc(fmtPct(r.y1, 1))}</b>
          <span>vs SPY 3M</span><b class="${colorClass(rel3)}">${esc(fmtPct(rel3, 2))}</b>
          <span>Ann. vol</span><b>${m.annualizedVolPct != null ? esc(fmtNum(m.annualizedVolPct, 1) + '%') : '—'}</b>
          <span>Drawdown</span><b class="${colorClass(m.currentDrawdownPct)}">${m.currentDrawdownPct != null ? esc(fmtNum(m.currentDrawdownPct, 1) + '%') : '—'}</b>
          <span>RSI (14)</span><b>${m.rsi14 != null ? esc(fmtNum(m.rsi14, 1)) : '—'}</b>
          <span>Signal</span><b>${esc(humanRegime(h.signal?.label || 'neutral'))} (${esc(h.signal?.score ?? '—')})</b>
          ${(h.signal?.reasons || []).slice(0, 2).map(x => `<span class="pf-tip-note">${esc(x)}</span>`).join('')}
        </div>`;
    }
    const o = row.data;
    return `<div class="pf-tip-head">${esc(o.label || o.symbol)} <span>${esc(o.underlying?.name || o.symbol || '')}</span></div>
      <div class="pf-tip-grid">
        <span>Underlying</span><b>${esc(o.symbol)} @ ${esc(fmtPrice(o.underlyingPrice, 'USD'))}</b>
        <span>Moneyness</span><b>${esc(o.moneynessLabel || '—')} (${esc(fmtPct(o.moneynessPct, 1))})</b>
        <span>Est. premium</span><b>${esc(fmtPrice(o.estimatedPremiumPerShare, 'USD'))} / share</b>
        <span>Delta / Theta</span><b>${o.delta != null ? esc(fmtNum(o.delta, 2)) : '—'} / ${o.thetaPerDay != null ? esc(fmtNum(o.thetaPerDay, 2)) : '—'}</b>
        <span>Break-even</span><b>${esc(fmtPrice(o.breakEven, 'USD'))}</b>
        <span>DTE</span><b>${o.expired ? 'EXPIRED' : o.daysToExpiry != null ? esc(o.daysToExpiry + ' days') : '—'}</b>
      </div>`;
  }

  function positionHoverTip(tip, x, y) {
    const rect = tip.getBoundingClientRect();
    let left = x + 16;
    if (left + rect.width > window.innerWidth - 12) left = x - rect.width - 16;
    let top = y + 14;
    if (top + rect.height > window.innerHeight - 12) top = y - rect.height - 14;
    tip.style.left = Math.max(12, left) + 'px';
    tip.style.top = Math.max(12, top) + 'px';
  }

  function showPortfolioHover(row, x, y) {
    if (hoveredPortfolioKey !== row.key) {
      hoveredPortfolioKey = row.key;
      portfolioHoverTip.innerHTML = buildPortfolioHover(row);
      portfolioHoverTip.style.display = 'block';
    }
    positionHoverTip(portfolioHoverTip, x, y);
  }

  function hidePortfolioHover() {
    hoveredPortfolioKey = null;
    if (portfolioHoverTip) portfolioHoverTip.style.display = 'none';
    if (portfolioInfoTip) portfolioInfoTip.style.display = 'none';
  }

  function setPortfolioSyncStatus(text, tone) {
    if (!portfolioSyncStatus) return;
    portfolioSyncStatus.textContent = text;
    portfolioSyncStatus.dataset.tone = tone || '';
  }

  function currentPortfolioFingerprint() {
    return JSON.stringify({
      cashUsd: Math.max(0, Number(cashInput?.value) || 0),
      holdings: parseHoldingsInput(holdingsInput?.value || ''),
      options: parseOptionsInput(optionsInput?.value || ''),
    });
  }

  function isSignedIn() {
    return !!authState?.user;
  }

  function isAuthReady() {
    return !!authState?.ready;
  }

  function authHeaders(token) {
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  function applyPortfolioGateState() {
    const signedIn = isSignedIn();
    if (portfolioAuthGate) portfolioAuthGate.style.display = signedIn ? 'none' : 'block';
    if (portfolioEntrySection) portfolioEntrySection.style.display = signedIn ? '' : 'none';
    if (portfolioResultsSection) portfolioResultsSection.style.display = signedIn ? '' : 'none';

    if (!authState?.configured) {
      setPortfolioSyncStatus('Auth not configured', 'warn');
      return;
    }
    if (!isAuthReady()) {
      setPortfolioSyncStatus('Checking sign-in…', 'muted');
      return;
    }
    if (!signedIn) {
      setPortfolioSyncStatus('Sign in required', 'warn');
      return;
    }
    if (!portfolioLoadedForUserId) {
      setPortfolioSyncStatus('Loading portfolio…', 'muted');
    }
  }

  function clearPortfolioView() {
    if (portfolioError) { portfolioError.style.display = 'none'; portfolioError.textContent = ''; }
    if (portfolioErrors) portfolioErrors.innerHTML = '';
    if (portfolioSummaryCard) { portfolioSummaryCard.style.display = 'none'; portfolioSummaryCard.innerHTML = ''; }
    if (portfolioWorkspace) portfolioWorkspace.style.display = 'none';
    if (portfolioTableBody) portfolioTableBody.innerHTML = '';
    if (portfolioMeta) portfolioMeta.textContent = '';
    if (portfolioSubtitle) portfolioSubtitle.textContent = 'Sign in to load your saved portfolio, then run the analysis to see portfolio health, per-position recommendations, and macro-aware actions.';
    portfolioRows = [];
    hidePortfolioHover();
    closePortfolioDetail();
  }

  function cancelPendingPortfolioSave() {
    clearTimeout(portfolioConfigSaveTimer);
    portfolioConfigSaveTimer = null;
    portfolioConfigRevision += 1; // invalidate any in-flight save
    portfolioConfigDirty = false;
  }

  function resetPortfolioEditor() {
    cancelPendingPortfolioSave();
    if (holdingsInput) holdingsInput.value = '';
    if (optionsInput) optionsInput.value = '';
    if (cashInput) cashInput.value = '0';
    lastSavedPortfolioFingerprint = currentPortfolioFingerprint();
    portfolioConfigDirty = false;
  }

  function savePortfolioConfig() {
    if (!isSignedIn()) return;
    portfolioConfigRevision += 1;
    portfolioConfigDirty = true;
    setPortfolioSyncStatus('Saving…', 'muted');
    clearTimeout(portfolioConfigSaveTimer);
    portfolioConfigSaveTimer = setTimeout(() => persistPortfolioConfig(), 450);
  }

  function holdingsToEditorText(value) {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value)) return '';
    return value.map(item => {
      if (!item) return '';
      if (typeof item === 'string') return item.trim();
      const symbol = String(item.symbol || item.ticker || '').trim().toUpperCase();
      if (!symbol) return '';
      const shares = item.shares ?? item.qty ?? item.quantity ?? item.numShares ?? item.numberOfShares;
      const weight = item.weight ?? item.allocation ?? item.percent ?? item.pct;
      if (shares != null && shares !== '') return `${symbol} ${shares}`;
      if (weight != null && weight !== '') return `${symbol} ${weight}%`;
      return symbol;
    }).filter(Boolean).join('\n');
  }

  function optionsToEditorText(value) {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value)) return '';
    return value.map(item => {
      if (!item) return '';
      if (typeof item === 'string') return item.trim();
      const symbol = String(item.symbol || item.ticker || item.underlying || '').trim().toUpperCase();
      const strike = item.strike;
      const right = String(item.right || item.type || 'C').toLowerCase().startsWith('p') ? 'P' : 'C';
      const expiry = item.expiry || item.expiration || item.expiryDate || '';
      const contractsRaw = Number(item.contracts ?? item.qty ?? item.quantity ?? 1);
      const direction = String(item.direction || '').toLowerCase().startsWith('s') || contractsRaw < 0 ? '-' : '';
      const contracts = Number.isFinite(contractsRaw) && Math.abs(contractsRaw) > 0 ? Math.abs(contractsRaw) : 1;
      if (!symbol || strike == null || strike === '') return '';
      const parts = [symbol, `${strike}${right}`];
      if (expiry) parts.push(String(expiry));
      parts.push(`${direction}${contracts}`);
      if (item.premium != null && item.premium !== '') parts.push(`@${item.premium}`);
      return parts.join(' ');
    }).filter(Boolean).join('\n');
  }

  async function persistPortfolioConfig() {
    if (!isSignedIn()) return;
    const token = await auth?.getAccessToken?.();
    if (!token) {
      setPortfolioSyncStatus('Sign in to save', 'warn');
      return;
    }

    const revision = portfolioConfigRevision;
    const payload = {
      cashUsd: Math.max(0, Number(cashInput.value) || 0),
      holdings: parseHoldingsInput(holdingsInput.value),
      options: parseOptionsInput(optionsInput.value),
    };

    try {
      const res = await fetch('/api/portfolio-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
        body: JSON.stringify(payload),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Could not save your portfolio.');

      if (revision === portfolioConfigRevision) {
        portfolioConfigDirty = false;
        lastSavedPortfolioFingerprint = JSON.stringify(payload);
        if (portfolioError) { portfolioError.style.display = 'none'; portfolioError.textContent = ''; }
        if (result.config) applyPortfolioConfigToEditor(result.config, { markClean: true });
        else setPortfolioSyncStatus('Saved', 'ok');
      }
    } catch (error) {
      if (revision === portfolioConfigRevision) {
        portfolioConfigDirty = true; // keep dirty so user can retry
        const msg = error.message || 'Save failed';
        setPortfolioSyncStatus(msg, 'error');
        if (portfolioError) {
          portfolioError.style.display = 'block';
          portfolioError.textContent = `Could not save your portfolio: ${msg}`;
        }
      }
    }
  }

  function portfolioPayloadFingerprint(config) {
    if (!config) return null;
    return JSON.stringify({
      cashUsd: Number(config.cashUsd) || 0,
      holdings: parseHoldingsInput(holdingsToEditorText(config.holdings)),
      options: parseOptionsInput(optionsToEditorText(config.options)),
    });
  }

  function applyPortfolioConfigToEditor(config, { markClean = false } = {}) {
    holdingsInput.value = holdingsToEditorText(config.holdings);
    optionsInput.value = optionsToEditorText(config.options);
    cashInput.value = Number(config.cashUsd) || 0;
    if (markClean) {
      lastSavedPortfolioFingerprint = currentPortfolioFingerprint();
      portfolioConfigDirty = false;
      setPortfolioSyncStatus(config.updatedAt ? `Saved ${formatAsOf(config.updatedAt)}` : 'Saved', 'ok');
    }
  }

  async function loadPortfolioConfig({ force = false } = {}) {
    if (!isSignedIn()) return;
    const token = await auth?.getAccessToken?.();
    if (!token) {
      setPortfolioSyncStatus('Sign in to save', 'warn');
      return;
    }
    if (portfolioConfigDirty && !force) return;

    setPortfolioSyncStatus('Loading portfolio…', 'muted');
    try {
      const res = await fetch('/api/portfolio-config', {
        cache: 'no-store',
        headers: authHeaders(token),
      });
      const config = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(config.error || 'Could not load your portfolio.');
      applyPortfolioConfigToEditor(config, { markClean: true });
      portfolioLoadedForUserId = authState.user?.id || null;
      if (portfolioError) { portfolioError.style.display = 'none'; portfolioError.textContent = ''; }
    } catch (error) {
      const msg = error.message || 'Could not load portfolio';
      setPortfolioSyncStatus(msg, 'error');
      if (portfolioError) {
        portfolioError.style.display = 'block';
        portfolioError.textContent = `Could not load your saved portfolio: ${msg}. If this is a new Supabase project, make sure you ran supabase/schema.sql in the SQL Editor.`;
      }
    }
  }

  function showPortfolioInfoTip(x, y) {
    if (portfolioInfoTip.style.display !== 'block') {
      portfolioInfoTip.innerHTML = SIGNAL_SCORE_INFO;
      portfolioInfoTip.style.display = 'block';
      portfolioHoverTip.style.display = 'none';
    }
    positionHoverTip(portfolioInfoTip, x, y);
  }

  function renderShareDetail(a, rec) {
    const m = a.metrics || {};
    const r = m.returns || {};
    const currency = a.currency || 'USD';
    const changeCls = (a.change1dPct ?? 0) >= 0 ? 'pos' : 'neg';
    const sig = a.signal || {};
    const rel = a.relative?.vsSpy;
    const dd = a.deepDive || {};
    const ddItems = (dd.items || []).slice(0, 4).map(item => `
      <div class="deep-dive-item">
        <div class="deep-dive-item-type">${esc(item.type || 'note')}</div>
        <div class="deep-dive-item-title">${esc(item.title || '')}</div>
        <div class="deep-dive-item-text">${esc(item.text || '')}</div>
      </div>`).join('');

    const positionStats = [
      ['Shares', a.inputShares != null ? fmtNum(a.inputShares, 4).replace(/\.?0+$/, '') : '—'],
      ['Position value', fmtMoney(a.valueEstimate, currency)],
      ['Portfolio weight', a.weightPct != null ? fmtNum(a.weightPct, 2) + '%' : '—'],
      ['Signal score', sig.score != null ? String(sig.score) : '—'],
    ];

    const metrics = [
      ['1D', fmtPct(a.change1dPct, 2), (a.change1dPct ?? 0) >= 0 ? 'pos' : 'neg'],
      ['1M', fmtPct(r.m1, 2), (r.m1 ?? 0) >= 0 ? 'pos' : 'neg'],
      ['3M', fmtPct(r.m3, 2), (r.m3 ?? 0) >= 0 ? 'pos' : 'neg'],
      ['6M', fmtPct(r.m6, 2), (r.m6 ?? 0) >= 0 ? 'pos' : 'neg'],
      ['1Y', fmtPct(r.y1, 2), (r.y1 ?? 0) >= 0 ? 'pos' : 'neg'],
      ['Vol (ann.)', m.annualizedVolPct != null ? fmtNum(m.annualizedVolPct, 1) + '%' : '—', ''],
      ['Max drawdown', m.currentDrawdownPct != null ? fmtNum(m.currentDrawdownPct, 1) + '%' : '—', (m.currentDrawdownPct ?? 0) < -20 ? 'neg' : ''],
      ['RSI (14)', m.rsi14 != null ? fmtNum(m.rsi14, 1) : '—', (m.rsi14 ?? 50) > 70 ? 'neg' : (m.rsi14 ?? 50) < 35 ? 'pos' : ''],
      ['vs 200D SMA', a.movingAverages?.vsSma200Pct != null ? fmtPct(a.movingAverages.vsSma200Pct, 1) : '—', (a.movingAverages?.vsSma200Pct ?? 0) >= 0 ? 'pos' : 'neg'],
      ['vs SPY 1M', rel?.m1 != null ? fmtPct(rel.m1, 1) : '—', (rel?.m1 ?? 0) >= 0 ? 'pos' : 'neg'],
      ['vs SPY 3M', rel?.m3 != null ? fmtPct(rel.m3, 1) : '—', (rel?.m3 ?? 0) >= 0 ? 'pos' : 'neg'],
      ['Trend', humanRegime(a.trend?.regime), ''],
    ];

    const commentaryParts = [];
    if (rec?.reason) commentaryParts.push(rec.reason);
    if (rec?.detail) commentaryParts.push(rec.detail);
    if (!commentaryParts.length && sig.note) commentaryParts.push(sig.note);
    const relLine = rel ? `Relative to SPY, it is ${fmtPct(rel.m1, 1)} over 1M and ${fmtPct(rel.m3, 1)} over 3M.` : '';
    const riskLine = `Risk profile: ${m.annualizedVolPct != null ? fmtNum(m.annualizedVolPct, 1) + '% annualized volatility' : 'volatility unavailable'}, ${m.currentDrawdownPct != null ? fmtNum(m.currentDrawdownPct, 1) + '% current drawdown' : 'drawdown unavailable'}, RSI ${m.rsi14 != null ? fmtNum(m.rsi14, 1) : 'n/a'}.`;
    const thesisLine = (a.narrative?.insights || [])[0] || '';

    const keyPoints = (a.narrative?.insights || []).slice(0, 3);
    const risks = (a.narrative?.risks || []).slice(0, 3);
    const opportunities = (a.narrative?.opportunities || []).slice(0, 3);
    const watch = (a.narrative?.whatToWatch || []).slice(0, 3);

    return `
      <div class="pf-share-detail">
        <section class="pf-share-hero">
          <div class="pf-share-hero-main">
            <div class="pf-share-price">${esc(fmtPrice(a.price, currency))}</div>
            <div class="pf-share-change ${changeCls}">${esc(fmtPct(a.change1dPct, 2))} today</div>
            <div class="pf-share-meta">${esc(a.asOf || '—')} · ${esc(currency)}${a.exchange ? ` · ${esc(a.exchange)}` : ''}</div>
          </div>
          <div class="pf-share-hero-side">
            <div class="pf-share-score">
              <span class="pf-share-score-num" style="color:${scoreColor(sig.score)}">${sig.score != null ? esc(sig.score) : '—'}</span>
              <span class="pf-share-score-label">Signal score</span>
            </div>
            <div class="pf-share-badges">
              ${regimePill(a.trend?.regime)}
              ${rec?.action ? actionPill(rec.action) : ''}
              ${a.fundamentals?.sector ? `<span class="pill pill-neutral">${esc(a.fundamentals.sector)}</span>` : ''}
            </div>
          </div>
        </section>

        <section class="pf-share-stats">
          ${positionStats.map(([label, value]) => `
            <div class="pf-share-stat">
              <div class="pf-share-stat-label">${esc(label)}</div>
              <div class="pf-share-stat-value">${esc(String(value))}</div>
            </div>`).join('')}
        </section>

        <section class="pf-commentary">
          <div class="pf-commentary-head">
            <div>
              <div class="pf-commentary-kicker">Portfolio take</div>
              <div class="pf-commentary-title">${esc(rec?.title || (sig.label ? `Signal: ${humanRegime(sig.label)}` : 'Position review'))}</div>
            </div>
            ${rec?.action ? actionPill(rec.action) : ''}
          </div>
          <p class="pf-commentary-text">${esc(commentaryParts.join(' ') || thesisLine || 'No recommendation commentary available for this position.')}</p>
          <p class="pf-commentary-sub">${esc([riskLine, relLine].filter(Boolean).join(' '))}</p>
          ${keyPoints.length ? `<div class="pf-commentary-points">${keyPoints.map(p => `<span class="pf-commentary-point">${esc(p)}</span>`).join('')}</div>` : ''}
        </section>

        <section class="pf-detail-section">
          <div class="pf-detail-section-head">
            <h4 class="pf-detail-section-title">Key metrics</h4>
            <span class="pf-detail-section-note">Price action, risk, and relative strength</span>
          </div>
          <div class="pf-metrics-grid">
            ${metrics.map(([label, value, cls]) => `
              <div class="pf-metric-cell">
                <div class="pf-metric-label">${esc(label)}</div>
                <div class="pf-metric-value ${esc(cls || '')}">${esc(String(value ?? '—'))}</div>
              </div>`).join('')}
          </div>
        </section>

        <section class="pf-detail-section">
          <div class="pf-detail-section-head">
            <h4 class="pf-detail-section-title">Deeper read</h4>
            <span class="pf-detail-section-note">Beyond a quote page</span>
          </div>
          <div class="pf-deep-read">
            <p class="pf-deep-read-summary">${esc(dd.summary || buildFallbackSummary(a))}</p>
            ${ddItems ? `<div class="deep-dive-grid pf-deep-read-grid">${ddItems}</div>` : ''}
          </div>
        </section>

        <section class="pf-detail-section">
          <div class="pf-detail-section-head">
            <h4 class="pf-detail-section-title">What matters now</h4>
          </div>
          <div class="pf-signal-lists">
            <div class="pf-signal-list">
              <div class="pf-signal-list-title good">Opportunities</div>
              <ul>${(opportunities.length ? opportunities : ['No clear constructive setup flagged.']).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
            <div class="pf-signal-list">
              <div class="pf-signal-list-title bad">Risks</div>
              <ul>${(risks.length ? risks : ['No major risk flags from current heuristics.']).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
            <div class="pf-signal-list">
              <div class="pf-signal-list-title warn">Watch next</div>
              <ul>${(watch.length ? watch : ['No watch items available.']).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
          </div>
        </section>

        ${renderInstrumentBlock(a)}
        ${renderNewsBlock(a)}

        <details class="pf-more-details">
          <summary>Fundamentals &amp; full context</summary>
          <div class="pf-more-details-body">
            ${renderFundamentals(a.fundamentals, currency)}
          </div>
        </details>
      </div>`;
  }

  function renderOptionDetail(o, rec) {
    const cells = [
      ['Underlying', o.symbol], ['Right / side', `${(o.right || 'call').toUpperCase()} · ${o.direction || 'long'}`],
      ['Strike', fmtPrice(o.strike, 'USD')], ['Expiry', o.expiry || '—'],
      ['Contracts', o.contracts != null ? `${o.contracts}x` : '—'],
      ['DTE', o.expired ? 'EXPIRED' : o.daysToExpiry != null ? `${o.daysToExpiry} days` : '—'],
      ['Underlying price', fmtPrice(o.underlyingPrice, 'USD')],
      ['Moneyness', `${o.moneynessLabel || '—'} (${fmtPct(o.moneynessPct, 1)})`],
      ['Est. premium', `${fmtPrice(o.estimatedPremiumPerShare, 'USD')} / share`],
      ['Intrinsic / time', `${fmtPrice(o.intrinsicPerShare, 'USD')} / ${fmtPrice(o.timeValuePerShare, 'USD')}`],
      ['Break-even', fmtPrice(o.breakEven, 'USD')],
      ['Est. value', fmtMoney(o.estimatedValue, 'USD')],
      ['Notional exposure', fmtMoney(o.notionalExposure, 'USD')],
      ['Delta / shares', `${o.delta != null ? fmtNum(o.delta, 3) : '—'} / ${o.deltaShares != null ? fmtNum(o.deltaShares, 1) : '—'}`],
      ['Gamma', fmtNum(o.gamma, 4)], ['Theta / day', fmtNum(o.thetaPerDay, 2)],
      ['Vega / pt', fmtNum(o.vegaPerPoint, 2)], ['Rho', fmtNum(o.rho, 2)],
      ['Vol assumption', o.volatilityAssumptionPct != null ? fmtNum(o.volatilityAssumptionPct, 1) + '%' : '—'],
    ];
    return `
      <div class="pf-opt-grid">
        ${cells.map(([label, value]) => `
          <div class="pf-opt-cell"><div class="pf-opt-label">${esc(label)}</div><div class="pf-opt-value">${esc(String(value ?? '—'))}</div></div>`).join('')}
      </div>
      ${rec ? `<div class="pf-opt-rec"><div class="pf-opt-rec-title">${esc(rec.title || rec.action || 'Review')}</div>${rec.reason ? `<p>${esc(rec.reason)}</p>` : ''}${rec.detail ? `<p>${esc(rec.detail)}</p>` : ''}</div>` : ''}
      ${o.valuation ? `<div class="pf-opt-note">${esc(o.valuation)}</div>` : ''}
      ${(o.caveats || []).length ? `<div class="pf-opt-note"><strong>Assumptions</strong><ul>${o.caveats.map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}`;
  }

  function renderCashDetail(c) {
    const cells = [
      ['Cash balance', fmtMoney(c.amountUsd, 'USD')],
      ['Portfolio weight', fmtNum(c.weightPct, 2) + '%'],
      ['Cash & Treasuries', c.cashLikePct != null ? fmtNum(c.cashLikePct, 2) + '%' : '—'],
      ['Total portfolio value', fmtMoney(c.totalValue, 'USD')],
    ];
    return `<div class="pf-opt-grid">
        ${cells.map(([label, value]) => `<div class="pf-opt-cell"><div class="pf-opt-label">${esc(label)}</div><div class="pf-opt-value">${esc(String(value ?? '—'))}</div></div>`).join('')}
      </div>
      <div class="pf-opt-note">Uninvested cash reduces the weights of all invested positions and is included in total portfolio value and the cash buffer. It is excluded from the weighted Signal Score and return averages.</div>`;
  }

  function tradingViewUrl(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return '#';
    const studies = encodeURIComponent(JSON.stringify([
      { id: 'MASimple@tv-basicstudies', inputs: { length: 20 } },
      { id: 'MASimple@tv-basicstudies', inputs: { length: 50 } },
      { id: 'RSI@tv-basicstudies', inputs: { length: 14 } },
    ]));
    return `https://www.tradingview.com/widgetembed/?symbol=${encodeURIComponent(sym)}&interval=D&hidesidetoolbar=0&symboledit=1&saveimage=0&toolbarbg=131722&studies=${studies}&theme=dark&style=1&timezone=Etc%2FUTC&withdateranges=1&allow_symbol_change=1&hide_volume=0`;
  }

  function buildPortfolioDetail(row) {
    const kicker = row.kind === 'share' ? 'Share position detail'
      : row.kind === 'cash' ? 'Cash balance detail' : 'Option position detail';
    const title = row.kind === 'cash' ? 'Cash balance'
      : row.kind === 'share' ? `${row.data.symbol} · ${row.data.name || ''}`
      : (row.data.label || row.data.symbol);
    const sub = row.kind === 'share'
      ? `${fmtPrice(row.data.price, row.data.currency || 'USD')} · ${row.data.weightPct != null ? fmtNum(row.data.weightPct, 2) + '% of portfolio' : 'weight n/a'}`
      : row.kind === 'option'
        ? `${row.data.contracts != null ? row.data.contracts + ' contract(s)' : 'Option'} · ${row.data.expiry || 'no expiry'}`
        : row.data.cashLikePct != null ? `Cash & Treasuries ${fmtNum(row.data.cashLikePct, 1)}%` : 'Uninvested USD';
    const chartSymbol = row.kind === 'share' ? row.data.symbol : row.kind === 'option' ? row.data.symbol : null;
    const chartAction = chartSymbol
      ? `<a class="pf-chart-btn" href="${esc(tradingViewUrl(chartSymbol))}" target="_blank" rel="noopener noreferrer" title="Open ${esc(chartSymbol)} chart in TradingView (20 SMA, 50 SMA, RSI)">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 19h16M6 16V9m6 7V5m6 11v-7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M6 9l6-4 6 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span>Open chart</span>
        </a>`
      : '';
    const body = row.kind === 'cash' ? renderCashDetail(row.data)
      : row.kind === 'share' ? renderShareDetail(row.data, row.rec)
      : renderOptionDetail(row.data, row.rec);
    return `
      <div class="pf-detail-bar">
        <div class="pf-detail-bar-main">
          <div class="pf-detail-kicker">${esc(kicker)}</div>
          <div class="pf-detail-title">${esc(title)}</div>
          <div class="pf-detail-sub">${esc(sub)}</div>
        </div>
        <div class="pf-detail-actions">
          ${chartAction}
          <button type="button" class="pf-detail-close" id="pfDetailClose" aria-label="Close detail">×</button>
        </div>
      </div>
      <div class="pf-detail-body">${body}</div>`;
  }

  function selectPortfolioRow(key) {
    if (selectedPortfolioKey === key) {
      closePortfolioDetail();
      return;
    }
    const row = portfolioRows.find(r => r.key === key);
    if (!row) return;
    selectedPortfolioKey = key;
    portfolioTableBody.querySelectorAll('tr.pf-row').forEach(tr => {
      tr.classList.toggle('selected', tr.dataset.rowKey === key);
    });
    portfolioDetailPanel.innerHTML = buildPortfolioDetail(row);
    portfolioDetailPanel.style.display = 'block';
    portfolioWorkspace.classList.add('detail-open');
    hidePortfolioHover();
  }

  function closePortfolioDetail() {
    selectedPortfolioKey = null;
    if (portfolioDetailPanel) {
      portfolioDetailPanel.innerHTML = '';
      portfolioDetailPanel.style.display = 'none';
    }
    if (portfolioWorkspace) portfolioWorkspace.classList.remove('detail-open');
    if (portfolioTableBody) {
      portfolioTableBody.querySelectorAll('tr.pf-row.selected').forEach(tr => tr.classList.remove('selected'));
    }
  }

  portfolioTableBody.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-row-key]');
    if (tr) selectPortfolioRow(tr.dataset.rowKey);
  });
  portfolioTableBody.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const tr = e.target.closest('tr[data-row-key]');
    if (tr) { e.preventDefault(); selectPortfolioRow(tr.dataset.rowKey); }
  });
  portfolioTableBody.addEventListener('mousemove', (e) => {
    const tr = e.target.closest('tr[data-row-key]');
    if (!tr) { hidePortfolioHover(); return; }
    const row = portfolioRows.find(r => r.key === tr.dataset.rowKey);
    if (row) showPortfolioHover(row, e.clientX, e.clientY);
  });
  portfolioTableBody.addEventListener('mouseleave', hidePortfolioHover);
  document.querySelectorAll('#portfolioTable thead th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      portfolioSort = portfolioSort.key === key
        ? { key, direction: portfolioSort.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: key === 'position' || key === 'type' || key === 'trend' || key === 'action' ? 'asc' : 'desc' };
      document.querySelectorAll('#portfolioTable thead th[data-sort]').forEach((header) => {
        header.classList.toggle('pf-sort-active', header.dataset.sort === key);
        header.dataset.sortDirection = header.dataset.sort === key ? portfolioSort.direction : '';
      });
      const colCount = document.querySelectorAll('#portfolioTable thead th').length || 11;
      portfolioTableBody.innerHTML = sortedPortfolioRows()
        .map(row => row.kind === 'section' ? renderPortfolioSectionRow(row.section, row.count, colCount) : renderPortfolioRow(row))
        .join('');
    });
    th.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        th.click();
      }
    });
  });
  portfolioSummaryCard.addEventListener('mousemove', (e) => {
    const trigger = e.target.closest('[data-pf-info="signal-score"]');
    if (trigger) showPortfolioInfoTip(e.clientX, e.clientY);
    else portfolioInfoTip.style.display = 'none';
  });
  portfolioSummaryCard.addEventListener('mouseleave', () => { portfolioInfoTip.style.display = 'none'; });
  portfolioSummaryCard.addEventListener('focusin', (e) => {
    const trigger = e.target.closest('[data-pf-info="signal-score"]');
    if (trigger) {
      const r = trigger.getBoundingClientRect();
      showPortfolioInfoTip(r.left + r.width / 2, r.bottom);
    }
  });
  portfolioSummaryCard.addEventListener('focusout', () => { portfolioInfoTip.style.display = 'none'; });
  portfolioDetailPanel.addEventListener('click', (e) => {
    if (e.target.closest('#pfDetailClose')) closePortfolioDetail();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selectedPortfolioKey) closePortfolioDetail();
  });

  // ---------- Tabs ----------
  function setActiveTab(tab, options = {}) {
    const allowed = ['stocks', 'crypto', 'macro', 'portfolio'];
    const target = allowed.includes(tab) ? tab : 'stocks';
    tabButtons.forEach(btn => {
      const isActive = btn.getAttribute('data-tab') === target;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.setAttribute('tabindex', isActive ? '0' : '-1');
    });
    tabPanels.forEach(panel => {
      const isActive = panel.getAttribute('data-tab-panel') === target;
      panel.classList.toggle('active', isActive);
      panel.toggleAttribute('hidden', !isActive);
    });

    if (options.updateUrl !== false) {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', target);
      window.history.replaceState({}, '', url);
    }
    document.dispatchEvent(new CustomEvent('qorvex:tabchange', { detail: { tab: target } }));
  }

  // ---------- Events ----------
  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      setActiveTab(btn.getAttribute('data-tab'));
    });
  });

  analyzeBtn.addEventListener('click', runAnalysis);
  stockCards.addEventListener('click', (e) => {
    const item = e.target.closest('[data-stock-symbol]');
    if (item) openStockDetail(item.dataset.stockSymbol, item);
  });
  stockDetailClose.addEventListener('click', closeStockDetail);
  stockDetailModal.addEventListener('click', (e) => {
    if (e.target === stockDetailModal) closeStockDetail();
  });
  stockDetailModal.addEventListener('close', () => {
    if (lastStockTrigger?.isConnected) lastStockTrigger.focus();
    lastStockTrigger = null;
  });
  symbolsInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runAnalysis();
    }
  });

  cryptoAnalyzeBtn.addEventListener('click', runCryptoAnalysis);
  cryptoCards.addEventListener('click', (e) => {
    const item = e.target.closest('[data-crypto-symbol]');
    if (item) openCryptoDetail(item.dataset.cryptoSymbol, item);
  });
  cryptoDetailClose.addEventListener('click', closeCryptoDetail);
  cryptoDetailModal.addEventListener('click', (e) => {
    if (e.target === cryptoDetailModal) closeCryptoDetail();
  });
  cryptoDetailModal.addEventListener('close', () => {
    if (lastCryptoTrigger?.isConnected) lastCryptoTrigger.focus();
    lastCryptoTrigger = null;
  });
  cryptoInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runCryptoAnalysis();
    }
  });

  analyzePortfolioBtn.addEventListener('click', runPortfolioAnalysis);
  holdingsInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      runPortfolioAnalysis();
    }
  });
  optionsInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      runPortfolioAnalysis();
    }
  });

  document.querySelectorAll('[data-sample]').forEach(btn => {
    btn.addEventListener('click', () => {
      symbolsInput.value = btn.getAttribute('data-sample') || '';
      symbolsInput.focus();
    });
  });

  document.querySelectorAll('[data-crypto-sample]').forEach(btn => {
    btn.addEventListener('click', () => {
      cryptoInput.value = btn.getAttribute('data-crypto-sample') || '';
      cryptoInput.focus();
    });
  });

  document.querySelectorAll('[data-options-sample]').forEach(btn => {
    btn.addEventListener('click', () => {
      optionsInput.value = btn.getAttribute('data-options-sample') || '';
      optionsInput.focus();
      savePortfolioConfig();
    });
  });

  // ---------- Init ----------
  function initFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const symbols = params.get('symbols');
    const cryptos = params.get('cryptos');
    const tab = params.get('tab');

    const tabTarget = tab === 'regime' ? 'macro' : tab;
    if (['stocks', 'crypto', 'macro', 'portfolio'].includes(tabTarget)) {
      setActiveTab(tabTarget, { updateUrl: false });
    } else {
      setActiveTab('stocks', { updateUrl: false });
    }

    if (symbols) {
      symbolsInput.value = symbols;
      setActiveTab('stocks', { updateUrl: false });
      runAnalysis();
    } else {
      symbolsInput.value = 'AAPL, MSFT, NVDA';
    }

    if (cryptos) {
      cryptoInput.value = cryptos;
      setActiveTab('crypto', { updateUrl: false });
      runCryptoAnalysis();
    } else {
      cryptoInput.value = 'BTC-USD, ETH-USD, SOL-USD';
    }
  }

  async function handleAuthStateChange(next) {
    authState = next || auth?.getState?.() || { configured: false, ready: false, user: null };
    applyPortfolioGateState();

    const userId = authState.user?.id || null;
    if (!authState.ready) return;

    if (!userId) {
      portfolioLoadedForUserId = null;
      resetPortfolioEditor();
      clearPortfolioView();
      setPortfolioSyncStatus(authState.configured ? 'Sign in required' : 'Auth not configured', 'warn');
      return;
    }

    if (userId !== portfolioLoadedForUserId) {
      clearPortfolioView();
      // Don't overwrite in-progress edits (e.g. user started typing during sign-in).
      await loadPortfolioConfig({ force: !portfolioConfigDirty });
    }
  }

  initFromUrl();
  [holdingsInput, optionsInput, cashInput].forEach(input => {
    input.addEventListener('input', savePortfolioConfig);
    input.addEventListener('change', savePortfolioConfig);
  });

  if (auth?.onChange) {
    auth.onChange((state) => { void handleAuthStateChange(state); });
  }
  void handleAuthStateChange(authState);
})();
