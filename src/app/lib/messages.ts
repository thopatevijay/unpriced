// UI copy lookup, backed by next-intl (M3-06). Keys follow docs/design/README.md §9 (`namespace.region.element
// [.variant]`); messages are ICU (values, plurals, selects). `t` works the same in server and client components and
// outside React, so call sites need no hook; `useTranslations` from next-intl works too (layout.tsx provides it).
// `pnpm i18n:check` (scripts/i18n-check.ts) proves every key used in src/app exists in en.json.
import { createTranslator, type AbstractIntlMessages, type IntlError } from "next-intl";
import { DEFAULT_LOCALE, MESSAGES } from "@/i18n/config";

type Values = Record<string, string | number>;

const messages: AbstractIntlMessages = MESSAGES[DEFAULT_LOCALE];

/** A missing key or a malformed message is a bug: fail loudly (tests and `next dev` show it at once). */
function onError(error: IntlError): void {
  throw new Error(`message error: ${error.message}`);
}

const translator = createTranslator({ locale: DEFAULT_LOCALE, messages, onError });
const loose = translator as unknown as {
  (key: string, values?: Values): string;
  raw(key: string): unknown;
};
const grouping = new Intl.NumberFormat(DEFAULT_LOCALE);

/**
 * ICU prints a plain `{n}` number argument ungrouped ("8622"); the copy wants "8,622" (README §9). A number used only
 * as a plain argument is passed grouped; one the message formats itself (`{n, plural, …}`, `{n, number}`) stays a
 * number, and ICU groups its `#`.
 */
function grouped(key: string, values: Values): Values {
  const raw = loose.raw(key);
  if (typeof raw !== "string") return values;
  const out: Values = {};
  for (const [name, v] of Object.entries(values)) {
    out[name] = typeof v === "number" && !new RegExp(`\\{\\s*${name}\\s*,`).test(raw) ? grouping.format(v) : v;
  }
  return out;
}

/** The English message for `key`, with `values` substituted. Numbers are grouped (`8,622`). */
export function t(key: string, values: Values = {}): string {
  return loose(key, grouped(key, values));
}

/** True when `key` names a message, not a namespace (for open sets such as event kinds). */
export function hasMessage(key: string): boolean {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}
