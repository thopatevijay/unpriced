// Ledger domain types (architecture §2): the wallet's own transactions as events and legs.
// Amounts are raw u64 base-10 strings plus decimals; never floats (see src/core/amount.ts).

export const EVENT_KINDS = [
  "swap",
  "transfer_in",
  "transfer_out",
  "airdrop_like",
  "fee",
  "tip",
  "rent_deposit",
  "rent_refund",
  "close",
  "failed_tx",
  "spam",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const LEG_DIRECTIONS = ["in", "out"] as const;
export type LegDirection = (typeof LEG_DIRECTIONS)[number];

/** Own fill uses `trade` legs only; fee, tip, rent and platform-fee legs are excluded. */
export const LEG_ROLES = ["trade", "fee", "tip", "rent", "platform_fee"] as const;
export type LegRole = (typeof LEG_ROLES)[number];

/** Where a scan's history read stands (M1-03): counting, reading pages, or finished. */
export const READ_PHASES = ["preflight", "reading", "done"] as const;
export type ReadPhase = (typeof READ_PHASES)[number];

export interface Leg {
  /** Position of the leg within its event, from 0. */
  n: number;
  mint: string;
  /** u64 as a base-10 string. */
  rawAmount: string;
  decimals: number;
  direction: LegDirection;
  /** Token-2022 scaled-UI multiplier as a decimal string; display only, never enters a price. */
  uiMultiplier: string | null;
  role: LegRole;
}

export interface WalletEvent {
  signature: string;
  /** Instruction index within the transaction (natural key with scan and signature). */
  ixIndex: number;
  slot: number;
  blockTime: Date;
  kind: EventKind;
  /** Structured notes, e.g. a Token-2022 transfer-fee note. */
  notes: Record<string, unknown> | null;
  legs: Leg[];
}
