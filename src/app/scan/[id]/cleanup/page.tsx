// Close empty token accounts (docs/design/screens/cleanup.md, M4-03, ADR 0008). The page shell is rendered on the
// server; the plan, the wallet and the signing all run in the browser (CleanupPage). Under the /scan/* nonce CSP.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { scanIdSchema } from "@/core/scans/api-schemas";
import { CleanupPage } from "./_components/CleanupPage";

export const metadata: Metadata = { title: "Get back SOL from empty accounts · Unpriced", robots: { index: false } };
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  if (!scanIdSchema.safeParse(id).success) notFound();
  return <CleanupPage scanId={id} />;
}
