// Market domain types (architecture §2, ADR 0006). A receipt proves where a number came from.
// It holds the request path and parameters, never the API key, and a hash, never the raw body.

export interface PublicLink {
  label: string;
  url: string;
}

export interface Receipt {
  id: number;
  /** Request path, e.g. `/onchain/networks/solana/pools/{pool}/ohlcv/minute`. No host, no key. */
  endpoint: string;
  /** Request parameters (query and path values). Never contains a key. */
  params: Record<string, unknown>;
  fetchedAt: Date;
  /** Lowercase hex sha256 of the response body. */
  responseSha256: string;
  pool: string | null;
  dex: string | null;
  block: number | null;
  candleTs: Date | null;
  /** Decimal string. */
  liquidityUsd: string | null;
  publicLinks: PublicLink[];
}

/** USD → fiat at an hour. Fiat is applied when results are read; prices are stored in USD. */
export interface FxHourly {
  /** Lowercase CoinGecko `vs_currency`, e.g. `inr`. */
  fiat: string;
  hour: Date;
  /** Decimal string. */
  usdToFiat: string;
  sourcePath: string;
  sourceParams: Record<string, unknown>;
}

/** A normalised pool candle; o/h/l/c/v are decimal strings. */
export interface Candle {
  pool: string;
  /** CoinGecko timeframe plus aggregate, e.g. `minute:1`, `hour:1`, `day:1`. */
  timeframe: string;
  ts: Date;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}
