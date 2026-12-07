// The M2-08 truth (tests/eval/truth.ts) on the recorded M2-01 cases: the on-chain fill from transfers alone
// must give the amounts pinned (and hand-checked) for those swaps, and the exact helpers must be exact.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RawTx } from "../../eval/dataset";
import { ceilSig, percentile } from "../../eval/metrics";
import { onChainRatio, onChainSwap, parseDec, sigFigs, frac, NATIVE_MINT as SOL } from "../../eval/truth";

const raw = (name: string): { owner: string; tx: RawTx } =>
  JSON.parse(readFileSync(join("tests/fixtures/helius/cases", `${name}.json`), "utf8")) as { owner: string; tx: RawTx };

// [sent mint, sent raw, received mint, received raw, case]
const CASES: [string, string, string, string, string][] = [
  [SOL, "55000000", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "2955673", "sol-to-token-swap"],
  ["Bx1fDtvTN6NvE4kjdPHQXtmGSg582bZx9fGy4DQNMmAT", "3930000000000", SOL, "21346881", "token-to-sol-swap"],
  ["XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", "39711", "BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT", "165085185679", "token-to-token-swap"],
  [SOL, "29629628", "UTBLWADtnewbbhsnQN22biQ5WHFK7mzXWPTspPgpump", "143126687473", "jito-tip-swap"],
  [SOL, "99540741", "2Wkip2U5x93mjaAvoq8zaedweP73GgRtbaQhNcwXpump", "612541345946", "platform-fee-swap"],
  [SOL, "100000000", "F9HbwimnK7QzwmS1Lj6stVuaBZxpBgQn1TjBqoL4iF3L", "505445750036", "token2022-transfer-fee"],
  ["Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", "1062876", SOL, "22161277", "wsol-open-close"],
];

describe("truth: on-chain fill from transfers", () => {
  it.each(CASES)("%s %s -> %s %s (%s)", (sentMint, sentRaw, recvMint, recvRaw, name) => {
    const { owner, tx } = raw(name);
    const t = onChainSwap(tx, owner);
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    expect([t.swap.sent.mint, String(t.swap.sent.raw)]).toEqual([sentMint, sentRaw]);
    expect([t.swap.received.mint, String(t.swap.received.raw)]).toEqual([recvMint, recvRaw]);
  });

  it("the ratio is exact in whole tokens", () => {
    const { owner, tx } = raw("jito-tip-swap");
    const t = onChainSwap(tx, owner);
    if (!t.ok) throw new Error(t.reason);
    // 0.029629628 SOL / 143126.687473 tokens
    expect(onChainRatio(t.swap, SOL, "UTBLWADtnewbbhsnQN22biQ5WHFK7mzXWPTspPgpump")).toEqual(frac(29629628n * 10n ** 6n, 143126687473n * 10n ** 9n));
  });

  it("a failed transaction has no fill", () => {
    const { owner, tx } = raw("failed-tx");
    expect(onChainSwap(tx, owner).ok).toBe(false);
  });
});

describe("truth: exact helpers", () => {
  it("rounds to significant figures half up", () => {
    expect(sigFigs(parseDec("0.0000128664989218825"), 6)).toBe("0.0000128665");
    expect(sigFigs(parseDec("62.151957158016742579"), 6)).toBe("62.1520");
    expect(sigFigs(parseDec("999999.5"), 6)).toBe("1000000");
    expect(sigFigs(parseDec("180.075"), 6)).toBe("180.075");
  });

  it("rejects exponents", () => {
    expect(() => parseDec("1e-7")).toThrow();
  });

  it("percentile and the bound rounding", () => {
    expect(percentile([5, 1, 4, 2, 3], 0.95)).toBe(5);
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3);
    expect(ceilSig(0.004544, 2)).toBe("0.0046");
    expect(ceilSig(0.0046, 2)).toBe("0.0046");
  });
});
