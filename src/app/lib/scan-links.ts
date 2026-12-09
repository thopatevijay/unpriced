// In-app links between a scan's pages (BL-01 7522801164). Every link carries the currency the page shows: a URL
// `?fiat=` is shown without being saved, so a link without it would open the next page in the saved currency instead.
// Pure: no React, no storage.
import type { Fiat } from "@/core/pricing/currencies";

/** `/scan/{id}/{...path}?fiat={fiat}`, each segment encoded. */
export function scanHref(scanId: string, fiat: Fiat, ...path: string[]): string {
  return `/scan/${[scanId, ...path].map(encodeURIComponent).join("/")}?fiat=${fiat}`;
}
