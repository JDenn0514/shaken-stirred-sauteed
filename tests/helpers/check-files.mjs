// Runs the real scripts/check-files.mjs in a throwaway git repo, so tests can
// commit or stage any files without touching this one.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(REPO, "scripts", "check-files.mjs");

// Without the GIT_* settings a git hook runs with (GIT_DIR, GIT_INDEX_FILE…):
// with them, git would work on the repo being pushed, not the throwaway one.
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

const git = (dir, ...args) => {
  const run = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: cleanEnv() });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
};

const write = (dir, files) => {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
};

// committed: files already in the repo; staged: files added on top but not
// committed. assetsignore is the repo's .assetsignore. With staged: true, the
// script runs as the pre-commit hook does.
// Returns { ok, output }.
export function checkFiles({ committed = {}, staged = {}, assetsignore = "", mode } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sss-files-"));
  try {
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "test@example.com");
    git(dir, "config", "user.name", "Test");
    git(dir, "config", "commit.gpgsign", "false");
    // A global gitignore (one with .env in it, say) mustn't stop a test adding a file.
    git(dir, "config", "core.excludesFile", "/dev/null");
    write(dir, { ".assetsignore": assetsignore, ...committed });
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", "start");
    write(dir, staged);
    if (Object.keys(staged).length) git(dir, "add", "-A");
    const args = mode === "staged" ? [SCRIPT, "--staged"] : [SCRIPT];
    const run = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: cleanEnv() });
    return { ok: run.status === 0, output: run.stdout + run.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
