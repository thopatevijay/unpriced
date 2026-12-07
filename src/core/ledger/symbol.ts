// Token symbols are attacker-controlled metadata (docs/design/README.md §9). Every surface that shows one runs
// it through `sanitiseSymbol` first: URLs and link-like text are stripped, invisible and control characters
// removed, whitespace collapsed and the result capped at 12 characters with an end ellipsis. A token is always
// identified by its mint; the symbol is a label next to it, never a link and never HTML. Pure (M2-07; M4-04
// extends it to every surface).
import { SOL_MINT, USDC_MINT, USDT_MINT } from "../pricing/reference-assets";

/** Longest symbol shown, ellipsis included. */
export const SYMBOL_MAX = 12;

// A scheme URL, a www. host, or a bare host with a TLD (t.me/x, claim-now.xyz).
const URL_LIKE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}(?:\/\S*)?/gi;
// C0/C1 controls, zero-width and bidi controls, the BOM and the replacement character.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f­​-‏‪-‮⁠-⁯﻿�]/g;
// Markup and quote characters have no place in a ticker.
const MARKUP = /[<>"'`\\]/g;

/** The displayable form of an untrusted symbol, or null when nothing displayable is left. */
export function sanitiseSymbol(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\t\n\r\f\v]/g, " ")
    .replace(INVISIBLE, "")
    .replace(URL_LIKE, " ")
    .replace(MARKUP, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  const chars = [...cleaned];
  return chars.length <= SYMBOL_MAX ? cleaned : `${chars.slice(0, SYMBOL_MAX - 1).join("").trimEnd()}…`;
}

/** Symbols known by mint (never by metadata): the reference assets. */
const KNOWN_SYMBOLS: Readonly<Record<string, string>> = { [SOL_MINT]: "SOL", [USDC_MINT]: "USDC", [USDT_MINT]: "USDT" };

/** The symbol to show for `mint`: the known one for a reference asset, else the sanitised metadata symbol. */
export function displaySymbol(mint: string, metadataSymbol?: string | null): string | null {
  return KNOWN_SYMBOLS[mint] ?? sanitiseSymbol(metadataSymbol);
}
