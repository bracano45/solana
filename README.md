# Solana: Create Token + Raydium Pool + Buy in One Jito Bundle

Creates an SPL token, a Raydium CPMM liquidity pool (token/SOL), and buys the token — **all in one Jito bundle** (same block, ordered execution).

## Flow

1. **Tx1** – Create SPL mint, associated token account, and mint initial supply to wallet.
2. **Tx2** – Raydium CPMM create pool (new token / WSOL) with initial liquidity (`useSOLBalance: true`).
3. **Tx3** – Wrap SOL and swap SOL → new token (buy).
4. **Tx4** – Jito tip (last tx in bundle; required for bundle inclusion).

## Requirements

- Node 18+
- Wallet with enough SOL: fees, pool creation fee, initial liquidity (SOL + token), buy amount, and Jito tip (~0.01 SOL+).
- **Jito Block Engine** access: mainnet URL is `https://mainnet.block-engine.jito.wtf` (gRPC). Some networks require allowlisting.

## Setup

```bash
cp .env.example .env
# Edit .env: set RPC_URL, JITO_BLOCK_ENGINE_URL, PRIVATE_KEY_BASE58
npm install
```

## Run

```bash
npm start
```

## Config (env)

| Variable | Description |
|----------|-------------|
| `RPC_URL` | Solana RPC endpoint |
| `JITO_BLOCK_ENGINE_URL` | Jito Block Engine gRPC URL |
| `PRIVATE_KEY_BASE58` | Wallet private key (base58) |
| `TOKEN_DECIMALS` | New token decimals (default 9) |
| `INITIAL_SUPPLY` | Initial mint supply in raw units (default 1e9) |
| `POOL_SOL_LAMPORTS` | SOL (lamports) added to pool (default 0.1 SOL) |
| `POOL_TOKEN_AMOUNT` | Token amount added to pool (default 0.5e9) |
| `BUY_SOL_LAMPORTS` | SOL spent in buy swap (default 0.01 SOL) |
| `JITO_TIP_LAMPORTS` | Tip to Jito (min 1000; default 10000) |
| `SLIPPAGE` | Swap slippage, e.g. 0.01 = 1% |

## Notes

- The mint keypair is generated fresh each run; the new token address is logged.
- Pool is Raydium **CPMM** (constant product), no OpenBook market.
- Quote side is **SOL** (wrapped as WSOL in-pool and for the buy).
- Jito bundle order: create token → create pool → buy → tip. Tip must be in the last transaction.
