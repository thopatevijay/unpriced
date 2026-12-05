#!/usr/bin/env node
// Checks the contrast pairs declared in tokens.css, in both themes, with the WCAG 2.x formula.
//
// Contract (docs/design/README.md):
//   - light colour tokens live in the block whose selector is exactly `:root`
//   - dark colour tokens live in the block whose selector is exactly `:root[data-theme="dark"]`
//     (a token missing there inherits the light value, as it does in the browser)
//   - pairs are declared in comments, one per line: `@contrast <fg-token> on <bg-token> min <ratio>`
//   - every token in a pair resolves to a #rrggbb literal (var() chains to such a literal are followed)
//
// Usage: node scripts/check-contrast.mjs src/app/styles/tokens.css   (exit 0 = every pair passes)
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/check-contrast.mjs <tokens.css>");
  process.exit(2);
}
const css = readFileSync(file, "utf8");

/** Custom properties declared in the top-level block(s) whose selector equals `selector`. */
function block(selector) {
  const vars = new Map();
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of noComments.matchAll(re)) {
    if (m[1].trim() !== selector) continue;
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars.set(d[1], d[2].trim());
  }
  return vars;
}

const light = block(":root");
const dark = new Map([...light, ...block(':root[data-theme="dark"]')]);
if (light.size === 0) fail(`no ':root' block with custom properties in ${file}`);

function resolve(vars, token, seen = new Set()) {
  if (seen.has(token)) fail(`cycle resolving ${token}`);
  seen.add(token);
  const v = vars.get(token);
  if (v === undefined) fail(`token ${token} is not defined`);
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(v);
  if (ref) return resolve(vars, ref[1], seen);
  if (!/^#[0-9a-fA-F]{6}$/.test(v)) fail(`token ${token} = '${v}' is not a #rrggbb literal`);
  return v;
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function fail(msg) {
  console.error(`check-contrast: ${msg}`);
  process.exit(1);
}

const pairs = [...css.matchAll(/@contrast\s+(--[\w-]+)\s+on\s+(--[\w-]+)\s+min\s+([\d.]+)/g)].map((m) => ({
  fg: m[1],
  bg: m[2],
  min: Number(m[3]),
}));
if (pairs.length === 0) fail(`no '@contrast' pairs declared in ${file}`);

let failures = 0;
for (const { fg, bg, min } of pairs) {
  for (const [theme, vars] of [["light", light], ["dark", dark]]) {
    const r = ratio(resolve(vars, fg), resolve(vars, bg));
    const ok = r >= min;
    if (!ok) failures++;
    console.log(`${ok ? "ok  " : "FAIL"} ${theme.padEnd(5)} ${r.toFixed(2).padStart(5)}:1 (min ${min}) ${fg} on ${bg}`);
  }
}
console.log(`${pairs.length} pairs x 2 themes, ${failures} failing`);
process.exit(failures === 0 ? 0 : 1);
