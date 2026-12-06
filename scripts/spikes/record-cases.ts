/**
 * M2-01 case recorder: one real mainnet transaction per normaliser case, under
 * tests/fixtures/helius/cases/<case>.json. Uses the M0-03 Helius client (timeouts, spacing, backoff,
 * metered credits logged to docs/recon/helius-spend.jsonl). Recorded URLs never carry the key.
 *
 * Run from the repo root, loading the key from .env (never printed):
 *   node --env-file=.env scripts/spikes/record-cases.ts scan    <address> <outFile> [limit] [beforeSlot]
 *   node --env-file=.env scripts/spikes/record-cases.ts record  <case> <owner> <slot> <signature> <why>
 *   node --env-file=.env scripts/spikes/record-cases.ts asset   <case> <mint>
 *                        scripts/spikes/record-cases.ts extract <case> <owner> <wallet>/<page> <signature> <why>
 *
 * `scan` saves one gTFA full page (jsonParsed, newest first) for any address OUTSIDE the repo, to pick a
 * case. `record` fetches the case transaction the way the product reads it: gTFA full on the owner,
 * pinned to the transaction's slot, and keeps the whole response. `asset` adds the DAS `getAsset`
 * response for a mint to a case file's `context.getAsset` list (token metadata for the spam rule). `extract` copies one item from
 * an M0-03 recording without any call: the case cites its source page.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_URL, rpc, type RpcCall } from "./helius-client.ts";

const ROOT = "tests/fixtures/helius";
const DIR = join(ROOT, "cases");
type Item = { transaction: { signatures: string[] }; slot: number };
type Page = { result?: { data: Item[]; paginationToken: string | null } };

const fullConfig = (extra: Record<string, unknown>) => ({
  transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1, sortOrder: "desc", ...extra,
});

async function scan(address: string, outFile: string, limit: number, beforeSlot?: number): Promise<void> {
  const filters = beforeSlot ? { slot: { lt: beforeSlot } } : undefined;
  const call: RpcCall = { method: "getTransactionsForAddress", params: [address, fullConfig({ limit, filters })] };
  const out = await rpc(call);
  writeFileSync(outFile, `${JSON.stringify({ request: { url: PUBLIC_URL, ...call }, httpStatus: out.httpStatus, response: out.body })}\n`);
  const r = (out.body as Page).result;
  console.log(JSON.stringify({ httpStatus: out.httpStatus, items: r?.data.length ?? 0, credits: out.credits,
    oldestSlot: r?.data.at(-1)?.slot ?? null }));
}

function writeCase(name: string, body: Record<string, unknown>): void {
  writeFileSync(join(DIR, `${name}.json`), `${JSON.stringify(body)}\n`);
  console.log(`wrote ${join(DIR, `${name}.json`)}`);
}

async function record(name: string, owner: string, slot: number, signature: string, why: string): Promise<void> {
  const call: RpcCall = {
    method: "getTransactionsForAddress",
    params: [owner, fullConfig({ limit: 100, filters: { slot: { gte: slot, lte: slot } } })],
  };
  const out = await rpc(call);
  const tx = (out.body as Page).result?.data.find((t) => t.transaction.signatures[0] === signature);
  console.log(JSON.stringify({ httpStatus: out.httpStatus, credits: out.credits, found: Boolean(tx) }));
  if (!tx) throw new Error(`signature not in the slot-pinned response for ${owner}`);
  writeCase(name, { case: name, owner, signature, why, source: null, request: { url: PUBLIC_URL, ...call },
    recordedAt: new Date().toISOString(), httpStatus: out.httpStatus, credits: out.credits, response: out.body, tx });
}

async function asset(name: string, mint: string): Promise<void> {
  const call: RpcCall = { method: "getAsset", params: { id: mint } as unknown as unknown[] };
  const out = await rpc(call);
  const path = join(DIR, `${name}.json`);
  const body = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const context = (body.context ?? { getAsset: [] }) as { getAsset: unknown[] };
  context.getAsset.push({ request: { url: PUBLIC_URL, ...call }, recordedAt: new Date().toISOString(),
    httpStatus: out.httpStatus, credits: out.credits, response: out.body });
  body.context = context;
  writeCase(name, body);
  console.log(JSON.stringify({ httpStatus: out.httpStatus, credits: out.credits }));
}

function extract(name: string, owner: string, source: string, signature: string, why: string): void {
  const page = JSON.parse(readFileSync(join(ROOT, source), "utf8")) as {
    request: unknown; recordedAt: string; httpStatus: number; response: Page };
  const tx = page.response.result?.data.find((t) => t.transaction.signatures[0] === signature);
  if (!tx) throw new Error(`${signature} is not in ${source}`);
  writeCase(name, { case: name, owner, signature, why, source, request: page.request,
    recordedAt: page.recordedAt, httpStatus: page.httpStatus, tx });
}

const [cmd, a, b, c, d, e] = process.argv.slice(2);
if (cmd === "scan" && a && b) await scan(a, b, Number(c ?? 100), d ? Number(d) : undefined);
else if (cmd === "record" && a && b && c && d && e) await record(a, b, Number(c), d, e);
else if (cmd === "asset" && a && b) await asset(a, b);
else if (cmd === "extract" && a && b && c && d && e) extract(a, b, c, d, e);
else {
  console.error(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 18).join("\n"));
  process.exitCode = 2;
}
