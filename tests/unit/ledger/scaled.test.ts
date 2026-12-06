// M2-09: Token-2022 ScaledUiAmount multipliers on real recorded transactions (tests/fixtures/helius/scaled,
// the M0-05 recordings). Decision (b): stored meta amounts are unscaled; the multiplier in force at an
// event's block time is replayed from UpdateMultiplier history and cross-checked against the mint config.
import { amountToUiAmountForScaledUiAmountMintWithoutSimulation } from "@solana-program/token-2022";
import { describe, expect, it } from "vitest";
import { createHeliusAccountReader, createHeliusClient } from "@/adapters/helius/client";
import { parseMintAccount, readMintAccount, readMultiplierHistory } from "@/adapters/helius/scaled";
import { formatRawAmount } from "@/core/amount";
import { normalise } from "@/core/ledger/normalise";
import { applyScaledMultipliers, multiplierAt, multiplierUpdatesOf, scaledUiAmount } from "@/core/ledger/scaled";
import { replayFetch, WALLET_SCRIPTS } from "../../helpers/helius-replay";
import { loadCase } from "../../helpers/ledger-cases";
import { eventOf, GOOGLX, recorded, scaledMints, SNDKX, SWAPS, TSLAX, tx } from "../../helpers/scaled-fixtures";

describe("multiplier replay on real ScaledUiAmount mints (AC1)", () => {
  it("reads both updateMultiplier instructions of each issuer transaction", () => {
    expect(multiplierUpdatesOf(tx("tx-sndkx-update-multiplier.json")).map((u) => [u.multiplier, u.effectiveTimestamp])).toEqual([["1", 0], ["8", 1795167000]]);
    expect(multiplierUpdatesOf(tx("tx-googlx-update-multiplier.json")).map((u) => [u.multiplier, u.effectiveTimestamp])).toEqual([
      ["1.0023772500603487", 1788481800],
      ["1.0029181453141018", 1796434200],
    ]);
  });

  it("the transaction before each change gets the old multiplier and the one after gets the new one", () => {
    for (const s of SWAPS) {
      const ev = eventOf(s.file, s.owner);
      const leg = ev.legs.find((l) => l.mint === s.mint && l.role === "trade")!;
      expect(leg.uiMultiplier, s.file).toBe(s.multiplier);
      expect(ev.notes?.scaled_multiplier, s.file).toEqual([{ n: leg.n, multiplier: s.multiplier, source: expect.objectContaining({ kind: s.kind, signature: s.source }) }]);
      expect(ev.notes?.scaled_unresolved, s.file).toBeUndefined();
    }
  });

  it("compares the effective timestamp with the event's block time, not the update transaction's", () => {
    const pending = tx("tx-sndkx-pending.json");
    const update = tx("tx-sndkx-update-multiplier.json");
    expect(pending.slot).toBeGreaterThan(update.slot);
    expect(pending.blockTime).toBeLessThan(1795167000);
    expect(multiplierAt(scaledMints().get(SNDKX)!, pending.slot, pending.blockTime!)?.multiplier).toBe("1");
  });

  it("UI amounts (shares) equal Token-2022's own rule and the recorded RPC values", () => {
    const values: string[] = [];
    for (const s of SWAPS) {
      const ev = eventOf(s.file, s.owner);
      const leg = ev.legs.find((l) => l.mint === s.mint && l.role === "trade")!;
      const ui = scaledUiAmount(leg.rawAmount, leg.decimals, leg.uiMultiplier!);
      const reference = amountToUiAmountForScaledUiAmountMintWithoutSimulation(BigInt(leg.rawAmount), leg.decimals, Number(leg.uiMultiplier));
      expect(ui, s.file).toBe(reference);
      values.push(`${s.file} ${leg.rawAmount} ${formatRawAmount(leg.rawAmount, leg.decimals)} x${leg.uiMultiplier} = ${ui}`);
    }
    expect(values).toEqual([
      "tx-sndkx-before.json 32209 0.00032209 x1 = 0.00032209",
      "tx-sndkx-pending.json 64619 0.00064619 x1 = 0.00064619",
      "tx-sndkx-after.json 61422 0.00061422 x8 = 0.00491376",
      "tx-googlx-before.json 55755455 0.55755455 x1.0023772500603487 = 0.55887999",
      "tx-googlx-after.json 7179193 0.07179193 x1.0029181453141018 = 0.07200142",
    ]);
  });

  it("the recorded live balances (multiplier at read time) are reproduced exactly", () => {
    for (const [file, mint] of [["balance-sndkx-pool-vault.json", SNDKX], ["balance-googlx-pool-vault.json", GOOGLX]] as const) {
      const fx = recorded(file);
      const v = (fx.response.result as { value: { amount: string; decimals: number; uiAmountString: string } }).value;
      const tl = scaledMints().get(mint)!;
      const m = multiplierAt(tl, tl.coveredToSlot, Math.floor(Date.parse(fx.recordedAt) / 1000))!;
      expect(scaledUiAmount(v.amount, v.decimals, m.multiplier), file).toBe(v.uiAmountString);
    }
  });

  it("stored meta amounts stay unscaled: the leg's raw amount is the meta delta", () => {
    const leg = eventOf("tx-sndkx-after.json", SWAPS[2].owner).legs.find((l) => l.mint === SNDKX)!;
    expect(leg).toMatchObject({ rawAmount: "61422", decimals: 8, uiMultiplier: "8" });
  });
});

describe("Token-2022 mint without the extension (AC2)", () => {
  it("keeps ui_multiplier null and returns the event unchanged", () => {
    const c = loadCase("token2022-transfer-fee");
    const [event] = normalise(c.tx, c.owner, c.ctx);
    const t22 = event!.legs.filter((l) => l.mint !== "So11111111111111111111111111111111111111112");
    expect(t22.length).toBeGreaterThan(0);
    const out = applyScaledMultipliers(event!, scaledMints());
    expect(out).toBe(event);
    expect(out.legs.every((l) => l.uiMultiplier === null)).toBe(true);
  });
});

describe("missing multiplier history (AC3)", () => {
  it("a scaled mint with no history read keeps null and is listed as unresolved", () => {
    const ev = eventOf("tx-sndkx-after.json", SWAPS[2].owner, new Map([[SNDKX, null]]));
    const leg = ev.legs.find((l) => l.mint === SNDKX)!;
    expect(leg.uiMultiplier).toBeNull();
    expect(ev.notes?.scaled_unresolved).toEqual([leg.n]);
  });

  it("an event outside the history's covered slots is unresolved", () => {
    const tl = scaledMints().get(SNDKX)!;
    const before = tx("tx-sndkx-before.json");
    expect(multiplierAt({ ...tl, coveredFromSlot: before.slot + 1 }, before.slot, before.blockTime!)).toBeNull();
    expect(multiplierAt({ ...tl, coveredToSlot: before.slot - 1 }, before.slot, before.blockTime!)).toBeNull();
  });

  it("a replay that disagrees with the mint config leaves later events unresolved", () => {
    const tl = scaledMints().get(SNDKX)!;
    const after = tx("tx-sndkx-after.json");
    const tslax = parseMintAccount(TSLAX, recorded("mint-tslax-jsonparsed.json").response.result);
    expect(multiplierAt({ ...tl, current: tslax.scaled }, after.slot, after.blockTime!)).toBeNull();
  });

  it("before the re-asserted value's own timestamp, the history is missing", () => {
    const tl = scaledMints().get(GOOGLX)!;
    expect(multiplierAt({ ...tl, coveredFromSlot: 0 }, 1, 1788481799)).toBeNull();
    expect(multiplierAt({ ...tl, coveredFromSlot: 0 }, 1, 1788481800)?.multiplier).toBe("1.0023772500603487");
  });
});

describe("Helius adapter: mint config and multiplier history", () => {
  const RPC = "https://mainnet.helius-rpc.com/?api-key=unit-test-key-77aa";

  it("reads the mint with getAccountInfo jsonParsed through the bucket and parses the config", async () => {
    let acquired = 0;
    const bodies: string[] = [];
    const fetchImpl = (async (_: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify(recorded("mint-sndkx-jsonparsed.json").response), { status: 200 });
    }) as typeof fetch;
    const reader = createHeliusAccountReader({ rpcUrl: RPC, fetch: fetchImpl, acquire: async () => void acquired++ });
    const info = await readMintAccount(reader, SNDKX);
    expect(JSON.parse(bodies[0]!)).toMatchObject({ method: "getAccountInfo", params: [SNDKX, { encoding: "jsonParsed" }] });
    expect(acquired).toBe(1);
    expect(info).toMatchObject({ mint: SNDKX, slot: 477790468, interestBearing: false,
      scaled: { multiplier: "1", newMultiplier: "8", newMultiplierEffectiveTimestamp: 1795167000, authority: "S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS" } });
  });

  it("pages gTFA full on the authority, ascending, over the slot range, to the end of history", async () => {
    const w = WALLET_SCRIPTS["token2022-holder"]!;
    const { fetch, calls } = replayFetch(w.script);
    const history = await readMultiplierHistory(createHeliusClient({ rpcUrl: RPC, fetch }), { authority: w.address, fromSlot: 1, toSlot: 500_000_000, maxPages: 5 });
    expect(calls[0]?.params).toMatchObject({ sortOrder: "asc", filters: { tokenAccounts: "none", slot: { gte: 1, lte: 500_000_000 } } });
    expect(calls.at(-1)?.paginationToken).not.toBeNull();
    expect(history).toMatchObject({ updates: [], coveredFromSlot: 1, coveredToSlot: 500_000_000 });
    expect(history.credits).toBeGreaterThan(0);
  });

  it("stops at maxPages and reports only the fully read slots as covered", async () => {
    const w = WALLET_SCRIPTS["token2022-holder"]!;
    const { fetch } = replayFetch(w.script);
    const history = await readMultiplierHistory(createHeliusClient({ rpcUrl: RPC, fetch }), { authority: w.address, fromSlot: 1, toSlot: 500_000_000, maxPages: 1 });
    expect(history.coveredToSlot).toBeLessThan(500_000_000);
  });

  it("the recorded update transactions validate as gTFA full items", () => {
    for (const f of ["tx-sndkx-update-multiplier.json", "tx-googlx-update-multiplier.json"]) expect(() => tx(f)).not.toThrow();
  });
});
