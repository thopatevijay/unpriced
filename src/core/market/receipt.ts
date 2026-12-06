// Receipt builder (architecture §2, ADR 0006). A receipt proves where a number came from: the request
// path and parameters, when it was fetched and the SHA-256 of the response body. It never holds the
// API key or the body itself. Pure: the adapter hashes the body and passes the hash in.
import { MARKET_NETWORK, type PublicLink, type Receipt } from "./types";

export type ReceiptDraft = Omit<Receipt, "id">;

export type ParamValue = string | number | boolean;

export interface ReceiptInput {
  /** Request path without host or query, e.g. `/onchain/networks/solana/pools/<pool>/ohlcv/minute`. */
  endpoint: string;
  /** Query and path parameters as sent. Key-like names are dropped defensively. */
  params: Readonly<Record<string, ParamValue | null | undefined>>;
  fetchedAt: Date;
  responseSha256: string;
  pool?: string | null;
  dex?: string | null;
  block?: number | null;
  candleTs?: Date | null;
  liquidityUsd?: string | null;
  /** Token mint, for a GeckoTerminal token link. */
  token?: string | null;
  /** CoinGecko coin id, for a coingecko.com link. */
  coinId?: string | null;
}

// CoinGecko's pro/demo key params, `api_key`, `apikey`, `key`… never belong in a receipt.
const KEY_PARAM = /^(x[-_]cg[-_](pro|demo)[-_]api[-_]key|api[-_]?key|key|token[-_]?secret|authorization)$/i;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const COIN_ID = /^[a-z0-9-]{1,100}$/;

/** Drops key-like and empty parameters and sorts the rest, so equal requests give equal receipts. */
export function receiptParams(params: ReceiptInput["params"]): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const name of Object.keys(params).sort()) {
    const value = params[name];
    if (value === undefined || value === null || KEY_PARAM.test(name)) continue;
    out[name] = value;
  }
  return out;
}

/** Public pages a user can open to check the number: GeckoTerminal pool/token, CoinGecko coin. */
export function publicLinks(input: Pick<ReceiptInput, "pool" | "token" | "coinId">): PublicLink[] {
  const links: PublicLink[] = [];
  if (input.pool && BASE58.test(input.pool)) {
    links.push({ label: "GeckoTerminal pool", url: `https://www.geckoterminal.com/${MARKET_NETWORK}/pools/${input.pool}` });
  }
  if (input.token && BASE58.test(input.token)) {
    links.push({ label: "GeckoTerminal token", url: `https://www.geckoterminal.com/${MARKET_NETWORK}/tokens/${input.token}` });
  }
  if (input.coinId && COIN_ID.test(input.coinId)) {
    links.push({ label: "CoinGecko", url: `https://www.coingecko.com/en/coins/${input.coinId}` });
  }
  return links;
}

export function buildReceipt(input: ReceiptInput): ReceiptDraft {
  if (!SHA256_HEX.test(input.responseSha256)) throw new RangeError("buildReceipt: responseSha256 must be lowercase hex sha256");
  if (!input.endpoint.startsWith("/") || input.endpoint.includes("?")) {
    throw new RangeError("buildReceipt: endpoint must be a path without host or query");
  }
  return {
    endpoint: input.endpoint,
    params: receiptParams(input.params),
    fetchedAt: input.fetchedAt,
    responseSha256: input.responseSha256,
    pool: input.pool ?? null,
    dex: input.dex ?? null,
    block: input.block ?? null,
    candleTs: input.candleTs ?? null,
    liquidityUsd: input.liquidityUsd ?? null,
    publicLinks: publicLinks(input),
  };
}

/**
 * A JSON number as an exact decimal string without exponent (`1.2e-7` → `"0.00000012"`). The digits
 * are the shortest round-trip form of the double CoinGecko sent; no rounding is added.
 */
export function numberToDecimal(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError(`not a finite number: ${value}`);
  const text = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!match) return text;
  const [, sign, int, frac = "", expText] = match;
  const exp = Number(expText);
  const digits = `${int}${frac}`;
  const point = (int ?? "").length + exp;
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}
