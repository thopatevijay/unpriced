// Replays the CoinGecko responses recorded for one price scan (scripts/spikes/record-price-scan.ts, M2-06):
// each request is answered by the recorded body of the same path and query, so the real SDK, transport, adapter
// and price step run end to end with no network and no key. A request with no recording is a miss: it gets a
// 404 and is listed in `misses`, so a test can assert none happened. `inject` answers chosen calls (0-based,
// over all calls) with a bare status instead, e.g. a 503 for the breaker test.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const ROOT = "tests/fixtures/coingecko";

interface Entry {
  file: string;
  path: string;
  params: Record<string, string | number | boolean>;
  status: number;
}

export interface ScanReplay {
  fetch: typeof fetch;
  /** `path?query` of every request served, in order. */
  calls: string[];
  misses: string[];
}

const canonical = (path: string, query: Iterable<[string, string]>): string =>
  `${path}?${[...query].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&")}`;

function load(dirs: string | readonly string[]): Map<string, { status: number; body: string }> {
  return new Map(
    (typeof dirs === "string" ? [dirs] : dirs).flatMap((dir) => {
      const manifest = JSON.parse(readFileSync(join(ROOT, dir, "manifest.json"), "utf8")) as Entry[];
      return manifest.map((e) => [canonical(e.path, Object.entries(e.params).map(([k, v]) => [k, String(v)])), { status: e.status, body: readFileSync(join(ROOT, dir, e.file), "utf8") }] as const);
    }),
  );
}

function responder(dir: string | readonly string[], inject: (n: number) => number | undefined) {
  const recorded = load(dir);
  const calls: string[] = [];
  const misses: string[] = [];
  const respond = (url: URL): { status: number; body: string } => {
    const key = canonical(url.pathname.replace(/^\/api\/v3/, ""), url.searchParams.entries());
    const n = calls.length;
    calls.push(key);
    const status = inject(n);
    if (status !== undefined) return { status, body: JSON.stringify({ status: { error_code: status, error_message: "replayed status" } }) };
    const hit = recorded.get(key);
    if (hit) return hit;
    misses.push(key);
    return { status: 404, body: JSON.stringify({ status: { error_code: 404, error_message: "no recording" } }) };
  };
  return { calls, misses, respond };
}

export function scanReplayFetch(dir: string, inject: (n: number) => number | undefined = () => undefined): ScanReplay {
  const r = responder(dir, inject);
  const doFetch = (async (input: string | URL | Request) => {
    const { status, body } = r.respond(new URL(input instanceof Request ? input.url : String(input)));
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: doFetch, calls: r.calls, misses: r.misses };
}

/**
 * A local server answering like `scanReplayFetch` (`COINGECKO_BASE_URL=<url>`), for code that builds its own client.
 * Several recording folders can be served together (e.g. a price scan and its FX load, M2-07). `hold` delays every
 * answer until it resolves (a test captures the state before the response lands, then releases it).
 */
export async function startScanReplayServer(
  dir: string | readonly string[],
  opts: { hold?: () => Promise<void> } = {},
): Promise<Omit<ScanReplay, "fetch"> & { url: string; close: () => Promise<void> }> {
  const r = responder(dir, () => undefined);
  const server: Server = createServer((req, res) => {
    const { status, body } = r.respond(new URL(req.url ?? "/", "http://127.0.0.1"));
    void (opts.hold?.() ?? Promise.resolve()).then(() => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/v3`,
    calls: r.calls,
    misses: r.misses,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
