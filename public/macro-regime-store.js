(() => {
  let inFlight = null;
  let lastState = null;

  async function fetchState({ force = false } = {}) {
    if (!force && inFlight) return inFlight;
    if (!force && lastState) return lastState;

    inFlight = (async () => {
      const res = await fetch('/api/macro-regime' + (force ? '?force=1' : ''), { cache: 'no-store' });
      if (!res.ok) {
        let message = `HTTP ${res.status}`;
        try {
          const body = await res.json();
          if (body?.error) message = body.error;
        } catch { /* keep status */ }
        throw new Error(message);
      }
      const state = await res.json();
      lastState = state;
      document.dispatchEvent(new CustomEvent('qorvex:macroregime', { detail: state }));
      return state;
    })().finally(() => { inFlight = null; });

    return inFlight;
  }

  window.qorvexMacroRegimeStore = {
    fetch: fetchState,
    get: () => lastState,
  };
})();
