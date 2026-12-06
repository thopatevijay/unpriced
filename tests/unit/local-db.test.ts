import { describe, expect, it } from "vitest";
import { isLocalPostgres, resolveLocalDb } from "../helpers/local-db";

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
