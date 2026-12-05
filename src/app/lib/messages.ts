// UI copy lookup until next-intl is wired (M3-06). Keys follow docs/design/README.md §9
// (`namespace.region.element[.variant]`); messages are ICU-style. This supports the subset the
// messages use: `{name}` values and `{name, plural, one {…} other {…}}` with `#`.
import en from "../messages/en.json";

type Values = Record<string, string | number>;

function lookup(key: string): string {
  let node: unknown = en;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) break;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node !== "string") throw new Error(`missing message: ${key}`);
  return node;
}

const PLURAL_RE = /\{(\w+), plural,((?:\s*\w+ \{[^{}]*\})+)\s*\}/g;
const BRANCH_RE = /(\w+) \{([^{}]*)\}/g;
const plurals = new Intl.PluralRules("en");
const grouping = new Intl.NumberFormat("en");

function pluralise(message: string, values: Values): string {
  return message.replace(PLURAL_RE, (_all, name: string, body: string) => {
    const n = Number(values[name]);
    const branches = new Map([...body.matchAll(BRANCH_RE)].map((m) => [m[1], m[2] ?? ""]));
    const branch = branches.get(`=${n}`) ?? branches.get(plurals.select(n)) ?? branches.get("other") ?? "";
    return branch.replace(/#/g, grouping.format(n));
  });
}

/** The English message for `key`, with `values` substituted. Numbers are grouped (`8,622`). */
export function t(key: string, values: Values = {}): string {
  return pluralise(lookup(key), values).replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = values[name];
    if (v === undefined) return all;
    return typeof v === "number" ? grouping.format(v) : v;
  });
}

/** True when `key` names a message (for open sets such as event kinds). */
export function hasMessage(key: string): boolean {
  try {
    lookup(key);
    return true;
  } catch {
    return false;
  }
}
