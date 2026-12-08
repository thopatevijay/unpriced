import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isLocalPostgres, resolveLocalDb, scratchCreatedAt, scratchName } from "../helpers/local-db";

const LOCAL = "postgres://postgres:postgres@localhost:5532/unpriced";
const REMOTE = "postgres://u:p@ep-example.us-east-1.aws.neon.tech/neondb";

describe("local-db (BL-01 7443241315)", () => {
  it("accepts loopback hosts only", () => {
    expect(isLocalPostgres(LOCAL)).toBe(true);
    expect(isLocalPostgres("postgres://u@127.0.0.1:5432/x")).toBe(true);
    expect(isLocalPostgres("postgres://u@[::1]:5432/x")).toBe(true);
    expect(isLocalPostgres(REMOTE)).toBe(false);
    expect(isLocalPostgres("")).toBe(false);
  });

  it("prefers TEST_DATABASE_URL over DATABASE_URL_UNPOOLED", () => {
    expect(resolveLocalDb({ TEST_DATABASE_URL: LOCAL, DATABASE_URL_UNPOOLED: REMOTE })).toEqual({ url: LOCAL, isLocal: true });
    expect(resolveLocalDb({ DATABASE_URL_UNPOOLED: REMOTE })).toEqual({ url: REMOTE, isLocal: false });
  });

  it("skips quietly by default but throws with VITEST_REQUIRE_DB=1", () => {
    expect(resolveLocalDb({}).isLocal).toBe(false);
    expect(() => resolveLocalDb({ VITEST_REQUIRE_DB: "1" })).toThrow(/VITEST_REQUIRE_DB=1/);
    expect(() => resolveLocalDb({ VITEST_REQUIRE_DB: "1", DATABASE_URL_UNPOOLED: REMOTE })).toThrow(/not a local Postgres/);
    expect(resolveLocalDb({ VITEST_REQUIRE_DB: "1", TEST_DATABASE_URL: LOCAL }).isLocal).toBe(true);
  });
});

describe("scratch databases (BL-01 7477073734)", () => {
  const BASE = "unpriced_price_step_test";
  const NOW = Date.UTC(2026, 11, 8, 10, 0, 0);

  it("names one database per run: `<base>_<time>_<6 hex>`, a valid Postgres identifier", () => {
    const a = scratchName(BASE, NOW);
    const b = scratchName(BASE, NOW);
    expect(a).toMatch(/^unpriced_price_step_test_[0-9a-z]+_[0-9a-f]{6}$/);
    expect(a).not.toBe(b);
    expect(scratchCreatedAt(a, BASE)).toBe(NOW);
    expect(scratchName("unpriced_koinly_export_api_test").length).toBeLessThanOrEqual(63);
    expect(() => scratchName("x".repeat(60))).toThrow(/bad scratch database name/);
    expect(() => scratchName("bad-name")).toThrow(/bad scratch database name/);
  });

  it("recognises only its own suite's scratch databases, never the fixed name or another suite's", () => {
    expect(scratchCreatedAt(BASE, BASE)).toBeUndefined();
    expect(scratchCreatedAt(`${BASE}_x`, BASE)).toBeUndefined();
    expect(scratchCreatedAt(scratchName(`${BASE}_more`, NOW), BASE)).toBeUndefined();
    expect(scratchCreatedAt(scratchName("unpriced_fx_test", NOW), BASE)).toBeUndefined();
  });

  it("no DB-backed vitest file migrates the shared database or creates a fixed-name database", () => {
    const files = readdirSync("tests", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.test\.tsx?$/.test(f) && !/^(live|e2e)\//.test(f) && f !== join("unit", "local-db.test.ts"))
      .map((f) => join("tests", f));
    const migrating = files.filter((f) => readFileSync(f, "utf8").includes("migrate("));
    expect(migrating.length).toBeGreaterThan(0);
    for (const f of migrating) expect(readFileSync(f, "utf8"), f).toMatch(/createScratch\(/);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/CREATE DATABASE/);
    expect(files.filter((f) => readFileSync(f, "utf8").includes("await scratchDb(")).length).toBeGreaterThan(0);
    expect(readFileSync("tests/records/helpers.ts", "utf8")).toMatch(/createScratch\(baseUrl, base\)/);
  });
});
