/**
 * M0-05 Token-2022 ScaledUiAmount recorder. Writes real Helius responses (mint accounts, the
 * UpdateMultiplier transaction, transfers straddling a multiplier change) to
 * tests/fixtures/helius/token2022-scaled/ with a manifest.json. Recorded URLs never carry the key.
 *
 * Run from the repo root, loading the key from .env (never printed):
 *   node --env-file=.env scripts/spikes/record-scaled.ts pick   <mint> <blockTimeLte> [limit]
 *   node --env-file=.env scripts/spikes/record-scaled.ts updates <authority> <blockTimeLte> <pages>
 *   node --env-file=.env scripts/spikes/record-scaled.ts record <plan.json>
 *
 * `pick` prints transactions in one gTFA full page that change a balance of <mint> (to choose
 * signatures). `updates` pages gTFA full (100 per page, 10 credits) back from <blockTimeLte> on the
 * multiplier authority and prints every UpdateMultiplier instruction (the program logs it as
 * "ScaledUiAmountMintInstruction::UpdateScale"; jsonParsed type "updateMultiplier"). `record` fetches what a plan file lists (scripts/spikes/scaled-plan.json): mint accounts,
 * transactions by signature and live token-account balances.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_URL, rpc, type RpcCall, type RpcOutcome } from "./helius-client.ts";

const DIR = "tests/fixtures/helius/token2022-scaled";

type Balance = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: Record<string, unknown> };
type Tx = {
  slot: number;
  blockTime: number;
  transaction: { signatures: string[] };
  meta: { err: unknown; preTokenBalances?: Balance[] | null; postTokenBalances?: Balance[] | null };
};

async function pick(mint: string, lte: number, limit: number): Promise<void> {
  const out = await rpc({
    method: "getTransactionsForAddress",
    params: [mint, { transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1,
      sortOrder: "desc", limit, filters: { blockTime: { lte } } }],
  });
  const data = (out.body as { result?: { data?: Tx[] } }).result?.data ?? [];
  for (const tx of data) {
    if (tx.meta.err) continue;
    const pre = new Map((tx.meta.preTokenBalances ?? []).filter((b) => b.mint === mint).map((b) => [b.accountIndex, b]));
    for (const post of (tx.meta.postTokenBalances ?? []).filter((b) => b.mint === mint)) {
      const before = pre.get(post.accountIndex);
      if (before?.uiTokenAmount.amount === post.uiTokenAmount.amount) continue;
      console.log(tx.slot, tx.blockTime, tx.transaction.signatures[0], post.owner,
        JSON.stringify(before?.uiTokenAmount ?? null), "->", JSON.stringify(post.uiTokenAmount));
    }
  }
  console.log(`items ${data.length} credits ${out.credits}`);
}

type ParsedIx = { parsed?: { type?: string; info?: unknown } | string };
type FullTx = Tx & { transaction: { message: { instructions: ParsedIx[] } } };

async function updates(authority: string, lte: number, pages: number): Promise<void> {
  let token: string | null = null;
  for (let page = 0; page < pages; page++) {
    const cfg: Record<string, unknown> = { transactionDetails: "full", encoding: "jsonParsed",
      maxSupportedTransactionVersion: 1, sortOrder: "desc", limit: 100, filters: { blockTime: { lte } } };
    if (token) cfg.paginationToken = token;
    const out = await rpc({ method: "getTransactionsForAddress", params: [authority, cfg] });
    const r = (out.body as { result?: { data: FullTx[]; paginationToken: string | null } }).result;
    if (!r) throw new Error(`gTFA failed: ${JSON.stringify(out.body)}`);
    for (const tx of r.data) {
      for (const ix of tx.transaction.message.instructions) {
        if (typeof ix.parsed !== "object" || ix.parsed.type !== "updateMultiplier") continue;
        console.log(tx.slot, tx.blockTime, tx.transaction.signatures[0], JSON.stringify(ix.parsed.info));
      }
    }
    console.log(`page ${page} items ${r.data.length} oldest ${r.data.at(-1)?.blockTime} credits ${out.credits}`);
    token = r.paginationToken;
    if (!token) break;
  }
}

type FileEntry = { file: string; method: string; params: unknown[]; url: string; recordedAt: string;
  httpStatus: number; ms: number; credits: number; role: string };

function save(file: string, call: RpcCall, out: RpcOutcome, role: string): FileEntry {
  const recordedAt = new Date().toISOString();
  const request = { url: PUBLIC_URL, method: call.method, params: call.params };
  const fixture = { request, recordedAt, httpStatus: out.httpStatus, headers: out.headers, response: out.body };
  writeFileSync(join(DIR, file), `${JSON.stringify(fixture)}\n`);
  return { file, method: call.method, params: call.params, url: PUBLIC_URL, recordedAt,
    httpStatus: out.httpStatus, ms: out.ms, credits: out.credits, role };
}

type Plan = {
  covers: string[];
  mints: Array<{ address: string; symbol: string }>;
  transactions: Array<{ signature: string; file: string; role: string }>;
  balances?: Array<{ account: string; file: string; role: string }>;
};

async function record(planPath: string): Promise<void> {
  const plan = JSON.parse(readFileSync(planPath, "utf8")) as Plan;
  mkdirSync(DIR, { recursive: true });
  const files: FileEntry[] = [];
  for (const m of plan.mints) {
    for (const encoding of ["jsonParsed", "base64"] as const) {
      const call = { method: "getAccountInfo", params: [m.address, { encoding }] };
      files.push(save(`mint-${m.symbol.toLowerCase()}-${encoding.toLowerCase()}.json`, call, await rpc(call),
        `${m.symbol} mint account (${encoding}): ScaledUiAmountConfig as of recording`));
    }
  }
  for (const t of plan.transactions) {
    const call = { method: "getTransaction",
      params: [t.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 }] };
    files.push(save(t.file, call, await rpc(call), t.role));
  }
  for (const bal of plan.balances ?? []) {
    const call = { method: "getTokenAccountBalance", params: [bal.account] };
    files.push(save(bal.file, call, await rpc(call), bal.role));
  }
  const manifest = { label: "token2022-scaled", address: plan.mints[0]?.address, covers: plan.covers,
    plan: "free", recordedAt: new Date().toISOString(), encoding: "jsonParsed", files,
    creditsTotal: files.reduce((a, f) => a + f.credits, 0) };
  writeFileSync(join(DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ files: files.length, credits: manifest.creditsTotal }));
}

const [cmd, a, b, c] = process.argv.slice(2);
if (cmd === "pick" && a && b) await pick(a, Number(b), Number(c ?? 100));
else if (cmd === "updates" && a && b && c) await updates(a, Number(b), Number(c));
else if (cmd === "record" && a) await record(a);
else {
  console.error(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 17).join("\n"));
  process.exitCode = 2;
}
