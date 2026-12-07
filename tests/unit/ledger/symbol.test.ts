// M2-07: token symbols are attacker-controlled. The sanitiser strips URLs and invisible characters, caps the
// length at 12 and never returns markup; reference assets are named by mint, not by metadata.
import { describe, expect, it } from "vitest";
import { displaySymbol, sanitiseSymbol, SYMBOL_MAX } from "@/core/ledger/symbol";
import { SOL_MINT, USDC_MINT } from "@/core/pricing/reference-assets";

/** The hostile symbol (tests/e2e/fix-list.spec.ts injects the same one): a claim URL plus 200 characters. */
const HOSTILE_SYMBOL = `CLAIM https://evil.example/airdrop?x=1 ${"A".repeat(200)}`;

describe("sanitiseSymbol", () => {
  it("strips a URL and caps a 200-character symbol at 12 characters with an ellipsis", () => {
    const out = sanitiseSymbol(HOSTILE_SYMBOL);
    expect(out).toBe("CLAIM AAAAA…");
    expect([...(out ?? "")].length).toBe(SYMBOL_MAX);
    expect(out).not.toMatch(/https?:|evil|\.example/);
  });

  it("removes www hosts, bare domains and t.me links", () => {
    expect(sanitiseSymbol("WIN www.free-sol.io")).toBe("WIN");
    expect(sanitiseSymbol("visit claim-now.xyz")).toBe("visit");
    expect(sanitiseSymbol("t.me/scamgroup BONK")).toBe("BONK");
  });

  it("drops zero-width, bidi and control characters and markup", () => {
    expect(sanitiseSymbol("US​DC")).toBe("USDC");
    expect(sanitiseSymbol("‮KNOB")).toBe("KNOB");
    expect(sanitiseSymbol("<img src=x>")).toBe("img src=x");
    expect(sanitiseSymbol("a\u0000b\nc")).toBe("ab c");
  });

  it("keeps short real symbols as they are, including non-Latin scripts", () => {
    expect(sanitiseSymbol("BONK")).toBe("BONK");
    expect(sanitiseSymbol("$WIF")).toBe("$WIF");
    expect(sanitiseSymbol("नमस्ते")).toBe("नमस्ते");
  });

  it("returns null when nothing displayable is left", () => {
    expect(sanitiseSymbol(null)).toBeNull();
    expect(sanitiseSymbol(undefined)).toBeNull();
    expect(sanitiseSymbol("   ")).toBeNull();
    expect(sanitiseSymbol("https://only.a.link/")).toBeNull();
    expect(sanitiseSymbol("​‌")).toBeNull();
  });

  it("never splits a surrogate pair at the cap", () => {
    const out = sanitiseSymbol("🚀".repeat(20));
    expect(out).toBe(`${"🚀".repeat(SYMBOL_MAX - 1)}…`);
  });
});

describe("displaySymbol", () => {
  it("names reference assets by mint and ignores their metadata", () => {
    expect(displaySymbol(SOL_MINT, "FAKE https://x.io")).toBe("SOL");
    expect(displaySymbol(USDC_MINT)).toBe("USDC");
  });

  it("sanitises the metadata symbol of any other mint", () => {
    expect(displaySymbol("5EAsWQaw1NeWxYVoxb4fVf8hGB1Z5qXGbnn3Lpump", HOSTILE_SYMBOL)).toBe("CLAIM AAAAA…");
    expect(displaySymbol("5EAsWQaw1NeWxYVoxb4fVf8hGB1Z5qXGbnn3Lpump", null)).toBeNull();
  });
});
