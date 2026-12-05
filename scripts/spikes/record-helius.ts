/**
 * M0-03 Helius spike recorder. Writes real gTFA responses to tests/fixtures/helius/<label>/ with a
 * manifest.json per wallet. Recorded URLs never carry the key.
 *
 * Run from the repo root, loading the key from .env (never printed):
 *   node --env-file=.env scripts/spikes/record-helius.ts probe   <address> [beforeSlot]
 *   node --env-file=.env scripts/spikes/record-helius.ts account <address>
 *   node --env-file=.env scripts/spikes/record-helius.ts count   <address> [maxPages]
 *   [FULL_PAGES=2] node --env-file=.env scripts/spikes/record-helius.ts record <label> <address> <covers,...> [--pre2022]
 *   node --env-file=.env scripts/spikes/record-helius.ts errors  <label> <smallAddress>
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_URL, rpc, rpcOnce, type RpcCall, type RpcOutcome } from "./helius-client.ts";

const FIXTURES = "tests/fixtures/helius";
/** Token balance owner metadata starts here (Helius docs: tokenAccounts needs it). */
export const OWNER_METADATA_SLOT = 111_491_819;
const SIG_LIMIT = 1000;
const FULL_LIMIT = 50;

type GtfaConfig = Record<string, unknown>;
type FileEntry = {
  file: string;
  method: string;
  params: unknown[];
  url: string;
  recordedAt: string;
  httpStatus: number;
  ms: number;
  credits: number;
  items: number;
  slotRange: { min: number; max: number } | null;
  paginationToken: string | null;
  note?: string;
};
type Manifest = {
  label: string;
  address: string;
  covers: string[];
  plan: "free";
  recordedAt: string;
  encoding: "jsonParsed";
  preflight?: { count: number; calls: number; ms: number; credits: number; truncated: boolean };
  files: FileEntry[];
  creditsTotal: number;
};

const gtfa = (address: string, cfg: GtfaConfig): RpcCall => ({
  method: "getTransactionsForAddress",
  params: [address, cfg],
});

const sigCfg = (extra: GtfaConfig = {}): GtfaConfig => ({
  transactionDetails: "signatures",
  sortOrder: "desc",
  limit: SIG_LIMIT,
  filters: { tokenAccounts: "balanceChanged" },
  ...extra,
});

const fullCfg = (extra: GtfaConfig = {}): GtfaConfig => ({
  transactionDetails: "full",
  encoding: "jsonParsed",
  maxSupportedTransactionVersion: 1,
  sortOrder: "desc",
  limit: FULL_LIMIT,
  filters: { tokenAccounts: "balanceChanged" },
  ...extra,
});

type ResultBody = { result?: { data?: Array<{ slot?: number }>; paginationToken?: string | null } };

function summarise(out: RpcOutcome) {
  const result = (out.body as ResultBody | null)?.result;
  const slots = (result?.data ?? []).map((d) => d.slot).filter((s): s is number => typeof s === "number");
  return {
    items: result?.data?.length ?? 0,
    slotRange: slots.length ? { min: Math.min(...slots), max: Math.max(...slots) } : null,
    paginationToken: result?.paginationToken ?? null,
  };
}

function save(dir: string, file: string, call: RpcCall, out: RpcOutcome, note?: string): FileEntry {
  const recordedAt = new Date().toISOString();
  const request = { url: PUBLIC_URL, method: call.method, params: call.params };
  const fixture = { request, recordedAt, httpStatus: out.httpStatus, headers: out.headers, response: out.body };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), `${JSON.stringify(fixture)}\n`);
  const entry: FileEntry = { file, method: call.method, params: call.params, url: PUBLIC_URL, recordedAt,
    httpStatus: out.httpStatus, ms: out.ms, credits: out.credits, ...summarise(out) };
  if (note) entry.note = note;
  return entry;
}

/** Pre-flight: signatures mode, limit 1000, paged by paginationToken. Returns the first page too. */
async function preflight(address: string, maxPages: number) {
  const started = Date.now();
  let token: string | null = null;
  let count = 0;
  let calls = 0;
  let credits = 0;
  let first: { call: RpcCall; out: RpcOutcome } | null = null;
  let last: { call: RpcCall; out: RpcOutcome } | null = null;
  do {
    const call = gtfa(address, sigCfg(token ? { paginationToken: token } : {}));
    const out = await rpc(call);
    calls++;
    credits += out.credits;
    if (out.httpStatus !== 200) throw new Error(`pre-flight failed: ${JSON.stringify(out.body)}`);
    first ??= { call, out };
    last = { call, out };
    const s = summarise(out);
    count += s.items;
    token = s.paginationToken;
  } while (token && calls < maxPages);
  const truncated = token !== null;
  const stats = { count, calls, ms: Date.now() - started, credits, truncated };
  return { stats, first: first!, last: calls > 1 ? last : null };
}

async function recordFull(dir: string, address: string, extra: GtfaConfig, prefix: string, pages: number) {
  const entries: FileEntry[] = [];
  let token: string | null = null;
  for (let p = 1; p <= pages; p++) {
    const call = gtfa(address, fullCfg({ ...extra, ...(token ? { paginationToken: token } : {}) }));
    const out = await rpc(call);
    const entry = save(dir, `${prefix}-p${p}.json`, call, out);
    entries.push(entry);
    token = entry.paginationToken;
    if (!token) break;
  }
  return entries;
}

/** Same window before the owner-metadata slot, with tokenAccounts balanceChanged vs none. */
async function recordPre2022(dir: string, address: string): Promise<FileEntry[]> {
  const before = { slot: { lt: OWNER_METADATA_SLOT } };
  const out: FileEntry[] = [];
  for (const tokenAccounts of ["balanceChanged", "none"] as const) {
    const call = gtfa(address, sigCfg({ filters: { ...before, tokenAccounts } }));
    out.push(save(dir, `pre2022-signatures-${tokenAccounts}.json`, call, await rpc(call),
      `slot < ${OWNER_METADATA_SLOT}, tokenAccounts=${tokenAccounts}`));
  }
  const after = { slot: { gte: OWNER_METADATA_SLOT } };
  for (const tokenAccounts of ["balanceChanged", "none"] as const) {
    const call = gtfa(address, sigCfg({ sortOrder: "asc", filters: { ...after, tokenAccounts } }));
    out.push(save(dir, `post2022-signatures-${tokenAccounts}.json`, call, await rpc(call),
      `slot >= ${OWNER_METADATA_SLOT}, oldest first, tokenAccounts=${tokenAccounts}`));
  }
  const fullBefore = await recordFull(dir, address, { filters: { ...before, tokenAccounts: "balanceChanged" } },
    "pre2022-full", 1);
  return [...out, ...fullBefore];
}

function writeManifest(dir: string, m: Manifest): void {
  // Pre-flight pages saved as fixtures are already counted in preflight.credits.
  const own = m.files.filter((f) => !f.file.startsWith("signatures-"));
  m.creditsTotal = own.reduce((a, f) => a + f.credits, 0) + (m.preflight?.credits ?? 0);
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(m, null, 2)}\n`);
}

async function record(label: string, address: string, covers: string[], pre2022: boolean, maxPages: number) {
  const dir = join(FIXTURES, label);
  const pf = await preflight(address, maxPages);
  const files = [save(dir, "signatures-p1.json", pf.first.call, pf.first.out, "first pre-flight page")];
  if (pf.last) files.push(save(dir, "signatures-last.json", pf.last.call, pf.last.out, "terminal pre-flight page"));
  files.push(...(await recordFull(dir, address, {}, "full", Number(process.env.FULL_PAGES ?? 1))));
  if (pre2022) files.push(...(await recordPre2022(dir, address)));
  const m: Manifest = { label, address, covers, plan: "free", recordedAt: new Date().toISOString(),
    encoding: "jsonParsed", preflight: pf.stats, files, creditsTotal: 0 };
  writeManifest(dir, m);
  console.log(JSON.stringify({ label, preflight: pf.stats, files: files.length, credits: m.creditsTotal }));
}

/** One invalid-parameter call and one deliberate burst over the 10 RPS limit. */
async function errors(label: string, address: string) {
  const dir = join(FIXTURES, label);
  const files: FileEntry[] = [];
  const bad = gtfa(address, sigCfg({ limit: 5000 }));
  files.push(save(dir, "error-invalid-limit.json", bad, await rpcOnce(bad), "limit above the 1000 maximum"));
  const burstCall = gtfa(address, sigCfg({ limit: 1 }));
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) => rpcOnce(burstCall, i + 1)));
  const limited = burst.filter((o) => o.httpStatus === 429);
  const okCount = burst.filter((o) => o.httpStatus === 200).length;
  const sample = limited[0] ?? burst[0]!;
  files.push(save(dir, "error-429-burst.json", burstCall, sample,
    `30 concurrent calls: ${okCount} x 200, ${limited.length} x 429; this file holds one ${sample.httpStatus}`));
  const credits = burst.reduce((a, o) => a + o.credits, 0);
  const m: Manifest = { label, address, covers: ["error envelope", "429 envelope"], plan: "free",
    recordedAt: new Date().toISOString(), encoding: "jsonParsed", files, creditsTotal: credits + files[0]!.credits };
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(m, null, 2)}\n`);
  console.log(JSON.stringify({ okCount, limited: limited.length, statuses: burst.map((o) => o.httpStatus), credits }));
}

async function probe(address: string, beforeSlot?: number) {
  const filters = beforeSlot ? { slot: { lt: beforeSlot } } : {};
  const out = await rpc(gtfa(address, fullCfg({ limit: 100, filters: { ...filters, tokenAccounts: "none" } })));
  type Tx = { slot: number; blockTime: number | null; transaction: { signatures: string[];
    message: { accountKeys: Array<{ pubkey: string; signer: boolean }> } } };
  const data = ((out.body as { result?: { data?: Tx[] } }).result?.data ?? []);
  for (const tx of data) {
    const signers = tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey);
    console.log(tx.slot, tx.blockTime, signers.join(","), tx.transaction.signatures[0]);
  }
  console.log(`status ${out.httpStatus} items ${data.length} credits ${out.credits}`);
  if (out.httpStatus !== 200) console.log(JSON.stringify(out.body));
}

async function account(address: string) {
  const out = await rpc({ method: "getAccountInfo", params: [address, { encoding: "jsonParsed" }] });
  type V = { owner?: string; data?: { parsed?: { type?: string; info?: { extensions?: Array<{ extension: string }> } } } };
  const v = (out.body as { result?: { value?: V } }).result?.value;
  const ext = v?.data?.parsed?.info?.extensions?.map((e) => e.extension) ?? [];
  console.log(JSON.stringify({ owner: v?.owner, type: v?.data?.parsed?.type, extensions: ext, credits: out.credits }));
}

async function main() {
  const [cmd, a, b, c, d] = process.argv.slice(2);
  if (cmd === "probe" && a) return probe(a, b ? Number(b) : undefined);
  if (cmd === "account" && a) return account(a);
  if (cmd === "count" && a) return console.log(JSON.stringify((await preflight(a, Number(b ?? 20))).stats));
  if (cmd === "record" && a && b && c) {
    const max = Number(process.env.MAX_PREFLIGHT_PAGES ?? 60);
    return record(a, b, c.split(","), d === "--pre2022", max);
  }
  if (cmd === "errors" && a && b) return errors(a, b);
  console.error(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(0, 11).join("\n"));
  process.exitCode = 2;
}

if (!existsSync(FIXTURES)) mkdirSync(FIXTURES, { recursive: true });
await main();
