// The `?fiat=` of the dead-token pages (M3-09): one of the M2-03 currencies, else USD. Validated before any read.
import { DEFAULT_FIAT, isSupportedFiat, type Fiat } from "@/core/pricing/currencies";

export function fiatParam(raw: string | string[] | undefined): Fiat {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.toLowerCase() ?? "";
  return isSupportedFiat(value) ? value : DEFAULT_FIAT;
}
