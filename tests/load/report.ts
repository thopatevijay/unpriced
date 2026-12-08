// M4-07: turns the measured scenarios into docs/evidence/load-test.md and the stdout lines the Validation Gate greps.
// Every number here comes from the run: the replay server's counters, the poller, and the M4-08 SQL on `scans`.
import type { ScenarioResult } from "./scenarios";
import { LOAD_WALLETS, REAL_LATENCY } from "./scenarios";

export interface RunMeta {
  sha: string;
  dirty: boolean;
  startedAt: string;
  finishedAt: string;
  warmup: string;
}

const pct = (sorted: number[], p: number): number | null => (sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!);
const ms = (v: number | null): string => (v === null ? "-" : `${(v / 1000).toFixed(1)} s`);

export function durations(r: ScenarioResult): { db: number[]; client: number[] } {
  const done = r.rows.filter((x) => x.status === "complete" || x.status === "partial");
  const db = done.map((x) => x.duration_ms).filter((x): x is number => x !== null).sort((a, b) => a - b);
  const client = r.tracked.filter((t) => t.endedAt !== null).map((t) => t.endedAt! - t.postedAt).sort((a, b) => a - b);
  return { db, client };
}

function count(r: ScenarioResult, status: string): number {
  return r.rows.filter((x) => x.status === status).length;
}

function scenarioRow(r: ScenarioResult): string {
  const d = durations(r);
  const cg = r.replay.vendors.coingecko;
  const sol = r.replay.vendors.solana;
  const steps = Math.max(0, ...r.rows.map((x) => x.steps));
  const calls = r.rows.map((x) => x.coingecko_calls);
  return `| ${r.name} | ${r.rows.length} | ${count(r, "complete")} | ${count(r, "partial")} | ${count(r, "failed")} | ${ms(pct(d.db, 50))} | ${ms(pct(d.db, 95))} | ${ms(pct(d.client, 95))} | ${cg.peakPerMinute} | ${sol.peakPerSecond} | ${cg.requests} / ${sol.requests} | ${steps} | ${calls.length ? `${Math.min(...calls)}–${Math.max(...calls)}` : "-"} |`;
}

/** The stdout lines: one per scenario, then the run-wide peaks (the gate greps `steady: 20/20` and `peak_cg_rpm: N$`). */
export function summaryLines(results: ScenarioResult[]): string[] {
  const lines = results.map((r) => {
    const ok = count(r, "complete") + count(r, "partial");
    const d = durations(r);
    return `${r.name}: ${ok}/${r.rows.length} complete or partial (complete ${count(r, "complete")}, partial ${count(r, "partial")}, failed ${count(r, "failed")}); p50 ${ms(pct(d.db, 50))}, p95 ${ms(pct(d.db, 95))}`;
  });
  const peakCg = Math.max(...results.map((r) => r.replay.vendors.coingecko.peakPerMinute));
  const peakSol = Math.max(...results.map((r) => r.replay.vendors.solana.peakPerSecond));
  const steps = Math.max(0, ...results.flatMap((r) => r.rows.map((x) => x.steps)));
  return [...lines, `max_steps_per_scan: ${steps}`, `peak_helius_rps: ${peakSol}`, `peak_cg_rpm: ${peakCg}`];
}

function sloSection(results: ScenarioResult[]): string[] {
  const sum = (k: "eligible" | "within_target" | "failed") => results.reduce((n, r) => n + Number(r.slo[k]), 0);
  const eligible = sum("eligible");
  const within = sum("within_target");
  const share = eligible ? ((100 * within) / eligible).toFixed(1) : "-";
  return [
    "## SLO over this run (M4-08 SQL, run verbatim per scenario)",
    "",
    "| Scenario | Eligible | Within 3 min | Failed | % within 3 min |",
    "|---|---|---|---|---|",
    ...results.map((r) => `| ${r.name} | ${r.slo.eligible} | ${r.slo.within_target} | ${r.slo.failed} | ${r.slo.pct_within_3_min ?? "-"} |`),
    `| **all** | ${eligible} | ${within} | ${sum("failed")} | **${share}** |`,
    "",
  ];
}

function callsSection(results: ScenarioResult[]): string[] {
  const steady = results.find((r) => r.name === "steady");
  if (!steady) return [];
  const byWallet = new Map<string, number[]>();
  for (const t of steady.tracked) {
    const row = steady.rows.find((x) => x.id === t.id);
    if (row) byWallet.set(t.wallet, [...(byWallet.get(t.wallet) ?? []), row.coingecko_calls]);
  }
  const kinds = Object.entries(steady.replay.load.cgByKind).sort((a, b) => b[1] - a[1]);
  return [
    "## CoinGecko calls per scan (steady; BL-01 7469460472)",
    "",
    "| Wallet | Transactions | Calls per scan (`scans.cg_calls`) |",
    "|---|---|---|",
    ...[...byWallet.entries()].map(([w, c]) => `| \`${w.slice(0, 8)}…\` | ${steady.rows.find((x) => steady.tracked.find((t) => t.id === x.id)?.wallet === w)?.tx_count ?? "-"} | ${c.join(", ")} |`),
    "",
    `Requests the replay server saw, by endpoint: ${kinds.map(([k, n]) => `${k} ${n}`).join(", ")}.`,
    "",
  ];
}

function detailSection(results: ScenarioResult[]): string[] {
  const out: string[] = ["## Checks", "", "| AC | Result | Measured |", "|---|---|---|"];
  for (const r of results) for (const c of r.checks) out.push(`| ${c.ac} | ${c.pass ? "PASS" : "**FAIL**"} | ${c.detail} |`);
  out.push("");
  for (const r of results) {
    const l = r.replay.load;
    const facts = {
      ...r.extra,
      "429s answered / honoured / early / never retried": `${l.throttled} / ${l.retriesHonoured} / ${l.retriesEarly} / ${l.pendingAtEnd}`,
      "unrecorded requests (answered 404, counted)": `${r.replay.vendors.coingecko.unrecorded} CoinGecko (${r.replay.unrecorded.length} distinct), ${r.replay.vendors.solana.unrecorded} Helius`,
    };
    out.push(`### ${r.name}: ${r.description}`, "", ...Object.entries(facts).map(([k, v]) => `- ${k}: ${v}`));
    if (l.earlyExamples.length) out.push(`- early examples: ${l.earlyExamples.join("; ")}`);
    const kinds = new Map<string, number>();
    for (const u of r.replay.unrecorded) {
      const k = u.replace(/\?.*$/, "").replace(/[1-9A-HJ-NP-Za-km-z]{32,44}(,[1-9A-HJ-NP-Za-km-z]{32,44})*/g, "<id>");
      kinds.set(k, (kinds.get(k) ?? 0) + 1);
    }
    for (const [k, n] of [...kinds.entries()].sort((a, b) => b[1] - a[1])) out.push(`- unrecorded: ${n} distinct \`${k}\``);
    out.push("");
  }
  return out;
}

export function renderReport(results: ScenarioResult[], meta: RunMeta): string {
  const lat = REAL_LATENCY!;
  return [
    "# Load test of the scan pipeline (M4-07)",
    "",
    "> Generated by `pnpm test:load` (`tests/load/scan-load.ts`). Do not edit by hand: re-run it.",
    "",
    `- **Commit:** \`${meta.sha}\`${meta.dirty ? " (with uncommitted changes)" : ""} · **Run:** ${meta.startedAt} → ${meta.finishedAt}`,
    "- **Stack:** the real app (`next dev`, Vercel Workflow Local World) on a local docker Postgres, every vendor call answered by the M4-06 replay server (`tests/e2e/replay-server.ts`) from recorded responses. No key, no live call.",
    `- **Wallets:** ${LOAD_WALLETS.map((w) => `\`${w.slice(0, 8)}…\``).join(", ")} (recorded Helius history and CoinGecko responses), cycled over 20 users. Each user posts from its own IP. The harness renames each created scan's dedupe key in the test database so the next user of the same wallet starts a new scan.`,
    "- **Recording gaps:** the recordings hold one cold scan of this wallet. Concurrent scans share the market cache, so later scans skip swaps an earlier scan cached and ask for windows that were never recorded. The replay server answers those 404 (no retry, no breaker) and counts them below; the scan then tries its next price tier. That is why most scans make more calls than the recorded path (see \"CG calls per scan\"): the CoinGecko load here is higher than a live run of the same scans, and the durations are pessimistic.",
    `- **Latency** (replay server, seeded lognormal): CoinGecko median ${lat.coingecko!.medianMs} ms / p95 ${lat.coingecko!.p95Ms} ms, Helius median ${lat.solana!.medianMs} ms / p95 ${lat.solana!.p95Ms} ms (sources in \`tests/load/scenarios.ts\`).`,
    `- **Warm-up:** ${meta.warmup} Each scenario then starts with empty tables (scans, caches, rate buckets).`,
    "",
    "## Numbers",
    "",
    "| Scenario | Scans | Complete | Partial | Failed | p50 (`duration_ms`) | p95 (`duration_ms`) | p95 (post → seen done) | Peak CoinGecko / 60 s | Peak Helius / 1 s | Requests CG / Helius | Max steps | CG calls per scan |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...results.map(scenarioRow),
    "",
    "Limits: CoinGecko 450 requests a minute (shared bucket), Helius 9 a second, 10 workflow steps per scan (ADR 0002). Peaks are counted by the replay server on arrival over sliding windows.",
    "",
    ...detailSection(results),
    ...sloSection(results),
    ...callsSection(results),
    "## Stdout summary",
    "",
    "```",
    ...summaryLines(results),
    "```",
    "",
  ].join("\n");
}
