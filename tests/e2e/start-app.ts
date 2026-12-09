// M4-06: the app half of the Playwright webServer. Migrates a fresh `unpriced_e2e` database on the local docker
// Postgres (M0-02 compose service), clears the Local World's workflow data, then runs the real app (`next dev`) with
// its vendor base URLs on the replay server. The app never gets a real key: COINGECKO_API_KEY is a random per-run
// placeholder (the CoinGecko adapter refuses to start unconfigured; the replay server ignores the header) and
// HELIUS_API_KEY is empty, both overriding any .env. The net guard (tests/e2e/net-guard.mjs) is preloaded so any DNS
// lookup of a real vendor host is blocked and logged.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { APP_PORT, BASE_DB, E2E_DB, NET_LOG, REPLAY_URL, e2eDbUrl } from "./ports";

async function resetDatabase(): Promise<void> {
  const admin = new Pool({ connectionString: BASE_DB, max: 1 });
  try {
    await admin.query("SELECT 1");
  } catch (err) {
    throw new Error(`test:e2e needs the local docker Postgres (docker compose up -d postgres): ${String(err)}`);
  }
  await admin.query(`DROP DATABASE IF EXISTS ${E2E_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${E2E_DB}`);
  await admin.end();
  const pool = new Pool({ connectionString: e2eDbUrl(), max: 1 });
  await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  await pool.end();
}

await resetDatabase();
rmSync(".next/workflow-data", { recursive: true, force: true });
writeFileSync(NET_LOG, "");
const url = e2eDbUrl();
const child = spawn("pnpm", ["exec", "next", "dev", "--port", String(APP_PORT)], {
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_ENV: "development",
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${resolve("tests/e2e/net-guard.mjs")}`.trim(),
    E2E_NET_LOG: NET_LOG,
    NEXT_TELEMETRY_DISABLED: "1",
    npm_config_update_notifier: "false",
    // `next dev` asks the npm registry for its latest version when the first HMR client connects (dev overlay
    // staleness; it reads npm_config_registry first). A closed local port keeps the keyless e2e offline: the fetch
    // fails at once and Next shows the version as "unknown" (BL-01 7513003174).
    npm_config_registry: "http://127.0.0.1:9/",
    DATABASE_URL: url,
    DATABASE_URL_UNPOOLED: url,
    SOLANA_RPC_URL: `${REPLAY_URL}/solana`,
    HELIUS_API_KEY: "",
    COINGECKO_API_KEY: `e2e-placeholder-${randomBytes(8).toString("hex")}`,
    COINGECKO_BASE_URL: `${REPLAY_URL}/coingecko/api/v3`,
    SENTRY_DSN: "",
    NEXT_PUBLIC_SENTRY_DSN: "",
    SENTRY_AUTH_TOKEN: "",
    CRON_SECRET: "",
    BOTID_DEV_BYPASS: "HUMAN",
    // M4-07: the load test reads per-call CoinGecko attempts (info) back from the app log.
    LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? "warn",
  },
});
const stop = (): void => {
  child.kill("SIGTERM");
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("exit", (code) => process.exit(code ?? 0));
