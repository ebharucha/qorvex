(() => {
  const signInBtn = document.getElementById('authSignInBtn');
  const signInLabel = document.getElementById('authSignInLabel');
  const signOutBtn = document.getElementById('authSignOutBtn');
  const userMenu = document.getElementById('authUserMenu');
  const userBtn = document.getElementById('authUserBtn');
  const menu = document.getElementById('authMenu');
  const avatar = document.getElementById('authAvatar');
  const userName = document.getElementById('authUserName');
  const userEmail = document.getElementById('authUserEmail');
  const menuEmail = document.getElementById('authMenuEmail');
  const gate = document.getElementById('portfolioAuthGate');
  const gateBtn = document.getElementById('portfolioGateSignInBtn');
  const gateNote = document.getElementById('portfolioAuthNote');
  const portfolioEntry = document.getElementById('portfolioEntrySection');
  const portfolioResults = document.getElementById('portfolioResultsSection');
  const portfolioLead = document.getElementById('portfolioLead');
  const portfolioSyncStatus = document.getElementById('portfolioSyncStatus');

  const state = {
    configured: false,
    client: null,
    user: null,
    session: null,
    ready: false,
    error: null,
  };
  const listeners = new Set();

  function emit() {
    const detail = getAuthState();
    listeners.forEach((fn) => {
      try { fn(detail); } catch (e) { console.error(e); }
    });
    document.dispatchEvent(new CustomEvent('qorvex:authchange', { detail }));
  }

  function getAuthState() {
    return {
      configured: state.configured,
      ready: state.ready,
      user: state.user,
      session: state.session,
      error: state.error,
    };
  }

  function setError(message) {
    state.error = message || null;
    if (gateNote) gateNote.textContent = message || 'We only use your account to keep your portfolio private.';
    emit();
  }

  function initials(user) {
    const source = user?.user_metadata?.full_name || user?.user_metadata?.name || user?.email || 'U';
    const parts = String(source).trim().split(/[\s@._-]+/).filter(Boolean);
    return ((parts[0]?.[0] || 'U') + (parts[1]?.[0] || '')).toUpperCase();
  }

  function displayName(user) {
    return user?.user_metadata?.full_name || user?.user_metadata?.name || (user?.email ? user.email.split('@')[0] : 'Signed in');
  }

  function render() {
    const signedIn = !!state.user;
    if (signInBtn) {
      signInBtn.hidden = signedIn;
      signInBtn.disabled = !state.configured || !state.ready;
      signInBtn.title = !state.configured ? 'Supabase auth is not configured on this server.' : 'Sign in with Google';
    }
    if (signInLabel) {
      signInLabel.textContent = !state.configured ? 'Sign-in unavailable' : 'Sign in with Google';
    }
    if (userMenu) userMenu.hidden = !signedIn;
    if (menu) menu.hidden = true;
    if (userBtn) userBtn.setAttribute('aria-expanded', 'false');

    if (signedIn) {
      const name = displayName(state.user);
      const email = state.user.email || '';
      if (avatar) {
        const url = state.user.user_metadata?.avatar_url || state.user.user_metadata?.picture;
        if (url) {
          avatar.innerHTML = `<img src="${escapeAttr(url)}" alt="" referrerpolicy="no-referrer">`;
          avatar.classList.add('has-image');
        } else {
          avatar.textContent = initials(state.user);
          avatar.classList.remove('has-image');
        }
      }
      if (userName) userName.textContent = name;
      if (userEmail) userEmail.textContent = email;
      if (menuEmail) menuEmail.textContent = email;
    }

    applyPortfolioGate();
  }

  function escapeAttr(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function applyPortfolioGate() {
    const signedIn = !!state.user;
    const showGate = !signedIn;

    if (gate) gate.style.display = showGate ? 'block' : 'none';
    if (portfolioEntry) portfolioEntry.style.display = showGate ? 'none' : '';
    if (portfolioResults) portfolioResults.style.display = showGate ? 'none' : '';

    if (portfolioLead) {
      portfolioLead.textContent = signedIn
        ? 'Your private portfolio is saved to your Supabase account. Changes save automatically and only you can access them.'
        : 'Sign in with Google to save and manage your private portfolio. Your holdings are stored in your own Supabase account and are never shared.';
    }
    if (portfolioSyncStatus) {
      if (!state.configured) portfolioSyncStatus.textContent = 'Auth not configured';
      else if (!state.ready) portfolioSyncStatus.textContent = 'Checking sign-in…';
      else if (signedIn) portfolioSyncStatus.textContent = 'Private portfolio';
      else portfolioSyncStatus.textContent = 'Sign in required';
    }
    if (gateBtn) {
      gateBtn.disabled = !state.configured || !state.ready;
      gateBtn.title = !state.configured
        ? 'Supabase auth is not configured on this server.'
        : 'Sign in with Google';
    }
    if (gateNote) {
      gateNote.textContent = !state.configured
        ? 'Supabase is not configured on this server. Add SUPABASE_URL and SUPABASE_ANON_KEY to enable private portfolios.'
        : (state.error || 'We only use your account to keep your portfolio private.');
    }
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/auth-config', { cache: 'no-store' });
      const data = await res.json();
      state.configured = !!data.configured && !!data.supabaseUrl && !!data.supabaseAnonKey;
      if (!state.configured) {
        state.ready = true;
        render();
        emit();
        return null;
      }
      if (!window.supabase || typeof window.supabase.createClient !== 'function') {
        throw new Error('Supabase client library failed to load.');
      }
      state.client = window.supabase.createClient(data.supabaseUrl, data.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
        },
      });
      return state.client;
    } catch (error) {
      state.configured = false;
      state.ready = true;
      setError(error.message || 'Supabase auth is unavailable.');
      render();
      return null;
    }
  }

  async function refreshSession() {
    if (!state.client) return;
    const { data, error } = await state.client.auth.getSession();
    if (error) throw error;
    state.session = data.session || null;
    state.user = data.session?.user || null;
  }

  async function signInWithGoogle() {
    if (!state.client) {
      setError('Supabase is not configured on this server.');
      return;
    }
    setError(null);
    const redirectTo = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    const { error } = await state.client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (error) {
      console.error('Google sign-in failed:', error);
      setError(error.message || 'Google sign-in failed.');
      render();
    }
  }

  async function signOut() {
    if (!state.client) return;
    const { error } = await state.client.auth.signOut();
    if (error) {
      console.error('Sign out failed:', error);
      setError(error.message || 'Sign out failed.');
      return;
    }
    state.session = null;
    state.user = null;
    setError(null);
    render();
    emit();
  }

  async function getAccessToken() {
    if (!state.client) return null;
    const { data } = await state.client.auth.getSession();
    return data.session?.access_token || null;
  }

  function bindEvents() {
    if (signInBtn) signInBtn.addEventListener('click', signInWithGoogle);
    if (gateBtn) gateBtn.addEventListener('click', signInWithGoogle);
    if (signOutBtn) signOutBtn.addEventListener('click', async () => {
      if (menu) menu.hidden = true;
      await signOut();
    });

    if (userBtn) {
      userBtn.addEventListener('click', () => {
        const expanded = userBtn.getAttribute('aria-expanded') === 'true';
        userBtn.setAttribute('aria-expanded', String(!expanded));
        if (menu) menu.hidden = expanded;
      });
    }

    document.addEventListener('click', (e) => {
      if (!userMenu || !menu || menu.hidden) return;
      if (userMenu.contains(e.target)) return;
      menu.hidden = true;
      if (userBtn) userBtn.setAttribute('aria-expanded', 'false');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu && !menu.hidden) {
        menu.hidden = true;
        if (userBtn) userBtn.setAttribute('aria-expanded', 'false');
        userBtn?.focus();
      }
    });
  }

  async function init() {
    bindEvents();
    const client = await loadConfig();
    if (!client) {
      render();
      return;
    }

    try {
      await refreshSession();
      state.ready = true;
      setError(null);
      render();
      emit();

      client.auth.onAuthStateChange((_event, session) => {
        state.session = session || null;
        state.user = session?.user || null;
        state.ready = true;
        render();
        emit();
      });
    } catch (error) {
      console.error('Auth init failed:', error);
      state.ready = true;
      setError(error.message || 'Could not initialize sign-in.');
      render();
      emit();
    }
  }

  window.qorvexAuth = {
    init,
    getState: getAuthState,
    getAccessToken,
    signInWithGoogle,
    signOut,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
