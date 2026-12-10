// Runs the repo's real lint (oxlint with .oxlintrc.json and the site's own
// rules in lint/sss.mjs) on throwaway files, laid out at the paths given
// (e.g. "worker/src/x.ts"), so the config's per-folder overrides apply as
// they do to the real code. Returns { ok, output }.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OXLINT = join(ROOT, "node_modules/.bin/oxlint");

export function lint(files) {
  const dir = mkdtempSync(join(tmpdir(), "sss-lint-"));
  try {
    cpSync(join(ROOT, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
    cpSync(join(ROOT, "lint"), join(dir, "lint"), { recursive: true });
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    try {
      const output = execFileSync(OXLINT, ["-c", ".oxlintrc.json", ...Object.keys(files)], { cwd: dir, encoding: "utf8", stdio: "pipe" });
      return { ok: true, output };
    } catch (error) {
      return { ok: false, output: `${error.stdout}${error.stderr}` };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
