// Creates or updates the project's Sentry alerts (M4-08), through Sentry's Monitors & Alerts API: an alert is a
// "workflow" (`/organizations/{org}/workflows/`) attached to the project's issue-stream detector. (The legacy
// `/projects/{org}/{project}/rules/` endpoint answers 404.) Idempotent: an alert is matched by name, created when
// missing, updated only when it differs, and a run that changes nothing prints "no changes".
//
//   pnpm tsx scripts/sentry-alerts.ts
//
// Reads SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT (and optional SENTRY_URL) from the environment; a `.env` in the
// working directory is loaded into this process only, never printed. The token needs alerts:write + org:read (P-17).
// Each alert emails the token's owner. Prints alert ids, names, conditions and actions; never the token.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const RULE_PREFIX = "Unpriced · ";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

interface Condition {
  type: string;
  comparison: Json;
  conditionResult: boolean;
}

interface Action {
  type: "email";
  integrationId: null;
  data: Record<string, Json>;
  config: { targetType: "user"; targetIdentifier: string; targetDisplay: null };
  status: "active";
}

export interface AlertSpec {
  name: string;
  enabled: boolean;
  environment: string | null;
  /** Minutes between two notifications for the same issue. */
  config: { frequency: number };
  detectorIds: string[];
  triggers: { logicType: "any-short"; conditions: Condition[] };
  actionFilters: Array<{ logicType: "all"; conditions: Condition[]; actions: Action[] }>;
}

/** An alert as Sentry returns it: ours plus ids, dates and other keys it adds. */
export type ExistingAlert = { id: string | number; name: string } & Record<string, unknown>;

/** The alerts M4-08 owns. Each matches one `check` tag (src/adapters/logging/scan-alerts.ts, key-usage-env.ts). */
export function desiredAlerts(ownerUserId: string, issueStreamDetectorId: string): AlertSpec[] {
  const alert = (name: string, check: string): AlertSpec => ({
    name: `${RULE_PREFIX}${name}`,
    enabled: true,
    environment: null,
    config: { frequency: 5 },
    detectorIds: [issueStreamDetectorId],
    triggers: {
      logicType: "any-short",
      conditions: [
        { type: "first_seen_event", comparison: true, conditionResult: true },
        { type: "regression_event", comparison: true, conditionResult: true },
      ],
    },
    actionFilters: [
      {
        logicType: "all",
        conditions: [{ type: "tagged_event", comparison: { key: "check", match: "eq", value: check }, conditionResult: true }],
        actions: [
          { type: "email", integrationId: null, data: {}, config: { targetType: "user", targetIdentifier: ownerUserId, targetDisplay: null }, status: "active" },
        ],
      },
    ],
  });
  return [
    alert("scan failed", "scan_failed"),
    alert("SLO breach (scans within 3 min < 95%)", "slo_breach"),
    alert("CoinGecko credit 50%/80% used", "cg_credit_threshold"),
  ];
}

/** Stable JSON with sorted keys; numbers and numeric strings compare equal (Sentry returns ids as either). */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canon(x)}`).join(",")}}`;
  }
  return typeof v === "number" ? JSON.stringify(String(v)) : JSON.stringify(v ?? null);
}

const pickCondition = (c: unknown) => {
  const x = (c ?? {}) as Record<string, unknown>;
  return { type: x.type, comparison: x.comparison, conditionResult: x.conditionResult };
};
const pickAction = (a: unknown) => {
  const x = (a ?? {}) as Record<string, unknown>;
  const config = (x.config ?? {}) as Record<string, unknown>;
  return { type: x.type, data: x.data ?? {}, targetType: config.targetType, targetIdentifier: config.targetIdentifier, status: x.status };
};

/** The parts this script sets, in a comparable shape; ids, dates and Sentry's own keys are dropped. */
export function normalise(a: AlertSpec | ExistingAlert): string {
  const triggers = (a.triggers ?? {}) as Record<string, unknown>;
  const filters = (Array.isArray(a.actionFilters) ? a.actionFilters : []) as Array<Record<string, unknown>>;
  return canon({
    name: a.name,
    enabled: a.enabled,
    environment: a.environment ?? null,
    frequency: ((a.config ?? {}) as Record<string, unknown>).frequency,
    detectorIds: [...((a.detectorIds ?? []) as unknown[])].map(String).sort(),
    triggerLogic: triggers.logicType,
    triggers: ((triggers.conditions ?? []) as unknown[]).map(pickCondition),
    filters: filters.map((f) => ({
      logicType: f.logicType,
      conditions: ((f.conditions ?? []) as unknown[]).map(pickCondition),
      actions: ((f.actions ?? []) as unknown[]).map(pickAction),
    })),
  });
}

export type Plan = { action: "create"; want: AlertSpec } | { action: "update" | "unchanged"; want: AlertSpec; id: string };

export function planAlerts(want: AlertSpec[], existing: ExistingAlert[]): Plan[] {
  return want.map((w) => {
    const have = existing.find((e) => e.name === w.name);
    if (!have) return { action: "create", want: w };
    return { action: normalise(have) === normalise(w) ? "unchanged" : "update", want: w, id: String(have.id) };
  });
}

export function describeAlert(id: string, a: AlertSpec): string {
  const check = a.actionFilters.flatMap((f) => f.conditions).map((c) => `tag ${canon(c.comparison)}`).join(", ");
  return [
    `  id=${id} name="${a.name}"`,
    `    condition: (first seen OR regression) AND ${check}; env=${a.environment ?? "all"}; detector=issue stream ${a.detectorIds.join(",")}; at most every ${a.config.frequency} min per issue`,
    "    action: email the owner (targetType user)",
  ].join("\n");
}

interface Env {
  token: string;
  org: string;
  project: string;
  base: string;
}

function loadEnv(): Env {
  const file = resolve(".env");
  if (existsSync(file)) process.loadEnvFile(file);
  const token = process.env.SENTRY_AUTH_TOKEN?.trim() ?? "";
  const org = process.env.SENTRY_ORG?.trim() ?? "";
  const project = process.env.SENTRY_PROJECT?.trim() ?? "";
  if (!token || !org || !project) throw new Error("SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT must be set (P-16, P-17)");
  return { token, org, project, base: (process.env.SENTRY_URL?.trim() || "https://sentry.io").replace(/\/$/, "") };
}

/** One Sentry API call: 15 s timeout, up to 3 attempts on 429/5xx with jittered backoff. Errors carry no token. */
async function api<T>(env: Env, method: string, path: string, body?: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${env.base}/api/0${path}`, {
      method,
      headers: { authorization: `Bearer ${env.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return (await res.json()) as T;
    const retry = res.status === 429 || res.status >= 500;
    if (!retry || attempt >= 3) throw new Error(`Sentry ${method} ${path} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 250));
  }
}

/** The token's user (the owner) and the project's issue-stream detector. Ids are used, never printed except the detector. */
async function resolveTargets(env: Env): Promise<{ userId: string; projectId: string; detectorId: string }> {
  const me = await api<{ id?: string | number }>(env, "GET", "/users/me/");
  if (me.id === undefined) throw new Error("could not resolve the token owner's Sentry user");
  const project = await api<{ id: string }>(env, "GET", `/projects/${env.org}/${env.project}/`);
  const detectors = await api<Array<{ id: string; type: string; projectId: string }>>(env, "GET", `/organizations/${env.org}/detectors/?project=${project.id}`);
  const stream = detectors.find((d) => d.type === "issue_stream" && String(d.projectId) === String(project.id));
  if (!stream) throw new Error("the project has no issue_stream detector");
  return { userId: String(me.id), projectId: String(project.id), detectorId: String(stream.id) };
}

async function main(): Promise<void> {
  const env = loadEnv();
  const { userId, projectId, detectorId } = await resolveTargets(env);
  const path = `/organizations/${env.org}/workflows/`;
  const existing = await api<ExistingAlert[]>(env, "GET", `${path}?project=${projectId}`);
  const plans = planAlerts(desiredAlerts(userId, detectorId), existing);
  for (const p of plans) {
    if (p.action === "create") {
      const made = await api<{ id: string }>(env, "POST", path, p.want);
      console.log(`created\n${describeAlert(String(made.id), p.want)}`);
    } else if (p.action === "update") {
      await api(env, "PUT", `${path}${p.id}/`, { ...p.want, id: p.id });
      console.log(`updated\n${describeAlert(p.id, p.want)}`);
    } else {
      console.log(`unchanged\n${describeAlert(p.id, p.want)}`);
    }
  }
  const changed = plans.filter((p) => p.action !== "unchanged").length;
  console.log(changed === 0 ? `no changes (${plans.length} alerts already up to date)` : `${changed} of ${plans.length} alerts changed`);
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename);
if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
