// The ground-truth set (M2-08) on disk: the wallets, the Helius pages holding each wallet's recorded
// event set, and the swaps chosen from them (tests/fixtures/ground-truth/manifest.json). Raw JSON only:
// this file parses nothing with product code, so truth.ts and accuracy.ts can both use it.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const GT_ROOT = "tests/fixtures/ground-truth";

export interface GtWallet {
  address: string;
  label: string;
  why: string;
  /** Helius gTFA `full` pages (repo-relative) that together hold the wallet's recorded event set, newest first. */
  helius: string[];
  /** CoinGecko wallet-trade pages (repo-relative) covering every ≤ 30-day window that holds a recorded event. */
  coingecko: string[];
}

export interface GtSwap {
  wallet: string;
  signature: string;
  blockTime: number;
  /** Why it is in the set: the shapes it covers (see `SWAP_SHAPES` in validate-manifest.ts). */
  why: string[];
  recordedAt: string;
  /** The Helius page holding the transaction. */
  helius: string;
  /** The CoinGecko wallet-trade page holding its row(s); null when CoinGecko lists none. */
  coingecko: string | null;
}

export interface GtManifest {
  description: string;
  referencePool: string;
  /** SOL/USDC reference candles (repo-relative OHLCV recordings). */
  referenceCandles: string[];
  /** Token pools (include_inactive_source) for the non-reference mints the set holds: liquidity and pool lists. */
  tokenPools: string[];
  /** OHLCV of the token pools M2-05's pool choice can pick, around the events that need them. */
  poolCandles?: string[];
  /** Pool trades/range windows (±60 s) around the legs M2-05's `same_block` tier can price. */
  poolTrades?: string[];
  /** CoinGecko hourly coin charts of USDC/USDT (`/coins/{id}/market_chart/range`) for M2-07's `stable_reference` (ADR 0014). */
  coinCharts?: string[];
  wallets: GtWallet[];
  swaps: GtSwap[];
}

export const loadManifest = (): GtManifest =>
  JSON.parse(readFileSync(join(GT_ROOT, "manifest.json"), "utf8")) as GtManifest;

export interface RawPage {
  request: { params: [string, unknown] };
  response: { result: { data: RawTx[] } };
}

/** A gTFA `full` transaction as recorded (jsonParsed). Only the fields the eval reads are typed. */
export interface RawTx {
  slot: number;
  blockTime: number | null;
  transaction: { signatures: string[]; message: { accountKeys: (string | { pubkey: string; signer?: boolean })[]; instructions: RawIx[] } };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: RawTokenBalance[];
    postTokenBalances?: RawTokenBalance[];
    innerInstructions?: { index: number; instructions: RawIx[] }[];
  } | null;
}

export interface RawIx {
  programId?: string;
  program?: string;
  parsed?: { type?: string; info?: Record<string, unknown> } | string;
}

export interface RawTokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  programId?: string;
  uiTokenAmount: { amount: string; decimals: number };
}

const pageCache = new Map<string, RawPage>();
export function readPage(path: string): RawPage {
  let page = pageCache.get(path);
  if (!page) {
    page = JSON.parse(readFileSync(path, "utf8")) as RawPage;
    pageCache.set(path, page);
  }
  return page;
}

/** Every recorded transaction of a wallet, deduplicated by signature, newest first as recorded. */
export function walletTransactions(w: GtWallet): RawTx[] {
  const seen = new Set<string>();
  const out: RawTx[] = [];
  for (const path of w.helius) {
    for (const tx of readPage(path).response.result.data) {
      const sig = tx.transaction.signatures[0] ?? "";
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(tx);
    }
  }
  return out;
}

/** A CoinGecko wallet-trade row as recorded. */
export interface RawCgTrade {
  id: string;
  attributes: {
    pool_address: string;
    pool_dex: string;
    block_number: number;
    block_timestamp: string;
    tx_hash: string;
    tx_from_address: string;
    kind: string;
    from_token_address: string;
    to_token_address: string;
    from_token_amount: string;
    to_token_amount: string;
    price_from_in_usd: string | null;
    price_to_in_usd: string | null;
    is_anomalous?: boolean;
  };
}

export const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

/** Every CoinGecko wallet-trade row recorded for a wallet. */
export function walletCgRows(w: GtWallet): { path: string; row: RawCgTrade }[] {
  return w.coingecko.flatMap((path) => ((readJson(path) as { data?: RawCgTrade[] }).data ?? []).map((row) => ({ path, row })));
}
