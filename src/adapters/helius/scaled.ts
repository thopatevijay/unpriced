// Token-2022 ScaledUiAmount reads through Helius (M2-09, decision (b) of M0-05). Two reads:
//   1. the mint account (`getAccountInfo` jsonParsed, 1 credit): does the mint carry the extension, and
//      what is its config now (the replay's cross-check);
//   2. the UpdateMultiplier history: gTFA `full` on the scaled-UI authority, ascending over a slot range.
//      Issuers share one authority across many mints (xStocks: S7vYFF…), so this costs about 100 credits
//      per day of history (BL-01 7438671394): callers bound the range to the scan's own events.
// Both go through the shared bucket and retries of the Helius client. Core replays; this only reads.
import { z } from "zod";
import { multiplierUpdatesOf, type MultiplierTimeline, type MultiplierUpdate, type ScaledConfig } from "@/core/ledger/scaled";
import { HeliusError, type HeliusAccountReader, type HeliusHistoryClient } from "./client";

const decimalString = z.string().regex(/^\d+(\.\d+)?$/);

const scaledStateSchema = z.object({
  authority: z.string().nullish(),
  multiplier: decimalString,
  newMultiplier: decimalString,
  newMultiplierEffectiveTimestamp: z.number().int().nonnegative(),
});

const mintAccountSchema = z.object({
  context: z.object({ slot: z.number().int() }),
  value: z
    .object({
      owner: z.string(),
      data: z.object({
        parsed: z.object({
          type: z.string(),
          info: z.object({ extensions: z.array(z.object({ extension: z.string(), state: z.unknown() })).optional() }),
        }),
      }),
    })
    .nullable(),
});

export interface ScaledMintInfo {
  mint: string;
  /** Slot the account was read at. */
  slot: number;
  /** The ScaledUiAmount config, or null when the mint has no such extension. */
  scaled: (ScaledConfig & { authority: string | null }) | null;
  /** InterestBearing mints are out of scope (M2-09): their legs stay needs_review "scaled_token". */
  interestBearing: boolean;
}

/** Parses a jsonParsed `getAccountInfo` result for a mint. */
export function parseMintAccount(mint: string, result: unknown): ScaledMintInfo {
  const parsed = mintAccountSchema.safeParse(result);
  if (!parsed.success || !parsed.data.value || parsed.data.value.data.parsed.type !== "mint") {
    throw new HeliusError("invalid_response", "Helius accountInfo result is not a parsed mint");
  }
  const extensions = parsed.data.value.data.parsed.info.extensions ?? [];
  const raw = extensions.find((e) => e.extension === "scaledUiAmountConfig");
  const state = raw ? scaledStateSchema.safeParse(raw.state) : null;
  if (state && !state.success) throw new HeliusError("invalid_response", "scaledUiAmountConfig failed validation");
  return {
    mint,
    slot: parsed.data.context.slot,
    scaled: state?.success ? { ...state.data, authority: state.data.authority ?? null } : null,
    interestBearing: extensions.some((e) => e.extension === "interestBearingConfig"),
  };
}

/** Reads a mint account through the shared transport. */
export async function readMintAccount(reader: HeliusAccountReader, mint: string): Promise<ScaledMintInfo> {
  const { result } = await reader.accountInfo(mint);
  return parseMintAccount(mint, result);
}

export interface MultiplierHistory {
  updates: MultiplierUpdate[];
  coveredFromSlot: number;
  /** Last slot whose updates are all in `updates`: `toSlot` when the read finished, else earlier. */
  coveredToSlot: number;
  credits: number;
}

export interface HistoryRange {
  authority: string;
  fromSlot: number;
  toSlot: number;
  /** Stops early (history then covers less, and later legs stay needs_review). */
  maxPages: number;
}

/** Pages gTFA `full` on the authority over `[fromSlot, toSlot]` and keeps every updateMultiplier. */
export async function readMultiplierHistory(client: HeliusHistoryClient, range: HistoryRange): Promise<MultiplierHistory> {
  const updates: MultiplierUpdate[] = [];
  let credits = 0;
  let token: string | null = null;
  let lastSlot = range.fromSlot - 1;
  for (let page = 0; page < range.maxPages; page++) {
    const res = await client.full(range.authority, {
      sortOrder: "asc",
      limit: 100,
      paginationToken: token,
      filters: { tokenAccounts: "none", slot: { gte: range.fromSlot, lte: range.toSlot } },
    });
    credits += res.credits;
    for (const item of res.data) {
      updates.push(...multiplierUpdatesOf(item));
      lastSlot = Math.max(lastSlot, item.slot);
    }
    token = res.paginationToken;
    if (token === null) return { updates, coveredFromSlot: range.fromSlot, coveredToSlot: range.toSlot, credits };
  }
  // A page may end inside a slot: only the slots before the last one read are known complete.
  return { updates, coveredFromSlot: range.fromSlot, coveredToSlot: Math.max(range.fromSlot - 1, lastSlot - 1), credits };
}

/**
 * A mint's timeline from its mint account and a history read that ends at the account's slot (read the
 * mint first, then the history with `toSlot = info.slot`). Only then is the config the replay's
 * end state; otherwise it is not used.
 */
export function timelineFor(info: ScaledMintInfo, history: MultiplierHistory): MultiplierTimeline | null {
  if (!info.scaled || info.interestBearing) return null;
  return {
    mint: info.mint,
    coveredFromSlot: history.coveredFromSlot,
    coveredToSlot: history.coveredToSlot,
    updates: history.updates.filter((u) => u.mint === info.mint),
    current: info.slot === history.coveredToSlot ? info.scaled : null,
  };
}
