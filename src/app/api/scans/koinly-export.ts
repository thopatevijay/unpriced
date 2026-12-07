// GET /api/scans/:id/exports/koinly-custom-prices (M3-03): the per-token upload list, or with `?mint=` that token's
// Custom Prices CSV. Generated on request from the stored assignments (no exports table). Every row's Source carries
// the receipt's first public link: the pool on GeckoTerminal, else the coin on CoinGecko, else the tx on Solscan.
import { getReceipts, getScan, listKoinlyExportLegs, type AnyDb, type KoinlyExportLeg } from "@/adapters/db";
import { ATTRIBUTION } from "@/core/exports/csv";
import { koinlyCsv, koinlyFileName, koinlyIndex, type KoinlyLegInput } from "@/core/exports/koinly-custom-prices";
import { displaySymbol } from "@/core/ledger/symbol";
import { koinlyExportQuerySchema, scanIdSchema, type KoinlyIndexResponse } from "@/core/scans/api-schemas";
import { receiptLinks, receiptPools } from "@/core/scans/receipt-links";
import { apiError } from "./handlers";

/** The legs as the exporter takes them, each priced leg with its receipt link. */
async function exporterInput(db: AnyDb, legs: readonly KoinlyExportLeg[]): Promise<KoinlyLegInput[]> {
  // The engine's receipt names every request behind the price; without it, the assignment's own receipt row.
  const idsOf = (l: KoinlyExportLeg): number[] => l.receipt?.receiptIds ?? (l.receiptId === null ? [] : [l.receiptId]);
  const ids = [...new Set(legs.flatMap(idsOf))];
  const stored = new Map((await getReceipts(db, ids)).map((r) => [r.id, r]));
  return legs.map((l) => {
    const own = idsOf(l).flatMap((id) => stored.get(id) ?? []);
    const link = l.tier !== "needs_review"
      ? receiptLinks({
          signature: l.signature,
          mint: l.mint,
          pools: [...receiptPools(l.receipt), ...own.map((r) => r.pool)],
          stored: own.flatMap((r) => r.publicLinks),
        })[0]
      : undefined;
    return {
      mint: l.mint,
      symbol: displaySymbol(l.mint),
      signature: l.signature,
      ixIndex: l.ixIndex,
      n: l.n,
      blockTime: l.blockTime,
      rawAmount: l.rawAmount,
      decimals: l.decimals,
      tier: l.tier,
      usdUnitPrice: l.tier === "needs_review" ? null : l.usdUnitPrice,
      receiptLink: link?.url ?? null,
    };
  });
}

export function createKoinlyExportHandler(db: () => AnyDb) {
  return async function koinlyCustomPrices(rawId: string, url: URL): Promise<Response> {
    const notFound = () => apiError(404, "not_found", "No scan with that id.");
    if (!scanIdSchema.safeParse(rawId).success) return notFound();
    const query = koinlyExportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) return apiError(400, "invalid_request", "mint must be a Solana token address.");
    const conn = db();
    const scan = await getScan(conn, rawId);
    if (!scan) return notFound();
    const { mint } = query.data;
    const legs = await exporterInput(conn, await listKoinlyExportLegs(conn, rawId, mint));

    if (mint) {
      const token = koinlyIndex(legs).tokens[0];
      if (!token) return apiError(404, "not_found", "This scan has no prices for that token.");
      return new Response(koinlyCsv(legs, mint), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${koinlyFileName(mint, token.symbol)}"`,
          "cache-control": "no-store",
        },
      });
    }
    const index = koinlyIndex(legs);
    const body: KoinlyIndexResponse = {
      tokens: index.tokens.map((t) => ({ ...t, fileName: koinlyFileName(t.mint, t.symbol) })),
      excluded: index.excluded,
      pricingDone: typeof scan.pricingCoverage.legsTotal === "number",
      attribution: ATTRIBUTION,
    };
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  };
}
