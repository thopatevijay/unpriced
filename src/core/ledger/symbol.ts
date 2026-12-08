// Token metadata (symbols and names) is attacker-controlled (docs/design/README.md §9, docs/security.md). Every
// surface that shows one, UI and exports alike, runs it through the ONE sanitiser here, `sanitizeTokenText`:
// NFKC-normalised, URLs and link-like text stripped, control, zero-width and bidi characters removed, markup and
// quotes dropped, leading formula characters dropped, whitespace collapsed, and the length capped with an end
// ellipsis. A token is always identified by its mint; the label is shown next to it, never as a link or HTML, and
// a label with nothing displayable left falls back to the shortened mint. Pure (M2-07; hardened in M4-04).
import { SOL_MINT, USDC_MINT, USDT_MINT } from "../pricing/reference-assets";

/** Longest symbol shown, ellipsis included. */
export const SYMBOL_MAX = 12;
/** Longest token name shown, ellipsis included. */
export const NAME_MAX = 32;

// A scheme URL, a www. host, or a bare host with a TLD (t.me/x, claim-now.xyz).
const URL_LIKE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}(?:\/\S*)?/gi;
// C0/C1 controls, the soft hyphen, zero-width and bidi controls (U+200B–U+200F, U+202A–U+202E, U+2060–U+206F),
// the BOM and the replacement character.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFFD]/g;
// Markup and quote characters have no place in a ticker or a name.
const MARKUP = /[<>"'`\\]/g;
// Spreadsheet formula triggers at the start (OWASP CSV injection). src/core/exports/csv.ts guards every cell
// again; this keeps a label like `=cmd|…` from reading as a formula anywhere it is shown.
const FORMULA_LEAD = /^[=+\-@|\s]+/;

/** The displayable form of untrusted token text capped at `maxChars` (ellipsis included), or null if none is left. */
export function sanitizeTokenText(raw: string | null | undefined, maxChars: number): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\t\n\r\f\v]/g, " ")
    .replace(INVISIBLE, "")
    .replace(URL_LIKE, " ")
    .replace(MARKUP, "")
    .replace(/\s+/g, " ")
    .replace(FORMULA_LEAD, "")
    .trim();
  if (cleaned === "") return null;
  const chars = [...cleaned];
  return chars.length <= maxChars ? cleaned : `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
}

/** The displayable form of an untrusted symbol (≤ `SYMBOL_MAX` characters), or null. */
export const sanitiseSymbol = (raw: string | null | undefined): string | null => sanitizeTokenText(raw, SYMBOL_MAX);

/** The displayable form of an untrusted token name (≤ `NAME_MAX` characters), or null. */
export const sanitiseName = (raw: string | null | undefined): string | null => sanitizeTokenText(raw, NAME_MAX);

/** Symbols known by mint (never by metadata): the reference assets. */
const KNOWN_SYMBOLS: Readonly<Record<string, string>> = { [SOL_MINT]: "SOL", [USDC_MINT]: "USDC", [USDT_MINT]: "USDT" };

/** The symbol to show for `mint`: the known one for a reference asset, else the sanitised metadata symbol. */
export function displaySymbol(mint: string, metadataSymbol?: string | null): string | null {
  return KNOWN_SYMBOLS[mint] ?? sanitiseSymbol(metadataSymbol);
}

/** First and last `keep` characters around an ellipsis: `5EAsWQ…3Lpump`. */
export function shortenMiddle(value: string, keep = 6): string {
  return value.length <= keep * 2 + 1 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

/** The label for a token: its display symbol, else the shortened mint (never empty, never raw metadata). */
export function tokenLabel(mint: string, metadataSymbol?: string | null): string {
  return displaySymbol(mint, metadataSymbol) ?? shortenMiddle(mint);
}
