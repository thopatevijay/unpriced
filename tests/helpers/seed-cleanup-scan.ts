// A complete scan row for a wallet, so the keyless e2e can open its cleanup page (M4-03, hero step 9). The cleanup
// page needs only the scan's wallet: the plan is read live from Solana (recorded responses in the e2e). In the
// database named by DATABASE_URL. Prints one JSON line: { scanId }.
//   DATABASE_URL=postgres://…/unpriced_e2e pnpm exec tsx tests/helpers/seed-cleanup-scan.ts <wallet>
import { insertScan } from "@/adapters/db";
import { newScanId } from "@/core/scans/ids";
import { getDb } from "@/db/client";

const wallet = process.argv[2];
if (!wallet) throw new Error("usage: seed-cleanup-scan.ts <wallet>");
const scan = await insertScan(getDb(), { id: newScanId(), wallet, status: "complete" });
console.log(JSON.stringify({ scanId: scan.id }));
process.exit(0);
