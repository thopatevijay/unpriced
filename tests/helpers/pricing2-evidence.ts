// Loads the M2-05 CoinGecko recordings (tests/fixtures/coingecko/pricing2, plus the M0-04 dead-token and
// pool-OHLCV recordings) into the domain types the pricing engine takes, through the market adapter's own
// zod schemas and mappers. Each file gets a stable stand-in receipt id: a per-folder base plus its position
// in that folder's manifest, the way M2-06 will hand the engine the ids of the receipts it stored.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@/adapters/coingecko/mappers";
import * as s from "@/adapters/coingecko/schemas";
import { normalise } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import type { PoolInfo, PoolTrade, SourcedCandle, TokenPrice } from "@/core/market/types";
import type { PoolEvidence } from "@/core/pricing/types";
import { recordedTransactions } from "./pricing-evidence";

const ROOT = "tests/fixtures/coingecko";
const BASE: Readonly<Record<string, number>> = { pricing2: 2000, "inactive-source": 3000, "pool-ohlcv": 3100, "pool-data": 3200 };

interface ManifestEntry {
  file: string;
  path: string;
  params: Record<string, unknown>;
}

const manifest = (dir: string): ManifestEntry[] => JSON.parse(readFileSync(join(ROOT, dir, "manifest.json"), "utf8")) as ManifestEntry[];

/** `<dir>/<file>`: the parsed body, its stand-in receipt id and its manifest entry. */
export function fixture(path: string): { body: unknown; receiptId: number; entry: ManifestEntry } {
  const [dir, file] = path.split("/") as [string, string];
  const base = BASE[dir];
  const index = manifest(dir).findIndex((e) => e.file === file);
  if (base === undefined || index < 0) throw new Error(`no fixture ${path}`);
  return { body: JSON.parse(readFileSync(join(ROOT, dir, file), "utf8")), receiptId: base + index, entry: manifest(dir)[index]! };
}

export const receiptIdOf = (path: string): number => fixture(path).receiptId;

/** `tokenPools(mint, { includeInactive: true })` as recorded. */
export function tokenPools(path: string): PoolEvidence[] {
  const f = fixture(path);
  return m.toTokenPools(s.tokenPoolsResponse.parse(f.body), f.receiptId);
}

/** `pool(address)` as recorded. */
export function poolInfo(path: string): PoolInfo {
  const f = fixture(path);
  return m.toPoolInfo(s.poolResponse.parse(f.body), f.receiptId);
}

/** Token pools with the launchpad details of the pools whose `pool()` response was recorded. */
export function poolsWithLaunchpad(poolsPath: string, infoPaths: readonly string[]): PoolEvidence[] {
  const infos = infoPaths.map(poolInfo);
  return tokenPools(poolsPath).map((p) => ({ ...p, launchpad: infos.find((i) => i.address === p.address)?.launchpad ?? null }));
}

/** `poolTradesRange` as recorded, with the pool from the request path. */
export function poolTrades(path: string): PoolTrade[] {
  const f = fixture(path);
  const pool = /\/pools\/([^/]+)\/trades\//.exec(f.entry.path)?.[1];
  if (!pool) throw new Error(`no pool in the manifest path of ${path}`);
  return s.poolTradesRangeResponse.parse(f.body).data.map((row) => m.toPoolTrade(row, pool, f.receiptId));
}

/** `poolOhlcv` as recorded (aggregate 1), with the pool and timeframe from the request path. */
export function candles(path: string): SourcedCandle[] {
  const f = fixture(path);
  const hit = /\/pools\/([^/]+)\/ohlcv\/(second|minute|hour|day)$/.exec(f.entry.path);
  if (!hit) throw new Error(`no pool/timeframe in the manifest path of ${path}`);
  return m.toCandles(s.ohlcvResponse.parse(f.body), hit[1]!, `${hit[2]}:1`, f.receiptId);
}

/** The first event of the recorded wallet transaction whose signature starts with `prefix` (M0-03 recordings). */
export function recordedEvent(prefix: string): WalletEvent {
  const hits = recordedTransactions().filter((r) => r.tx.transaction.signatures[0]?.startsWith(prefix));
  if (hits.length !== 1) throw new Error(`${hits.length} recorded transactions start with ${prefix}`);
  const [event] = normalise(hits[0]!.tx, hits[0]!.owner);
  if (!event) throw new Error(`no event in ${prefix}`);
  return event;
}

/** `tokenPrices([mint])` as recorded (include_inactive_source + total reserve). */
export function tokenPrice(path: string, mint: string): TokenPrice {
  const f = fixture(path);
  const [p] = m.toTokenPrices(s.simpleTokenPriceResponse.parse(f.body), [mint], f.receiptId);
  if (!p) throw new Error(`no price for ${mint} in ${path}`);
  return p;
}
