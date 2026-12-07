// `pnpm i18n:check` (M3-06): the copy in src/app comes from src/app/messages/en.json.
//   1. Every message key used in src/app exists in en.json: literal `t("a.b")` / `hasMessage("a.b")` keys, template
//      keys (`tier.${tier}.label` must match at least one key), and any other string literal shaped like a key of a
//      known namespace (keys kept in tables and passed to `t` later).
//   2. No hard-coded user-visible text in JSX: text children, string-literal children, and the attributes people read
//      or hear (aria-label, title, alt, placeholder, …) must come from a key. Exceptions are listed, with a reason,
//      in scripts/i18n-allowlist.json.
// Exit 0 when clean; 1 with one line per finding. Usage: tsx scripts/i18n-check.ts [rootDir]
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

export interface Finding {
  file: string;
  line: number;
  kind: "missing-key" | "no-matching-key" | "hard-coded";
  text: string;
}

export interface AllowEntry {
  file: string;
  text: string;
  reason: string;
}

const VISIBLE_ATTRS = new Set(["aria-label", "aria-description", "aria-roledescription", "aria-valuetext", "title", "alt", "placeholder", "label"]);
const KEY_FUNCS = new Set(["t", "hasMessage"]);
const KEY_SHAPE = /^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_]+)+$/;
const HAS_LETTER = /\p{L}/u;

/** Every message key in a nested messages object, dotted. */
export function flattenKeys(messages: unknown, prefix = ""): string[] {
  if (typeof messages === "string") return [prefix];
  if (typeof messages !== "object" || messages === null) return [];
  return Object.entries(messages).flatMap(([k, v]) => flattenKeys(v, prefix ? `${prefix}.${k}` : k));
}

function templatePattern(node: ts.TemplateExpression): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let src = esc(node.head.text);
  for (const span of node.templateSpans) src += `[^.]+${esc(span.literal.text)}`;
  return new RegExp(`^${src}$`);
}

const textOf = (s: string) => s.replace(/\s+/g, " ").trim();

/** Findings for one source file. `keys` is the set of en.json keys; `namespaces` their first segments. */
export function checkSource(file: string, source: string, keys: ReadonlySet<string>, namespaces: ReadonlySet<string>): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Finding[] = [];
  const at = (node: ts.Node, kind: Finding["kind"], text: string) =>
    out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, kind, text });
  const keyArg = (node: ts.Node): ts.Expression | undefined => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || !KEY_FUNCS.has(node.expression.text)) return undefined;
    return node.arguments[0];
  };

  const visit = (node: ts.Node): void => {
    const arg = keyArg(node);
    if (arg && ts.isTemplateExpression(arg)) {
      const re = templatePattern(arg);
      if (![...keys].some((k) => re.test(k))) at(arg, "no-matching-key", arg.getText(sf));
    }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) {
      const value = node.text;
      const isKeyArg = keyArg(node.parent) === node;
      const looksLikeKey = KEY_SHAPE.test(value) && namespaces.has(value.split(".")[0]!);
      if ((isKeyArg || looksLikeKey) && !keys.has(value)) at(node, "missing-key", value);
      if (ts.isJsxExpression(node.parent) && ts.isJsxElement(node.parent.parent) && HAS_LETTER.test(value)) at(node, "hard-coded", textOf(value));
    }
    if (ts.isJsxText(node) && HAS_LETTER.test(node.text)) at(node, "hard-coded", textOf(node.text));
    // Words passed as a message value (`t("k", { ago: "today" })`) are copy too.
    const values = keyArg(node) ? (node as ts.CallExpression).arguments[1] : undefined;
    if (values && ts.isObjectLiteralExpression(values)) {
      for (const p of values.properties) {
        if (ts.isPropertyAssignment(p) && ts.isStringLiteral(p.initializer) && HAS_LETTER.test(p.initializer.text)) at(p.initializer, "hard-coded", `${p.name.getText(sf)}: "${p.initializer.text}"`);
      }
    }
    if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const name = node.name.getText(sf);
      // A message key handed to a component that translates it (`<LoadError title="deadTokens.list.title">`) is not copy.
      const isKey = keys.has(node.initializer.text);
      if (VISIBLE_ATTRS.has(name) && HAS_LETTER.test(node.initializer.text) && !isKey) at(node, "hard-coded", `${name}="${node.initializer.text}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts") ? [p] : [];
  });
}

/** Runs the check over `<root>/src/app` against `<root>/src/app/messages/en.json`. */
export function run(root: string): Finding[] {
  const messages: unknown = JSON.parse(readFileSync(join(root, "src/app/messages/en.json"), "utf8"));
  const allow: AllowEntry[] = JSON.parse(readFileSync(join(root, "scripts/i18n-allowlist.json"), "utf8"));
  const keys = new Set(flattenKeys(messages));
  const namespaces = new Set(Object.keys(messages as object));
  const findings = sourceFiles(join(root, "src/app")).flatMap((p) => checkSource(relative(root, p), readFileSync(p, "utf8"), keys, namespaces));
  return findings.filter((f) => f.kind !== "hard-coded" || !allow.some((a) => a.file === f.file && a.text === f.text));
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename);
if (invokedDirectly) {
  const root = resolve(process.argv[2] ?? ".");
  const findings = run(root);
  for (const f of findings) console.log(`${f.file}:${f.line}  ${f.kind}  ${f.text}`);
  if (findings.length > 0) {
    console.log(`\ni18n:check: ${findings.length} finding(s). Move the text to src/app/messages/en.json and use t("…"), or allowlist it with a reason in scripts/i18n-allowlist.json.`);
    process.exit(1);
  }
  console.log("i18n:check: ok (every key used in src/app exists in en.json; no hard-coded JSX text outside the allowlist)");
}
