/**
 * Create SPL token + Raydium CPMM pool (token/SOL) + buy token in one Jito bundle.
 * Tx1: Create mint, ATA, mint supply.
 * Tx2: Raydium CPMM createPool (new token / WSOL) with initial liquidity.
 * Tx3: Swap SOL -> new token (buy) using pool from Tx2.
 * Tx4: Jito tip (last tx in bundle).
 */
import 'dotenv/config';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  createInitializeMint2Instruction,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  createSyncNativeInstruction,
} from '@solana/spl-token';
import {
  Raydium,
  TxVersion,
  CREATE_CPMM_POOL_PROGRAM,
  CREATE_CPMM_POOL_FEE_ACC,
  CurveCalculator,
  makeSwapCpmmBaseInInstruction,
} from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';
import bs58 from 'bs58';
import { bundle, searcher } from '@solsdk/jito-ts';
import { config } from './config.js';

const TOKEN_DECIMALS = config.tokenDecimals;
const INITIAL_SUPPLY_RAW = Math.floor(config.initialSupply);
const POOL_SOL_LAMPORTS = Math.floor(config.poolSolLamports);
const POOL_TOKEN_AMOUNT = Math.floor(config.poolTokenAmount);
const BUY_SOL_LAMPORTS = Math.floor(config.buySolLamports);
const JITO_TIP_LAMPORTS = Math.max(1000, Math.floor(config.jitoTipLamports));
const SLIPPAGE = config.slippage;

function getKeypair() {
  const raw = config.privateKeyBase58;
  if (!raw) throw new Error('PRIVATE_KEY_BASE58 is required in .env');
  const secret = typeof raw === 'string' ? raw.trim().replace(/^["']|["']$/g, '') : raw;

  // Try JSON array format (e.g. from solana-keygen / id.json)
  if (typeof secret === 'string' && secret.startsWith('[')) {
    try {
      const arr = JSON.parse(secret);
      if (Array.isArray(arr)) return Keypair.fromSecretKey(Uint8Array.from(arr));
    } catch (_) {}
  }

  // Base58 format
  try {
    return Keypair.fromSecretKey(bs58.decode(secret));
  } catch (e) {
    if (e?.message?.includes('base58') || e?.message?.includes('Non-base58')) {
      throw new Error(
        'PRIVATE_KEY_BASE58 must be base58 (no 0,O,I,l) or a JSON array [1,2,...]. ' +
          'Remove spaces/newlines/quotes, or paste the key from id.json as a JSON array.'
      );
    }
    throw e;
  }
}

async function buildTx1CreateToken(connection, owner, mintKeypair, blockhash) {
  const mint = mintKeypair.publicKey;
  const ownerAta = getAssociatedTokenAddressSync(mint, owner.publicKey);
  const instructions = [
    createInitializeMint2Instruction(
      mint,
      TOKEN_DECIMALS,
      owner.publicKey,
      null,
      TOKEN_PROGRAM_ID
    ),
    createAssociatedTokenAccountInstruction(
      owner.publicKey,
      ownerAta,
      owner.publicKey,
      mint
    ),
    createMintToInstruction(mint, ownerAta, owner.publicKey, INITIAL_SUPPLY_RAW, [], TOKEN_PROGRAM_ID),
  ];
  const message = new TransactionMessage({
    payerKey: owner.publicKey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  tx.sign([owner, mintKeypair]);
  return tx;
}

async function buildTx2CreatePool(connection, owner, mintKeypair, blockhash) {
  const raydium = await Raydium.load({
    connection,
    owner,
    cluster: 'mainnet',
    disableLoadToken: false,
    blockhashCommitment: 'confirmed',
  });
  const mintA = {
    address: mintKeypair.publicKey.toBase58(),
    decimals: TOKEN_DECIMALS,
    programId: TOKEN_PROGRAM_ID.toBase58(),
  };
  const mintB = {
    address: NATIVE_MINT.toBase58(),
    decimals: 9,
    programId: TOKEN_PROGRAM_ID.toBase58(),
  };
  const feeConfigs = await raydium.api.getCpmmConfigs();
  const feeConfig = feeConfigs[0];
  if (!feeConfig) throw new Error('No CPMM fee config');

  const { transaction, extInfo } = await raydium.cpmm.createPool({
    programId: CREATE_CPMM_POOL_PROGRAM,
    poolFeeAccount: CREATE_CPMM_POOL_FEE_ACC,
    mintA,
    mintB,
    mintAAmount: new BN(POOL_TOKEN_AMOUNT),
    mintBAmount: new BN(POOL_SOL_LAMPORTS),
    startTime: new BN(0),
    feeConfig,
    associatedOnly: false,
    ownerInfo: { useSOLBalance: true },
    txVersion: TxVersion.V0,
  });
  transaction.sign([owner]);
  return { transaction, extInfo, feeConfig };
}

function buildTx3Swap(
  owner,
  extInfo,
  feeConfig,
  mintKeypair,
  blockhash
) {
  const poolId = extInfo.address.poolId;
  const authority = extInfo.address.authority;
  const configId = extInfo.address.configId;
  const observationId = extInfo.address.observationId;
  const vaultA = extInfo.address.vaultA;
  const vaultB = extInfo.address.vaultB;
  const mintA = mintKeypair.publicKey;
  const mintB = NATIVE_MINT;

  const userTokenAta = getAssociatedTokenAddressSync(mintA, owner.publicKey);
  const userWsolAta = getAssociatedTokenAddressSync(NATIVE_MINT, owner.publicKey);

  const inputAmount = new BN(BUY_SOL_LAMPORTS);
  const baseReserve = new BN(POOL_TOKEN_AMOUNT);
  const quoteReserve = new BN(POOL_SOL_LAMPORTS);
  const tradeFeeRate = new BN((feeConfig.tradeFeeRate ?? 0) * 1e4);
  const creatorFeeRate = new BN((feeConfig.creatorFeeRate ?? 0) * 1e4);
  const protocolFeeRate = new BN(0);
  const fundFeeRate = new BN((feeConfig.fundFeeRate ?? 0) * 1e4);

  const swapResult = CurveCalculator.swapBaseInput(
    inputAmount,
    quoteReserve,
    baseReserve,
    tradeFeeRate,
    creatorFeeRate,
    protocolFeeRate,
    fundFeeRate,
    false
  );
  const amountOutMin = swapResult.outputAmount.muln(1 - SLIPPAGE).divn(1);

  const swapIx = makeSwapCpmmBaseInInstruction(
    extInfo.address.programId,
    owner.publicKey,
    authority,
    configId,
    poolId,
    userWsolAta,
    userTokenAta,
    vaultB,
    vaultA,
    TOKEN_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    mintB,
    mintA,
    observationId,
    inputAmount,
    amountOutMin
  );

  const wrapIxs = [
    SystemProgram.transfer({
      fromPubkey: owner.publicKey,
      toPubkey: userWsolAta,
      lamports: BUY_SOL_LAMPORTS,
    }),
    createSyncNativeInstruction(userWsolAta, TOKEN_PROGRAM_ID),
  ];

  const message = new TransactionMessage({
    payerKey: owner.publicKey,
    recentBlockhash: blockhash,
    instructions: [
      createAssociatedTokenAccountIdempotentInstruction(
        owner.publicKey,
        userWsolAta,
        owner.publicKey,
        NATIVE_MINT
      ),
      ...wrapIxs,
      swapIx,
    ],
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  tx.sign([owner]);
  return tx;
}

function log(msg) {
  const line = typeof msg === 'string' ? msg : String(msg);
  console.log(line);
  process.stdout.write('', () => {}); // encourage flush on Windows cmd
}

async function main() {
  process.stderr.write('Starting solana-jito-bundle (cwd: ' + process.cwd() + ')...\n');
  log('Wallet: loading from .env');
  if (!config.privateKeyBase58) {
    throw new Error('PRIVATE_KEY_BASE58 is missing. Copy .env.example to .env and set it. Run from: solana-jito-bundle');
  }
  const owner = getKeypair();
  const connection = new Connection(config.rpcUrl, 'confirmed');

  log('Wallet: ' + owner.publicKey.toBase58());
  log('Mint keypair: generating new...');
  const mintKeypair = Keypair.generate();
  log('Mint (new token): ' + mintKeypair.publicKey.toBase58());

  const { blockhash } = await connection.getLatestBlockhash('confirmed');

  log('\n1. Building Tx1: create SPL token + mint...');
  const tx1 = await buildTx1CreateToken(connection, owner, mintKeypair, blockhash);
  log('   Tx1 built');

  log('2. Building Tx2: Raydium CPMM createPool...');
  const { transaction: tx2, extInfo, feeConfig } = await buildTx2CreatePool(
    connection,
    owner,
    mintKeypair,
    blockhash
  );
  log('   Pool will be: ' + extInfo.address.poolId.toBase58());

  log('3. Building Tx3: swap SOL -> token (buy)...');
  const tx3 = buildTx3Swap(owner, extInfo, feeConfig, mintKeypair, blockhash);
  log('   Tx3 built');

  const searcherClient = searcher.searcherClient(config.jitoBlockEngineUrl, owner);
  const tipAccountsResult = await searcherClient.getTipAccounts();
  if (!tipAccountsResult.ok) {
    throw new Error('Failed to get Jito tip accounts: ' + JSON.stringify(tipAccountsResult));
  }
  const tipAccount = new PublicKey(tipAccountsResult.value[0]);
  log('   Jito tip account: ' + tipAccount.toBase58());

  const b = new bundle.Bundle([tx1, tx2, tx3], config.bundleTransactionLimit);
  const addTipResult = b.addTipTx(owner, JITO_TIP_LAMPORTS, tipAccount, blockhash);
  if (addTipResult instanceof Error) {
    throw new Error('Failed to add tip tx: ' + addTipResult.message);
  }

  log('\n4. Sending Jito bundle (4 txs: create token, create pool, buy, tip)...');
  searcherClient.onBundleResult(
    (result) => log('Bundle result: ' + JSON.stringify(result)),
    (e) => process.stderr.write('Bundle error: ' + (e?.message || e) + '\n')
  );
  const sendResult = await searcherClient.sendBundle(addTipResult);
  if (!sendResult.ok) {
    throw new Error('Failed to send bundle: ' + (sendResult.error?.details ?? sendResult.error));
  }
  log('Bundle ID: ' + sendResult.value);
  log('Explorer: https://explorer.jito.wtf/bundle/' + sendResult.value);

  // Let Jito gRPC client close cleanly before exit (avoids libuv assertion on Windows)
  setTimeout(() => process.exit(0), 3000);
}

main().catch((e) => {
  process.stderr.write('Error: ' + (e?.message || e) + '\n');
  console.error(e);
  setTimeout(() => process.exit(1), 3000);
});
