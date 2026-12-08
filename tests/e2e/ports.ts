// M4-06: ports, database and paths of the keyless e2e. PORT_OFFSET shifts every port, like the Makefile, so parallel
// worktrees run side by side: app 3000 + offset, replay server 3900 + offset, Postgres 5432 + offset (or PG_PORT).
import { tmpdir } from "node:os";
import { join } from "node:path";

const OFFSET = Number(process.env.PORT_OFFSET ?? 0);
export const APP_PORT = Number(process.env.E2E_PORT ?? 3000 + OFFSET);
export const REPLAY_PORT = Number(process.env.E2E_REPLAY_PORT ?? 3900 + OFFSET);
export const BASE_URL = `http://localhost:${APP_PORT}`;
export const REPLAY_URL = `http://127.0.0.1:${REPLAY_PORT}`;
export const BASE_DB =
  process.env.TEST_DATABASE_URL ?? `postgres://postgres:postgres@localhost:${process.env.PG_PORT ?? 5432 + OFFSET}/unpriced`;
// E2E_DB overrides the database name, so parallel worktrees sharing one Postgres do not reset each other.
export const E2E_DB = process.env.E2E_DB ?? "unpriced_e2e";
/** DNS lookups the app made for hosts other than this machine (tests/e2e/net-guard.mjs). */
export const NET_LOG = join(process.env.TMPDIR ?? tmpdir(), `unpriced-e2e-net-${APP_PORT}.jsonl`);

export function e2eDbUrl(): string {
  const url = new URL(BASE_DB);
  url.pathname = `/${E2E_DB}`;
  return url.toString();
}
