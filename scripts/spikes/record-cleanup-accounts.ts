/**
 * M4-02 recorder: a real public wallet's current token accounts (SPL Token and Token-2022), exactly as the
 * cleanup-plan route reads them (`getTokenAccountsByOwner`, jsonParsed, confirmed). Writes
 * tests/fixtures/helius/cleanup/<label>-<program>.json ({ url, recordedAt, request, httpStatus, body }) for the
 * route test to replay. 2 credits (1 per standard RPC call). Read-only.
 *
 *   pnpm exec tsx --env-file=.env scripts/spikes/record-cleanup-accounts.ts <label> <public wallet address>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tokenAccountsRequest } from "../../src/adapters/helius/token-accounts.ts";
import { PUBLIC_URL, rpc } from "./helius-client.ts";

const OUT = "tests/fixtures/helius/cleanup";
const [label, address] = process.argv.slice(2);
if (!label || !/^[a-z0-9-]+$/.test(label) || !address) throw new Error("usage: record-cleanup-accounts.ts <label> <address>");
const WALLET = { label, address };

mkdirSync(OUT, { recursive: true });
let credits = 0;
for (const program of ["token", "token-2022"] as const) {
  const request = { jsonrpc: "2.0" as const, id: 1, ...tokenAccountsRequest(WALLET.address, program) };
  const out = await rpc(request);
  credits += out.credits;
  const file = `${OUT}/${WALLET.label}-${program}.json`;
  writeFileSync(file, JSON.stringify({ url: PUBLIC_URL, recordedAt: new Date().toISOString(), request, httpStatus: out.httpStatus, body: out.body }, null, 2) + "\n");
  type Item = { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } };
  const value = (out.body as { result?: { value?: Item[] } }).result?.value ?? [];
  const empty = value.filter((v) => /^0+$/.test(v.account.data.parsed.info.tokenAmount.amount)).length;
  console.log(`${file}: HTTP ${out.httpStatus}, ${value.length} accounts (${empty} empty), ${out.ms} ms, ${out.credits} credit(s)`);
}
console.log(`total: ${credits} credit(s)`);
