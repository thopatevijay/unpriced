// Plain words for the engine's pool-choice codes (M2-07): the receipt never shows engine text. Both switches are
// exhaustive over the code unions in src/core/pricing/types.ts, so a code added there without words here fails
// typecheck (the `never` default).
import { formatMoney, receiptTime } from "@/app/lib/format";
import { t } from "@/app/lib/messages";
import { parseDecimal } from "@/core/decimal";
import type { PoolChoiceReason, PoolRejectReason } from "@/core/pricing/types";

function unmapped(value: never): never {
  throw new TypeError(`unmapped pool reason code: ${JSON.stringify(value)}`);
}

const positive = (text: string | null): boolean => {
  if (text === null) return false;
  try {
    return parseDecimal(text).digits > 0n;
  } catch {
    return false;
  }
};

/** Why the pool behind a price was chosen. */
export function poolChoiceText(r: PoolChoiceReason): string {
  switch (r.code) {
    case "canonical_sol_usdc":
      return t("receipt.poolChoice.canonical_sol_usdc");
    case "bonding_curve":
      return r.graduatedAt ? t("receipt.poolChoice.bonding_curve_before", { time: receiptTime(r.graduatedAt) }) : t("receipt.poolChoice.bonding_curve");
    case "migrated_pool":
      return t("receipt.poolChoice.migrated_pool", { time: receiptTime(r.graduatedAt) });
    case "most_reserve":
      return positive(r.reserveUsd) && r.reserveUsd !== null
        ? t("receipt.poolChoice.most_reserve", { reserve: formatMoney(r.reserveUsd, "usd") })
        : t("receipt.poolChoice.most_reserve_none");
    case "traded_in_window":
      return t("receipt.poolChoice.traded_in_window");
    default:
      return unmapped(r);
  }
}

/** Why another pool was not used. */
export function poolRejectText(r: PoolRejectReason): string {
  switch (r.code) {
    case "created_after_event":
      return t("receipt.poolRejected.created_after_event", { time: receiptTime(r.createdAt) });
    case "not_base_token":
      return t("receipt.poolRejected.not_base_token");
    case "graduated_before_event":
      return t("receipt.poolRejected.graduated_before_event", { time: receiptTime(r.graduatedAt) });
    case "no_candle_at_time":
      return t("receipt.poolRejected.no_candle_at_time");
    case "no_trade_in_slot":
      return t("receipt.poolRejected.no_trade_in_slot");
    case "no_trade_within_60s":
      return t("receipt.poolRejected.no_trade_within_60s");
    default:
      return unmapped(r);
  }
}
