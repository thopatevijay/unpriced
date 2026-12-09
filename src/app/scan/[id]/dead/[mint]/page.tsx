// Market record of one token that stopped trading (docs/design/screens/dead-tokens.md "Record" and "Print", M3-02).
// Rendered on the server from the database (no outbound call; a missing last-trade FX hour starts a background load,
// BL-01 7482701452). The mint in the URL is validated before any read.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadDeadRecord } from "@/adapters/db";
import { logger } from "@/adapters/logging/logger";
import { scanHref } from "@/app/lib/scan-links";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { getDb } from "@/db/client";
import { DeadRecordView } from "../_components/DeadRecordView";
import { LoadError } from "../_components/LoadError";
import { fiatParam } from "../_components/fiat-param";
import { loadMissingLastTradeFx } from "../_components/fx-load";

export const metadata: Metadata = { title: "Market record · Unpriced", robots: { index: false } };
export const dynamic = "force-dynamic";

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

interface Props {
  params: Promise<{ id: string; mint: string }>;
  searchParams: Promise<{ fiat?: string | string[] }>;
}

export default async function DeadRecordPage({ params, searchParams }: Props) {
  const { id, mint } = await params;
  const fiat = fiatParam((await searchParams).fiat);
  if (!scanIdSchema.safeParse(id).success) notFound();
  const listHref = scanHref(id, fiat, "dead");
  if (!MINT.test(mint)) return <LoadError title="deadTokens.list.title" retryHref={listHref} notFoundFor={listHref} />;
  let loaded;
  try {
    loaded = await loadDeadRecord(getDb(), id, mint, fiat);
  } catch (error) {
    logger.error({ err: error, scanId: id }, "dead-token record load failed");
    return <LoadError title="deadTokens.list.title" retryHref={scanHref(id, fiat, "dead", mint)} />;
  }
  if (!loaded) notFound();
  if (!loaded.found) return <LoadError title="deadTokens.list.title" retryHref={listHref} notFoundFor={listHref} />;
  const { scan, record, receipts, held, value, series } = loaded.found;
  const seriesMissing = series.fx === "fx_gap" ? series.missing : [];
  const ratesLoading = await loadMissingLastTradeFx({ db: getDb(), logger }, id, fiat, [{ lastTradeAt: record.lastTradeAt, value }], seriesMissing);
  return <DeadRecordView scan={scan} record={record} receipts={receipts} held={held} value={value} series={series} generatedAt={new Date()} ratesLoading={ratesLoading} />;
}
