// M3-08 AC2: matching runs in the Koinly worker. The store posts `{ kind: "match", rows, events }` (the rows as the
// worker's own JSON string, the scan's `MatchEvent[]`) and the main thread receives only the match result: counts,
// reasons, event keys, rows per mint, the reference-only keys and the unmatched rows, never the full `RowMatch[]`.
// The Worker is replaced by one that runs the real worker handler on a structured clone of each message, as a browser
// would.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goldenEventResponses, koinlySample } from "../../../../../../tests/helpers/koinly-missing";
import { addKoinlyFile, matchInWorker, removeKoinlyFile } from "./koinly-store";
import { handle, handleMatch, handleParse, type WorkerRequest } from "./koinly-worker-core";
import { toMatchEvents } from "./use-koinly-match";

const events = toMatchEvents(goldenEventResponses(), new Set());
const posted: WorkerRequest[] = [];
const received: unknown[] = [];

class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  constructor(readonly url: URL) {}
  postMessage(req: WorkerRequest) {
    posted.push(req);
    void handle(structuredClone(req)).then((reply) => {
      const copy = structuredClone(reply);
      received.push(copy);
      this.onmessage?.({ data: copy } as MessageEvent);
    });
  }
  terminate() {
    this.terminated = true;
  }
}

beforeEach(() => {
  posted.length = 0;
  received.length = 0;
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  removeKoinlyFile();
  vi.unstubAllGlobals();
});

describe("Koinly matching in the worker (M3-08)", () => {
  it("parse: the file goes to the worker; the rows come back as one JSON string", async () => {
    const file = new File([koinlySample()], "missing.csv", { type: "text/csv" });
    await addKoinlyFile(file);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: "parse" });
    const reply = received[0] as { ok: true; rows: string; kept: number; read: number };
    expect(typeof reply.rows).toBe("string");
    expect(reply).toMatchObject({ ok: true, kept: 21, read: 23 });
  });

  it("match: the main thread posts the rows string and the scan's events, and receives only the match result", async () => {
    const parsed = await handleParse(new Blob([koinlySample()]));
    if (!parsed.ok) throw new Error("fixture did not parse");
    const result = await matchInWorker(parsed.rows, events);

    expect(posted).toEqual([{ kind: "match", rows: parsed.rows, events }]);
    expect(Object.keys(result).sort()).toEqual(["byMint", "counts", "eventKeys", "reasons", "refKeys", "unmatched"]);
    expect(result).not.toHaveProperty("rows");
    expect(result.counts).toEqual({ matched: 12, already_priced: 2, needs_review: 3, unmatched: 4 });
    expect(result.unmatched).toHaveLength(4);
    expect(result.unmatched.every((r) => r.status === "unmatched")).toBe(true);
    expect(result.eventKeys).toHaveLength(16);
    expect(result.refKeys).toHaveLength(1);
    // Only the three kept fields of a row ever leave the worker: no Wallet ID, Description or Koinly ID.
    const text = JSON.stringify(received);
    for (const secret of ["WALLET-ID-TEST-7", "DESC-TEST-", "KTX-TEST-"]) expect(text).not.toContain(secret);
  });

  it("a rows string that is not the parser's shape (e.g. edited in sessionStorage) fails the match", async () => {
    expect(handleMatch('[{"txHash":"=cmd","currency":"X","date":"x"}]', events)).toEqual({ ok: false, error: "rows" });
    expect(handleMatch("not json", events)).toEqual({ ok: false, error: "rows" });
    await expect(matchInWorker("not json", events)).rejects.toThrow();
  });
});
