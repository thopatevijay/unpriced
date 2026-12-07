// Pure view helpers for the fix list and the receipt drawer (fix-list.md, receipt-drawer.md): what a row says,
// which token movements it is about, and the tier and reason vocabulary (README §5). Amounts are formatted here
// from raw + decimals only; values come from the API's exact decimal strings.
import type { IconName } from "@/app/_components/Icon";
import { compactAmount, exactAmount, shortenMiddle } from "@/app/lib/format";
import { hasMessage, t } from "@/app/lib/messages";
import { sanitiseSymbol } from "@/core/ledger/symbol";
import { isReferenceMint } from "@/core/pricing/reference-assets";
import { rational, toDecimal } from "@/core/pricing/rational";
import type { PriceTier } from "@/core/pricing/types";
import type { EventResponse, LegResponse } from "@/core/scans/api-schemas";

export const TIER_ICON: Record<PriceTier, IconName> = {
  own_fill: "own-fill",
  own_fill_candle_ref: "tier-own-fill-candle-ref",
  implied_fill: "tier-implied-fill",
  stable_reference: "tier-stable-reference",
  same_block: "tier-same-block",
  candle: "tier-candle",
  inactive_source: "tier-inactive-source",
  needs_review: "tier-needs-review",
};

/** Tailwind classes of a tier's tint (README §12; tier in kebab case). Literal strings so Tailwind compiles them. */
export const TIER_CLASS: Record<PriceTier, string> = {
  own_fill: "text-tier-own-fill bg-tier-own-fill-bg border-tier-own-fill-line",
  own_fill_candle_ref: "text-tier-own-fill-candle-ref bg-tier-own-fill-candle-ref-bg border-tier-own-fill-candle-ref-line",
  implied_fill: "text-tier-implied-fill bg-tier-implied-fill-bg border-tier-implied-fill-line",
  stable_reference: "text-tier-stable-reference bg-tier-stable-reference-bg border-tier-stable-reference-line",
  same_block: "text-tier-same-block bg-tier-same-block-bg border-tier-same-block-line",
  candle: "text-tier-candle bg-tier-candle-bg border-tier-candle-line",
  inactive_source: "text-tier-inactive-source bg-tier-inactive-source-bg border-tier-inactive-source-line",
  needs_review: "text-tier-needs-review bg-tier-needs-review-bg border-tier-needs-review-line",
};

/** A tier's ink alone, for icons beside a neutral label. */
export const TIER_TEXT: Record<PriceTier, string> = {
  own_fill: "text-tier-own-fill",
  own_fill_candle_ref: "text-tier-own-fill-candle-ref",
  implied_fill: "text-tier-implied-fill",
  stable_reference: "text-tier-stable-reference",
  same_block: "text-tier-same-block",
  candle: "text-tier-candle",
  inactive_source: "text-tier-inactive-source",
  needs_review: "text-tier-needs-review",
};

const REASON_ICON: Record<string, IconName> = {
  multi_asset: "reason-multi-asset",
  scaled_token: "reason-scaled-token",
  budget: "reason-budget",
  no_market: "reason-no-market",
  history_gap: "reason-history-gap",
};

export const reasonIcon = (reason: string): IconName => REASON_ICON[reason] ?? "tier-needs-review";

export const tierLabel = (tier: PriceTier): string => t(`tier.${tier}.label`);

/** A reason's label and explanation; an unknown code is shown, never hidden (README §5 fallback row). */
export function reasonText(reason: string): { label: string; explain: string } {
  if (/^[a-z_]{1,40}$/.test(reason) && hasMessage(`reviewReason.${reason}.label`)) {
    return { label: t(`reviewReason.${reason}.label`), explain: t(`reviewReason.${reason}.explain`) };
  }
  return { label: t("reviewReason.other.label"), explain: t("reviewReason.other.explain", { code: reason }) };
}

/** The leg's symbol, sanitised again here (metadata is untrusted at every surface), or "tokens" when there is none. */
export const symbolOf = (leg: LegResponse): string => sanitiseSymbol(leg.symbol) ?? t("fixList.row.tokens");

/** The leg whose token identifies the row. */
export function primaryOf(e: EventResponse): LegResponse | undefined {
  return e.legs.find((l) => l.n === e.primaryLeg) ?? e.legs[0];
}

interface SwapSides {
  out: LegResponse;
  in: LegResponse;
}

/** A swap's two trade legs, when it has exactly one out and one in. */
export function swapSides(e: EventResponse): SwapSides | null {
  const trades = e.legs.filter((l) => l.role === "trade");
  const out = trades.filter((l) => l.direction === "out");
  const inn = trades.filter((l) => l.direction === "in");
  return e.kind === "swap" && out.length === 1 && inn.length === 1 ? { out: out[0]!, in: inn[0]! } : null;
}

const compact = (l: LegResponse) => compactAmount(l.rawAmount, l.decimals);

function kindLabel(kind: string): string {
  return hasMessage(`eventKind.${kind}`) ? t(`eventKind.${kind}`) : t("eventKind.other", { code: kind });
}

/** "Sold 7.8M tokens for 0.5543 SOL", "Received 1,250 tokens", "Account deposit: 0.002 SOL". */
export function rowWhat(e: EventResponse): string {
  const s = swapSides(e);
  if (s) {
    const tokenOut = !isReferenceMint(s.out.mint);
    const tokenIn = !isReferenceMint(s.in.mint);
    if (tokenOut && !tokenIn) return t("fixList.row.sold", { amount: compact(s.out), received: compact(s.in), symbol: symbolOf(s.in) });
    if (tokenIn && !tokenOut) return t("fixList.row.bought", { amount: compact(s.in), paid: compact(s.out), symbol: symbolOf(s.out) });
    return t("fixList.row.swapped", { amount: compact(s.out), symbol: tokenLabel(s.out), received: compact(s.in), symbolReceived: tokenLabel(s.in) });
  }
  const leg = primaryOf(e);
  if (!leg) return t("eventKind.noMovement");
  if (e.kind === "transfer_in" || e.kind === "airdrop_like") return t("fixList.row.received", { amount: compact(leg), symbol: symbolOf(leg) });
  if (e.kind === "transfer_out") return t("fixList.row.sent", { amount: compact(leg), symbol: symbolOf(leg) });
  return t("fixList.row.kindAmount", { kind: kindLabel(e.kind), amount: compact(leg), symbol: symbolOf(leg) });
}

/** The receipt's headline (receipt.headline.*), from the event's own amounts. */
export function receiptHeadline(e: EventResponse, leg: LegResponse): string {
  const s = swapSides(e);
  if (s) {
    const tokenOut = !isReferenceMint(s.out.mint);
    const tokenIn = !isReferenceMint(s.in.mint);
    if (tokenOut && !tokenIn) return t("receipt.headline.sell", { amount: compact(s.out), received: compact(s.in), symbol: symbolOf(s.in) });
    if (tokenIn && !tokenOut) return t("receipt.headline.buy", { paid: compact(s.out), symbol: symbolOf(s.out), amount: compact(s.in) });
    return t("receipt.headline.swap", { amount: compact(s.out), symbol: tokenLabel(s.out), received: compact(s.in), symbolReceived: tokenLabel(s.in) });
  }
  const key = leg.direction === "in" ? "receipt.headline.receive" : "receipt.headline.send";
  return t(key, { amount: compact(leg), symbol: symbolOf(leg) });
}

/** The exact amount with its symbol: "7,818,946.429966 tokens". */
export const exactWithSymbol = (l: LegResponse): string => t("receipt.row.amount", { amount: exactAmount(l.rawAmount, l.decimals), symbol: symbolOf(l) });

/** A token's label in the list: its symbol, else the shortened token address. */
export const tokenLabel = (l: LegResponse): string => sanitiseSymbol(l.symbol) ?? shortenMiddle(l.mint);

/** An exact fraction "n/d" as a decimal string with `significant` digits (no float on the way). */
export function fractionToDecimal(fraction: string, significant = 30): string | null {
  const m = /^(\d+)\/(\d+)$/.exec(fraction);
  if (!m || m[2] === "0") return null;
  return toDecimal(rational(BigInt(m[1]!), BigInt(m[2]!)), significant);
}

/** needs_review events grouped by the reason of their main token movement, in first-seen order. */
export function groupByReason(events: readonly EventResponse[]): { reason: string; events: EventResponse[] }[] {
  const groups = new Map<string, EventResponse[]>();
  for (const e of events) {
    const reason = e.reason ?? "unknown";
    groups.set(reason, [...(groups.get(reason) ?? []), e]);
  }
  return [...groups].map(([reason, list]) => ({ reason, events: list }));
}
