// Loads the M2-04 CoinGecko recordings (tests/fixtures/coingecko/pricing) into the domain types the
// pricing engine takes, through the market adapter's own zod schemas and mappers. Each fixture file gets
// a stable stand-in receipt id (its position in the manifest + 1000), the way M2-06 will hand the engine
// the ids of the receipts it stored. Also loads any recorded Helius transaction by signature.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import type { PoolTrade, SourcedCandle, WalletTrade } from "@/core/market/types";
import type { LiquidityEvidence } from "@/core/pricing/types";

const DIR = "tests/fixtures/coingecko/pricing";

interface ManifestEntry {
  file: string;
  path: string;
}

const manifest = (): ManifestEntry[] => JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")) as ManifestEntry[];
const read = (file: string): unknown => JSON.parse(readFileSync(join(DIR, file), "utf8"));

/** The stand-in receipt id of a fixture file. */
export function receiptIdOf(file: string): number {
  const index = manifest().findIndex((e) => e.file === file);
  if (index < 0) throw new Error(`no pricing fixture ${file}`);
  return 1000 + index;
}

/** Wallet trades recorded around a case swap (`wallet-trades-<name>.json`). */
export function walletTrades(name: string): WalletTrade[] {
  const file = `wallet-trades-${name}.json`;
  return s.walletTradesResponse.parse(read(file)).data.map((row) => m.toWalletTrade(row, receiptIdOf(file)));
}

/** Pool trades recorded for a case (`pool-trades-<name>.json`), with the pool from the request path. */
export function poolTrades(name: string): PoolTrade[] {
  const file = `pool-trades-${name}.json`;
  const pool = /\/pools\/([^/]+)\/trades\//.exec(manifest().find((e) => e.file === file)?.path ?? "")?.[1];
  if (!pool) throw new Error(`no pool in the manifest path of ${file}`);
  return s.poolTradesRangeResponse.parse(read(file)).data.map((row) => m.toPoolTrade(row, pool, receiptIdOf(file)));
}

/** Pool candles (`ohlcv-<name>-<second|minute>.json`), with the pool from the recorded request path. */
export function candles(name: string, timeframe: "second" | "minute"): SourcedCandle[] {
  const file = `ohlcv-${name}-${timeframe}.json`;
  const entry = manifest().find((e) => e.file === file);
  const pool = /\/pools\/([^/]+)\/ohlcv\//.exec(entry?.path ?? "")?.[1];
  if (!pool) throw new Error(`no pool in the manifest path of ${file}`);
  return m.toCandles(s.ohlcvResponse.parse(read(file)), pool, `${timeframe}:1`, receiptIdOf(file));
}

/** The top pool (highest reserve) of a mint, as recorded in `token-pools-<label>.json`. */
export function topPoolLiquidity(label: string): LiquidityEvidence {
  const file = `token-pools-${label}.json`;
  const pools = m.toTokenPools(s.tokenPoolsResponse.parse(read(file)), receiptIdOf(file));
  const top = pools[0];
  if (!top?.reserveUsd) throw new Error(`no reserve in ${file}`);
  return { pool: top.address, reserveUsd: top.reserveUsd, receiptId: top.receiptId };
}

export function pricingFixtureFiles(): string[] {
  return readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "manifest.json").sort();
}

/** Every gTFA `full` item recorded under tests/fixtures/helius/<dir>/full-*.json, with the wallet it was read for. */
export function recordedTransactions(): { owner: string; tx: GtfaFullItem }[] {
  const root = "tests/fixtures/helius";
  const out: { owner: string; tx: GtfaFullItem }[] = [];
  for (const dir of readdirSync(root).sort()) {
    let files: string[];
    try {
      files = readdirSync(join(root, dir)).filter((f) => /^(pre2022-)?full-p\d+\.json$/.test(f)).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const body = JSON.parse(readFileSync(join(root, dir, f), "utf8")) as {
        request: { params: [string, unknown] };
        response: { result: { data: unknown[] } };
      };
      for (const item of body.response.result.data) out.push({ owner: body.request.params[0], tx: gtfaFullItemSchema.parse(item) });
    }
  }
  return out;
}

/** One recorded transaction by signature, with its wallet. */
export function recordedTransaction(signature: string): { owner: string; tx: GtfaFullItem } {
  const hit = recordedTransactions().find((r) => r.tx.transaction.signatures[0] === signature);
  if (!hit) throw new Error(`no recorded transaction ${signature}`);
  return hit;
}
