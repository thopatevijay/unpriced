// M2-09: pricing Token-2022 ScaledUiAmount legs on CoinGecko's unit basis (M0-05 §4: per UNSCALED unit),
// with the multiplier and its source on the receipt. Real recorded data only: the Helius swaps in
// tests/fixtures/helius/scaled and the matching CoinGecko pool trades in tests/fixtures/coingecko/token2022-scaled.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalDecimal, mulDecimal } from "@/core/decimal";
import { scaledUiAmount } from "@/core/ledger/scaled";
import { normalise } from "@/core/ledger/normalise";
import { scaledLegPricing } from "@/core/pricing/scaled";
import { loadCase } from "../../helpers/ledger-cases";
import { eventOf, SNDKX, SNDKX_UPDATE, SWAPS } from "../../helpers/scaled-fixtures";

const CG_DIR = join(process.cwd(), "tests/fixtures/coingecko/token2022-scaled");
type Trade = { attributes: { tx_hash: string; from_token_address: string; from_token_amount: string; to_token_amount: string;
  price_from_in_usd: string; price_to_in_usd: string; volume_in_usd: string } };
const trades = ["pool-trades-sndkx-1795160000.json", "pool-trades-googlx-1796433930.json", "pool-trades-googlx-1796476200.json"]
  .flatMap((f) => (JSON.parse(readFileSync(join(CG_DIR, f), "utf8")) as { data: Trade[] }).data);

/** CoinGecko's USD unit price and amount for the scaled side of a recorded swap. */
function cgSide(signature: string, mint: string) {
  const a = trades.find((t) => t.attributes.tx_hash === signature)!.attributes;
  const from = a.from_token_address === mint;
  return { amount: from ? a.from_token_amount : a.to_token_amount, usd: from ? a.price_from_in_usd : a.price_to_in_usd, volume: a.volume_in_usd, from };
}

describe("scaled leg value on the CoinGecko unit basis (AC4)", () => {
  it("SNDKx after its 8x change: value = unscaled amount x CoinGecko price, and the receipt shows the multiplier", () => {
    const s = SWAPS[2];
    const ev = eventOf(s.file, s.owner);
    const leg = ev.legs.find((l) => l.mint === SNDKX)!;
    const cg = cgSide(ev.signature, SNDKX);
    const out = scaledLegPricing(ev, leg, cg.usd);
    if (out.kind !== "priced") throw new Error(out.kind);
    expect(out.receipt).toEqual({
      multiplier: "8",
      source: { kind: "update", signature: SNDKX_UPDATE, slot: 471678907, effectiveTimestamp: 1795167000 },
      basis: "unscaled",
      unscaledAmount: "0.00061422",
      uiAmount: "0.00491376",
    });
    // CoinGecko quotes the same unscaled amount, and its own trade volume is that amount x its price.
    expect(out.receipt.unscaledAmount).toBe(cg.amount);
    expect(out.usdValue).toBe(mulDecimal(out.receipt.unscaledAmount, cg.usd));
    expect(cg.from).toBe(true);
    expect(canonicalDecimal(out.usdValue)).toBe(canonicalDecimal(cg.volume));
    // Applying the multiplier to the amount would overstate the value 8x.
    expect(out.usdValue).not.toBe(mulDecimal(out.receipt.uiAmount, cg.usd));
  });

  it("every recorded scaled swap is priced on the unscaled amount, matching CoinGecko's trade volume", () => {
    const rows = SWAPS.map((s) => {
      const ev = eventOf(s.file, s.owner);
      const leg = ev.legs.find((l) => l.mint === s.mint)!;
      const cg = cgSide(ev.signature, s.mint);
      const out = scaledLegPricing(ev, leg, cg.usd);
      if (out.kind !== "priced") throw new Error(`${s.file}: ${out.kind}`);
      expect(out.receipt.unscaledAmount, s.file).toBe(cg.amount);
      expect(out.receipt.multiplier, s.file).toBe(s.multiplier);
      if (cg.from) expect(canonicalDecimal(out.usdValue), s.file).toBe(canonicalDecimal(cg.volume));
      return cg.from;
    });
    expect(rows.filter(Boolean)).toHaveLength(4); // SNDKx "before" bought SNDKx: CoinGecko's volume is the USDC side
  });
});

describe("no price without a multiplier (AC3)", () => {
  it("an unresolved scaled leg is needs_review scaled_token and carries no value", () => {
    const s = SWAPS[2];
    const ev = eventOf(s.file, s.owner, new Map([[SNDKX, null]]));
    const leg = ev.legs.find((l) => l.mint === SNDKX)!;
    expect(scaledLegPricing(ev, leg, cgSide(ev.signature, SNDKX).usd)).toEqual({ kind: "needs_review", reason: "scaled_token" });
  });

  it("a multiplier without its recorded source is not trusted", () => {
    const s = SWAPS[2];
    const ev = eventOf(s.file, s.owner);
    const leg = ev.legs.find((l) => l.mint === SNDKX)!;
    expect(scaledLegPricing({ notes: null }, leg, "1")).toEqual({ kind: "needs_review", reason: "scaled_token" });
  });
});

describe("Token-2022 without the extension: pricing unchanged (AC2)", () => {
  it("legs are not_scaled, so the engine prices them exactly as before", () => {
    const c = loadCase("token2022-transfer-fee");
    const [event] = normalise(c.tx, c.owner, c.ctx);
    for (const leg of event!.legs) expect(scaledLegPricing(event!, leg, "1")).toEqual({ kind: "not_scaled" });
  });
});

describe("exact amount math (AC5)", () => {
  const FORBIDDEN = /parseFloat\(|Number\(|\bMath\.(?:round|floor|ceil|trunc|pow)\(|\.toFixed\(|\bnew Number\b/;
  for (const file of ["src/core/decimal.ts", "src/core/ledger/scaled.ts", "src/core/pricing/scaled.ts"]) {
    it(`${file} has no float conversion or float math`, () => {
      const offending = readFileSync(join(process.cwd(), file), "utf8").split("\n")
        .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && FORBIDDEN.test(l));
      expect(offending).toEqual([]);
    });
  }

  it("applies a fractional multiplier as a decimal rational: trunc(raw x m) exactly, even past 2^53", () => {
    // 2^64-1 x 1.0029181453141018: a float would lose the low digits.
    const raw = "18446744073709551615";
    const exact = (BigInt(raw) * 10029181453141018n) / 10n ** 16n;
    expect(scaledUiAmount(raw, 0, "1.0029181453141018")).toBe(exact.toString());
    expect(mulDecimal("0.00061422", "707.8039546966506602403430316524")).toBe("0.434747345053776768532823496901537128");
  });

  it("rejects exponent notation instead of guessing", () => {
    expect(() => scaledUiAmount("1", 0, "1e-7")).toThrow(RangeError);
  });
});
