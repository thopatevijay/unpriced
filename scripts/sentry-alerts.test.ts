import { describe, expect, it } from "vitest";
import { desiredAlerts, planAlerts, type ExistingAlert } from "./sentry-alerts";

const want = desiredAlerts("42", "1001");

/** What Sentry returns for an alert this script created: ours plus ids, dates and numeric ids as strings or numbers. */
const asReturned = (id: string, i: number): ExistingAlert => {
  const w = want[i]!;
  return {
    ...w,
    id,
    dateCreated: "2026-12-08T00:00:00Z",
    detectorIds: [1001],
    triggers: { ...w.triggers, id: "7", organizationId: "1", actions: [], conditions: w.triggers.conditions.map((c, n) => ({ ...c, id: String(n) })) },
    actionFilters: w.actionFilters.map((f) => ({
      ...f,
      id: "8",
      conditions: f.conditions.map((c) => ({ ...c, id: "9" })),
      actions: f.actions.map((a) => ({ ...a, id: "10", config: { ...a.config, targetIdentifier: 42 } })),
    })),
  } as unknown as ExistingAlert;
};

describe("sentry-alerts plan", () => {
  it("three alerts, one per check tag, each emailing the owner, on the issue-stream detector", () => {
    expect(want.map((a) => (a.actionFilters[0]?.conditions[0]?.comparison as { value: string }).value)).toEqual([
      "scan_failed",
      "slo_breach",
      "cg_credit_threshold",
    ]);
    expect(want.every((a) => a.actionFilters[0]?.actions[0]?.config.targetIdentifier === "42" && a.detectorIds[0] === "1001")).toBe(true);
  });

  it("creates every alert on an org with none of ours, leaves others alone", () => {
    expect(planAlerts(want, [{ id: "9", name: "Send a notification for high priority issues" }]).map((p) => p.action)).toEqual(["create", "create", "create"]);
  });

  it("a second run against what Sentry returned changes nothing", () => {
    expect(planAlerts(want, want.map((_, i) => asReturned(String(i + 1), i))).map((p) => p.action)).toEqual(["unchanged", "unchanged", "unchanged"]);
  });

  it("updates an alert whose filter or frequency drifted", () => {
    const existing = want.map((_, i) => asReturned(String(i + 1), i));
    existing[0] = { ...existing[0]!, actionFilters: [] };
    existing[2] = { ...existing[2]!, config: { frequency: 60 } };
    expect(planAlerts(want, existing).map((p) => p.action)).toEqual(["update", "unchanged", "update"]);
  });
});
