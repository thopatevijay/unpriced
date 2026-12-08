// BL-01 7472005503 items 4 and 10: a shortened address or hash never breaks after its ellipsis ("J1toso…" / "7kGCPn");
// a full address shown in place may still break anywhere to fit a narrow screen.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Address } from "./Address";

const MINT = "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn";
const SHA = "612d09".padEnd(58, "0") + "3a0fe7";
const valueClass = (html: string): string => /<span class="(font-mono[^"]*)"/.exec(html)?.[1] ?? "";

describe("Address wrapping", () => {
  it("keeps the 6…6 form on one line", () => {
    const html = renderToStaticMarkup(<Address value={MINT} copyLabel="Copy token address" />);
    expect(html).toContain("J1toso…7kGCPn");
    expect(valueClass(html)).toContain("whitespace-nowrap");
    expect(valueClass(html)).not.toContain("break-all");
  });

  it("keeps a shortened hash with its label on one line", () => {
    const html = renderToStaticMarkup(<Address value={SHA} display="sha256 612d09…3a0fe7" copyLabel="Copy hash" />);
    expect(valueClass(html)).toContain("whitespace-nowrap");
  });

  it("lets a full address shown in place break to fit", () => {
    const html = renderToStaticMarkup(<Address value={MINT} display={MINT} copyLabel="Copy token address" />);
    expect(valueClass(html)).toContain("break-all");
  });
});
