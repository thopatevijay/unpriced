// BL-01 7522801164: in-app links carry the currency the page shows, USD included (a saved preference must not win
// over the currency a `?fiat=` link showed).
import { describe, expect, it } from "vitest";
import { scanHref } from "./scan-links";

describe("scanHref", () => {
  it("builds a scan page link with the shown currency", () => {
    expect(scanHref("abc", "inr")).toBe("/scan/abc?fiat=inr");
    expect(scanHref("abc", "brl", "dead", "H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1")).toBe("/scan/abc/dead/H8Cp2v6vpmPdbXapcPt3dkoBiKnK16KbGwRD4CjEPSj1?fiat=brl");
  });

  it("carries USD too, so the next page does not fall back to the saved currency", () => {
    expect(scanHref("abc", "usd", "export")).toBe("/scan/abc/export?fiat=usd");
  });

  it("encodes every segment", () => {
    expect(scanHref("a b", "eur", "dead", "x/y")).toBe("/scan/a%20b/dead/x%2Fy?fiat=eur");
  });
});
