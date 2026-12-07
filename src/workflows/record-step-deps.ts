// Production wiring of the record step (imported inside the step, never by the workflow body): the CoinGecko
// adapter from the environment with this scan's call cap. No key: the step still writes the records, each listing
// its facts in `record_coverage`, and the scan ends `partial`.
import type { Logger } from "pino";
import type { AnyDb } from "@/adapters/db";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { isMarketError } from "@/core/market/port";
import type { RecordDeps } from "./record";

export { runRecording } from "./record";

export function recordDepsFromEnv(db: AnyDb, log: Logger, scanId: string, env: Record<string, string | undefined> = process.env): RecordDeps {
  try {
    return { db, log, market: createCoingeckoMarket({ ...coingeckoEnv(env), db, scanId, logger: log }) };
  } catch (error) {
    if (!isMarketError(error, "invalid_request")) throw error;
    log.warn("CoinGecko is not configured; records list every fact in record_coverage");
    return { db, log, market: null };
  }
}
