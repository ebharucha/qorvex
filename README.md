# Qorvex

Stock, crypto, macro & portfolio insight in a local web app. Qorvex combines public market data with heuristic analysis to produce trend regimes, risk metrics, scenario ranges, macro regime context, and portfolio-level diagnostics.

It is a zero-dependency Node.js server (`server.mjs`) with a static frontend in `public/`. No API keys are required to get started: without them, the app falls back to realistic mock data.

## Features

- **Stock Deep Dive** — trend regime, returns, volatility, drawdowns, RSI, relative performance vs SPY, fundamentals (when available), scenarios, and key questions. Classifies instrument roles so cash-like ETFs (e.g. SGOV) and bond funds are not scored with equity trend logic.
- **Crypto Deep Dive** — realized volatility, volume/liquidity, Bitcoin-relative strength, correlation and beta to BTC, stablecoin peg context, and scenario ranges.
- **Macro** — current macro regime, primary indicators, market internals, opportunities, risks, and an optional LLM-generated institutional briefing.
- **Portfolio Analysis** — share holdings, option positions (Black-Scholes estimates from realized volatility), and cash reserve; weighted exposure, concentration warnings, and rule-based suggestions that account for instrument type and macro regime. Holdings are saved automatically in the browser and in `config/portfolio.json`.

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

Copy `.env.example` to `.env` (or `.env.local`) and fill in any keys you want to use:

```bash
copy .env.example .env
```

Precedence: real `process.env` > `.env.local` > `.env`.

| Variable | Description |
| --- | --- |
| `FRED_API_KEY` | [FRED API key](https://fred.stlouisfed.org/docs/api/api_key.html) for real macro series (`T10Y2Y`, `DFII10`, `BAMLH0A0HYM2`, `BAA10Y`, `WALCL`, `WTREGEN`, `RRPONTSYD`, `T5YIFR`). |
| `LLM_API_KEY` | Enables the LLM macro briefing. Provider auto-detected from prefix: `sk-ant-` → Anthropic, `AIza` → Gemini, otherwise OpenAI. |
| `LLM_PROVIDER` | Optional explicit provider: `openai`, `anthropic`, or `gemini`. |
| `LLM_BASE_URL` | Optional OpenAI-compatible base URL (Azure, OpenRouter, local Ollama, etc.). |
| `LLM_MODEL` | Required when `LLM_API_KEY` is set; model name available on the chosen provider. |
| `PORT` | HTTP port (default `3000`). |
| `MACRO_REGIME_CACHE_MS` | Cache TTL for macro data and LLM briefing in ms (default `14400000` = 4 hours). |

Both `.env` and `.env.local` are gitignored so local secrets stay out of version control.

### Portfolio config

Copy `config/portfolio.json.example` to `config/portfolio.json` to preload positions, or just enter them in the Portfolio Analysis tab — the app creates `config/portfolio.json` with defaults on first run and updates it when you save. This file is gitignored because it contains personal holdings; the `.example` file documents the format (`cashUsd`, `holdings`, `options`).

## HTTP API

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | GET | Health check |
| `/api/analyze` | GET / POST | Stock analysis (`?symbols=AAPL,MSFT` or `{"symbols":[...]}`) |
| `/api/crypto` | GET / POST | Crypto analysis (`BTC-USD`, `ETH-USD`, or shorthand `BTC`, `ETH`) |
| `/api/macro` | GET | Macro signals summary (cached) |
| `/api/macro-regime` | GET | Macro regime state; `?force=1` or `?refresh=1` bypasses cache |
| `/api/portfolio` | POST | Analyze `holdings`, `options`, and `cashUsd` |
| `/api/portfolio-config` | GET / PUT | Read / write `config/portfolio.json` |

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
