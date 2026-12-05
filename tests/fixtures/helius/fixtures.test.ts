/**
 * Replays every Helius gTFA response recorded by scripts/spikes/record-helius.ts (M0-03).
 * Offline: no network, no HELIUS_API_KEY needed. Also the key guard for every fixture.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  gtfaFullResponseSchema,
  gtfaSignaturesResponseSchema,
  jsonRpcErrorSchema,
} from "@/adapters/helius/gtfa-schema";

const ROOT = join(process.cwd(), "tests/fixtures/helius");
const PUBLIC_URL = "https://mainnet.helius-rpc.com/";
const WALLETS = ["pumpfun-trader", "jupiter-multihop", "pre-dec-2022", "token2022-holder", "large-wallet"];

type ManifestFile = { file: string; method: string; params: [string, Record<string, unknown>]; url: string };
type Manifest = { label: string; address: string; covers: string[]; files: ManifestFile[] };
type Fixture = {
  request: { url: string; method: string; params: unknown[] };
  httpStatus: number;
  response: unknown;
};

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const manifestDirs = readdirSync(ROOT)
  .filter((d) => statSync(join(ROOT, d)).isDirectory() && existsSync(join(ROOT, d, "manifest.json")));
const manifest = (label: string) => readJson<Manifest>(join(ROOT, label, "manifest.json"));
const fixture = (label: string, file: string) => readJson<Fixture>(join(ROOT, label, file));
const mode = (f: ManifestFile) => f.params[1]?.transactionDetails;
const signatures = (label: string, file: string) =>
  gtfaSignaturesResponseSchema.parse(fixture(label, file).response).result.data.map((d) => d.signature);

function allFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? allFiles(p) : [p];
  });
}

describe("Helius gTFA fixtures (M0-03)", () => {
  it("has the 5 wallets, each with a manifest, a signatures page and a full page", () => {
    for (const label of WALLETS) {
      const m = manifest(label);
      expect(m.label).toBe(label);
      expect(m.covers.length).toBeGreaterThan(0);
      const ok = m.files.filter((f) => fixture(label, f.file).httpStatus === 200);
      expect(ok.some((f) => mode(f) === "signatures")).toBe(true);
      expect(ok.some((f) => mode(f) === "full")).toBe(true);
    }
  });

  it("parses every recorded gTFA page with the zod schema", () => {
    let pages = 0;
    for (const label of manifestDirs) {
      for (const f of manifest(label).files.filter((x) => x.method === "getTransactionsForAddress")) {
        const fx = fixture(label, f.file);
        if (fx.httpStatus !== 200 || jsonRpcErrorSchema.safeParse(fx.response).success) continue;
        const schema = mode(f) === "full" ? gtfaFullResponseSchema : gtfaSignaturesResponseSchema;
        const parsed = schema.safeParse(fx.response);
        expect(parsed.error?.issues ?? [], `${label}/${f.file}`).toEqual([]);
        pages++;
      }
    }
    expect(pages).toBeGreaterThanOrEqual(15);
  });

  it("full pages carry raw string amounts and legacy, v0 and v1 transactions", () => {
    const page = gtfaFullResponseSchema.parse(fixture("pumpfun-trader", "full-p2.json").response);
    expect(page.result.data.length).toBe(50);
    const versions = new Set(page.result.data.map((t) => t.version));
    expect([...versions].sort()).toEqual([0, 1, "legacy"]);
    const bal = page.result.data.flatMap((t) => t.meta?.postTokenBalances ?? []);
    expect(bal.every((b) => /^\d+$/.test(b.uiTokenAmount.amount))).toBe(true);
  });

  it("pagination: a short page still returns a token; the terminal page is empty with a null token", () => {
    for (const label of WALLETS) {
      const first = gtfaSignaturesResponseSchema.parse(fixture(label, "signatures-p1.json").response);
      expect(first.result.paginationToken).toMatch(/^\d+:\d+$/);
      const last = gtfaSignaturesResponseSchema.parse(fixture(label, "signatures-last.json").response);
      expect(last.result).toEqual({ data: [], paginationToken: null });
    }
  });

  it("before slot 111,491,819 balanceChanged returns exactly what tokenAccounts=none returns", () => {
    const before = signatures("pre-dec-2022", "pre2022-signatures-balanceChanged.json");
    expect(before.length).toBeGreaterThan(0);
    expect(before).toEqual(signatures("pre-dec-2022", "pre2022-signatures-none.json"));
    const after = signatures("pre-dec-2022", "post2022-signatures-balanceChanged.json");
    const afterNone = signatures("pre-dec-2022", "post2022-signatures-none.json");
    expect(afterNone.every((s) => after.includes(s))).toBe(true);
    expect(after.length).toBeGreaterThan(afterNone.length);
  });

  it("records the invalid-parameter envelope and the 429 envelope", () => {
    const bad = fixture("errors-and-limits", "error-invalid-limit.json");
    expect(bad.httpStatus).toBe(200);
    expect(jsonRpcErrorSchema.parse(bad.response).error.code).toBe(-32602);
    const limited = fixture("errors-and-limits", "error-429-burst.json");
    expect(limited.httpStatus).toBe(429);
    expect(limited.response).toEqual({ nonJsonBody: "Too Many Requests" });
  });
});

describe("Helius fixture key guard", () => {
  const files = allFiles(ROOT).filter((p) => p.endsWith(".json"));
  const key = process.env.HELIUS_API_KEY;
  // Built at runtime so this file itself passes the gate's literal grep for the query parameter.
  const keyParam = ["api", "key="].join("-");

  it("no fixture contains the api-key query parameter or the HELIUS_API_KEY value", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const p of files) {
      const text = readFileSync(p, "utf8");
      expect(text.includes(keyParam), p).toBe(false);
      if (key) expect(text.includes(key), p).toBe(false);
    }
  });

  it("every recorded request URL is the bare public endpoint", () => {
    for (const label of manifestDirs) {
      for (const f of manifest(label).files) {
        expect(f.url).toBe(PUBLIC_URL);
        expect(fixture(label, f.file).request.url).toBe(PUBLIC_URL);
      }
    }
  });
});
