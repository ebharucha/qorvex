(() => {
  const root = document.getElementById('tab-macro');
  if (!root) return;

  const loadingEl = document.getElementById('macroLoading');
  const errorEl = document.getElementById('macroError');
  const contentEl = document.getElementById('macroContent');
  const refreshBtn = document.getElementById('refreshMacroBtn');
  const statusPill = document.getElementById('statusPill');
  const statusText = statusPill?.querySelector('.status-text');

  const TONE_HEX = {
    good: '#3DD68C',
    warn: '#F0B35A',
    bad: '#F2777A',
    cold: '#6CB8F0',
    accent: '#4FD1C5',
  };
  let loaded = false;
  let busy = false;

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function firstSentence(text) {
    const s = String(text || '').trim();
    if (!s) return '';
    const m = s.match(/^(.+?[.!?])(?:\s|$)/);
    return m ? m[1] : s;
  }

  function setStatus(text, mode) {
    if (!statusText || !statusPill) return;
    statusText.textContent = text;
    statusPill.className = 'status-pill ' + (mode || '');
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }

  function renderVerdict(state) {
    const q = state.regime || {};
    const tone = TONE_HEX[q.tone] || TONE_HEX.accent;
    const b = state.briefing || {};
    const line = b.source === 'llm' && b.verdict ? b.verdict : (q.subtitle || '');
    const score = q.confidenceScore;
    const delta = state.regimeShiftDelta || {};

    return `
      <div class="mv-verdict-main">
        <div class="mv-verdict-copy">
          <div class="mv-kicker">Current regime <span>·</span> Q${esc(q.quadrant ?? '—')}</div>
          <div class="mv-quadrant" style="--mv-tone:${tone}">${esc(q.name || 'Unavailable')}</div>
          <p class="mv-verdict-line">${esc(line)}</p>
        </div>
        <div class="mv-confidence">
          <div class="mv-confidence-top"><span>Confidence</span><strong>${score != null ? `${score} · ${esc(q.confidenceLabel || '')}` : '—'}</strong></div>
          <div class="mv-confidence-bar"><i style="width:${score != null ? score : 0}%;background:${tone}"></i></div>
        </div>
      </div>
      ${delta.shifted ? `<div class="mv-shift">Shifted from Q${esc(delta.priorQuadrant)} ${esc(delta.priorRegimeName)} over the past ${esc(delta.days || 7)} days.</div>` : ''}`;
  }

  function renderOverallCommentary(state, macro) {
    const target = document.getElementById('macroOverallCommentary');
    if (!target) return;
    const item = state.assetClassBriefings?.summaries?.macro;
    if (!item) return;
    const bias = String(item.bias || 'Neutral').toLowerCase();
    const source = state.assetClassBriefings.source === 'llm'
      ? `${state.assetClassBriefings.provider || 'LLM'}${state.assetClassBriefings.model ? ` · ${state.assetClassBriefings.model}` : ''}`
      : 'Quantitative fallback';
    const updated = state.assetClassBriefings.updatedAt || state.cache?.fetchedAt || state.evaluatedAt;
    target.innerHTML = `
      <div class="overall-commentary-top">
        <div class="overall-commentary-kicker">Asset Class Briefing</div>
        <span class="asset-briefing-bias ${esc(bias)}">${esc(item.bias || 'Neutral')}</span>
      </div>
      <h3 class="asset-briefing-headline">${esc(item.headline || '')}</h3>
      <p class="asset-briefing-summary">${esc(item.summary || '')}</p>
      <p class="overall-commentary-meta">${esc(source)}${updated ? ` · Updated ${esc(fmtTime(updated))}` : ''}${state.dataMode ? ` · ${esc(state.dataMode)} data` : ''}</p>`;
  }

  function renderIndicators(state) {
    const items = state.indicators || [];
    if (!items.length) return '<div class="mv-empty">Indicators unavailable.</div>';
    return items.map(ind => {
      const v = ind.change30d?.value ?? 0;
      const dir = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
      const arrow = v > 0 ? '▲' : v < 0 ? '▼' : '■';
      const band = ind.percentileBand || 'neutral';
      const pct = ind.percentile10y != null ? `P${Math.round(ind.percentile10y)}` : 'P—';
      return `<div class="mv-row" title="${esc(ind.name)} · ${esc(ind.source)}">
        <span class="mv-row-name">${esc(ind.label)}</span>
        <span class="mv-row-value">${esc(ind.display)}</span>
        <span class="mv-row-change ${dir}">${arrow} ${esc(ind.change30d?.display || '—')}</span>
        <span class="mv-band ${esc(band)}" title="10-year historical percentile">${esc(pct)}</span>
      </div>`;
    }).join('');
  }

  function renderInternals(state) {
    const signals = state.tacticalInternals?.signals || [];
    if (!signals.length) return '<div class="mv-empty">Market internals unavailable.</div>';
    return signals.map(s => `<div class="mv-row" title="${esc(s.name)} · ${esc(s.detail || '')}">
      <span class="mv-row-name">${esc(s.label)}</span>
      <span class="mv-status ${esc(s.tone || 'neutral')}">${esc(s.status || '—')}</span>
      <span class="mv-row-value">${esc(s.display)}</span>
    </div>`).join('');
  }

  function renderTensions(state) {
    const divs = (state.divergences || []).slice(0, 2);
    if (!divs.length) return '<div class="mv-tension-empty">No major cross-asset tensions flagged.</div>';
    return `<div class="mv-tensions-head">Watch for divergence</div>` + divs.map(d => `
      <div class="mv-tension ${esc(d.severity || 'low')}" title="${esc(d.description || '')}">
        <span>${esc(d.name)}</span><small>${esc(d.severity || '')}</small>
      </div>`).join('');
  }

  function renderWatch(items, isRisk) {
    const list = (items || []).slice(0, 3);
    if (!list.length) return '<div class="mv-empty">No scenarios available.</div>';
    return list.map(item => `
      <div class="mv-item">
        <div class="mv-item-top">
          <strong>${esc(item.name)}</strong>
          <span class="mv-pct ${isRisk ? 'risk' : ''}">${esc(item.likelihood != null ? item.likelihood + '%' : '—')}</span>
        </div>
        <p>${esc(firstSentence(item.thesis))}</p>
      </div>`).join('');
  }

  async function load({ force = false } = {}) {
    if (busy) return;
    busy = true;
    loadingEl.style.display = 'grid';
    errorEl.style.display = 'none';
    contentEl.style.display = 'none';
    refreshBtn.disabled = true;
    setStatus('Loading macro…', 'loading');

    try {
      const regimeFetch = window.qorvexMacroRegimeStore
        ? window.qorvexMacroRegimeStore.fetch({ force })
        : fetch('/api/macro-regime' + (force ? '?force=1' : ''), { cache: 'no-store' }).then(async (r) => {
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
          return r.json();
        });
      const macroFetch = fetch('/api/macro', { cache: 'no-store' }).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      });
      const [regimeRes, macroRes] = await Promise.allSettled([regimeFetch, macroFetch]);

      const state = regimeRes.status === 'fulfilled' ? regimeRes.value : null;
      const macro = macroRes.status === 'fulfilled' ? macroRes.value : null;
      if (!state) {
        throw regimeRes.reason || new Error('Could not load macro regime state');
      }

      renderOverallCommentary(state, macro);
      document.getElementById('mvVerdict').innerHTML = renderVerdict(state);
      document.getElementById('mvIndicators').innerHTML = renderIndicators(state);
      document.getElementById('mvInternals').innerHTML = renderInternals(state);
      document.getElementById('mvTensions').innerHTML = renderTensions(state);
      document.getElementById('mvOpportunities').innerHTML = renderWatch(macro?.opportunities, false);
      document.getElementById('mvRisks').innerHTML = renderWatch(macro?.risks, true);

      const modeNote = state.dataMode === 'live' ? 'Live data' : 'Mock fallback';
      document.getElementById('mvFootnote').textContent =
        `Updated ${fmtTime(state.briefing?.updatedAt || state.evaluatedAt)} · Data as of ${state.asOf || '—'} · FRED & Yahoo Finance · ${modeNote} · Heuristic analysis, not investment advice.`;

      contentEl.style.display = 'block';
      loaded = true;
      setStatus('Macro ready', 'ok');
    } catch (e) {
      errorEl.textContent = `Could not load macro view: ${e.message || e}.`;
      errorEl.style.display = 'block';
      setStatus('Macro error', 'error');
    } finally {
      loadingEl.style.display = 'none';
      refreshBtn.disabled = false;
      busy = false;
    }
  }

  refreshBtn.addEventListener('click', () => load({ force: true }));
  document.addEventListener('qorvex:tabchange', (e) => {
    if (e.detail?.tab === 'macro' && !loaded) load();
  });
  if (root.classList.contains('active') && !loaded) load();
})();
