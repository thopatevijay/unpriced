// M3-09: the INR rates recorded for the dead-token fixtures' 2026 last trades (scripts/spikes/record-dead-fx.ts,
// tests/fixtures/coingecko/fx-dead-records). `seedDeadFx` loads them into a database through the REAL FX loader with
// CoinGecko replayed (no key, no network). THAD's 2024 last trade stays without a rate: the FX-gap case.
import { readFileSync } from "node:fs";
import { createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createFxLoader } from "@/adapters/coingecko/fx-loader";
import type { AnyDb } from "@/adapters/db";
import { createLogger } from "@/adapters/logging/logger";
import { floorHour } from "@/core/pricing/fx";
import { POOL_TRADES_FLOOR_MS } from "@/core/pricing/same-block";
import { scanReplayFetch } from "./coingecko-scan-replay";

export const DEAD_FX_DIR = "fx-dead-records";
/** BL-01 7482701452: THAD's 2024 last-trade hour (usd + inr), the window the dead pages' background FX load requests. */
export const DEAD_FX_THAD_DIR = "fx-dead-thad";

/** The hour of THAD's 2024 last trade (the M3-09 FX-gap case), as the dead pages' load window. */
export function thadFxWindow(): { from: Date; to: Date } {
  const { rows } = JSON.parse(readFileSync("tests/fixtures/records/dead-records.json", "utf8")) as { rows: { deadRule: string | null; lastTradeAt: string | null }[] };
  const times = rows.filter((r) => r.deadRule !== null && r.lastTradeAt && Date.parse(r.lastTradeAt) < POOL_TRADES_FLOOR_MS).map((r) => Date.parse(r.lastTradeAt!));
  if (times.length !== 1) throw new Error(`expected one pre-floor dead last trade, got ${times.length}`);
  const hour = floorHour(new Date(times[0]!));
  return { from: hour, to: hour };
}

/** The first and last hour of the dead tokens' last trades on or after 2026-05-01 (tests/fixtures/records). */
export function deadFxWindow(): { from: Date; to: Date } {
  const { rows } = JSON.parse(readFileSync("tests/fixtures/records/dead-records.json", "utf8")) as { rows: { deadRule: string | null; lastTradeAt: string | null }[] };
  const times = rows.filter((r) => r.deadRule !== null && r.lastTradeAt && Date.parse(r.lastTradeAt) >= POOL_TRADES_FLOOR_MS).map((r) => Date.parse(r.lastTradeAt!));
  return { from: floorHour(new Date(Math.min(...times))), to: floorHour(new Date(Math.max(...times))) };
}

/** Writes the recorded INR hours into `fx_hourly`; returns the loader's result. Fails on any unrecorded request. */
export async function seedDeadFx(db: AnyDb) {
  const replay = scanReplayFetch(DEAD_FX_DIR);
  const market = createCoingeckoMarket({ apiKey: "replay-no-key", db, logger: createLogger({ level: "silent" }), fetch: replay.fetch, sleep: async () => {} });
  const w = deadFxWindow();
  const result = await createFxLoader({ market, db }).ensureFx("inr", w.from, w.to);
  if (replay.misses.length > 0) throw new Error(`fx replay missed: ${replay.misses.join(", ")}`);
  return result;
}
