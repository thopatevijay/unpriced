// Loads the M2-09 ScaledUiAmount fixtures (tests/fixtures/helius/scaled, the M0-05 recordings) and builds
// the timelines the product builds: the mint account read first, then the history up to its read slot.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import { parseMintAccount, timelineFor } from "@/adapters/helius/scaled";
import { normalise } from "@/core/ledger/normalise";
import { applyScaledMultipliers, multiplierUpdatesOf, type MultiplierTimeline, type ScaledMints } from "@/core/ledger/scaled";
import type { WalletEvent } from "@/core/ledger/types";

export const SCALED_DIR = join(process.cwd(), "tests/fixtures/helius/scaled");
export const SNDKX = "Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj";
export const GOOGLX = "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN";
export const TSLAX = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
export const SNDKX_UPDATE = "2Xv66vu8gbE3LnwouQqMhQkNRshQjzqxTzrZCTn6ym6rJcVAP2KZfZHaKvtdRvLdQeCrae4AdxJNEPvmf3UjGWxn";
export const GOOGLX_UPDATE = "4V5J77ryn3JaK268E3idsKDQwbshwZBafW7zdoz7Lkn49KATXPSScKFRD2JQwc13K4QRXEdpejT8kJkhrarthNQE";

export interface RecordedRpc {
  recordedAt: string;
  response: { jsonrpc: string; id: unknown; result: unknown };
}

export const recorded = (file: string): RecordedRpc => JSON.parse(readFileSync(join(SCALED_DIR, file), "utf8")) as RecordedRpc;
export const tx = (file: string): GtfaFullItem => gtfaFullItemSchema.parse(recorded(file).response.result);

export function timelineOf(mint: string, mintFile: string, updateFile: string, fromSlot: number): MultiplierTimeline {
  const info = parseMintAccount(mint, recorded(mintFile).response.result);
  const history = { updates: multiplierUpdatesOf(tx(updateFile)), coveredFromSlot: fromSlot, coveredToSlot: info.slot, credits: 0 };
  const tl = timelineFor(info, history);
  if (!tl) throw new Error(`${mint}: no timeline`);
  return tl;
}

/** History covers each mint from its earliest recorded transaction to the mint read (M0-05's search). */
export const scaledMints = (): ScaledMints =>
  new Map([
    [SNDKX, timelineOf(SNDKX, "mint-sndkx-jsonparsed.json", "tx-sndkx-update-multiplier.json", tx("tx-sndkx-before.json").slot)],
    [GOOGLX, timelineOf(GOOGLX, "mint-googlx-jsonparsed.json", "tx-googlx-update-multiplier.json", tx("tx-googlx-update-multiplier.json").slot)],
  ]);

/** Real wallets with a ScaledUiAmount trade leg in each recorded swap (the pool vault owner, or the trader). */
export const SWAPS = [
  { file: "tx-sndkx-before.json", owner: "8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ", mint: SNDKX, multiplier: "1", source: SNDKX_UPDATE, kind: "reassertion" },
  { file: "tx-sndkx-pending.json", owner: "8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ", mint: SNDKX, multiplier: "1", source: SNDKX_UPDATE, kind: "update" },
  { file: "tx-sndkx-after.json", owner: "8i7eHkYWCT6drxktZVSbJYHgbFjeYyz1q9mJRkvSokMQ", mint: SNDKX, multiplier: "8", source: SNDKX_UPDATE, kind: "update" },
  { file: "tx-googlx-before.json", owner: "52Xv94zeTfMhnv9Ns88bWkhpYQdDpKinmJkQYZwkBaiR", mint: GOOGLX, multiplier: "1.0023772500603487", source: GOOGLX_UPDATE, kind: "update" },
  { file: "tx-googlx-after.json", owner: "Bh3njVo6i3UjgmaevEQMGoidphcueNjoPqGkYLbthzV5", mint: GOOGLX, multiplier: "1.0029181453141018", source: GOOGLX_UPDATE, kind: "update" },
] as const;

export const eventOf = (file: string, owner: string, scaled: ScaledMints = scaledMints()): WalletEvent =>
  applyScaledMultipliers(normalise(tx(file), owner)[0]!, scaled);
