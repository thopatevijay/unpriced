// M4-06: after the keyless run, prints the replay server's summary and fails the run on any unrecorded request or any
// DNS lookup of a real vendor host by the app. Runs before Playwright stops the webServer.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { formatSummary, type ReplaySummary } from "./replay-server";
import { NET_LOG, REPLAY_URL } from "./ports";

export default async function globalTeardown(): Promise<void> {
  const summary = (await (await fetch(`${REPLAY_URL}/__replay/summary`)).json()) as ReplaySummary;
  const lookups = existsSync(NET_LOG)
    ? readFileSync(NET_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { host: string; vendor: boolean })
    : [];
  const vendorHosts = lookups.filter((l) => l.vendor);
  const line = formatSummary(summary, vendorHosts.length);
  console.log(`\n${line}`);
  for (const u of summary.unrecorded) console.log(`  unrecorded (599): ${u}`);
  for (const i of summary.injected) console.log(`  injected outage (declared by a spec): ${i}`);
  for (const l of vendorHosts) console.log(`  real vendor host looked up: ${l.host}`);
  const other = [...new Set(lookups.filter((l) => !l.vendor).map((l) => l.host))];
  if (other.length > 0) console.log(`  other hosts looked up by the app: ${other.join(", ")}`);
  mkdirSync(".review/M4-06", { recursive: true });
  writeFileSync(".review/M4-06/replay-summary.json", `${JSON.stringify({ line, summary, vendorHosts, otherHosts: other }, null, 2)}\n`);
  if (summary.unrecorded.length > 0 || vendorHosts.length > 0) {
    throw new Error(`keyless e2e: ${summary.unrecorded.length} unrecorded request(s), ${vendorHosts.length} real vendor host lookup(s)`);
  }
}
