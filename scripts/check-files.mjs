// Checks the files in git for two mistakes (ADR 0006):
// - a file that must never be committed: secrets, keys, database copies and
//   security findings. Every pushed branch of this repo is public, so this
//   has to be caught before a push, not at release.
// - a file the site would put on the web that isn't meant for it. Cloudflare
//   serves the whole repo except what .assetsignore lists, so a new file is
//   public unless it's listed there or below as meant for the web.
//
//   node scripts/check-files.mjs           every file in git (CI, pre-push)
//   node scripts/check-files.mjs --staged  only what's being committed (pre-commit)
import { spawnSync } from "node:child_process";
import { glob } from "./glob.mjs";

const staged = process.argv.includes("--staged");

const git = (...args) => {
  const run = spawnSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout;
};
// Paths come NUL-separated (-z), so git never quotes one (a "café.env").
const paths = (text) => text.split("\0").filter(Boolean);

// Never committed, wherever they are. Examples with no secrets in them
// (*.example) and the Worker's migrations are fine.
const NEVER = [
  [".env", ".env.*", "**/.env", "**/.env.*", ".envrc", "**/.envrc", ".dev.vars", ".dev.vars.*", "**/.dev.vars", "**/.dev.vars.*"],
  ["**.pem", "**.key", "**.p8", "**.p12", "**.pfx", "id_rsa", "id_ed25519", "id_ecdsa", "**/id_rsa", "**/id_ed25519", "**/id_ecdsa", "credentials.json", "**/credentials.json"],
  ["**.sqlite", "**.sqlite3", "**.db", "**.sql"],
  [".wrangler/**", "**/.wrangler/**"],
  ["**_DIFFERENTIAL_REVIEW_*.md", "spec-compliance/**", "**security-audit-skill/**"],
].flat().map(glob);
const ALLOWED = ["**.example", "worker/migrations/*.sql"].map(glob);

// Meant for the web. Anything else the site would serve has to be in
// .assetsignore.
const PUBLISHED = [
  "*.html", "sw.js", "manifest.webmanifest",
  // Read by Cloudflare, not served.
  "_headers", ".assetsignore",
  "assets/**", "recipes/*.json",
  // Modules the intake and the restructure tool load in the page.
  "tools/intake/*.mjs", "tools/restructure/*.mjs",
  // Each style's preview runs the real site in that style.
  "style-guides/**",
].map(glob);

const files = staged ? paths(git("diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR")) : paths(git("ls-files", "-z"));
const problems = [];

for (const f of files) {
  if (NEVER.some((p) => p.test(f)) && !ALLOWED.some((p) => p.test(f))) {
    problems.push(`${f}: never commit this. It may hold secrets or members' data, and every pushed branch is public. Delete it from git (git rm --cached ${f}) and keep it out with .gitignore.`);
  }
}

// The owner keeps the security review in docs/ideas.md on this Mac only.
if (files.includes("docs/ideas.md") && /^#+\s*Security review/im.test(git("show", ":docs/ideas.md"))) {
  problems.push(`docs/ideas.md: its "Security review" section stays local. Unstage that part (git restore --staged -p docs/ideas.md); findings go in ~/security-audit-skill/.`);
}

const ignored = new Set(paths(git("ls-files", "-z", "--cached", "--ignored", "--exclude-from=.assetsignore")));
for (const f of files) {
  if (ignored.has(f) || PUBLISHED.some((p) => p.test(f))) continue;
  problems.push(`${f}: published on the web at /${f}, since the site serves every file not in .assetsignore. If it isn't meant for visitors, add it to .assetsignore; if it is, add it to PUBLISHED in scripts/check-files.mjs.`);
}

if (problems.length) {
  console.error(`check-files: ${problems.length} problem${problems.length > 1 ? "s" : ""}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`check-files: ${files.length} files, nothing that shouldn't be committed or published.`);
