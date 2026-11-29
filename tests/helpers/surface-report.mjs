// Runs the real scripts/surface-report.mjs in a throwaway git repo: `base` is
// main's files, `head` the files changed or added on the release branch (null
// deletes one).
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "surface-report.mjs");

// Without the GIT_* settings a git hook runs with (GIT_DIR, GIT_INDEX_FILE…):
// with them, git would work on the repo being pushed, not the throwaway one.
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

const git = (dir, ...args) => {
  const run = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: cleanEnv() });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
};
const write = (dir, files) => {
  for (const [path, body] of Object.entries(files)) {
    if (body === null) { rmSync(join(dir, path)); continue; }
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
};

// Returns the report (Markdown).
export function surfaceReport({ base, head }) {
  const dir = mkdtempSync(join(tmpdir(), "sss-surface-"));
  try {
    git(dir, "init", "-q", "-b", "main");
    for (const [k, v] of [["user.email", "test@example.com"], ["user.name", "Test"], ["commit.gpgsign", "false"], ["core.excludesFile", "/dev/null"]]) git(dir, "config", k, v);
    write(dir, base);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", "main");
    git(dir, "checkout", "-q", "-b", "develop");
    write(dir, head);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", "release");
    const run = spawnSync(process.execPath, [SCRIPT, "main"], { cwd: dir, encoding: "utf8", env: cleanEnv() });
    if (run.status !== 0) throw new Error(run.stderr);
    return run.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
