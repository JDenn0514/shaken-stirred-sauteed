// The file check (scripts/check-files.mjs): files that must never be committed,
// on any branch, since every pushed branch of this repo is public; and files
// that would be put on the web without being meant for it, since the site
// serves the whole repo except what .assetsignore lists (ADR 0006).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFiles, cleanEnv } from "../helpers/check-files.mjs";

// What the site serves, and the tools it doesn't.
const SITE = {
  "index.html": "<!doctype html>",
  "assets/style.css": "body {}",
  "recipes/pavlova.json": "{}",
  "sw.js": "",
  "_headers": "",
  "README.md": "# Readme",
  "worker/src/index.ts": "",
};
const IGNORE = "README.md\nworker\n";
// A path as a RegExp, for the message.
const re = (path) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("passes the site's own files", () => {
  const run = checkFiles({ committed: SITE, assetsignore: IGNORE });
  assert.ok(run.ok, run.output);
});

for (const path of [
  ".env", "worker/.env.local", ".dev.vars", "worker/.dev.vars.staging",
  ".envrc", "café/.env", "key.pem", "worker/github-app.key", "AuthKey.p8", "cert.p12", "id_ed25519", "worker/credentials.json",
  "backup.sqlite", "auth.db", "dump.sql",
  ".wrangler/state/v3/d1/db.sqlite",
  "worker_DIFFERENTIAL_REVIEW_2026-11-29.md", "spec-compliance/report.md",
]) {
  test(`refuses ${path}`, () => {
    const run = checkFiles({ committed: SITE, staged: { [path]: "x" }, assetsignore: `${IGNORE}${path}\n` });
    assert.ok(!run.ok, run.output);
    assert.match(run.output, new RegExp(`${re(path)}: never commit`));
  });
}

test("leaves alone migrations and example settings with no secrets in them", () => {
  const run = checkFiles({
    committed: SITE,
    staged: { "worker/migrations/0001_auth.sql": "create table x (id int);", "worker/.dev.vars.example": "SECRET=", "worker/src/env.ts": "", "assets/load.env.mjs": "" },
    assetsignore: IGNORE,
  });
  assert.ok(run.ok, run.output);
});

test("refuses the security review notes in docs/ideas.md", () => {
  const run = checkFiles({
    committed: SITE,
    staged: { "docs/ideas.md": "# Ideas\n\n## Security review\n\nA lead.\n" },
    assetsignore: `${IGNORE}docs\n`,
  });
  assert.ok(!run.ok, run.output);
  assert.match(run.output, /docs\/ideas\.md: its "Security review" section stays local/);
});

test("refuses a file the site would publish that isn't meant for the web", () => {
  const run = checkFiles({ committed: SITE, staged: { "notes.txt": "x", "GLOSSARY.md": "x" }, assetsignore: IGNORE });
  assert.ok(!run.ok, run.output);
  assert.match(run.output, /notes\.txt: published on the web/);
  assert.match(run.output, /GLOSSARY\.md: published on the web/);
  assert.match(run.output, /add it to \.assetsignore/);
});

test("passes a file that isn't meant for the web once .assetsignore lists it", () => {
  const run = checkFiles({ committed: SITE, staged: { "GLOSSARY.md": "x" }, assetsignore: `${IGNORE}GLOSSARY.md\n` });
  assert.ok(run.ok, run.output);
});

test("before a commit, only refuses what's being committed", () => {
  const run = checkFiles({ committed: { ...SITE, "notes.txt": "x" }, staged: { "assets/app.js": "" }, assetsignore: IGNORE, mode: "staged" });
  assert.ok(run.ok, run.output);
  const bad = checkFiles({ committed: SITE, staged: { ".env": "x" }, assetsignore: `${IGNORE}.env\n`, mode: "staged" });
  assert.ok(!bad.ok, bad.output);
});

// A git hook (pre-push runs these tests) sets GIT_DIR to the repo being
// pushed; the throwaway repo must not write to it.
test("leaves the repo running the tests alone, even inside a git hook", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const outer = mkdtempSync(join(tmpdir(), "sss-outer-"));
  const saved = process.env.GIT_DIR;
  try {
    spawnSync("git", ["init", "-q", outer], { env: cleanEnv() });
    process.env.GIT_DIR = join(outer, ".git");
    const run = checkFiles({ committed: SITE, assetsignore: IGNORE });
    assert.ok(run.ok, run.output);
    assert.doesNotMatch(readFileSync(join(outer, ".git", "config"), "utf8"), /test@example\.com|bare = true/);
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
    rmSync(outer, { recursive: true, force: true });
  }
});
