// M4-10 (BL-01 7468485849): a send, after the swap, of an asset the route paid the wallet becomes its own
// `transfer_out` event; the swap's trade leg is the route's real fill. On real recorded transactions:
//   - tests/fixtures/helius/cases/post-swap-transfer.json (`4pcL2Hj8…`) and swap-then-vault-deposit.json (`5uKNTb…`)
//   - the M2-08 ground-truth set (tests/fixtures/ground-truth/manifest.json), scored against the eval's truth
//     (tests/eval/truth.ts, written independently of the normaliser).
import { describe, expect, it } from "vitest";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import { normalise, SOL_MINT } from "@/core/ledger/normalise";
import type { WalletEvent } from "@/core/ledger/types";
import { loadManifest, walletTransactions, type RawTx } from "../../eval/dataset";
import { onChainSwap } from "../../eval/truth";
import { loadCase } from "../../helpers/ledger-cases";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PUMPFUN = "3v1tQuLu9wPLqUg7NpwggLfmkgnCdx6nacZhPoQPvBNj";
const GASLESS = "C9yu3fk65vkdnCFajtA2PVcoZFTVq4V6pExzb4zgzWbY";
const JUP_MULTIHOP = "21Nhije5m5j9hCdwLiksG7kvz6QM2V5wD1z99VSxM2Hk";

const manifest = loadManifest();
const txsOf = (address: string): RawTx[] => walletTransactions(manifest.wallets.find((w) => w.address === address)!);
function recorded(address: string, signature: string): GtfaFullItem {
  const raw = txsOf(address).find((t) => t.transaction.signatures[0] === signature);
  if (!raw) throw new Error(`${signature} not recorded for ${address}`);
  return gtfaFullItemSchema.parse(raw);
}

type L = [role: string, direction: string, mint: string, raw: string];
const legsOf = (e: WalletEvent): L[] => e.legs.map((l) => [l.role, l.direction, l.mint, l.rawAmount]);
const shape = (events: readonly WalletEvent[]) => events.map((e) => ({ ixIndex: e.ixIndex, kind: e.kind, legs: legsOf(e) }));

describe("a post-swap transfer is its own transfer_out event (AC1)", () => {
  it("4pcL2Hj8…: USDC trade leg is the route's fill 5.657899; the 5.543721 USDC send is transfer_out at instruction 4", () => {
    const c = loadCase("post-swap-transfer");
    const events = normalise(c.tx, c.owner);
    expect(shape(events)).toEqual([
      {
        ixIndex: 0,
        kind: "swap",
        legs: [
          ["trade", "out", SOL_MINT, "99662295"],
          ["trade", "in", USDC, "5657899"],
          // The relayer's 0.004187 USDC at the top level (instruction 6) keeps its platform_fee role.
          ["platform_fee", "out", USDC, "4187"],
        ],
      },
      { ixIndex: 4, kind: "transfer_out", legs: [["trade", "out", USDC, "5543721"]] },
    ]);
    const [swap, send] = events;
    expect(swap!.legs.find((l) => l.mint === USDC && l.role === "trade")!.decimals).toBe(6);
    expect(send!.legs[0]!.decimals).toBe(6);
    expect(send!.notes).toBeNull();
    expect([send!.signature, send!.slot, send!.blockTime]).toEqual([swap!.signature, swap!.slot, swap!.blockTime]);
    // The route paid exactly 5,657,899 raw into the wallet's USDC account (inner instruction 3.2), and the
    // transferChecked in 4.0 moved exactly 5,543,721 raw out of it.
    const inner = (o: number, i: number) => {
      const g = (c.tx.meta!.innerInstructions as { index: number; instructions: { parsed: { info: Record<string, unknown> } }[] }[]).find((x) => x.index === o)!;
      const info = g.instructions[i]!.parsed.info;
      return String(info.amount ?? (info.tokenAmount as { amount: string }).amount);
    };
    expect([inner(3, 2), inner(4, 0)]).toEqual(["5657899", "5543721"]);
  });

  // The ground-truth set's SOL→USDC swaps of the pump.fun trader. Two were folded before M4-10 (4pcL2Hj8…,
  // 55Dw3xMa…); the other four already matched. The gasless co-signer has the same shape twice (3mkjWim1…, 5uTHMhd…).
  const SOL_USDC = manifest.swaps.filter((s) => (s.wallet === PUMPFUN || s.wallet === GASLESS) && s.why.includes("sol-usdc"));

  it("covers 6 SOL→USDC swaps of 3v1tQu… and 2 of C9yu3f…", () => {
    expect(SOL_USDC.filter((s) => s.wallet === PUMPFUN)).toHaveLength(6);
    expect(SOL_USDC.filter((s) => s.wallet === GASLESS)).toHaveLength(2);
  });

  for (const s of SOL_USDC) {
    it(`${s.wallet.slice(0, 6)}… ${s.signature.slice(0, 8)}…: the swap's trade legs equal the truth fill`, () => {
      const raw = txsOf(s.wallet).find((t) => t.transaction.signatures[0] === s.signature)!;
      const truth = onChainSwap(raw, s.wallet);
      if (!truth.ok) throw new Error(truth.reason);
      const swap = normalise(gtfaFullItemSchema.parse(raw), s.wallet).find((e) => e.ixIndex === 0)!;
      expect(swap.kind).toBe("swap");
      const trade = swap.legs.filter((l) => l.role === "trade").map((l) => [l.direction, l.mint, l.rawAmount]);
      expect(trade.sort()).toEqual(
        [["out", truth.swap.sent.mint, truth.swap.sent.raw.toString()], ["in", truth.swap.received.mint, truth.swap.received.raw.toString()]].sort(),
      );
    });
  }

  it("exactly the 4 folded swaps of the set gain a transfer_out event, each at the sending instruction", () => {
    const split = manifest.wallets.flatMap((w) =>
      walletTransactions(w).flatMap((raw) =>
        normalise(gtfaFullItemSchema.parse(raw), w.address)
          .filter((e) => e.ixIndex > 0)
          .map((e) => `${e.signature.slice(0, 8)}@${e.ixIndex}:${e.kind}:${legsOf(e).map((l) => l.join(" ")).join(",")}`),
      ),
    );
    expect(split.sort()).toEqual([
      `3mkjWim1@4:transfer_out:trade out ${USDC} 16823898`,
      `4pcL2Hj8@4:transfer_out:trade out ${USDC} 5543721`,
      `55Dw3xMa@4:transfer_out:trade out ${USDC} 553115`,
      `5uTHMhdi@4:transfer_out:trade out ${USDC} 33501397`,
    ]);
  });
});

describe("multi_asset after the split (AC3)", () => {
  it("5uKNTb… stays multi_asset: its USDC goes into a vault that mints the wallet shares in the SAME instruction", () => {
    // Instruction 4 (Jupiter, Orca Whirlpool) pays the wallet 20,458,170 raw USDC. Instruction 5 (program
    // 6LtLpn…) then takes 20,418,338 USDC and 408,357 27G8Mt… from the wallet AND mints it 585,338,303
    // FVk7ho… vault shares (5.2 mintTo). That instruction pays the wallet, so it is part of the exchange, not
    // an onward send after it: the USDC is the price of the shares. Splitting it out would report a send and
    // hide what was bought. The event keeps 3 trade mints and the multi_asset note (pricing: needs_review).
    const c = loadCase("swap-then-vault-deposit");
    const events = normalise(c.tx, c.owner);
    expect(shape(events)).toEqual([
      {
        ixIndex: 0,
        kind: "swap",
        legs: [
          ["trade", "out", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "8319774"],
          ["trade", "in", USDC, "39832"],
          ["trade", "in", "FVk7hoHvqAkdpNY5Zxr19WzVxd35jgHcaG4FNr1UUVn9", "585338303"],
          ["platform_fee", "out", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "408357"],
          ["fee", "out", SOL_MINT, "5009"],
          ["rent", "out", SOL_MINT, "2039280"],
        ],
      },
    ]);
    expect(events[0]!.notes).toMatchObject({ multi_asset: true });
  });
});

/** The recorded transaction with top-level instruction `from` moved to position `to` (inner groups follow). */
function moveInstruction(tx: GtfaFullItem, from: number, to: number): GtfaFullItem {
  const copy = structuredClone(tx) as GtfaFullItem;
  const ixs = [...(copy.transaction.message.instructions as unknown[])];
  const [moved] = ixs.splice(from, 1);
  ixs.splice(to, 0, moved);
  const order = (tx.transaction.message.instructions as unknown[]).map((_, i) => i);
  const [m] = order.splice(from, 1);
  order.splice(to, 0, m!);
  (copy.transaction.message as { instructions: unknown[] }).instructions = ixs;
  const groups = (copy.meta!.innerInstructions ?? []) as { index: number }[];
  for (const g of groups) g.index = order.indexOf(g.index);
  return copy;
}

describe("out of the rule: today's output is kept (AC4)", () => {
  it("a transfer BEFORE the swap: 4pcL2Hj8… with the send (instruction 4) moved ahead of the route nets into the trade leg, as before M4-10", () => {
    const c = loadCase("post-swap-transfer");
    const events = normalise(moveInstruction(c.tx, 4, 3), c.owner);
    expect(shape(events)).toEqual([
      {
        ixIndex: 0,
        kind: "swap",
        legs: [
          ["trade", "out", SOL_MINT, "99662295"],
          ["trade", "in", USDC, "114178"],
          ["platform_fee", "out", USDC, "4187"],
        ],
      },
    ]);
  });

  it("transfers before the route on a real transaction (nGqK35rB…: two SOL sends, then the swap) stay one event", () => {
    const tx = recorded(PUMPFUN, "nGqK35rBJSfYynDqwVX7GjJyFbxe1PJyzy4gyccRQMJWKrSvGe7vAnTtKr9fe5NtkjRNWBXxhB5PSs78ab1hn2t");
    expect(normalise(tx, PUMPFUN).map((e) => e.ixIndex)).toEqual([0]);
  });

  it("a send after the swap of an asset the route did not pay (3RS9wpYx…: 0.003 SOL sent after a swap that spent SOL) stays one event", () => {
    const tx = recorded(JUP_MULTIHOP, "3RS9wpYx9jn1L2KPHQ5MCTAPJmeF5Ss3xV9FdR2ukDaUNSsj7bh8dQRtLvh4LWjjNsTAe1bXrQxVu3DnKaGEks4o");
    const events = normalise(tx, JUP_MULTIHOP);
    expect(events.map((e) => e.ixIndex)).toEqual([0]);
  });

  it("a wSOL unwrap is not a transfer: wsol-open-close and 4pcL2Hj8…'s own closeAccount (instruction 5) add no event", () => {
    const wsol = loadCase("wsol-open-close");
    expect(shape(normalise(wsol.tx, wsol.owner))).toEqual([
      {
        ixIndex: 0,
        kind: "swap",
        legs: [
          ["trade", "in", SOL_MINT, "22161277"],
          ["trade", "out", "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", "1062876"],
          ["fee", "out", SOL_MINT, "19000"],
        ],
      },
    ]);
    const c = loadCase("post-swap-transfer");
    expect(normalise(c.tx, c.owner).map((e) => e.ixIndex)).toEqual([0, 4]);
  });

  it("platform fees paid after the swap in the received asset keep their role (2CVgRRzo…: three USDC fees at the top level; gasless-fill)", () => {
    const tx = recorded(PUMPFUN, "2CVgRRzo44KVuUWEbfvaGnxc1HPdCVv64tCPjK7qwM3bajHk6mAh1xkPytMPWhh8oDsBPCMJD9F12KL7HcnwZt85");
    const events = normalise(tx, PUMPFUN);
    expect(events).toHaveLength(1);
    expect(events[0]!.legs.filter((l) => l.role === "platform_fee").map((l) => [l.mint, l.rawAmount])).toEqual([[USDC, String(3130 + 5215 + 927)]]);
    const g = loadCase("gasless-fill");
    expect(shape(normalise(g.tx, g.owner))).toEqual([
      {
        ixIndex: 0,
        kind: "swap",
        legs: [
          ["trade", "in", USDC, "1563600"],
          ["trade", "out", "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN", "543140"],
          ["platform_fee", "out", USDC, "9874"],
        ],
      },
    ]);
  });
});
