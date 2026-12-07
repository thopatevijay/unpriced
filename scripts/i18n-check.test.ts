// M3-06 AC3: `pnpm i18n:check` passes on src/app and fails when a hard-coded string or an unknown key is added.
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSource, flattenKeys, run } from "./i18n-check";

const keys = new Set(["fx.label", "tier.own_fill.label", "tier.candle.label"]);
const ns = new Set(["fx", "tier"]);
const check = (src: string) => checkSource("x.tsx", src, keys, ns).map((f) => `${f.kind}: ${f.text}`);

describe("checkSource", () => {
  it("accepts keyed copy", () => {
    expect(check(`export const A = () => <p title={t("fx.label")}>{t("fx.label")}{t(\`tier.\${x}.label\`)}</p>;`)).toEqual([]);
  });

  it("flags hard-coded JSX text, string children and readable attributes", () => {
    expect(check(`export const A = () => <p aria-label="Close">Hello there{"Oops"}<img alt="logo" /></p>;`)).toEqual([
      'hard-coded: aria-label="Close"',
      "hard-coded: Hello there",
      "hard-coded: Oops",
      'hard-coded: alt="logo"',
    ]);
  });

  it("accepts a known key passed as a prop; an unknown key-shaped prop is a missing key", () => {
    expect(check(`export const A = () => <><E title="fx.label" /><E title="fx.nope" /></>;`)).toEqual(['hard-coded: title="fx.nope"', "missing-key: fx.nope"]);
  });

  it("flags words passed as message values", () => {
    expect(check(`t("fx.label", { ago: "today", fiat: code, n: 3, sep: "·" });`)).toEqual(['hard-coded: ago: "today"']);
  });

  it("ignores punctuation-only text and non-visible attributes", () => {
    expect(check(`export const A = () => <p className="text-sm" data-testid="row">— · {" "}</p>;`)).toEqual([]);
  });

  it("flags unknown keys, literal or template or kept in a table", () => {
    expect(check(`t("fx.nope"); t(\`tier.\${x}.nope\`); const K = { a: "fx.missing" };`)).toEqual([
      "missing-key: fx.nope",
      "no-matching-key: `tier.${x}.nope`",
      "missing-key: fx.missing",
    ]);
  });
});

describe("run over the repo", () => {
  const root = resolve(import.meta.dirname, "..");

  it("passes on src/app as it is", () => {
    expect(run(root)).toEqual([]);
  });

  it("fails when a hard-coded string is added to a screen", () => {
    const copy = mkdtempSync(join(tmpdir(), "i18n-check-"));
    cpSync(join(root, "src/app"), join(copy, "src/app"), { recursive: true });
    cpSync(join(root, "scripts/i18n-allowlist.json"), join(copy, "scripts/i18n-allowlist.json"));
    writeFileSync(join(copy, "src/app/Added.tsx"), `export const Added = () => <button type="button">Delete everything</button>;\n`);
    expect(run(copy)).toEqual([{ file: "src/app/Added.tsx", line: 1, kind: "hard-coded", text: "Delete everything" }]);
  });

  it("knows every en.json key", () => {
    expect(flattenKeys({ a: { b: "x", c: { d: "y" } } })).toEqual(["a.b", "a.c.d"]);
  });
});
