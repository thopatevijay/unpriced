// Replays recorded Helius gTFA responses (tests/fixtures/helius, M0-03) to the product's HTTP client.
// No synthetic bodies: every response is a recorded one. A wallet's recorded pages are served in order
// per mode; after the last recorded page the wallet's recorded terminal page (`signatures-last.json`,
// `{data: [], paginationToken: null}`) ends the history, so "the fixture's transactions" are exactly
// the transactions in its recorded full pages.
// Two transports: `replayFetch` (a `fetch` for createHeliusClient) and `startReplayServer` (a local HTTP
// server for code that builds its own client from SOLANA_RPC_URL, e.g. the Workflow step).
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const ROOT = join(process.cwd(), "tests/fixtures/helius");

export interface RecordedFixture {
  httpStatus: number;
  headers: Record<string, string>;
  response: unknown;
}

export function loadFixture(path: string): RecordedFixture {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8")) as RecordedFixture;
}

export interface ReplayScript {
  signatures: string[];
  full: string[];
  /** Recorded terminal page served once a mode's pages run out. */
  terminal: string;
  /** Served instead of the n-th call (0-based, counted over all calls), e.g. a recorded 429. */
  inject?: Record<number, string>;
}

export interface ReplayCall {
  n: number;
  mode: "signatures" | "full";
  paginationToken: string | null;
  served: string;
  at: number;
  params: Record<string, unknown>;
}

/** The wallets of M0-03 and the recorded pages that make up each one's replayed history. */
export const WALLET_SCRIPTS: Record<string, { address: string; script: ReplayScript }> = Object.fromEntries(
  (
    [
      ["pumpfun-trader", ["full-p1.json", "full-p2.json"]],
      ["jupiter-multihop", ["full-p1.json", "full-p2.json"]],
      ["pre-dec-2022", ["full-p1.json", "pre2022-full-p1.json"]],
      ["token2022-holder", ["full-p1.json"]],
      ["large-wallet", ["full-p1.json"]],
      // M2-07: a real public wallet whose history moves only SOL and USDC (the "Nothing to fix" state).
      ["stable-only", ["full-p1.json"]],
    ] as const
  ).map(([label, full]) => {
    const manifest = JSON.parse(readFileSync(join(ROOT, label, "manifest.json"), "utf8")) as { address: string };
    return [
      label,
      {
        address: manifest.address,
        script: {
          signatures: [`${label}/signatures-p1.json`, `${label}/signatures-last.json`],
          full: full.map((f) => `${label}/${f}`),
          terminal: `${label}/signatures-last.json`,
        },
      },
    ];
  }),
);

/** Stateful replay of one script; `respond` maps a JSON-RPC request body to a recorded fixture. */
export function createReplay(script: ReplayScript) {
  const calls: ReplayCall[] = [];
  const next = { signatures: 0, full: 0 };
  function respond(body: string): RecordedFixture & { file: string } {
    const req = JSON.parse(body) as { params: [string, Record<string, unknown>] };
    const params = req.params[1];
    const mode = params.transactionDetails === "full" ? "full" : "signatures";
    const n = calls.length;
    const injected = script.inject?.[n];
    let file: string;
    if (injected) file = injected;
    else {
      const list = script[mode];
      file = list[next[mode]] ?? script.terminal;
      next[mode] += 1;
    }
    const token = typeof params.paginationToken === "string" ? params.paginationToken : null;
    calls.push({ n, mode, paginationToken: token, served: file, at: Date.now(), params });
    return { ...loadFixture(file), file };
  }
  return { calls, respond };
}

function toResponse(fx: RecordedFixture): Response {
  const nonJson = (fx.response as { nonJsonBody?: string } | null)?.nonJsonBody;
  const headers: Record<string, string> = { "content-type": nonJson ? "text/plain" : "application/json" };
  const retryAfter = fx.headers?.["retry-after"];
  if (retryAfter && retryAfter !== "<present>") headers["retry-after"] = retryAfter;
  return new Response(nonJson ?? JSON.stringify(fx.response), { status: fx.httpStatus, headers });
}

/** A `fetch` that answers from the script. `onRequest` may throw to simulate a network failure. */
export function replayFetch(script: ReplayScript, onRequest?: (url: string, n: number) => void) {
  const replay = createReplay(script);
  let seen = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    onRequest?.(String(input), seen++);
    return toResponse(replay.respond(String(init?.body ?? "")));
  }) as typeof fetch;
  return { fetch: fetchImpl, calls: replay.calls };
}

/** A local HTTP server answering from the script (`SOLANA_RPC_URL=http://127.0.0.1:<port>/?api-key=…`). */
export async function startReplayServer(script: ReplayScript): Promise<{ url: string; calls: ReplayCall[]; close: () => Promise<void> }> {
  const replay = createReplay(script);
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      void (async () => {
        const r = toResponse(replay.respond(body));
        res.writeHead(r.status, Object.fromEntries(r.headers.entries()));
        res.end(await r.text());
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    calls: replay.calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * One local server for every M0-03 wallet (M1-05 e2e): each request is routed by its address param to
 * that wallet's own replay, created on first use. `delayMs` holds each answer back, so a browser polling
 * every 2 s sees the read advance page by page.
 */
export async function startMultiWalletReplayServer(delayMs = 0): Promise<{ url: string; calls: Array<ReplayCall & { address: string }>; close: () => Promise<void> }> {
  const byAddress = new Map(Object.values(WALLET_SCRIPTS).map((w) => [w.address, w.script]));
  const replays = new Map<string, ReturnType<typeof createReplay>>();
  const calls: Array<ReplayCall & { address: string }> = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      void (async () => {
        const address = String((JSON.parse(body) as { params?: unknown[] }).params?.[0] ?? "");
        const script = byAddress.get(address);
        if (!script) {
          res.writeHead(500, { "content-type": "text/plain" }).end(`no recorded fixture for ${address}`);
          return;
        }
        const replay = replays.get(address) ?? createReplay(script);
        replays.set(address, replay);
        const fx = replay.respond(body);
        calls.push({ ...replay.calls[replay.calls.length - 1]!, address });
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        const r = toResponse(fx);
        res.writeHead(r.status, Object.fromEntries(r.headers.entries()));
        res.end(await r.text());
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Transactions in the recorded full pages of a script (the replayed history). */
export function recordedTransactions(script: ReplayScript): unknown[] {
  return script.full.flatMap((f) => (loadFixture(f).response as { result: { data: unknown[] } }).result.data);
}
