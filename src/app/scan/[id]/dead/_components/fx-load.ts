// The dead-token pages' FX load (BL-01 7482701452, owner decision 2026-12-07): a value at the last trade whose hourly
// rate is not stored starts the background `fxWorkflow` for that hour's window (≤ 100 days, about 2 CoinGecko calls),
// one start per (fiat, window) per 5 minutes, through the same helper the events API uses. No CoinGecko call happens
// in the request; the page shows the FX-gap text and re-reads itself until the rate is in. USD needs no rate.
import { startFxWindows, type FxLoadDeps } from "@/adapters/workflow/fx-load";
import type { Fiat } from "@/core/pricing/currencies";
import { lastTradeFxWindows, seriesFxWindows, type LastTradeFxNeed } from "@/core/records/fx-windows";

/**
 * Starts the loads a page needs; true while any of its last-trade hours, or any day start of the record's daily series
 * (BL-01 7524241395, planned as their own windows so the list's last-trade start is shared), has no rate yet.
 */
export async function loadMissingLastTradeFx(
  deps: FxLoadDeps,
  scanId: string,
  fiat: Fiat,
  needs: Iterable<LastTradeFxNeed>,
  seriesMissing: readonly Date[] = [],
): Promise<boolean> {
  const windows = [...lastTradeFxWindows(fiat, needs), ...seriesFxWindows(fiat, seriesMissing)];
  if (windows.length === 0) return false;
  try {
    await startFxWindows(deps, fiat, windows, { scanId, source: "dead-tokens" });
  } catch (error) {
    // The bucket itself failed (database): the page still renders its stored values and the gap text.
    deps.logger.error({ err: error, scanId, fiat }, "dead-token fx load not started");
  }
  return true;
}
