import { describe, expect, it } from "vitest";
import {
  assertTransition,
  canTransition,
  IllegalTransitionError,
  RUNNING_STATUSES,
  STEP_STATUS,
} from "@/core/scans/state";
import { SCAN_STATUSES, type ScanStatus } from "@/core/scans/types";

// Every legal edge of the state machine, written out by hand (not derived from the implementation).
const LEGAL: ReadonlyArray<readonly [ScanStatus, ScanStatus]> = [
  ["queued", "reading"],
  ["reading", "pricing"],
  ["pricing", "recording"],
  ["recording", "complete"],
  // M3-01: a recording request failed; the records name the gaps.
  ["recording", "partial"],
  ["reading", "waiting_for_data"],
  ["pricing", "waiting_for_data"],
  ["recording", "waiting_for_data"],
  ["waiting_for_data", "reading"],
  ["waiting_for_data", "pricing"],
  ["waiting_for_data", "recording"],
  ["queued", "failed"],
  ["reading", "failed"],
  ["pricing", "failed"],
  ["recording", "failed"],
  ["waiting_for_data", "failed"],
];

const key = (from: ScanStatus, to: ScanStatus) => `${from}→${to}`;
const legalKeys = new Set(LEGAL.map(([f, t]) => key(f, t)));
const ALL_PAIRS = SCAN_STATUSES.flatMap((from) => SCAN_STATUSES.map((to) => [from, to] as const));
const ILLEGAL = ALL_PAIRS.filter(([f, t]) => !legalKeys.has(key(f, t)));

describe("scan state machine (M1-02)", () => {
  it.each(LEGAL)("allows %s → %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it.each([
    ["complete", "reading"],
    ["complete", "failed"],
    ["partial", "failed"],
    ["partial", "recording"],
    ["pricing", "partial"],
    ["failed", "queued"],
    ["failed", "reading"],
    ["queued", "pricing"],
    ["queued", "complete"],
    ["reading", "queued"],
    ["pricing", "reading"],
    ["recording", "pricing"],
    ["queued", "waiting_for_data"],
    ["waiting_for_data", "complete"],
    ["reading", "reading"],
  ] as const)("rejects %s → %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => assertTransition(from, to)).toThrow(IllegalTransitionError);
    expect(() => assertTransition(from, to)).toThrow(`illegal scan transition ${from} → ${to}`);
  });

  it("rejects every pair outside the legal table (exhaustive)", () => {
    expect(ILLEGAL.length).toBe(SCAN_STATUSES.length ** 2 - LEGAL.length);
    for (const [from, to] of ILLEGAL) expect(canTransition(from, to), key(from, to)).toBe(false);
  });

  it("terminal states have no way out", () => {
    for (const to of SCAN_STATUSES) {
      expect(canTransition("complete", to)).toBe(false);
      expect(canTransition("partial", to)).toBe(false);
      expect(canTransition("failed", to)).toBe(false);
    }
  });

  it("maps each workflow step to a running status, in order", () => {
    expect(Object.values(STEP_STATUS)).toEqual([...RUNNING_STATUSES]);
    expect(STEP_STATUS).toEqual({ read: "reading", price: "pricing", record: "recording" });
  });
});
