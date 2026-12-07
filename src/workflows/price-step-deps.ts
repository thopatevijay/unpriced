// Production wiring of the price step (imported inside the step, never by the workflow body): the CoinGecko
// adapter from the environment with this scan's call cap, and the FX loader for `usd` (M2-03: a 0-call no-op).
import type { Logger } from "pino";
import type { AnyDb } from "@/adapters/db";
import { coingeckoEnv, createCoingeckoMarket } from "@/adapters/coingecko/client";
import { createFxLoader } from "@/adapters/coingecko/fx-loader";
import type { PriceDeps } from "./price";

export { failPricingRemainder, runPriceChunk } from "./price";

export function priceDepsFromEnv(db: AnyDb, log: Logger, scanId: string, env: Record<string, string | undefined> = process.env): PriceDeps {
  const config = coingeckoEnv(env);
  const market = createCoingeckoMarket({ ...config, db, scanId, logger: log });
  return {
    db,
    market,
    log,
    // No scanId: FX rows are global and never spend the scan's cap. USD needs no rate.
    ensureFx: (from, to) => createFxLoader({ market: createCoingeckoMarket({ ...config, db, logger: log }), db, logger: log }).ensureFx("usd", from, to),
  };
}
