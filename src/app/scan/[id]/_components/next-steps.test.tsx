// BL-01 7543610484: the fix list's "Next steps" links to the export screen and to the dead-token list, both in the
// currency shown (BL-01 7522801164), and never says a shipped screen is "not available yet".
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NextSteps } from "./FixPage";

const SCAN = "3v1tqulu9wplqug7npwggl8mkgncdx6n";

const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);

describe("NextSteps", () => {
  it("links to the export screen and the dead-token list in the shown currency", () => {
    const html = renderToStaticMarkup(createElement(NextSteps, { scanId: SCAN, fiat: "inr" }));
    expect(links(html)).toEqual([
      ["Export for your tax tool", `/scan/${SCAN}/export?fiat=inr`],
      ["Tokens that stopped trading", `/scan/${SCAN}/dead?fiat=inr`],
    ]);
    expect(html).toContain('aria-label="Next steps"');
    expect(html).not.toContain("not available yet");
  });
});
