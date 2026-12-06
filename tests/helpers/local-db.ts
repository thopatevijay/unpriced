// Which Postgres the DB-backed integration tests use. They run only against a LOCAL database
// (TEST_DATABASE_URL, else DATABASE_URL_UNPOOLED) and skip otherwise, so a shell pointing at Neon never
// gets its database dropped. A skip must not pass a gate silently (BL-01 7443241315): with
// VITEST_REQUIRE_DB=1 a missing or non-local URL throws at import instead, failing the test file.

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

export function isLocalPostgres(url: string): boolean {
  try {
    return LOCAL_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export interface LocalDb {
  /** The configured URL (may be empty or remote when `isLocal` is false). */
  url: string;
  isLocal: boolean;
}

export function resolveLocalDb(env: Readonly<Record<string, string | undefined>> = process.env): LocalDb {
  const url = env.TEST_DATABASE_URL ?? env.DATABASE_URL_UNPOOLED ?? "";
  const isLocal = isLocalPostgres(url);
  if (!isLocal && env.VITEST_REQUIRE_DB === "1") {
    throw new Error(
      "VITEST_REQUIRE_DB=1 but TEST_DATABASE_URL / DATABASE_URL_UNPOOLED is not a local Postgres: " +
        "the DB-backed integration tests would skip. Run `make db-up` and export TEST_DATABASE_URL.",
    );
  }
  return { url, isLocal };
}
