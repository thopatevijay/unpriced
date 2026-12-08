// M4-06: the replay server of the keyless e2e (ADR 0011 path 3, ADR 0016). One local HTTP server stands in for both
// vendors; the app is unchanged and only its base URLs point here (`COINGECKO_BASE_URL=<url>/coingecko/api/v3`,
// `SOLANA_RPC_URL=<url>/solana`).
//   - CoinGecko: recorded responses from the replay set's folders under tests/fixtures/coingecko/, keyed by
//     method + path + sorted query (the manifests' `path` + `params`). The first folder that holds a key wins.
//   - Solana JSON-RPC: `getTransactionsForAddress` pages per wallet from tests/fixtures/helius/<wallet>/ (the M0-03
//     scripts of tests/helpers/helius-replay.ts, in recorded order per address and mode); any other method from the
//     recorded RPC bodies in tests/fixtures/helius/rpc-proxy/, keyed by method + params.
//   - Any request with no recording gets a 599 naming it, and is listed in the summary: no silent gaps.
//   - Nothing is stripped from the fixtures (they hold no keys) and nothing is synthesised.
//   - Per-vendor counters: requests, misses, first/last time and the peak per second and per minute (M4-07 reuses them).
//   - A spec may declare an outage (`POST /__replay/inject {vendor, contains, status}`): matching requests get that
//     status with a plain-text body (never a vendor-shaped one), counted as injected, never as recorded.
// `pnpm fixtures:record` (ADR 0016) starts it with E2E_RECORD=1: an unrecorded CoinGecko request is then forwarded to
// the live API with the recorder's own key, under a call cap, logged at call time, and saved to the record folder.
// Run standalone: `tsx tests/e2e/replay-server.ts` (port E2E_REPLAY_PORT). GET /__replay/summary returns the counters.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createReplay, WALLET_SCRIPTS } from "../helpers/helius-replay";
import { CG_RECORD_DIR, CG_ROOT, REPLAY_SET } from "./replay-set";

export type Vendor = "coingecko" | "solana";
export const UNRECORDED_STATUS = 599;

interface CgEntry {
  file: string;
  path: string;
  params: Record<string, string | number | boolean>;
  status: number;
}

export interface VendorStats {
  requests: number;
  unrecorded: number;
  injected: number;
  recordedLive: number;
  firstAt: string | null;
  lastAt: string | null;
  peakPerSecond: number;
  peakPerMinute: number;
}

export interface ReplaySummary {
  vendors: Record<Vendor, VendorStats>;
  /** Every distinct request with no recording, `<vendor> <key>`. */
  unrecorded: string[];
  /** Replay-set folders absent from this checkout (the public snapshot has no CoinGecko responses, ADR 0016). */
  missingDirs: string[];
  /** Outages a spec declared (`POST /__replay/inject`) and the requests they answered, `<status> <vendor> <key>`. */
  injected: string[];
}

/** A declared outage: requests of `vendor` whose key contains `contains` get `status` with a plain-text body. */
export interface Injection {
  vendor: Vendor;
  contains: string;
  status: number;
}

export interface ReplayServer {
  url: string;
  coingeckoUrl: string;
  solanaUrl: string;
  summary: () => ReplaySummary;
  close: () => Promise<void>;
}

export interface ReplayOptions {
  port?: number;
  cgDirs?: readonly string[];
  /** Forward unrecorded CoinGecko requests to the live API (fixtures:record only). */
  record?: { apiKey: string; maxCalls: number; spendLog: string; tag: string };
}

const sortedQuery = (query: Iterable<[string, string]>): string =>
  [...query].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");

export const cgKey = (method: string, path: string, query: Iterable<[string, string]>): string => `${method} ${path}?${sortedQuery(query)}`;

/** Stable JSON: object keys sorted, so params recorded in another key order still match. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const rpcKey = (method: string, params: unknown): string => `${method} ${stable(params ?? [])}`;

function isEntry(e: unknown): e is CgEntry {
  const x = e as Partial<CgEntry> | null;
  return typeof x?.file === "string" && typeof x.path === "string" && typeof x.params === "object" && x.params !== null;
}

/** The replay set's CoinGecko recordings: key → folder file and status. */
export function loadCoingecko(dirs: readonly string[]): { recorded: Map<string, { status: number; file: string }>; missingDirs: string[] } {
  const recorded = new Map<string, { status: number; file: string }>();
  const missingDirs: string[] = [];
  for (const dir of dirs) {
    const manifest = join(CG_ROOT, dir, "manifest.json");
    if (!existsSync(manifest)) {
      missingDirs.push(dir);
      continue;
    }
    for (const e of (JSON.parse(readFileSync(manifest, "utf8")) as unknown[]).filter(isEntry)) {
      const key = cgKey("GET", e.path, Object.entries(e.params).map(([k, v]) => [k, String(v)]));
      if (!recorded.has(key)) recorded.set(key, { status: e.status ?? 200, file: join(CG_ROOT, dir, e.file) });
    }
  }
  return { recorded, missingDirs };
}

/** Recorded non-history RPC bodies (tests/fixtures/helius/rpc-proxy, M4-01): method + params → body. */
function loadRpc(): Map<string, { status: number; body: { id?: unknown } & Record<string, unknown> }> {
  const dir = "tests/fixtures/helius/rpc-proxy";
  const out = new Map<string, { status: number; body: { id?: unknown } & Record<string, unknown> }>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const fx = JSON.parse(readFileSync(join(dir, f), "utf8")) as { request?: { method?: string; params?: unknown }; httpStatus?: number; body?: Record<string, unknown> };
    if (fx.request?.method && fx.body) out.set(rpcKey(fx.request.method, fx.request.params), { status: fx.httpStatus ?? 200, body: fx.body });
  }
  return out;
}

function newStats(): VendorStats {
  return { requests: 0, unrecorded: 0, injected: 0, recordedLive: 0, firstAt: null, lastAt: null, peakPerSecond: 0, peakPerMinute: 0 };
}

/** Counts one request and updates the peak rates over sliding 1 s and 60 s windows. */
function counter() {
  const times: Record<Vendor, number[]> = { coingecko: [], solana: [] };
  const stats: Record<Vendor, VendorStats> = { coingecko: newStats(), solana: newStats() };
  const hit = (vendor: Vendor): void => {
    const now = Date.now();
    const s = stats[vendor];
    const t = times[vendor];
    t.push(now);
    s.requests += 1;
    s.firstAt ??= new Date(now).toISOString();
    s.lastAt = new Date(now).toISOString();
    s.peakPerSecond = Math.max(s.peakPerSecond, t.filter((x) => x > now - 1_000).length);
    s.peakPerMinute = Math.max(s.peakPerMinute, t.filter((x) => x > now - 60_000).length);
  };
  return { stats, hit };
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((done) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => done(body));
  });

const send = (res: ServerResponse, status: number, body: string, type = "application/json"): void => {
  res.writeHead(status, { "content-type": type });
  res.end(body);
};

/** File-name prefix of a recorded response, by endpoint (as scripts/spikes/record-price-scan.ts names them). */
const kindOf = (path: string): string =>
  path.includes("/wallets/") ? "wallet-trades"
  : path.endsWith("/trades/range") ? "pool-trades"
  : path.includes("/ohlcv/") ? "ohlcv"
  : path.endsWith("/pools") ? "token-pools"
  : path.includes("/tokens/multi/") ? "tokens-multi"
  : path.endsWith("/info") ? "token-info"
  : path.includes("/pools/") ? "pool"
  : path.includes("/market_chart/") ? "coin-chart"
  : "other";

function cgRecorder(opts: NonNullable<ReplayOptions["record"]>) {
  const dir = join(CG_ROOT, CG_RECORD_DIR);
  const manifestPath = join(dir, "manifest.json");
  let live = 0;
  return {
    get live() {
      return live;
    },
    async fetchLive(path: string, query: URLSearchParams): Promise<{ status: number; body: string } | null> {
      if (live >= opts.maxCalls) return null;
      live += 1;
      const started = Date.now();
      const res = await fetch(`https://pro-api.coingecko.com/api/v3${path}?${query.toString()}`, {
        headers: { accept: "application/json", "x-cg-pro-api-key": opts.apiKey },
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.text();
      // Logged at call time; the label holds the path only (no query values, never the key).
      mkdirSync(dirname(opts.spendLog), { recursive: true });
      appendFileSync(opts.spendLog, `${JSON.stringify({ at: new Date().toISOString(), label: `${opts.tag} ${path.split("/").slice(0, 6).join("/")}`, status: res.status, ms: Date.now() - started })}\n`);
      mkdirSync(dir, { recursive: true });
      const manifest = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, "utf8")) as unknown[]) : [];
      const file = `${kindOf(path)}-${String(manifest.length + 1).padStart(3, "0")}.json`;
      writeFileSync(join(dir, file), body);
      manifest.push({ file, path, params: Object.fromEntries(query), recordedAt: new Date().toISOString(), status: res.status, credits: null, note: `${opts.tag}: an unrecorded request of the keyless e2e` });
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 1)}\n`);
      return { status: res.status, body };
    },
  };
}

export async function startReplayServer(opts: ReplayOptions = {}): Promise<ReplayServer> {
  const { recorded, missingDirs } = loadCoingecko(opts.cgDirs ?? REPLAY_SET);
  const rpc = loadRpc();
  const byAddress = new Map(Object.values(WALLET_SCRIPTS).map((w) => [w.address, w.script]));
  const histories = new Map<string, ReturnType<typeof createReplay>>();
  const { stats, hit } = counter();
  const unrecorded = new Set<string>();
  const recorder = opts.record ? cgRecorder(opts.record) : null;
  const injections: Injection[] = [];
  const injected: string[] = [];

  /** Answers a request a spec declared an outage for (never a vendor-shaped body: the status only). */
  const inject = (res: ServerResponse, vendor: Vendor, key: string): boolean => {
    const rule = injections.find((i) => i.vendor === vendor && key.includes(i.contains));
    if (!rule) return false;
    stats[vendor].injected += 1;
    injected.push(`${rule.status} ${vendor} ${key}`);
    send(res, rule.status, `replay: injected ${rule.status}`, "text/plain");
    return true;
  };

  const miss = (res: ServerResponse, vendor: Vendor, key: string): void => {
    stats[vendor].unrecorded += 1;
    if (!unrecorded.has(`${vendor} ${key}`)) console.error(`[replay] ${UNRECORDED_STATUS} unrecorded ${vendor} request: ${key}`);
    unrecorded.add(`${vendor} ${key}`);
    send(res, UNRECORDED_STATUS, JSON.stringify({ error: "unrecorded", vendor, request: key }));
  };

  async function coingecko(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    hit("coingecko");
    const path = url.pathname.replace(/^\/coingecko\/api\/v3/, "");
    const key = cgKey(req.method ?? "GET", path, url.searchParams.entries());
    if (inject(res, "coingecko", key)) return;
    const found = recorded.get(key);
    if (found) return send(res, found.status, readFileSync(found.file, "utf8"));
    const live = req.method === "GET" ? await recorder?.fetchLive(path, url.searchParams) : null;
    if (live) {
      stats.coingecko.recordedLive += 1;
      return send(res, live.status, live.body);
    }
    miss(res, "coingecko", key);
  }

  async function solana(req: IncomingMessage, res: ServerResponse): Promise<void> {
    hit("solana");
    const raw = await readBody(req);
    let body: { id?: unknown; method?: string; params?: unknown[] };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return miss(res, "solana", `unparsable body ${raw.slice(0, 80)}`);
    }
    const method = body.method ?? "?";
    if (inject(res, "solana", rpcKey(method, body.params))) return;
    if (method === "getTransactionsForAddress") {
      const address = String(body.params?.[0] ?? "");
      const script = byAddress.get(address);
      const mode = (body.params?.[1] as { transactionDetails?: string } | undefined)?.transactionDetails === "full" ? "full" : "signatures";
      if (!script) return miss(res, "solana", `${method} ${address} ${mode}`);
      const replay = histories.get(address) ?? createReplay(script);
      histories.set(address, replay);
      const fx = replay.respond(raw);
      const response = fx.response as { id?: unknown } | null;
      return send(res, fx.httpStatus, JSON.stringify(response && typeof response === "object" ? { ...response, id: body.id ?? response.id } : response));
    }
    const found = rpc.get(rpcKey(method, body.params));
    if (!found) return miss(res, "solana", rpcKey(method, body.params));
    send(res, found.status, JSON.stringify({ ...found.body, id: body.id ?? found.body.id }));
  }

  const summary = (): ReplaySummary => ({ vendors: structuredClone(stats), unrecorded: [...unrecorded], missingDirs, injected: [...injected] });

  async function addInjection(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rule = JSON.parse(await readBody(req)) as Partial<Injection>;
    if ((rule.vendor !== "coingecko" && rule.vendor !== "solana") || !rule.contains || !Number.isInteger(rule.status)) {
      return send(res, 400, JSON.stringify({ error: "vendor, contains and status are required" }));
    }
    injections.push({ vendor: rule.vendor, contains: rule.contains, status: rule.status! });
    send(res, 200, JSON.stringify({ injections }));
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const route = url.pathname.startsWith("/coingecko/")
      ? coingecko(req, res, url)
      : url.pathname === "/solana" || url.pathname === "/solana/"
        ? solana(req, res)
        : url.pathname === "/__replay/summary"
          ? Promise.resolve(send(res, 200, JSON.stringify(summary())))
          : url.pathname === "/__replay/inject" && req.method === "POST"
            ? addInjection(req, res)
            : Promise.resolve(send(res, 404, "not a replay route", "text/plain"));
    route.catch((err: unknown) => send(res, 500, JSON.stringify({ error: String(err) })));
  });
  await new Promise<void>((done) => server.listen(opts.port ?? 0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    coingeckoUrl: `${url}/coingecko/api/v3`,
    solanaUrl: `${url}/solana`,
    summary,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

/** The one-line summary the run prints and the Validation Gate greps (`unrecorded: 0`). */
export function formatSummary(s: ReplaySummary, realVendorHosts: number): string {
  const v = (name: Vendor): string => {
    const x = s.vendors[name];
    return `${name} ${x.requests} (peak ${x.peakPerSecond}/s, ${x.peakPerMinute}/min${x.recordedLive ? `, ${x.recordedLive} recorded live` : ""})`;
  };
  return `replay summary: ${v("coingecko")}, ${v("solana")}; injected outages: ${s.injected.length}; unrecorded: ${s.unrecorded.length}; real vendor hosts: ${realVendorHosts}`;
}

// Standalone: the Playwright webServer command.
if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const recording = process.env.E2E_RECORD === "1";
  const apiKey = process.env.COINGECKO_API_KEY?.trim() ?? "";
  if (recording && !apiKey) throw new Error("fixtures:record needs your own COINGECKO_API_KEY in the environment");
  const server = await startReplayServer({
    port: Number(process.env.E2E_REPLAY_PORT ?? 0),
    record: recording
      ? { apiKey, maxCalls: Number(process.env.E2E_RECORD_MAX_CALLS ?? 150), spendLog: process.env.SPEND_LOG ?? "docs/recon/coingecko-calls.jsonl", tag: process.env.SPEND_TAG ?? "fixtures:record" }
      : undefined,
  });
  const { missingDirs } = server.summary();
  console.log(`[replay] listening on ${server.url}${recording ? " (recording unrecorded CoinGecko requests)" : ""}`);
  if (missingDirs.length > 0) console.log(`[replay] replay-set folders absent (ADR 0016): ${missingDirs.join(", ")}`);
  const stop = (): void => {
    console.log(`[replay] ${formatSummary(server.summary(), 0)}`);
    void server.close().then(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
