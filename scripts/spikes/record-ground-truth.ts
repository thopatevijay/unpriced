/**
 * M2-08: records the ground-truth set (tests/fixtures/ground-truth). Uses the M0-03 Helius client and the
 * M0-04 CoinGecko recorder, so every call is logged at call time to docs/recon/{helius-spend,coingecko-calls}.jsonl.
 * Keys come from the environment only; recorded requests never carry them, and CoinGecko cursors are
 * stored only as "present" (they carry a request fingerprint).
 *
 *   node --env-file=.env scripts/spikes/record-ground-truth.ts helius  <label> <address> <pages> [paginationToken]
 *   node --env-file=.env scripts/spikes/record-ground-truth.ts wallet  <label> <wallet> <fromUnix> <toUnix>
 *   node --env-file=.env scripts/spikes/record-ground-truth.ts candles <label> <pool> <second|minute|hour> <beforeUnix> <limit>
 *   node --env-file=.env scripts/spikes/record-ground-truth.ts coinchart <coinId> <fromUnix> <toUnix>   (M2-07)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { client, run } from "./cg-recorder.ts";
import { PUBLIC_URL, rpc } from "./helius-client.ts";

const ROOT = "tests/fixtures/ground-truth";
const FULL_LIMIT = 50;

interface RecordEntry {
  file: string;
  kind: "helius-full" | "wallet-trades" | "ohlcv" | "token-pools" | "pool-trades" | "coin-chart";
  recordedAt: string;
  path: string;
  params: unknown;
  status: number;
  rows: number;
  credits: number | null;
  nextPage: string | null;
}

function record(sub: "helius" | "coingecko", name: string, body: unknown, entry: Omit<RecordEntry, "file" | "recordedAt">): void {
  const dir = join(ROOT, sub);
  mkdirSync(dir, { recursive: true });
  const file = `${name}.json`;
  writeFileSync(join(dir, file), `${JSON.stringify(body)}\n`);
  const mPath = join(dir, "recordings.json");
  const list: RecordEntry[] = existsSync(mPath) ? (JSON.parse(readFileSync(mPath, "utf8")) as RecordEntry[]) : [];
  const next = list.filter((e) => e.file !== file);
  next.push({ file, recordedAt: new Date().toISOString(), ...entry });
  next.sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(mPath, `${JSON.stringify(next, null, 2)}\n`);
}

async function helius(label: string, address: string, pages: number, start: string | undefined): Promise<void> {
  let token = start ?? null;
  for (let p = 1; p <= pages; p++) {
    const cfg = {
      transactionDetails: "full", encoding: "jsonParsed", maxSupportedTransactionVersion: 1, sortOrder: "desc",
      limit: FULL_LIMIT, filters: { tokenAccounts: "balanceChanged" }, ...(token ? { paginationToken: token } : {}),
    };
    const params = [address, cfg];
    const out = await rpc({ method: "getTransactionsForAddress", params });
    const result = (out.body as { result?: { data?: unknown[]; paginationToken?: string | null } }).result;
    const rows = result?.data?.length ?? 0;
    record("helius", `${label}-p${p}`, { request: { url: PUBLIC_URL, method: "getTransactionsForAddress", params }, response: out.body },
      { kind: "helius-full", path: PUBLIC_URL, params, status: out.httpStatus, rows, credits: out.credits, nextPage: result?.paginationToken ?? null });
    console.log(JSON.stringify({ page: p, status: out.httpStatus, rows, credits: out.credits }));
    token = result?.paginationToken ?? null;
    if (out.httpStatus !== 200 || !token || rows < FULL_LIMIT) break;
  }
}

type Page = { data?: unknown[]; meta?: { next_cursor?: string | null } };

async function wallet(label: string, address: string, from: string, to: string): Promise<void> {
  const cg = client();
  let cursor: string | null = null;
  for (let p = 1; p <= 20; p++) {
    const params = { from, to, per_page: 300, ...(cursor ? { cursor } : {}) };
    const r = await run("wallet trades (M2-08)", () => cg.onchain.networks.wallets.trades.get(address, { network: "solana", ...params }));
    const body = r.body as Page;
    cursor = body?.meta?.next_cursor ?? null;
    const stored = { ...body, meta: { next_cursor: cursor ? "REDACTED_OPAQUE_CURSOR" : null } };
    record("coingecko", `wallet-trades-${label}-p${p}`, stored, {
      kind: "wallet-trades", path: `/onchain/networks/solana/wallets/${address}/trades`,
      params: { from, to, per_page: 300, cursor: p > 1 ? "present" : null }, status: r.status,
      rows: Array.isArray(body?.data) ? body.data.length : 0, credits: null, nextPage: cursor ? "present" : null,
    });
    console.log(JSON.stringify({ page: p, status: r.status, rows: Array.isArray(body?.data) ? body.data.length : 0 }));
    if (r.status !== 200 || !cursor) break;
  }
}

async function candles(label: string, pool: string, tf: "second" | "minute" | "hour", before: string, limit: string): Promise<void> {
  const cg = client();
  const params = { aggregate: "1", before_timestamp: Number(before), limit: Number(limit) };
  const r = await run(`pool ohlcv ${tf} (M2-08)`, () =>
    cg.onchain.networks.pools.ohlcv.getTimeframe(tf, { network: "solana", pool_address: pool, ...params }));
  const list = (r.body as { data?: { attributes?: { ohlcv_list?: unknown[] } } } | null)?.data?.attributes?.ohlcv_list;
  const rows = Array.isArray(list) ? list.length : 0;
  record("coingecko", `ohlcv-${label}-${tf}`, r.body, {
    kind: "ohlcv", path: `/onchain/networks/solana/pools/${pool}/ohlcv/${tf}`, params, status: r.status, rows, credits: null, nextPage: null,
  });
  console.log(JSON.stringify({ status: r.status, rows }));
}

async function pools(mint: string): Promise<void> {
  const cg = client();
  const params = { include_inactive_source: true };
  const r = await run("token pools (M2-08)", () => cg.onchain.networks.tokens.pools.get(mint, { network: "solana", ...params }));
  const rows = Array.isArray((r.body as { data?: unknown[] } | null)?.data) ? (r.body as { data: unknown[] }).data.length : 0;
  record("coingecko", `token-pools-${mint}`, r.body, {
    kind: "token-pools", path: `/onchain/networks/solana/tokens/${mint}/pools`, params, status: r.status, rows, credits: null, nextPage: null,
  });
  console.log(JSON.stringify({ status: r.status, rows }));
}

async function range(pool: string, from: string, to: string): Promise<void> {
  const cg = client();
  let cursor: string | null = null;
  for (let p = 1; p <= 5; p++) {
    const params = { from, to, per_page: 300, ...(cursor ? { cursor } : {}) };
    const r = await run("pool trades range (M2-08)", () => cg.onchain.networks.pools.trades.getRange(pool, { network: "solana", ...params }));
    const body = r.body as Page;
    cursor = body?.meta?.next_cursor ?? null;
    const rows = Array.isArray(body?.data) ? body.data.length : 0;
    record("coingecko", `pool-trades-${pool}-${from}-p${p}`, { ...body, meta: { next_cursor: cursor ? "REDACTED_OPAQUE_CURSOR" : null } }, {
      kind: "pool-trades", path: `/onchain/networks/solana/pools/${pool}/trades/range`,
      params: { from, to, per_page: 300, cursor: p > 1 ? "present" : null }, status: r.status, rows, credits: null, nextPage: cursor ? "present" : null,
    });
    console.log(JSON.stringify({ page: p, status: r.status, rows }));
    if (r.status !== 200 || !cursor) break;
  }
}

/** M2-07 (ADR 0014): CoinGecko's hourly coin chart (USD) for one 90-day grid cell of `coinChartRequest`. */
async function coinChart(coinId: string, from: string, to: string): Promise<void> {
  const cg = client();
  const params = { vs_currency: "usd", from, to, interval: "hourly" as const };
  // SPEND_TAG names the ticket in the spend log (M3-10 records `solana`, ADR 0015).
  const r = await run(`${process.env.SPEND_TAG ?? "M2-07b"} coin chart ${coinId} (ground truth)`, () => cg.coins.marketChart.getRange(coinId, params));
  const rows = Array.isArray((r.body as { prices?: unknown[] } | null)?.prices) ? (r.body as { prices: unknown[] }).prices.length : 0;
  record("coingecko", `coin-chart-${coinId}-${from}-${to}`, r.body, {
    kind: "coin-chart", path: `/coins/${coinId}/market_chart/range`, params, status: r.status, rows, credits: null, nextPage: null,
  });
  console.log(JSON.stringify({ status: r.status, rows }));
}

const [cmd, label, address, a, b, c] = process.argv.slice(2);
if (cmd === "coinchart" && label && address && a) await coinChart(label, address, a);
else if (cmd === "range" && label && address && a) await range(label, address, a);
else if (cmd === "pools" && label) await pools(label);
else if (cmd === "helius" && label && address && a) await helius(label, address, Number(a), b);
else if (cmd === "wallet" && label && address && a && b) await wallet(label, address, a, b);
else if (cmd === "candles" && label && address && (a === "second" || a === "minute" || a === "hour") && b && c) await candles(label, address, a, b, c);
else {
  console.error("usage: helius <label> <address> <pages> [token] | wallet <label> <wallet> <from> <to> | candles <label> <pool> <tf> <before> <limit>");
  process.exitCode = 2;
}
