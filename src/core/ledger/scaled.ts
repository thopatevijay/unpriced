// Token-2022 ScaledUiAmount multipliers (M2-09, M0-05 decision (b)). Pure.
// Stored transaction meta holds the UNSCALED amount (raw / 10^decimals); the multiplier in force at an
// event's block time comes from replaying the mint's UpdateMultiplier history. The multiplier is
// display-only (share count): pricing stays on the unscaled unit, as CoinGecko quotes it.
// Multipliers are decimal strings applied as exact rationals; nothing here is ever a float.
import { canonicalDecimal, formatScaled, parseDecimal } from "../decimal";
import { parseRawAmount } from "../amount";
import { parsedInstructions, str, TOKEN_PROGRAMS } from "./instructions";
import type { LedgerTransaction } from "./transaction";
import type { Leg, WalletEvent } from "./types";

/** A mint's `ScaledUiAmountConfig`, as read from the mint account. Timestamps are unix seconds. */
export interface ScaledConfig {
  multiplier: string;
  newMultiplier: string;
  newMultiplierEffectiveTimestamp: number;
}

/** One `updateMultiplier` instruction. `order` is its position among the transaction's instructions. */
export interface MultiplierUpdate {
  mint: string;
  signature: string;
  slot: number;
  blockTime: number;
  order: number;
  multiplier: string;
  effectiveTimestamp: number;
}

/** Where a multiplier comes from: an update instruction, the issuer's re-assertion, or the mint account. */
export interface MultiplierSource {
  kind: "update" | "reassertion" | "mint_config";
  signature: string | null;
  slot: number | null;
  effectiveTimestamp: number;
}

export interface ResolvedMultiplier {
  multiplier: string;
  source: MultiplierSource;
}

/**
 * A mint's replayable history. `updates` holds every update in slots `[coveredFromSlot, coveredToSlot]`;
 * `current` is the mint config read at `coveredToSlot` or later, the cross-check for the replay.
 */
export interface MultiplierTimeline {
  mint: string;
  coveredFromSlot: number;
  coveredToSlot: number;
  updates: readonly MultiplierUpdate[];
  current: ScaledConfig | null;
}

/**
 * Per scan: every mint known to carry the ScaledUiAmount extension, with its timeline, or `null` when
 * its history could not be read (its legs then stay needs_review "scaled_token").
 */
export type ScaledMints = ReadonlyMap<string, MultiplierTimeline | null>;

/** Display amount: trunc(raw x multiplier) / 10^decimals, Token-2022's rule, computed exactly. */
export function scaledUiAmount(raw: string, decimals: number, multiplier: string): string {
  const m = parseDecimal(multiplier);
  return formatScaled((parseRawAmount(raw) * m.digits) / 10n ** BigInt(m.scale), decimals);
}

/** The `updateMultiplier` instructions of one transaction (top level and inner), in execution order. */
export function multiplierUpdatesOf(tx: LedgerTransaction): MultiplierUpdate[] {
  const signature = tx.transaction.signatures[0] ?? "";
  const updates = parsedInstructions(tx).filter((ix) => TOKEN_PROGRAMS.has(ix.program) && ix.type === "updateMultiplier");
  if (updates.length > 0 && (tx.blockTime === null || tx.blockTime === undefined)) {
    throw new RangeError(`updateMultiplier without a block time: ${signature}`);
  }
  return updates.map((ix, order) => {
    const mint = str(ix.info, "mint");
    const multiplier = str(ix.info, "newMultiplier");
    const effective = ix.info.newMultiplierTimestamp;
    if (!mint || !multiplier || typeof effective !== "number" || !Number.isSafeInteger(effective)) {
      throw new RangeError(`malformed updateMultiplier in ${signature}`);
    }
    return { mint, signature, slot: tx.slot, blockTime: tx.blockTime ?? 0, order, multiplier: canonicalDecimal(multiplier), effectiveTimestamp: effective };
  });
}

interface ReplayState {
  multiplier: ResolvedMultiplier | null;
  next: ResolvedMultiplier | null;
  nextAt: number;
}

const inForce = (s: ReplayState, t: number): ResolvedMultiplier | null => (t >= s.nextAt ? s.next : s.multiplier);

/** Token-2022 UpdateMultiplier: roll a due pending value, then apply (now if due, else schedule). */
function applyUpdate(s: ReplayState, u: MultiplierUpdate, kind: MultiplierSource["kind"]): ReplayState {
  const value = { multiplier: u.multiplier, source: { kind, signature: u.signature, slot: u.slot, effectiveTimestamp: u.effectiveTimestamp } };
  return { multiplier: u.blockTime >= u.effectiveTimestamp ? value : inForce(s, u.blockTime), next: value, nextAt: u.effectiveTimestamp };
}

const UNKNOWN: ReplayState = { multiplier: null, next: null, nextAt: Number.MAX_SAFE_INTEGER };

const byOrder = (a: MultiplierUpdate, b: MultiplierUpdate) => a.slot - b.slot || a.order - b.order;

/**
 * The state before the first recorded update. The issuer's update transaction first re-asserts the
 * multiplier in force with its original timestamp (M0-05: SNDKx "1"@0, GOOGLx "1.00237…"@1788481800),
 * then schedules the next. Only that shape seeds a state; anything else leaves it unknown.
 */
function seedState(updates: readonly MultiplierUpdate[]): ReplayState {
  const [first, second] = updates;
  if (!first || !second || second.signature !== first.signature || first.effectiveTimestamp > first.blockTime) return UNKNOWN;
  // In force from its own timestamp only; before that the history is missing.
  const value = { multiplier: first.multiplier, source: { kind: "reassertion" as const, signature: first.signature, slot: first.slot, effectiveTimestamp: first.effectiveTimestamp } };
  return { multiplier: null, next: value, nextAt: first.effectiveTimestamp };
}

const sameConfig = (s: ReplayState, c: ScaledConfig): boolean =>
  s.multiplier?.multiplier === canonicalDecimal(c.multiplier) &&
  s.next?.multiplier === canonicalDecimal(c.newMultiplier) &&
  s.nextAt === c.newMultiplierEffectiveTimestamp;

/** The multiplier in force for an event at `slot` / `blockTime` (unix s), or null when history cannot tell. */
export function multiplierAt(tl: MultiplierTimeline, slot: number, blockTime: number): ResolvedMultiplier | null {
  if (slot < tl.coveredFromSlot || slot > tl.coveredToSlot) return null;
  const updates = tl.updates.filter((u) => u.mint === tl.mint).sort(byOrder);
  if (updates.some((u) => u.slot === slot)) return null; // order within the block is unknown
  if (updates.length === 0) {
    if (!tl.current) return null;
    const c = tl.current;
    const at = (m: string): ResolvedMultiplier => ({ multiplier: canonicalDecimal(m), source: { kind: "mint_config", signature: null, slot: null, effectiveTimestamp: c.newMultiplierEffectiveTimestamp } });
    return blockTime >= c.newMultiplierEffectiveTimestamp ? at(c.newMultiplier) : at(c.multiplier);
  }
  const all = updates.reduce((s, u) => applyUpdate(s, u, "update"), UNKNOWN);
  const lastSlot = updates[updates.length - 1]!.slot;
  if (tl.current && slot > lastSlot && !sameConfig(all, tl.current)) return null; // replay disagrees with the mint
  const before = updates.filter((u) => u.slot < slot);
  const state = before.length === 0 ? seedState(updates) : before.reduce((s, u) => applyUpdate(s, u, "update"), UNKNOWN);
  return inForce(state, blockTime);
}

/**
 * Sets `uiMultiplier` on every leg of a ScaledUiAmount mint and records the source in
 * `notes.scaled_multiplier`. A leg whose multiplier cannot be established keeps `null` and is listed in
 * `notes.scaled_unresolved` (pricing maps it to needs_review "scaled_token"). Other legs keep `null`.
 */
export function applyScaledMultipliers(event: WalletEvent, scaled: ScaledMints): WalletEvent {
  const resolved: { n: number; multiplier: string; source: MultiplierSource }[] = [];
  const unresolved: number[] = [];
  const blockTime = event.blockTime.getTime() / 1000;
  const legs = event.legs.map((leg): Leg => {
    if (!scaled.has(leg.mint)) return leg;
    const tl = scaled.get(leg.mint) ?? null;
    const hit = tl ? multiplierAt(tl, event.slot, blockTime) : null;
    if (!hit) {
      unresolved.push(leg.n);
      return { ...leg, uiMultiplier: null };
    }
    resolved.push({ n: leg.n, ...hit });
    return { ...leg, uiMultiplier: hit.multiplier };
  });
  if (resolved.length === 0 && unresolved.length === 0) return event;
  const notes: Record<string, unknown> = { ...(event.notes ?? {}) };
  if (resolved.length > 0) notes.scaled_multiplier = resolved;
  if (unresolved.length > 0) notes.scaled_unresolved = unresolved;
  return { ...event, legs, notes };
}
