// Crypto asset catalog and symbol normalization for the Crypto Deep Dive.
// Prices/bars still come from the same Yahoo chart endpoint (BTC-USD, ETH-USD, ...);
// this module supplies asset-specific identity, role, thesis, and risk context
// because crypto tickers have no equity fundamentals (P/E, earnings, margins).

const ALIASES = {
  XBT: 'BTC',
  ETHEREUM: 'ETH',
  BITCOIN: 'BTC',
  SOLANA: 'SOL',
  CARDANO: 'ADA',
  POLYGON: 'MATIC',
  POL: 'POL',
  BINANCECOIN: 'BNB',
  RIPPLE: 'XRP',
  DOGECOIN: 'DOGE',
  CHAINLINK: 'LINK',
};

const CATEGORY_RISK = {
  'Layer 1': ['Validator/decentralization trade-offs', 'Network activity and fee sustainability', 'Liquidity cycle and BTC beta', 'Regulatory classification'],
  'Layer 2': ['Sequencer/bridge risk', 'Ethereum data-availability costs', 'Competition from other rollups', 'Token unlock schedule'],
  DeFi: ['Smart-contract and oracle risk', 'Protocol revenue and token capture', 'Collateral/liquidity cascades', 'Regulatory enforcement'],
  'Oracle / Infrastructure': ['Network adoption and fee capture', 'Competition from in-house or rival oracles', 'Integration/technical execution', 'Token utility versus usage'],
  'Payment': ['Payment corridor adoption', 'Regulatory/correspondent banking friction', 'Fee and throughput competition', 'Speculative beta to BTC'],
  Meme: ['Attention-cycle reversal', 'Concentrated holder/whale risk', 'No cash flows or fundamental floor', 'Extreme volatility and liquidity gaps'],
  'AI / Compute': ['Demand for decentralized compute', 'GPU/hardware economics', 'Token utility versus actual revenue', 'High beta to risk appetite'],
  Stablecoin: ['De-peg / reserve quality risk', 'Regulatory reserve and issuer rules', 'Redemption and banking rail access', 'Yield/inflation opportunity cost'],
};

const CATEGORY_THESIS = {
  'Layer 1': 'A base-layer blockchain whose token captures network fees, security, and speculative liquidity. There are no equity-style cash flows: read trend, volatility, volume, and BTC relative strength alongside network adoption and unlock schedules.',
  'Layer 2': 'A scaling network whose economics depend on Ethereum settlement costs, throughput, and user adoption. Watch bridge/sequencer risk, token unlocks, and whether activity translates into durable fee demand.',
  DeFi: 'A protocol token whose value depends on usage, TVL, fee capture, and governance rather than reported earnings. Smart-contract and collateral risks can dominate price trends.',
  'Oracle / Infrastructure': 'Infrastructure token tied to integration breadth and data/Compute demand. Adoption and token-capture mechanics matter more than short-term chart swings.',
  Payment: 'Payments-focused network competing on speed, cost, and corridor adoption. Regulatory treatment and real-world settlement usage are key swing factors.',
  Meme: 'Sentiment- and attention-driven asset with no fundamental valuation anchor. Position sizing and risk controls matter far more than a conventional thesis; treat trend/volatility signals as tactical.',
  'AI / Compute': 'Decentralized compute/AI network with high beta to both crypto liquidity and AI sentiment. Evaluate real demand and token economics separately from narrative.',
  Stablecoin: 'Designed to track USD rather than appreciate. A chart break is a peg/redemption issue, not a normal trend signal; focus on reserves, issuer risk, and yield opportunity cost.',
};

const COINS = {
  BTC: { name: 'Bitcoin', category: 'Layer 1', role: 'Flagship store-of-value / crypto liquidity beta', thesis: 'The benchmark crypto asset and primary liquidity barometer for the space. Price is driven by global liquidity, real rates, ETF/institutional flows, and risk appetite rather than corporate earnings. Use BTC as the reference when judging whether an altcoin is actually adding value.', riskDrivers: ['Global liquidity and real-rate regime', 'Spot ETF / institutional flow swings', 'Regulatory and custody developments', 'Halving/miner supply dynamics', 'Volatility and leverage unwinds'] },
  ETH: { name: 'Ethereum', category: 'Layer 1', role: 'Smart-contract settlement / staking yield', thesis: 'The dominant programmable settlement layer. ETH combines staking yield, fee burn, and Layer-2 settlement demand, but faces competition and fee-pressure trade-offs. Relative strength versus BTC is a useful read on altcoin risk appetite.', riskDrivers: ['Layer-2 activity and blob fee economics', 'Staking/unstaking flows and validator queue', 'Competition from alternative L1s', 'Smart-contract and client diversity risk', 'Regulatory treatment of staking'] },
  SOL: { name: 'Solana', category: 'Layer 1', role: 'High-throughput consumer/DeFi L1', thesis: 'A high-throughput, low-fee Layer 1 competing for retail trading, DeFi, and consumer apps. Strong activity can drive fees, but the chain is sensitive to liquidity cycles, outages, and concentrated ecosystem flows.', riskDrivers: ['Network reliability/outage risk', 'Validator decentralization trade-offs', 'Ecosystem token unlocks and insider supply', 'High beta to BTC and risk appetite', 'Regulatory enforcement'] },
  BNB: { name: 'BNB', category: 'Layer 1', role: 'Exchange ecosystem / BNB Chain utility', thesis: 'Tied to the Binance exchange ecosystem and BNB Chain fees/burns. Exchange-specific regulatory and counterparty risk is a distinct driver beyond general crypto beta.', riskDrivers: ['Exchange regulatory/legal developments', 'BNB Chain activity and burn mechanics', 'Centralized exchange counterparty risk', 'BTC beta'] },
  XRP: { name: 'XRP', category: 'Payment', role: 'Institutional payments / cross-border settlement', thesis: 'Payments-focused asset targeting cross-border settlement. Its risk/reward is heavily shaped by regulatory outcomes and actual banking/rail adoption rather than on-chain DeFi activity.', riskDrivers: ['Securities litigation and regulatory clarity', 'Bank/correspondent adoption', 'Escrow release schedule', 'Speculative beta'] },
  ADA: { name: 'Cardano', category: 'Layer 1', role: 'Research-driven proof-of-stake L1', thesis: 'A peer-reviewed proof-of-stake Layer 1 with a slower, research-led delivery cadence. Assess whether development and ecosystem usage keep pace with valuation and staking supply.', riskDrivers: ['Delivery timeline versus roadmap', 'Treasury and unlock dynamics', 'Developer/adoption growth', 'BTC beta'] },
  DOGE: { name: 'Dogecoin', category: 'Meme', role: 'Original meme / retail sentiment beta', thesis: 'The original meme coin, driven primarily by social attention and retail risk appetite rather than a defined utility roadmap. Treat signals as sentiment/tactical, not fundamental.', riskDrivers: ['Social/attention cycle', 'Whale concentration', 'Uncapped inflation schedule', 'Extreme volatility'] },
  AVAX: { name: 'Avalanche', category: 'Layer 1', role: 'Subnets / app-specific chains L1', thesis: 'A Layer 1 built around fast finality and app-specific subnets. Adoption of subnets and institutional pilots must translate into sustained fee and token demand.', riskDrivers: ['Subnet adoption quality', 'Token emissions and unlocks', 'L1 competition', 'Risk-appetite cycles'] },
  LINK: { name: 'Chainlink', category: 'Oracle / Infrastructure', role: 'Cross-chain oracle and messaging infrastructure', thesis: 'The leading oracle network for DeFi and tokenized-asset infrastructure. The key question is whether data/messaging usage converts into durable fee and staking demand for LINK.', riskDrivers: ['Oracle competition and in-house alternatives', 'Cross-chain/CCTP adoption', 'Token value capture versus usage', 'Smart-contract and oracle failure risk'] },
  DOT: { name: 'Polkadot', category: 'Layer 1', role: 'Interoperable parachain relay chain', thesis: 'A sharded interoperability network secured by a shared relay chain. Evaluate parachain demand, treasury spend, and whether cross-chain security assumptions attract real usage.', riskDrivers: ['Parachain slot/treasury economics', 'Cross-chain bridge security', 'Developer momentum', 'BTC beta'] },
  LTC: { name: 'Litecoin', category: 'Payment', role: 'Older payment-focused PoW network', thesis: 'A long-standing proof-of-work payments asset often treated as a lower-beta Bitcoin proxy. Adoption, fee economics, and halving supply dynamics matter more than ecosystem hype.', riskDrivers: ['Payment adoption and merchant rails', 'Miner/halving economics', 'BTC correlation and beta', 'Regulatory treatment'] },
  BCH: { name: 'Bitcoin Cash', category: 'Payment', role: 'On-chain low-fee payments fork', thesis: 'A Bitcoin fork focused on larger on-chain blocks and low fees. Its thesis rests on actual peer-to-peer payment usage rather than store-of-value narratives.', riskDrivers: ['On-chain payment usage', 'Miner/halving economics', 'BTC correlation', 'Community/protocol governance'] },
  UNI: { name: 'Uniswap', category: 'DeFi', role: 'Leading decentralized exchange protocol', thesis: 'The largest decentralized exchange by volume; a read on on-chain trading activity. Governance/fee-switch debates and protocol competition determine whether volume benefits UNI holders.', riskDrivers: ['DEX volume and fee-switch politics', 'MEV/routing competition', 'Smart-contract and oracle risk', 'Regulatory pressure on DeFi front ends'] },
  TRX: { name: 'TRON', category: 'Layer 1', role: 'Stablecoin settlement / high-throughput L1', thesis: 'A Layer 1 with large stablecoin settlement volume and low fees. Watch whether stablecoin flow and DeFi activity are durable and what regulatory exposure comes with issuance/venue concentration.', riskDrivers: ['Stablecoin issuer/regulatory risk', 'Fee and network activity', 'Concentrated ecosystem exposure', 'BTC beta'] },
  TON: { name: 'Toncoin', category: 'Layer 1', role: 'Messaging-integrated L1 ecosystem', thesis: 'A Layer 1 closely linked to the Telegram ecosystem. Distribution advantages must be weighed against dependency on a single partner and platform/regulatory risk.', riskDrivers: ['Platform/partner dependency', 'Regulatory scrutiny', 'Validator and bridge security', 'Ecosystem retention'] },
  ATOM: { name: 'Cosmos', category: 'Layer 1', role: 'Interchain / IBC ecosystem hub', thesis: 'An interchain ecosystem built around IBC interoperability. Token value capture across sovereign chains is the central debate, alongside security and adoption of interchain services.', riskDrivers: ['Interchain security adoption', 'Token value capture across app chains', 'Bridge/IBC security incidents', 'BTC beta'] },
  NEAR: { name: 'NEAR Protocol', category: 'Layer 1', role: 'Sharded developer-friendly L1', thesis: 'A sharded Layer 1 focused on usability and AI/web3 applications. Assess real application retention and token inflation against ecosystem narratives.', riskDrivers: ['Developer and user retention', 'Inflation/emissions', 'L1 competition', 'Risk-appetite cycles'] },
  SUI: { name: 'Sui', category: 'Layer 1', role: 'Move-based object-centric L1', thesis: 'A Move-based Layer 1 designed for low-latency parallel execution. High headline throughput must translate into sustained users, fees, and manageable token unlocks.', riskDrivers: ['Token unlock schedule', 'Ecosystem adoption versus capacity', 'Validator concentration', 'High beta to altcoin liquidity'] },
  APT: { name: 'Aptos', category: 'Layer 1', role: 'Move-based high-throughput L1', thesis: 'A Move-based Layer 1 built for high-throughput applications. Focus on real usage, fee generation, and unlock overhang relative to peers.', riskDrivers: ['Token unlock overhang', 'Developer/user adoption', 'L1 competition', 'Risk-appetite cycles'] },
  ARB: { name: 'Arbitrum', category: 'Layer 2', role: 'Leading Ethereum optimistic rollup', thesis: 'A major Ethereum Layer 2 whose economics depend on Ethereum blob costs, sequencing revenue, and DeFi activity. Token governance/value capture is distinct from usage.', riskDrivers: ['Sequencer/bridge risk', 'Ethereum DA costs', 'Rollup competition', 'Token unlocks and governance'] },
  OP: { name: 'Optimism', category: 'Layer 2', role: 'OP Stack / superchain rollup', thesis: 'An Ethereum Layer 2 and OP Stack ecosystem driving the "superchain" thesis. Evaluate whether chain expansion creates durable fee/revenue capture for OP.', riskDrivers: ['Superchain adoption versus value capture', 'Sequencer/bridge risk', 'Ethereum DA costs', 'Token unlocks'] },
  MATIC: { name: 'Polygon', category: 'Layer 2', role: 'Ethereum sidechain / zkEVM ecosystem', thesis: 'A scaling ecosystem spanning sidechain and zkEVM products. Migration to POL and competition among rollups make ecosystem cohesion a key variable.', riskDrivers: ['POL migration and emissions', 'Rollup competition', 'Bridge/security incidents', 'Enterprise/adoption durability'] },
  AAVE: { name: 'Aave', category: 'DeFi', role: 'Leading DeFi lending protocol', thesis: 'A major on-chain lending market; its health depends on borrow demand, collateral quality, bad-debt control, and fee capture for token holders.', riskDrivers: ['Bad debt / oracle failure in market stress', 'Borrow demand and rate competition', 'Smart-contract risk', 'Regulatory pressure'] },
  INJ: { name: 'Injective', category: 'DeFi', role: 'On-chain derivatives / orderbook L1', thesis: 'An app-specific Layer 1 focused on on-chain trading and derivatives. Volume, liquidity depth, and fee/burn mechanics drive the thesis.', riskDrivers: ['Trading volume and liquidity depth', 'Derivatives/clearing risk', 'Competition from other venues', 'High beta to risk appetite'] },
  RENDER: { name: 'Render', category: 'AI / Compute', role: 'Decentralized GPU rendering network', thesis: 'A decentralized GPU/compute marketplace linking supply with AI and rendering demand. The key test is whether real paid compute volume scales faster than token emissions.', riskDrivers: ['Real compute demand versus narrative', 'GPU supply/economics', 'Competition from centralized clouds', 'High volatility and beta'] },
  TAO: { name: 'Bittensor', category: 'AI / Compute', role: 'Decentralized AI/network incentive layer', thesis: 'A decentralized network incentivizing machine-learning models and compute. Evaluate genuine model utility and emission/token mechanics versus AI narrative beta.', riskDrivers: ['Emissions and staking dynamics', 'Model quality and real demand', 'Regulatory attention', 'Extreme beta to AI/crypto sentiment'] },
  FET: { name: 'Artificial Superintelligence Alliance', category: 'AI / Compute', role: 'Decentralized AI agent infrastructure', thesis: 'An AI-agent and compute alliance token. The thesis depends on shipped products, integration demand, and token consolidation mechanics rather than AI headlines alone.', riskDrivers: ['Product delivery and adoption', 'Token merger/emission mechanics', 'AI-sector sentiment', 'Regulatory and compute costs'] },
  XLM: { name: 'Stellar', category: 'Payment', role: 'Fast low-cost cross-border payments', thesis: 'A payments network focused on anchors, remittances, and asset issuance. Adoption by payment partners and regulatory clarity are the swing factors.', riskDrivers: ['Anchor/payment partner adoption', 'Regulatory treatment', 'Stablecoin/cBDC competition', 'Speculative beta'] },
  SHIB: { name: 'Shiba Inu', category: 'Meme', role: 'Meme ecosystem token', thesis: 'A meme token with an ecosystem of DeFi/NFT products layered on top. Social attention remains the dominant driver; treat technical levels as tactical.', riskDrivers: ['Attention-cycle reversal', 'Very large token supply and concentration', 'Ecosystem delivery versus hype', 'Extreme volatility'] },
  PEPE: { name: 'Pepe', category: 'Meme', role: 'Pure meme / attention beta', thesis: 'A pure meme asset with no cash flows or stated utility. Risk is dominated by attention decay, liquidity, and concentrated positions.', riskDrivers: ['Attention decay', 'Whale concentration', 'Liquidity gaps', 'Extreme volatility'] },
  USDT: { name: 'Tether', category: 'Stablecoin', role: 'USD-pegged settlement stablecoin', thesis: 'A USD-pegged stablecoin used as the dominant trading quote asset. A chart move is a peg or redemption signal, not a trend trade.', riskDrivers: ['Reserve composition and transparency', 'Regulatory/reserve rules', 'Banking and redemption access', 'De-peg stress in market crashes'], useChartSignal: false },
  USDC: { name: 'USD Coin', category: 'Stablecoin', role: 'Regulated USD-pegged stablecoin', thesis: 'A regulated USD-pegged stablecoin focused on reserves and institutional settlement. Watch peg stability, issuer rules, and banking rails rather than trend.', riskDrivers: ['Reserve/banking partner risk', 'Regulatory changes', 'Redemption mechanics', 'Opportunity cost versus T-bills'], useChartSignal: false },
};

export function normalizeCryptoSymbol(input) {
  let s = String(input || '').trim().toUpperCase();
  if (!s) return null;
  s = s.replace(/[^A-Z0-9\-]/g, '');
  // Strip quote-currency suffix such as -USD or USD, keeping the base asset.
  s = s.replace(/-USD$/, '').replace(/USD$/, '');
  if (!s || !/^[A-Z0-9]{2,12}$/.test(s)) return null;
  s = ALIASES[s] || s;
  return `${s}-USD`;
}

export function parseCryptoSymbols(input) {
  const parts = Array.isArray(input)
    ? input
    : String(input || '').split(/[\s,;]+/);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const sym = normalizeCryptoSymbol(part);
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
    }
    if (out.length >= 20) break;
  }
  return out;
}

export function cryptoBaseSymbol(symbol) {
  return String(symbol || '').toUpperCase().replace(/-USD$/, '');
}

export function buildCryptoProfile(symbol, meta = null) {
  const canonical = normalizeCryptoSymbol(symbol) || String(symbol || '').toUpperCase();
  const base = cryptoBaseSymbol(canonical);
  const known = COINS[base];
  const name = known?.name || meta?.fullName || meta?.shortName || `${base} (crypto)`;
  const category = known?.category || 'Crypto';
  return {
    symbol: canonical,
    baseSymbol: base,
    name,
    kind: 'crypto',
    assetClass: 'crypto',
    category,
    role: known?.role || 'Speculative / liquidity-sensitive crypto asset',
    thesis: known?.thesis || CATEGORY_THESIS[category] || CATEGORY_THESIS['Layer 1'],
    riskDrivers: known?.riskDrivers || CATEGORY_RISK[category] || ['Liquidity cycles', 'Regulatory news', 'Volatility', 'Custody/market structure'],
    rateSensitivity: 'liquidity/risk-appetite sensitive',
    creditRisk: 'n/a — no issuer balance sheet or equity claim',
    liquidity: 'exchange-dependent — check volume and spreads',
    useChartSignal: category !== 'Stablecoin',
    scoreOverride: category === 'Stablecoin' ? 60 : undefined,
    scoreLabel: category === 'Stablecoin' ? 'stablecoin — peg/issuer driven, not a trend trade' : undefined,
    source: known ? 'known_crypto_profile' : 'inferred_crypto_profile',
  };
}

export function cryptoChartSymbol(symbol) {
  const base = cryptoBaseSymbol(symbol);
  return `BINANCE:${base}USDT`;
}

export function cryptoNewsQuery(symbol) {
  const base = cryptoBaseSymbol(symbol);
  return COINS[base]?.name || `${base} crypto`;
}

export function isStablecoin(symbol) {
  const p = buildCryptoProfile(symbol);
  return p.category === 'Stablecoin';
}
