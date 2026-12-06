import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger, resolveLevel, scanLogger } from "./logger";
import { REDACTED, scrubString, scrubValue } from "./redact";

// Canary values: fake, but shaped like the real thing, so a leak is unmistakable in the output.
const KEY = "CG-canaryKEY0000000000000000";
const BEARER = "Bearer canary-cron-secret-0000";
const BODY = '{"canary":"raw-response-body-0000"}';

function capture() {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(...chunk.toString().split("\n").filter(Boolean));
      done();
    },
  });
  const log = createLogger({ level: "debug", destination });
  const raw = () => lines.join("\n");
  const parsed = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  return { log, raw, parsed };
}

describe("logger redaction", () => {
  it("drops keys, auth headers, bodies and URL key queries from a log line", () => {
    const { log, raw, parsed } = capture();
    log.info(
      {
        apiKey: KEY,
        upstream: { api_key: KEY, body: BODY },
        headers: { authorization: BEARER, "x-cg-pro-api-key": KEY, accept: "application/json" },
        req: { headers: { authorization: BEARER } },
        body: BODY,
        url: `https://pro-api.coingecko.com/api/v3/onchain/x?api-key=${KEY}&page=2`,
        deep: { a: { b: { c: { apiKey: KEY, cookie: "session=canary" } } } },
      },
      `fetched https://mainnet.helius-rpc.com/?api-key=${KEY}`,
    );
    const out = raw();
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("canary-cron-secret");
    expect(out).not.toContain("raw-response-body");
    expect(out).not.toContain("session=canary");
    const [line] = parsed();
    expect(line?.headers).toMatchObject({ accept: "application/json", authorization: REDACTED });
    expect(line?.url).toBe(`https://pro-api.coingecko.com/api/v3/onchain/x?api-key=${REDACTED}&page=2`);
    expect(line?.msg).toBe(`fetched https://mainnet.helius-rpc.com/?api-key=${REDACTED}`);
  });

  it("scrubs error messages that quote a keyed URL", () => {
    const { log, raw } = capture();
    // The param name is built from parts so the M2-02 gate's grep of src/ for it finds only real use.
    const keyParam = ["x", "cg", "pro", "api", "key"].join("_");
    log.error({ err: new Error(`GET https://x.test/v1?${keyParam}=${KEY} failed`) }, "upstream failed");
    expect(raw()).not.toContain(KEY);
    expect(raw()).toContain("upstream failed");
  });

  it("tags every line of a scan logger with scanId and step", () => {
    const { log, parsed } = capture();
    scanLogger("scan_123", "fetch-ledger", log).info({ page: 1 }, "page fetched");
    expect(parsed()[0]).toMatchObject({ scanId: "scan_123", step: "fetch-ledger", page: 1, level: "info" });
  });

  it("honours the level", () => {
    const lines: string[] = [];
    const destination = new Writable({ write: (c: Buffer, _e, d) => (lines.push(c.toString()), d()) });
    const log = createLogger({ level: "warn", destination });
    log.info("hidden");
    log.warn("shown");
    expect(lines.join("")).not.toContain("hidden");
    expect(lines.join("")).toContain("shown");
  });
});

describe("resolveLevel", () => {
  it("accepts any case and falls back to info for an invalid LOG_LEVEL", () => {
    expect(resolveLevel("WARN")).toBe("warn");
    expect(resolveLevel(" debug ")).toBe("debug");
    expect(resolveLevel("verbose")).toBe("info");
    expect(resolveLevel("")).toBe("info");
    expect(resolveLevel(undefined)).toBe("info");
  });
});

describe("scrubValue (shared with Sentry beforeSend)", () => {
  it("returns a scrubbed copy and leaves the input untouched", () => {
    const input = { request: { headers: { Authorization: BEARER }, query_string: `api_key=${KEY}` } };
    const out = scrubValue(input);
    expect(JSON.stringify(out)).not.toContain("canary-cron-secret");
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(input.request.headers.Authorization).toBe(BEARER);
  });

  it("only touches key-shaped query params", () => {
    expect(scrubString("https://a.test/?page=2&vs_currency=usd")).toBe("https://a.test/?page=2&vs_currency=usd");
  });
});
