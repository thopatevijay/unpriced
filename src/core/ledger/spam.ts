// Spam rule (M2-01). Pure.
//
// An unsolicited inbound token transfer is `spam` when ALL of these hold:
//   1. the wallet did not sign the transaction;
//   2. the mint was not previously held by the wallet: the wallet had no token account for it before
//      this transaction, and the caller's `heldMints` (mints seen earlier in the history) does not list it;
//   3. the mint's name or symbol contains a URL, or a non-printable or homoglyph pattern
//      (`hasSpamText`), OR the amount came with no market. The market half is decided later, at pricing
//      (M2-05): the normaliser marks such a receipt `notes.unsolicited` and pricing can turn it into spam.
// Spam events are kept, never deleted, and are excluded from pricing by default.
//
// Token metadata (names, symbols) is attacker-controlled. It is read here ONLY to classify; tokens are
// identified by mint everywhere, and the text is never displayed or exported from this module.

export interface TokenMeta {
  name?: string | undefined;
  symbol?: string | undefined;
}

/** Context the transaction alone does not carry. All optional; without it nothing is called spam. */
export interface NormaliseContext {
  /** Mints the wallet held before this transaction (from earlier events of the same history). */
  heldMints?: ReadonlySet<string> | undefined;
  /** Token metadata by mint, e.g. from the DAS `getAsset` content metadata. */
  tokenMeta?: ReadonlyMap<string, TokenMeta> | undefined;
}

// A scheme, `www.`, a Telegram link, or a dotted host ending in a TLD spam tokens use.
const URL_PATTERN =
  /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|t\.me\/|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|xyz|app|fun|site|live|online|gift|claim|top|cc|co|me|to|gg|vip|pro|club|info|ru|ly|link|lol|tech|space|website|click|events|finance|digital|pw|biz|us|in|ai|so|sh)\b)/i;
// C0/C1 controls, zero-width and bidi controls, word joiners, BOM.
const NON_PRINTABLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/;
// Latin letters next to Cyrillic or Greek look-alikes, or fullwidth Latin (e.g. "ＵＳＤＣ").
const LATIN = /[A-Za-z]/;
const CONFUSABLE_SCRIPT = /[Ͱ-ϿЀ-ӿ]/;
const FULLWIDTH = /[！-～]/;

function suspicious(text: string): boolean {
  if (URL_PATTERN.test(text) || NON_PRINTABLE.test(text) || FULLWIDTH.test(text)) return true;
  return LATIN.test(text) && CONFUSABLE_SCRIPT.test(text);
}

/** Rule 3, first half: the name or symbol carries a URL, a non-printable or a homoglyph pattern. */
export function hasSpamText(meta: TokenMeta | undefined): boolean {
  if (!meta) return false;
  return [meta.name, meta.symbol].some((t) => typeof t === "string" && suspicious(t));
}

export interface InboundReceipt {
  mint: string;
  /** Whether the wallet signed the transaction. */
  signed: boolean;
  /** Whether the wallet had a token account for the mint before this transaction. */
  hadAccount: boolean;
}

/** Rules 1 and 2: nobody asked for it. */
export function isUnsolicited(r: InboundReceipt, ctx: NormaliseContext | undefined): boolean {
  return !r.signed && !r.hadAccount && !(ctx?.heldMints?.has(r.mint) ?? false);
}

/** The full rule, as far as the normaliser can decide it (the no-market half is M2-05's). */
export function isSpamReceipt(r: InboundReceipt, ctx: NormaliseContext | undefined): boolean {
  return isUnsolicited(r, ctx) && hasSpamText(ctx?.tokenMeta?.get(r.mint));
}
