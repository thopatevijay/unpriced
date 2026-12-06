// FX rates (M2-03, ADR 0005). `ensureFxStep` is the step helper: M2-06 calls it from the scan workflow
// for `usd` (a 0-call no-op: USD needs no rate), and `fxWorkflow` runs it in the background when a read
// asks for a fiat whose rates are missing, so no CoinGecko call ever happens inside a request.
// Dates cross the step boundary as ISO strings.
import type { Fiat } from "@/core/pricing/currencies";

export interface EnsureFxStepResult {
  fiat: Fiat;
  hours: number;
  missing: number;
  chunks: number;
  marketCalls: number;
  rowsWritten: number;
}

export async function fxWorkflow(fiat: Fiat, fromIso: string, toIso: string): Promise<EnsureFxStepResult> {
  "use workflow";
  return await ensureFxStep(fiat, fromIso, toIso);
}

export async function ensureFxStep(fiat: Fiat, fromIso: string, toIso: string): Promise<EnsureFxStepResult> {
  "use step";
  // Imported inside the step: the workflow sandbox bundle must not pull in pg, pino or the SDK.
  const [{ getDb }, { coingeckoEnv, createCoingeckoMarket }, { createFxLoader }, { logger }] = await Promise.all([
    import("@/db/client"),
    import("@/adapters/coingecko/client"),
    import("@/adapters/coingecko/fx-loader"),
    import("@/adapters/logging/logger"),
  ]);
  const db = getDb();
  const log = logger.child({ step: "fx", fiat });
  // No scanId: FX rows are global, so these calls count on no scan's cap.
  const market = createCoingeckoMarket({ ...coingeckoEnv(process.env), db, logger: log });
  return createFxLoader({ market, db, logger: log }).ensureFx(fiat, new Date(fromIso), new Date(toIso));
}
