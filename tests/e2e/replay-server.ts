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
//   - M4-07 load knobs (`POST /__replay/load`, or `setLoad()` in-process): a seeded response latency per vendor, a
//     share of CoinGecko answers turned into 429 + `Retry-After` (each one tracked until the same request comes back,
//     so the summary says whether it came back early), and a timed outage of one vendor. `POST /__replay/reset`
//     zeroes the counters between load scenarios. Injected answers are plain text, never vendor-shaped.
//   - `historyMemo` (M4-07): the first time an exact gTFA request (address, mode, filters, token) is seen it gets the
//     next page in recorded order, as above; every later identical request gets that same page. One scan alone
//     (the load test's warm-up) fixes the request → page map, so concurrent scans of one wallet each read its whole
//     recorded history. Off by default: the e2e keeps M4-06's recorded call order.
// `pnpm fixtures:record` (ADR 0016) starts it with E2E_RECORD=1: an unrecorded CoinGecko request is then forwarded to
// the live API with the recorder's own key, under a call cap, logged at call time, and saved to the record folder.
// Run standalone: `tsx tests/e2e/replay-server.ts` (port E2E_REPLAY_PORT). GET /__replay/summary returns the counters.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createReplay, loadFixture, WALLET_SCRIPTS } from "../helpers/helius-replay";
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

/** M4-07 load knobs. Latency is lognormal from a median and p95 (ms), drawn from a seeded generator. */
export interface LoadKnobs {
  latency?: Partial<Record<Vendor, { medianMs: number; p95Ms: number }>>;
  /** This share of CoinGecko requests is answered 429 with `Retry-After: retryAfterS`. */
  throttle?: { ratio: number; retryAfterS: number };
  /** Every request of `vendor` gets `status` for `durationMs` from the moment the knob is set. */
  outage?: { vendor: Vendor; status: number; durationMs: number };
  seed?: number;
}

/** What the load knobs did, for the M4-07 report. */
export interface LoadStats {
  throttled: number;
  /** A throttled request that came back at or after its Retry-After; `minWaitMs` is the shortest such wait. */
  retriesHonoured: number;
  /** A request for a throttled key that arrived before that 429's Retry-After had passed. */
  retriesEarly: number;
  earlyExamples: string[];
  minWaitMs: number | null;
  /** 429s whose request never came back (the scan got the value elsewhere or stopped). */
  pendingAtEnd: number;
  outageAnswered: number;
  outageFrom: string | null;
  outageUntil: string | null;
  /** CoinGecko requests by endpoint kind (pool-trades, ohlcv, ...; other paths by path). */
  cgByKind: Record<string, number>;
}

export interface ReplaySummary {
  vendors: Record<Vendor, VendorStats>;
  load: LoadStats;
  /** Every distinct request with no recording, `<vendor> <key>`. */
  unrecorded: string[];
  /** Replay-set folders absent from this checkout (the public snapshot has no CoinGecko responses, ADR 0016). */
  missingDirs: string[];
  /** Outages a spec declared (`POST /__replay/inject`) and the requests they answered, `<status> <vendor> <key>`. */
  injected: string[];
  /** M4-07 `historyMemo`: distinct gTFA requests seen, and how many requests were answered from that map. */
  history: { requests: number; memoHits: number };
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
  /** M4-07: replaces the load knobs (an outage starts now). */
  setLoad: (knobs: LoadKnobs) => void;
  /** M4-07: zeroes counters, misses, injections and load stats; keeps the recordings and the knobs. */
  reset: () => void;
  close: () => Promise<void>;
}

export interface ReplayOptions {
  port?: number;
  cgDirs?: readonly string[];
  /** Forward unrecorded CoinGecko requests to the live API (fixtures:record only). */
  record?: { apiKey: string; maxCalls: number; spendLog: string; tag: string };
  /** M4-07: answer a repeated gTFA request with the page its first occurrence got (see the header). */
  historyMemo?: boolean;
  /**
   * M4-07: the status for an unrecorded CoinGecko request (default 599). The load test uses 404, which the app does
   * not retry and which does not trip the breaker, so a recording gap is counted, not measured as vendor load.
   */
  cgUnrecordedStatus?: number;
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
  const reset = (): void => {
    for (const v of ["coingecko", "solana"] as const) {
      times[v] = [];
      stats[v] = newStats();
    }
  };
  const hit = (vendor: Vendor): void => {
    const now = Date.now();
    const s = stats[vendor];
    const t = times[vendor];
    // Only the last minute matters for the peaks.
    while (t.length > 0 && t[0]! <= now - 60_000) t.shift();
    t.push(now);
    s.requests += 1;
    s.firstAt ??= new Date(now).toISOString();
    s.lastAt = new Date(now).toISOString();
    s.peakPerSecond = Math.max(s.peakPerSecond, t.filter((x) => x > now - 1_000).length);
    s.peakPerMinute = Math.max(s.peakPerMinute, t.length);
  };
  return { stats, hit, reset };
}

/** mulberry32: a small seeded generator, so a load run's latencies and 429s are reproducible. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A lognormal draw with this median and p95 (Box-Muller on the seeded generator). */
function lognormalMs(random: () => number, medianMs: number, p95Ms: number): number {
  const sigma = Math.log(p95Ms / medianMs) / 1.645;
  const z = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return Math.round(medianMs * Math.exp(sigma * z));
}

function newLoadStats(): LoadStats {
  return { throttled: 0, retriesHonoured: 0, retriesEarly: 0, earlyExamples: [], minWaitMs: null, pendingAtEnd: 0, outageAnswered: 0, outageFrom: null, outageUntil: null, cgByKind: {} };
}

/**
 * The M4-07 knobs and their bookkeeping. Each 429 leaves a deadline on its request key; the next request for that
 * key either arrives after the deadline (honoured) or before it (early).
 */
function loadController() {
  let knobs: LoadKnobs = {};
  let random = seeded(1);
  let outageUntil = 0;
  let stats = newLoadStats();
  const pending = new Map<string, Array<{ issuedAt: number; deadline: number }>>();

  /** The next request for a throttled key: honoured when its 429's Retry-After has passed, else early. */
  const settle = (key: string, now: number): void => {
    const waiting = pending.get(key);
    if (!waiting || waiting.length === 0) return;
    const due = waiting.findIndex((w) => w.deadline <= now);
    if (due >= 0) {
      const [w] = waiting.splice(due, 1);
      stats.retriesHonoured += 1;
      stats.minWaitMs = Math.min(stats.minWaitMs ?? Infinity, now - w!.issuedAt);
    } else {
      stats.retriesEarly += 1;
      if (stats.earlyExamples.length < 10) stats.earlyExamples.push(`${key} ${Math.min(...waiting.map((w) => w.deadline)) - now} ms early`);
    }
    if (waiting.length === 0) pending.delete(key);
  };

  return {
    set(next: LoadKnobs): void {
      knobs = next;
      random = seeded(next.seed ?? 1);
      if (!next.outage) {
        outageUntil = 0;
        return;
      }
      const now = Date.now();
      outageUntil = now + next.outage.durationMs;
      stats.outageFrom = new Date(now).toISOString();
      stats.outageUntil = new Date(outageUntil).toISOString();
    },
    reset(): void {
      stats = newLoadStats();
      pending.clear();
    },
    count(kind: string): void {
      stats.cgByKind[kind] = (stats.cgByKind[kind] ?? 0) + 1;
    },
    stats(): LoadStats {
      return { ...stats, cgByKind: { ...stats.cgByKind }, earlyExamples: [...stats.earlyExamples], pendingAtEnd: [...pending.values()].reduce((n, l) => n + l.length, 0) };
    },
    delayMs(vendor: Vendor): number {
      const l = knobs.latency?.[vendor];
      return l ? Math.max(0, lognormalMs(random, l.medianMs, l.p95Ms)) : 0;
    },
    /** A status to answer instead of the recording (outage, then throttle), or null. Tracks Retry-After. */
    decide(vendor: Vendor, key: string): { status: number; headers: Record<string, string> } | null {
      const now = Date.now();
      if (vendor === "coingecko") settle(key, now);
      if (knobs.outage?.vendor === vendor && now < outageUntil) {
        stats.outageAnswered += 1;
        return { status: knobs.outage.status, headers: {} };
      }
      const t = knobs.throttle;
      if (vendor !== "coingecko" || !t || random() >= t.ratio) return null;
      stats.throttled += 1;
      const list = pending.get(key) ?? [];
      list.push({ issuedAt: now, deadline: now + t.retryAfterS * 1000 });
      pending.set(key, list);
      return { status: 429, headers: { "retry-after": String(t.retryAfterS) } };
    },
  };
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
  : path.includes("/token_price/") ? "token-price"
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
  const historyMemo = new Map<string, string>();
  const history = { requests: 0, memoHits: 0 };
  const { stats, hit, reset: resetCounters } = counter();
  const load = loadController();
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
    const status = vendor === "coingecko" ? (opts.cgUnrecordedStatus ?? UNRECORDED_STATUS) : UNRECORDED_STATUS;
    if (!unrecorded.has(`${vendor} ${key}`)) console.error(`[replay] ${status} unrecorded ${vendor} request: ${key}`);
    unrecorded.add(`${vendor} ${key}`);
    send(res, status, JSON.stringify({ error: "unrecorded", vendor, request: key }));
  };

  /** M4-07: waits the drawn latency, then answers a load-knob status (plain text) if one applies. */
  async function loadAnswer(res: ServerResponse, vendor: Vendor, key: string): Promise<boolean> {
    const decided = load.decide(vendor, key);
    const delay = load.delayMs(vendor);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    if (!decided) return false;
    res.writeHead(decided.status, { "content-type": "text/plain", ...decided.headers });
    res.end(`replay: load ${decided.status}`);
    return true;
  }

  async function coingecko(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    hit("coingecko");
    const path = url.pathname.replace(/^\/coingecko\/api\/v3/, "");
    const key = cgKey(req.method ?? "GET", path, url.searchParams.entries());
    load.count(kindOf(path) === "other" ? path : kindOf(path));
    if (await loadAnswer(res, "coingecko", key)) return;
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
    if (await loadAnswer(res, "solana", rpcKey(method, body.params))) return;
    if (inject(res, "solana", rpcKey(method, body.params))) return;
    if (method === "getTransactionsForAddress") {
      const address = String(body.params?.[0] ?? "");
      const script = byAddress.get(address);
      const p1 = body.params?.[1] as { transactionDetails?: string; paginationToken?: unknown } | undefined;
      const mode = p1?.transactionDetails === "full" ? "full" : "signatures";
      if (!script) return miss(res, "solana", `${method} ${address} ${mode}`);
      const exact = rpcKey(method, body.params);
      const memoised = opts.historyMemo ? historyMemo.get(exact) : undefined;
      const replay = histories.get(address) ?? createReplay(script);
      histories.set(address, replay);
      history.requests += 1;
      if (memoised) history.memoHits += 1;
      const fx = memoised ? { ...loadFixture(memoised), file: memoised } : replay.respond(raw);
      if (opts.historyMemo && !memoised) historyMemo.set(exact, fx.file);
      const response = fx.response as { id?: unknown } | null;
      return send(res, fx.httpStatus, JSON.stringify(response && typeof response === "object" ? { ...response, id: body.id ?? response.id } : response));
    }
    const found = rpc.get(rpcKey(method, body.params));
    if (!found) return miss(res, "solana", rpcKey(method, body.params));
    send(res, found.status, JSON.stringify({ ...found.body, id: body.id ?? found.body.id }));
  }

  const summary = (): ReplaySummary => ({ vendors: structuredClone(stats), load: load.stats(), unrecorded: [...unrecorded], missingDirs, injected: [...injected], history: { ...history } });
  const reset = (): void => {
    resetCounters();
    history.requests = 0;
    history.memoHits = 0;
    load.reset();
    unrecorded.clear();
    injected.length = 0;
    injections.length = 0;
  };

  async function setLoadRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
    load.set(JSON.parse(await readBody(req)) as LoadKnobs);
    send(res, 200, JSON.stringify({ ok: true }));
  }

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
            : url.pathname === "/__replay/load" && req.method === "POST"
              ? setLoadRoute(req, res)
              : url.pathname === "/__replay/reset" && req.method === "POST"
                ? Promise.resolve(reset()).then(() => send(res, 200, JSON.stringify({ ok: true })))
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
    setLoad: (knobs) => load.set(knobs),
    reset,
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
