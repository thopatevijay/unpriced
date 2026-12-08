// M4-04: the one metadata sanitiser against hostile token metadata (docs/security.md, "Tampering: token
// metadata"). Fixtures: an RTL override, a spreadsheet formula, a 2 KB symbol, a phishing URL in a name.
// The M2-07 behaviour tests stay in tests/unit/ledger/symbol.test.ts.
import { describe, expect, it } from "vitest";
import {
  NAME_MAX,
  sanitiseName,
  sanitiseSymbol,
  sanitizeTokenText,
  shortenMiddle,
  SYMBOL_MAX,
  tokenLabel,
} from "./symbol";
import { SOL_MINT } from "../pricing/reference-assets";

const MINT = "5EAsWQaw1NeWxYVoxb4fVf8hGB1Z5qXGbnn3Lpump";

/** Hostile metadata seen in the wild, one per threat. */
const MALICIOUS = {
  rtlOverride: "PEPE\u202EtfiG\u202C",
  formula: "=cmd|' /C calc'!A0",
  hyperlink: '=HYPERLINK("http://evil.example","CLAIM")',
  twoKb: "W".repeat(2048),
  phishingName: "Claim your airdrop at https://solana-claim.example/drop now",
  bareDomainName: "Official Bonk visit bonk-airdrop.xyz/claim",
  zeroWidth: "US\u200BDC\u200D",
  isolates: "\u2066SOL\u2069",
  control: "BO\u0007NK\u0000",
  fullwidth: "\uFF22\uFF2F\uFF2E\uFF2B", // ＢＯＮＫ, NFKC → BONK
  markup: '<script>alert("x")</script>',
} as const;

const BIDI_OR_CONTROL = /[\u0000-\u001f\u007f-\u009f\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;

describe("sanitizeTokenText (M4-04 malicious fixtures)", () => {
  it("removes the RTL override and every other bidi, zero-width and control character", () => {
    for (const raw of [MALICIOUS.rtlOverride, MALICIOUS.zeroWidth, MALICIOUS.isolates, MALICIOUS.control]) {
      const out = sanitiseSymbol(raw);
      expect(out).not.toBeNull();
      expect(out).not.toMatch(BIDI_OR_CONTROL);
    }
    expect(sanitiseSymbol(MALICIOUS.rtlOverride)).toBe("PEPEtfiG");
    expect(sanitiseSymbol(MALICIOUS.zeroWidth)).toBe("USDC");
    expect(sanitiseSymbol(MALICIOUS.isolates)).toBe("SOL");
    expect(sanitiseSymbol(MALICIOUS.control)).toBe("BONK");
  });

  it("drops leading formula characters, quotes and URLs from a spreadsheet payload", () => {
    const formula = sanitiseSymbol(MALICIOUS.formula);
    expect(formula).not.toMatch(/^[=+\-@|]/);
    expect(formula).not.toMatch(/['"]/);
    const link = sanitiseName(MALICIOUS.hyperlink);
    expect(link).not.toMatch(/^[=+\-@]/);
    expect(link).not.toMatch(/https?:|evil\.example/);
  });

  it("caps a 2 KB symbol at SYMBOL_MAX and a name at NAME_MAX, ellipsis included", () => {
    expect([...(sanitiseSymbol(MALICIOUS.twoKb) ?? "")]).toHaveLength(SYMBOL_MAX);
    expect(sanitiseSymbol(MALICIOUS.twoKb)?.endsWith("…")).toBe(true);
    expect([...(sanitiseName(MALICIOUS.twoKb) ?? "")]).toHaveLength(NAME_MAX);
    expect([...(sanitizeTokenText(MALICIOUS.twoKb, 16) ?? "")]).toHaveLength(16);
  });

  it("strips the phishing URL and bare domain from a token name", () => {
    const a = sanitiseName(MALICIOUS.phishingName);
    expect(a).toBe("Claim your airdrop at now");
    const b = sanitiseName(MALICIOUS.bareDomainName);
    expect(b).toBe("Official Bonk visit");
    for (const out of [a, b]) expect(out).not.toMatch(/https?:|\.example|\.xyz|\//);
  });

  it("NFKC-normalises look-alike forms and drops markup characters", () => {
    expect(sanitiseSymbol(MALICIOUS.fullwidth)).toBe("BONK");
    expect(sanitiseName(MALICIOUS.markup)).not.toMatch(/[<>"']/);
  });

  it("returns null when nothing displayable is left", () => {
    expect(sanitizeTokenText("\u202E\u200B", SYMBOL_MAX)).toBeNull();
    expect(sanitizeTokenText("===", SYMBOL_MAX)).toBeNull();
    expect(sanitizeTokenText("https://phish.example/", NAME_MAX)).toBeNull();
    expect(sanitizeTokenText(undefined, NAME_MAX)).toBeNull();
  });
});

describe("tokenLabel", () => {
  it("falls back to the shortened mint when the metadata sanitises to nothing", () => {
    expect(tokenLabel(MINT, "\u202E https://x.example \u200B")).toBe(shortenMiddle(MINT));
    expect(tokenLabel(MINT, null)).toBe("5EAsWQ…3Lpump");
  });

  it("names reference assets by mint whatever their metadata says", () => {
    expect(tokenLabel(SOL_MINT, MALICIOUS.formula)).toBe("SOL");
  });

  it("shows the sanitised symbol otherwise", () => {
    expect(tokenLabel(MINT, MALICIOUS.control)).toBe("BONK");
  });
});
