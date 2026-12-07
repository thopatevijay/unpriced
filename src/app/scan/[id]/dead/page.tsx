// Tokens that stopped trading (docs/design/screens/dead-tokens.md "List", M3-02): the scan's dead-market records
// (M3-01, `dead_rule` set). Rendered on the server from the database (no outbound call).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadDeadTokens } from "@/adapters/db";
import { logger } from "@/adapters/logging/logger";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { getDb } from "@/db/client";
import { DeadList } from "./_components/DeadList";
import { fiatParam } from "./_components/fiat-param";
import { LoadError } from "./_components/LoadError";

export const metadata: Metadata = { title: "Tokens that stopped trading · Unpriced", robots: { index: false } };
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ fiat?: string | string[] }>;
}

export default async function DeadTokensPage({ params, searchParams }: Props) {
  const { id } = await params;
  const fiat = fiatParam((await searchParams).fiat);
  if (!scanIdSchema.safeParse(id).success) notFound();
  let list;
  try {
    list = await loadDeadTokens(getDb(), id, fiat);
  } catch (error) {
    logger.error({ err: error, scanId: id }, "dead-token list load failed");
    return <LoadError title="deadTokens.list.title" retryHref={`/scan/${encodeURIComponent(id)}/dead`} />;
  }
  if (!list) notFound();
  return <DeadList scan={list.scan} records={list.records} held={list.held} values={list.values} fiat={fiat} />;
}
