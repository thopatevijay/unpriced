// Market record of one token that stopped trading (docs/design/screens/dead-tokens.md "Record" and "Print", M3-02).
// Rendered on the server from the database (no outbound call). The mint in the URL is validated before any read.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadDeadRecord } from "@/adapters/db";
import { logger } from "@/adapters/logging/logger";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { getDb } from "@/db/client";
import { DeadRecordView } from "../_components/DeadRecordView";
import { LoadError } from "../_components/LoadError";
import { heldView } from "../_components/view-model";

export const metadata: Metadata = { title: "Market record · Unpriced", robots: { index: false } };
export const dynamic = "force-dynamic";

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

interface Props {
  params: Promise<{ id: string; mint: string }>;
}

export default async function DeadRecordPage({ params }: Props) {
  const { id, mint } = await params;
  if (!scanIdSchema.safeParse(id).success) notFound();
  const listHref = `/scan/${encodeURIComponent(id)}/dead`;
  if (!MINT.test(mint)) return <LoadError title="deadTokens.list.title" retryHref={listHref} notFoundFor={listHref} />;
  let loaded;
  try {
    loaded = await loadDeadRecord(getDb(), id, mint);
  } catch (error) {
    logger.error({ err: error, scanId: id }, "dead-token record load failed");
    return <LoadError title="deadTokens.list.title" retryHref={`${listHref}/${encodeURIComponent(mint)}`} />;
  }
  if (!loaded) notFound();
  if (!loaded.found) return <LoadError title="deadTokens.list.title" retryHref={listHref} notFoundFor={listHref} />;
  const { scan, record, receipts, held } = loaded.found;
  return <DeadRecordView scan={scan} record={record} receipts={receipts} held={heldView(held)} generatedAt={new Date()} />;
}
