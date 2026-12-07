// The fixture-built scan every export golden file comes from (M3-04 AC1). Events are M2-01's recorded mainnet
// transactions (tests/fixtures/helius/cases) run through the real normaliser; prices are the real engine's
// assignments on the CoinGecko wallet trades recorded for those cases (tests/fixtures/coingecko/pricing), so
// every number traces to a recording. Cases without a recording are priced with no evidence (needs_review).
// Fiat is USD (fx needs no rate for USD). Leg ids are assigned in event order, from 1.
import { existsSync } from "node:fs";
import { normalise } from "@/core/ledger/normalise";
import { displaySymbol } from "@/core/ledger/symbol";
import { assignPrice } from "@/core/pricing/engine";
import type { ExportEvent, ExportScan } from "@/core/exports/types";
import { loadCase } from "./ledger-cases";
import type { LiquidityPoint } from "@/core/records/types";
import { walletTrades } from "./pricing-evidence";
import { tokenPrice } from "./pricing2-evidence";

const THAD = "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1";

/** The cases in the scan, oldest first after sorting by block time. */
export const EXPORT_CASES = [
  "sol-to-token-swap",
  "token-to-token-swap",
  "jito-tip-swap",
  "multi-asset-swap",
  "sol-transfer-in",
  "sol-transfer-out",
  "airdrop",
  "spam-transfer",
  "failed-tx",
  "account-close",
] as const;

export const EXPORT_SCAN_ID = "fixture-export-scan";
export const EXPORT_ORIGIN = "https://unpriced.test";

const hasTrades = (name: string) => existsSync(`tests/fixtures/coingecko/pricing/wallet-trades-${name}.json`);

function caseEvents(name: string): ExportEvent[] {
  const c = loadCase(name);
  const evidence = hasTrades(name) ? { trades: walletTrades(name) } : {};
  return normalise(c.tx, c.owner, c.ctx).map((e) => {
    const prices = new Map(assignPrice(e, e.legs, evidence).map((p) => [p.n, p]));
    return {
      signature: e.signature,
      ixIndex: e.ixIndex,
      slot: e.slot,
      blockTime: e.blockTime,
      kind: e.kind,
      legs: e.legs.map((l) => {
        const p = prices.get(l.n);
        const usd = p?.assignment.usdUnitPrice ?? null;
        return {
          id: 0,
          n: l.n,
          mint: l.mint,
          symbol: displaySymbol(l.mint),
          rawAmount: l.rawAmount,
          decimals: l.decimals,
          direction: l.direction,
          role: l.role,
          tier: p?.assignment.tier ?? null,
          usdUnitPrice: usd,
          fiatUnitPrice: usd,
          reason: p?.assignment.reason ?? null,
          source: p?.receipt?.source ?? null,
        };
      }),
    };
  });
}

/** The scan: every case's events, oldest first, with sequential leg ids. */
export function exportFixtureScan(): ExportScan {
  const events: ExportEvent[] = EXPORT_CASES.flatMap(caseEvents).sort(
    (a, b) => a.blockTime.getTime() - b.blockTime.getTime() || a.signature.localeCompare(b.signature) || a.ixIndex - b.ixIndex,
  );
  let id = 0;
  for (const e of events) for (const l of e.legs) l.id = ++id;
  const legsTotal = id;
  const priced: Record<string, number> = {};
  const needsReview: Record<string, number> = {};
  for (const l of events.flatMap((e) => e.legs)) {
    if (l.tier === "needs_review") needsReview[l.reason ?? "unknown"] = (needsReview[l.reason ?? "unknown"] ?? 0) + 1;
    else if (l.tier) priced[l.tier] = (priced[l.tier] ?? 0) + 1;
  }
  return {
    id: EXPORT_SCAN_ID,
    wallet: "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk",
    historyCoverage: "complete",
    historyCoverageReason: null,
    pricingCoverage: { legsTotal, priced, needsReview, spamExcluded: events.filter((e) => e.kind === "spam").length, facts: [] },
    fiat: "usd",
    origin: EXPORT_ORIGIN,
    generatedAt: new Date("2026-12-07T00:00:00.000Z"),
    events,
    deadRecords: [deadRecord()],
  };
}

/**
 * A dead record built from the recorded inactive-source token price (M2-05's THAD fixture), in M3-01's shape: the
 * facts that recording states (last trade time, total reserve, the rule) carry its receipt in `factReceipts`; every
 * other fact is null and named in `recordCoverage`. A one-point series (not a recording: the reserve value
 * repeated) is attached the way the table row carries `liquidity_series`, so the tests prove no series reaches an
 * export.
 */
function deadRecord(): ExportScan["deadRecords"][number] {
  const tp = tokenPrice("inactive-source/simple-price-inactive.json", THAD);
  const record: ExportScan["deadRecords"][number] & { liquiditySeries: LiquidityPoint[] } = {
    mint: THAD,
    lastTradeAt: tp.lastTradeAt,
    lastTradeUsd: null,
    lastTradePriceUsd: null,
    lastTradePriceSource: null,
    valueAtLastTradeUsd: null,
    valueAtLastTradeFiat: null,
    valueAtLastTradeFx: null,
    reserveUsdNow: tp.totalReserveUsd,
    poolStatus: [],
    topHolderShare: null,
    securityFlags: null,
    deadRule: "no_trade_30d",
    recordCoverage: ["last_trade_usd", "liquidity_series", "pool_status", "top_holder_share", "security_flags", "last_trade_price_usd"],
    receiptIds: [tp.receiptId],
    factReceipts: { last_trade_at: [tp.receiptId], reserve_usd_now: [tp.receiptId], dead_rule: [tp.receiptId] },
    liquiditySeries: [{ day: "2026-01-01", reserveUsd: tp.totalReserveUsd, volumeUsd: null }],
  };
  return record;
}
