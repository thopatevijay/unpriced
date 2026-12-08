// BL-01 7480212884 item 3: a Koinly step for a token with no symbol names it by address, shortened as README §9
// says (first 6 … last 6, one ellipsis character), like every other address in the app.
// BL-01 7517498793: Koinly's Custom prices Currency search matches the symbol or name, never the address, and lists
// each result with the address shortened 6…6 in lower case. The step shows that form so the user can match it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { koinlyAddress, koinlySearchTerm, tokenLabel, TokenStepCard } from "./TokenStepCard";

const MINT = "5EAsWQyvtvVLpzbGyt8ULj6rAxeFBxNAN2dmT73Lpump";
/** The mint measured in Koinly on 2026-12-08: listed as `BQPCOIN` / `BQPCoin - j32a3d…2jpump`. */
const BQP = "J32A3dk3x94YgXffoaK1rFKWVtqUQEVDbv8yhp2Jpump";

describe("tokenLabel", () => {
  it("shows the symbol when there is one", () => {
    expect(tokenLabel({ mint: MINT, symbol: "WIF" })).toBe("WIF");
  });

  it("shortens the address 6…6 when there is no symbol", () => {
    expect(tokenLabel({ mint: MINT, symbol: null })).toBe("Token 5EAsWQ…3Lpump");
  });

  it("never shows raw metadata", () => {
    expect(tokenLabel({ mint: MINT, symbol: "=cmd|' /C calc'!A0" })).toBe("cmd| /C cal…");
  });
});

describe("koinlyAddress", () => {
  it("matches what Koinly lists under the result: first 6 … last 6, lower case", () => {
    expect(koinlyAddress(BQP)).toBe("j32a3d…2jpump");
    expect(koinlyAddress(MINT)).toBe("5easwq…3lpump");
  });

  it("keeps a value too short to shorten whole, lower case", () => {
    expect(koinlyAddress("AbCdEf")).toBe("abcdef");
  });
});

describe("koinlySearchTerm", () => {
  it("is the sanitised symbol", () => {
    expect(koinlySearchTerm({ symbol: "BQPCOIN" })).toBe("BQPCOIN");
    expect(koinlySearchTerm({ symbol: "PEPE‮tfiG" })).toBe("PEPEtfiG");
  });

  it("is null when no symbol is known or nothing displayable is left", () => {
    expect(koinlySearchTerm({ symbol: null })).toBeNull();
    expect(koinlySearchTerm({ symbol: "https://claim.example" })).toBeNull();
  });
});

describe("TokenStepCard Koinly steps", () => {
  const card = (symbol: string | null) =>
    renderToStaticMarkup(
      createElement(TokenStepCard, {
        scanId: "0123456789abcdef0123456789abcdef",
        n: 1,
        token: { mint: BQP, symbol, rows: 3, valueUsd: "12.5", needsReview: 0, fileName: "unpriced-BQPCOIN-J32A3dk3.csv" },
        done: false,
        onDone: () => {},
      }),
    );

  it("says to search the symbol, then match the lower-case shortened address; keeps the full address", () => {
    const html = card("BQPCOIN");
    expect(html).toContain("search for the token&#x27;s symbol or name:");
    expect(html).toMatch(/data-testid="koinly-search"[^>]*>[^<]*<strong[^>]*>BQPCOIN<\/strong>/);
    expect(html).toMatch(/data-testid="koinly-match"[^>]*>[^<]*<strong[^>]*>j32a3d…2jpump<\/strong>/);
    expect(html).toContain(`title="${BQP}">${BQP}</span>`);
    expect(html).not.toContain("contract address. Koinly shows it in lower case");
  });

  it("without a symbol, says to search the name or symbol Koinly shows, and still shows the address to match", () => {
    const html = card(null);
    expect(html).toContain("as your Koinly transactions show it.");
    expect(html).not.toMatch(/data-testid="koinly-search"[^>]*>[^<]*<strong/);
    expect(html).toContain("j32a3d…2jpump");
  });

  it("shows hostile metadata only sanitised", () => {
    const html = card("CLAIM https://solana-claim.example/drop");
    expect(html).toContain(">CLAIM</strong>");
    expect(html).not.toContain("solana-claim.example");
  });
});
