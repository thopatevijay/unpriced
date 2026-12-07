// The Koinly Custom Prices guided flow (docs/design/screens/export.md, M3-03). Everything on this page is read from
// the scan API in the browser; the server renders only the shell.
import type { Metadata } from "next";
import { KoinlyFlow } from "./_components/KoinlyFlow";

export const metadata: Metadata = { title: "Koinly export · Unpriced", robots: { index: false } };

export default async function KoinlyExportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <KoinlyFlow scanId={id} />;
}
