// Scan progress and the raw event list (docs/design/screens/scan-progress.md). Everything on this page is
// read from the scan API in the browser; the server renders only the shell.
import type { Metadata } from "next";
import { ScanView } from "./_components/ScanView";

export const metadata: Metadata = { title: "Scan · Unpriced", robots: { index: false } };

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ScanView id={id} />;
}
