// ADR 0016 (amendment 2026-12-09 #2): make-public-history.sh's filter removes a CoinGecko response and a home path
// from every commit, not just the tip. Hermetic: a tiny temp repo, no network, no global git config.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./make-public-history.sh", import.meta.url));
// Built at run time so this file itself never holds a home path or a response shape (the snapshot checks every file).
const HOME = ["", "Users", "alice", ""].join("/");
const RESPONSE = JSON.stringify({ data: { attributes: { ohlcv_list: [[1733011200, 1, 2, 0.5, 1.5, 10]] } } });
const SHAPE = new RegExp(`"${"ohlcv"}_list"\\s*:`);

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test Author",
  GIT_AUTHOR_EMAIL: "author@example.com",
  GIT_COMMITTER_NAME: "Test Committer",
  GIT_COMMITTER_EMAIL: "committer@example.com",
};
let repo = "";
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8" });
const write = (path: string, body: string) => {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), body);
};
const commit = (message: string, date: string) =>
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", message], {
    env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
const runFn = (fn: string) =>
  spawnSync("bash", ["-c", `source "$1" && ${fn} "$2"`, "_", SCRIPT, repo], { env, encoding: "utf8" });
const meta = () => git("log", "--format=%an|%ae|%aI|%cn|%ce|%cI|%s", "main").trim().split("\n");
// Every blob reachable from any ref, as text.
const allBlobs = () =>
  git("rev-list", "--objects", "--all")
    .trim()
    .split("\n")
    .map((line) => line.split(" ")[0] ?? "")
    .filter((id) => git("cat-file", "-t", id).trim() === "blob")
    .map((id) => git("cat-file", "blob", id));

describe("make-public-history.sh filter", () => {
  let before: string[] = [];

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "public-history-test-"));
    execFileSync("git", ["init", "-q", "-b", "main", repo], { env });
    write("tests/fixtures/coingecko/x.json", RESPONSE);
    write(".claude/settings.json", JSON.stringify({ claudeMdExcludes: [`${HOME}notes/CLAUDE.md`] }));
    write("scripts/record.ts", `const SPEND_LOG = "${HOME}work/log.jsonl";\n`);
    write("README.md", "# test\n");
    git("add", "-A");
    commit("first: fixture, settings and a home path", "2026-12-01T10:00:00+05:30");
    git("rm", "-q", "-r", "tests/fixtures/coingecko");
    write("scripts/record.ts", 'const SPEND_LOG = "docs/log.jsonl";\n');
    git("add", "-A");
    commit("second: fixture removed, home path fixed", "2026-12-02T11:00:00+05:30");
    write("tests/fixtures/coingecko/y.json", RESPONSE);
    git("add", "-A");
    commit("third: only a fixture", "2026-12-03T12:00:00+05:30");
    before = meta();
  });

  afterAll(() => {
    if (repo) rmSync(repo, { recursive: true, force: true });
  });

  it("verify_history fails on the unfiltered history", () => {
    const run = runFn("verify_history");
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/excluded paths in 3 commits/);
    expect(run.stderr).toMatch(/CoinGecko response shapes in:\n {2}tests\/fixtures\/coingecko\/x\.json/);
    expect(run.stderr).toMatch(/absolute home paths in:/);
  });

  it("rewrites every commit, then verify_history passes", () => {
    const run = runFn("rewrite_history");
    expect(run.status, run.stderr).toBe(0);
    const verify = runFn("verify_history");
    expect(verify.status, verify.stderr).toBe(0);
    expect(verify.stdout).toMatch(/no CoinGecko response shape in any of 3 reachable blobs/);
  });

  it("leaves no excluded path, response shape or home path in any reachable blob", () => {
    expect(git("log", "--all", "--format=", "--name-only")).not.toMatch(/tests\/fixtures\/coingecko|\.claude\/settings\.json/);
    const blobs = allBlobs();
    expect(blobs.length).toBeGreaterThan(0);
    expect(blobs.filter((b) => SHAPE.test(b) || b.includes(HOME))).toEqual([]);
    expect(git("show", "main~1:scripts/record.ts")).toBe('const SPEND_LOG = "~/work/log.jsonl";\n');
    expect(git("cat-file", "--batch-all-objects", "--batch-check").trim().split("\n")).toHaveLength(
      git("rev-list", "--objects", "--all").trim().split("\n").length,
    );
  });

  it("drops the commit left empty and keeps authors, dates and messages", () => {
    expect(meta()).toEqual(before.slice(1));
    expect(git("for-each-ref", "--format=%(refname)").trim()).toBe("refs/heads/main");
  });
});
