# Qorvex

Stock, crypto, macro & portfolio insight in a local web app. Qorvex combines public market data with heuristic analysis to produce trend regimes, risk metrics, scenario ranges, macro regime context, and portfolio-level diagnostics.

It is a zero-dependency Node.js server (`server.mjs`) with a static frontend in `public/`. Market/macro features can run without API keys (mock fallback where supported). Private portfolio saving requires Supabase Auth + Postgres.

## Features

- **Stock Deep Dive** — trend regime, returns, volatility, drawdowns, RSI, relative performance vs SPY, fundamentals (when available), scenarios, and key questions. Classifies instrument roles so cash-like ETFs (e.g. SGOV) and bond funds are not scored with equity trend logic.
- **Crypto Deep Dive** — realized volatility, volume/liquidity, Bitcoin-relative strength, correlation and beta to BTC, stablecoin peg context, and scenario ranges.
- **Macro** — current macro regime, primary indicators, market internals, opportunities, risks, and an optional LLM-generated institutional briefing. The macro terminal remains public for logged-out visitors.
- **Portfolio Analysis (private, per-user)** — sign in with Google to save and manage your own holdings (shares, options, cash). Portfolios are stored in Supabase Postgres and protected by Row Level Security so each user can only access their own rows.

## Requirements

- Node.js 18+ (uses native `fetch` and built-in `node:test`; no `npm install` needed).

## Quick start

```bash
node server.mjs
```

Open [http://localhost:3000](http://localhost:3000).

Set `PORT` to use a different port. To run the test suite:

```bash
node --test
```

## Configuration

### Environment variables

Copy `.env.example` to `.env` (or `.env.local`) and fill in the values you need:

```bash
copy .env.example .env
```

Precedence: real `process.env` > `.env.local` > `.env`.

| Variable | Description |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL (Project Settings → API → Project URL). Required for private portfolios. |
| `SUPABASE_ANON_KEY` | Supabase anon/public key (Project Settings → API). Required for private portfolios. Safe to expose to the browser; RLS enforces access. |
| `FRED_API_KEY` | [FRED API key](https://fred.stlouisfed.org/docs/api/api_key.html) for real macro series (`T10Y2Y`, `DFII10`, `BAMLH0A0HYM2`, `BAA10Y`, `WALCL`, `WTREGEN`, `RRPONTSYD`, `T5YIFR`). |
| `LLM_API_KEY` | Enables the LLM macro briefing. Provider auto-detected from prefix: `sk-ant-` → Anthropic, `AIza` → Gemini, otherwise OpenAI. |
| `LLM_PROVIDER` | Optional explicit provider: `openai`, `anthropic`, or `gemini`. |
| `LLM_BASE_URL` | Optional OpenAI-compatible base URL (Azure, OpenRouter, local Ollama, etc.). |
| `LLM_MODEL` | Required when `LLM_API_KEY` is set; model name available on the chosen provider. |
| `PORT` | HTTP port (default `3000`). |
| `MACRO_REGIME_CACHE_MS` | Cache TTL for macro data and LLM briefing in ms (default `14400000` = 4 hours). |

Both `.env` and `.env.local` are gitignored so local secrets stay out of version control.

### Supabase setup (private portfolios)

1. Create a Supabase project.
2. In Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql). This creates the `portfolios` table, a `(user_id, name)` unique constraint, an `updated_at` trigger, and strict RLS policies (`select/insert/update/delete` only where `auth.uid() = user_id`).
3. In Supabase Auth → Providers, enable **Google**.
4. In Google Cloud Console, create/configure an OAuth 2.0 Web client and add the Supabase callback URL (see checklist below). Then paste the Google Client ID/Secret into Supabase.
5. Add the exact Supabase/Google redirect URLs for localhost and your Render URL (see checklist below).
6. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `.env` locally and in Render.

If Supabase env vars are missing, the app still loads and macro/stock/crypto views work; the portfolio tab shows a clear "sign-in unavailable / not configured" state instead of breaking.

### Portfolio data model

Portfolios are stored per authenticated user in `public.portfolios`:
- `user_id` (FK to `auth.users`) scopes ownership
- `name` defaults to `Primary Portfolio`
- `holdings` is JSONB (`{ cashUsd, holdings, options }`) matching the app payload
- unique `(user_id, name)` enables safe upserts

The old shared `config/portfolio.json` / `PORTFOLIO_CONFIG_PATH` flow is no longer used by the app. `config/portfolio.json.example` remains as a payload shape reference only.

## HTTP API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | GET | Health check |
| `/api/analyze` | GET / POST | Stock analysis (`?symbols=AAPL,MSFT` or `{"symbols":[...]}`) |
| `/api/crypto` | GET / POST | Crypto analysis (`BTC-USD`, `ETH-USD`, or shorthand `BTC`, `ETH`) |
| `/api/macro` | GET | Macro signals summary (cached) |
| `/api/macro-regime` | GET | Macro regime state; `?force=1` or `?refresh=1` bypasses cache |
| `/api/portfolio` | POST | Analyze `holdings`, `options`, and `cashUsd` (no auth required for calculation) |
| `/api/portfolio-config` | GET / PUT | Read / upsert the signed-in user's private portfolio (Bearer token required) |
| `/api/auth-config` | GET | Public Supabase config for the frontend (`url` + anon key) |
| `/api/auth-session` | GET | Validate current bearer token and return user (used for session checks) |

## Project structure

```
server.mjs                 HTTP server, API routes, portfolio & deep-dive builders
public/                    Static frontend (HTML, CSS, JS)
lib/                       Yahoo Finance client, analysis, instrument profiles,
                           options pricing, crypto profiles, env loader
lib/macro-regime/          Macro data, regime engine, LLM briefing
config/portfolio.json.example  Portfolio config template
test/macro-regime.test.mjs Tests for the macro regime pipeline
.env.example               Environment variable template
```

## Disclaimer

Qorvex provides informational analysis based on public market data and heuristics. It is **not investment advice**, not a recommendation, and not a substitute for your own research. Market data may be delayed or incomplete; option values are Black-Scholes approximations using realized volatility rather than live option chains.
