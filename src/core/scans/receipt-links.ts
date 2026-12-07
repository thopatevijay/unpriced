// Public links of a receipt (M2-07, receipt-drawer.md "PublicLinks"): the pages anyone can open to check a
// price. Built only from validated identifiers (base58 addresses and signatures, CoinGecko coin ids) on a
// fixed host per kind, so a link can never point anywhere else. Pure (ADR 0001).
import type { PublicLink } from "../market/types";
import type { PriceReceipt } from "../pricing/types";
import { SOL_MINT, USDC_MINT, USDT_MINT } from "../pricing/reference-assets";

export const RECEIPT_LINK_KINDS = ["geckoterminal_pool", "coingecko_coin", "explorer_tx"] as const;
export type ReceiptLinkKind = (typeof RECEIPT_LINK_KINDS)[number];

export interface ReceiptLink {
  kind: ReceiptLinkKind;
  url: string;
}

/** The one host each kind may point to. */
export const LINK_HOSTS: Readonly<Record<ReceiptLinkKind, string>> = {
  geckoterminal_pool: "www.geckoterminal.com",
  coingecko_coin: "www.coingecko.com",
  explorer_tx: "solscan.io",
};

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const COIN_ID = /^[a-z0-9-]{1,100}$/;

const PATHS: Readonly<Record<ReceiptLinkKind, RegExp>> = {
  geckoterminal_pool: /^\/solana\/pools\/[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  coingecko_coin: /^\/en\/coins\/[a-z0-9-]{1,100}$/,
  explorer_tx: /^\/tx\/[1-9A-HJ-NP-Za-km-z]{64,90}$/,
};

/**
 * CoinGecko coin ids known by mint, as CoinGecko itself reported them in the recorded OHLCV metadata
 * (`coingecko_coin_id`, tests/fixtures/coingecko). Other tokens get a coin link only when a receipt carries one.
 */
export const KNOWN_COIN_IDS: Readonly<Record<string, string>> = {
  [SOL_MINT]: "wrapped-solana",
  [USDC_MINT]: "usd-coin",
  // Verified 2026-12-07 with `/coins/solana/contract/{mint}` (ADR 0014).
  [USDT_MINT]: "tether",
};

export function geckoTerminalPoolUrl(pool: string): string | null {
  return ADDRESS.test(pool) ? `https://${LINK_HOSTS.geckoterminal_pool}/solana/pools/${pool}` : null;
}

export function coinGeckoCoinUrl(coinId: string): string | null {
  return COIN_ID.test(coinId) ? `https://${LINK_HOSTS.coingecko_coin}/en/coins/${coinId}` : null;
}

export function explorerTxUrl(signature: string): string | null {
  return SIGNATURE.test(signature) ? `https://${LINK_HOSTS.explorer_tx}/tx/${signature}` : null;
}

/** True when `link` is https, on its kind's host, with the expected path and no query, fragment or credentials. */
export function isWellFormedLink(link: ReceiptLink): boolean {
  let url: URL;
  try {
    url = new URL(link.url);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.host === LINK_HOSTS[link.kind] &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    PATHS[link.kind].test(url.pathname)
  );
}

export interface ReceiptLinkInput {
  /** The event's transaction. */
  signature: string;
  /** The priced leg's token. */
  mint: string;
  /** Pools the receipt names, most relevant first (matched trade, candle, same-block, chosen pool). */
  pools: readonly (string | null | undefined)[];
  /** Links stored on the receipts behind the price (`receipts.public_links`). */
  stored: readonly PublicLink[];
}

const COIN_PAGE = /^https:\/\/www\.coingecko\.com\/en\/coins\/([a-z0-9-]{1,100})$/;

/** The coin id of `mint`: known by mint, else one a stored receipt link names. */
function coinIdOf(mint: string, stored: readonly PublicLink[]): string | null {
  const known = KNOWN_COIN_IDS[mint];
  if (known) return known;
  for (const link of stored) {
    const m = COIN_PAGE.exec(link.url);
    if (m?.[1]) return m[1];
  }
  return null;
}

/** At most one link per kind: the pool on GeckoTerminal, the coin on CoinGecko, the transaction on Solscan. */
export function receiptLinks(input: ReceiptLinkInput): ReceiptLink[] {
  const pool = input.pools.find((p): p is string => typeof p === "string" && ADDRESS.test(p));
  const coinId = coinIdOf(input.mint, input.stored);
  const candidates: { kind: ReceiptLinkKind; url: string | null }[] = [
    { kind: "geckoterminal_pool", url: pool ? geckoTerminalPoolUrl(pool) : null },
    { kind: "coingecko_coin", url: coinId ? coinGeckoCoinUrl(coinId) : null },
    { kind: "explorer_tx", url: explorerTxUrl(input.signature) },
  ];
  return candidates
    .filter((c): c is ReceiptLink => c.url !== null)
    .filter(isWellFormedLink);
}

/** The pools a price receipt names, most relevant first: matched trade, candle, same-block, chosen pool. */
export function receiptPools(d: PriceReceipt | null | undefined): (string | null | undefined)[] {
  return [d?.trade?.pool, d?.candle?.pool, d?.sameBlock?.pool, d?.poolChoice?.chosen];
}
