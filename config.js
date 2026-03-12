/**
 * Config for create token + Raydium CPMM pool + buy, in one Jito bundle.
 * Override via env (see .env.example).
 */
export const config = {
  /** Solana RPC URL */
  rpcUrl: process.env.RPC_URL || 'https://api.mainnet-beta.solana.com',
  /** Jito Block Engine URL (gRPC) */
  jitoBlockEngineUrl: process.env.JITO_BLOCK_ENGINE_URL || 'https://mainnet.block-engine.jito.wtf',
  /** Wallet private key (base58 string, or JSON array like [1,2,3,...]) */
  privateKeyBase58: process.env.PRIVATE_KEY_BASE58?.trim?.() ?? process.env.PRIVATE_KEY_BASE58,
  /** Token decimals (e.g. 9) */
  tokenDecimals: Number(process.env.TOKEN_DECIMALS || '9'),
  /** Initial mint supply in token units (e.g. 1e9 = 1 token with 9 decimals) */
  initialSupply: Number(process.env.INITIAL_SUPPLY || '1e9'),
  /** SOL (lamports) to add as quote in the pool */
  poolSolLamports: Number(process.env.POOL_SOL_LAMPORTS || '0.1e9'),
  /** Token amount (raw) to add to the pool; remainder stays in wallet */
  poolTokenAmount: Number(process.env.POOL_TOKEN_AMOUNT || '0.5e9'),
  /** SOL (lamports) to spend in the "buy" swap */
  buySolLamports: Number(process.env.BUY_SOL_LAMPORTS || '0.01e9'),
  /** Jito tip in lamports (min 1000) */
  jitoTipLamports: Number(process.env.JITO_TIP_LAMPORTS || '10000'),
  /** Slippage for swap (e.g. 0.01 = 1%) */
  slippage: Number(process.env.SLIPPAGE || '0.01'),
  /** Max transactions in bundle (Jito max 5) */
  bundleTransactionLimit: 5,
};
