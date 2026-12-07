// Response shaping for GET /api/scans/:id/events (M2-07): legs with their price, exact USD and fiat values and
// receipt summary; events with their main token movement and value at stake; the full receipt of one leg for the
// drawer. Every number is the stored assignment or exact decimal arithmetic on it: nothing is estimated.
import type { FixEvent, FixLeg, FixSummaryCounts, LegFiatValue, StoredReceipt } from "@/adapters/db";
import { formatRawAmount } from "@/core/amount";
import { mulDecimal, parseDecimal } from "@/core/decimal";
import { displaySymbol } from "@/core/ledger/symbol";
import { receiptParams } from "@/core/market/receipt";
import { coverageFactText } from "@/core/pricing/coverage";
import type { PriceReceipt } from "@/core/pricing/types";
import type { EventResponse, FixSummary, LegReceipt, LegResponse, PricingCoverageResponse, ReceiptSource } from "@/core/scans/api-schemas";
import { receiptLinks } from "@/core/scans/receipt-links";
import type { PricingCoverage } from "@/core/scans/types";

/** -1, 0 or 1, exactly (non-negative plain decimals). */
export function compareDecimal(a: string, b: string): number {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  const scale = Math.max(x.scale, y.scale);
  const l = x.digits * 10n ** BigInt(scale - x.scale);
  const r = y.digits * 10n ** BigInt(scale - y.scale);
  return l < r ? -1 : l > r ? 1 : 0;
}

const legKey = (signature: string, ixIndex: number, n: number) => `${signature}:${ixIndex}:${n}`;

function toLeg(leg: FixLeg, fv: LegFiatValue | undefined): LegResponse {
  const amount = formatRawAmount(leg.rawAmount, leg.decimals);
  const price: LegResponse["price"] = leg.tier
    ? {
        tier: leg.tier,
        usdUnitPrice: leg.usdUnitPrice,
        fiatUnitPrice: fv?.fiatUnitPrice ?? null,
        fx: fv?.fx ?? null,
        rateHour: fv?.rateHour?.toISOString() ?? null,
        reason: leg.reason,
        receiptId: leg.receiptId,
        source: leg.receipt?.source ?? null,
        label: leg.receipt?.label ?? null,
      }
    : null;
  return {
    id: leg.id,
    n: leg.n,
    mint: leg.mint,
    symbol: displaySymbol(leg.mint),
    rawAmount: leg.rawAmount,
    decimals: leg.decimals,
    direction: leg.direction,
    uiMultiplier: leg.uiMultiplier,
    role: leg.role,
    price,
    usdValue: leg.usdUnitPrice ? mulDecimal(amount, leg.usdUnitPrice) : null,
    fiatValue: fv?.fiatUnitPrice ? mulDecimal(amount, fv.fiatUnitPrice) : null,
  };
}

/** The largest of the non-null decimal strings, or null. */
function maxDecimal(values: readonly (string | null)[]): string | null {
  return values.reduce<string | null>((best, v) => (v !== null && (best === null || compareDecimal(v, best) > 0) ? v : best), null);
}

export function toEventResponse(e: FixEvent, fiatValues: ReadonlyMap<string, LegFiatValue>): EventResponse {
  const legs = e.legs.map((l) => toLeg(l, fiatValues.get(legKey(e.signature, e.ixIndex, l.n))));
  const primary = e.legs.find((l) => l.n === e.primaryN);
  const top = maxDecimal(legs.map((l) => l.usdValue));
  const topLeg = top === null ? undefined : legs.find((l) => l.usdValue !== null && compareDecimal(l.usdValue, top) === 0);
  return {
    signature: e.signature,
    ixIndex: e.ixIndex,
    slot: e.slot,
    blockTime: e.blockTime.toISOString(),
    kind: e.kind,
    notes: e.notes,
    legs,
    primaryLeg: e.primaryN,
    tier: primary?.tier ?? null,
    reason: primary?.reason ?? null,
    valueUsd: top,
    valueFiat: topLeg?.fiatValue ?? null,
  };
}

export function fiatValueIndex(values: readonly LegFiatValue[]): Map<string, LegFiatValue> {
  return new Map(values.map((v) => [legKey(v.signature, v.ixIndex, v.n), v]));
}

/** `scans.pricing_coverage` for the client; null until pricing has ended. */
export function toCoverageResponse(c: PricingCoverage): PricingCoverageResponse | null {
  if (typeof c.legsTotal !== "number") return null;
  const counts = (r: Partial<Record<string, number>> | undefined) =>
    Object.fromEntries(Object.entries(r ?? {}).filter((kv): kv is [string, number] => typeof kv[1] === "number"));
  return {
    legsTotal: c.legsTotal,
    priced: counts(c.priced),
    needsReview: counts(c.needsReview),
    spamExcluded: c.spamExcluded ?? null,
    facts: (c.facts ?? []).map(coverageFactText),
  };
}

function toSource(r: StoredReceipt): ReceiptSource {
  const params = Object.fromEntries(
    Object.entries(r.params).filter((kv): kv is [string, string | number | boolean] => ["string", "number", "boolean"].includes(typeof kv[1])),
  );
  return {
    id: r.id,
    endpoint: r.endpoint,
    // Receipts never hold a key (buildReceipt drops key-like params); dropped again here, defensively.
    params: receiptParams(params),
    fetchedAt: r.fetchedAt.toISOString(),
    responseSha256: r.responseSha256,
    pool: r.pool,
    dex: r.dex,
    block: r.block,
    candleTs: r.candleTs?.toISOString() ?? null,
  };
}

/**
 * A receipt stored before M2-07 carries pool-choice reasons as engine prose; the drawer shows only coded reasons
 * in plain words, so such a pool choice is dropped (the pool itself stays in the source rows and links).
 */
function withoutLegacyPoolText(d: PriceReceipt | null): PriceReceipt | null {
  const choice = d?.poolChoice as { reason?: unknown; rejected?: { reason?: unknown }[] } | null | undefined;
  if (!d || !choice) return d;
  const coded = (r: unknown): boolean => typeof r === "object" && r !== null && typeof (r as { code?: unknown }).code === "string";
  return coded(choice.reason) && (choice.rejected ?? []).every((x) => coded(x.reason)) ? d : { ...d, poolChoice: null };
}

/** The drawer's receipt for one leg: the engine's receipt, the requests behind it and the public links. */
export function toLegReceipt(e: FixEvent, leg: FixLeg, stored: readonly StoredReceipt[]): LegReceipt {
  const d = withoutLegacyPoolText(leg.receipt);
  const pools = [d?.trade?.pool, d?.candle?.pool, d?.sameBlock?.pool, d?.poolChoice?.chosen, ...stored.map((s) => s.pool)];
  return {
    legId: leg.id,
    n: leg.n,
    detail: d,
    sources: stored.map(toSource),
    links: receiptLinks({ signature: e.signature, mint: leg.mint, pools, stored: stored.flatMap((s) => s.publicLinks) }),
  };
}

export function toSummary(c: FixSummaryCounts): FixSummary {
  const { oldest, ...counts } = c;
  return { ...counts, oldestBlockTime: oldest?.toISOString() ?? null };
}
