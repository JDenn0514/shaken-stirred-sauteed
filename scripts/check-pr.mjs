// The rules CI checks on every pull request (ADR 0006):
// - Site code (what Cloudflare deploys) reaches main only through a release
//   from develop, or as a fix with the "hotfix" label. Recipes, docs, tests
//   and CI go straight to main.
// - A PR that changes the Worker or what's served has a "Security surface"
//   section saying what it changes: routes, data stored and who owns it, who
//   can reach what, input drawn into pages, outside services, secrets or
//   settings.
//
// In CI: PR_BASE, PR_HEAD, PR_FORK ("true" for a PR from another repo),
// PR_BODY and PR_LABELS (a JSON list) in the environment, the changed files on
// stdin, one a line.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { glob } from "./glob.mjs";

const SITE_CODE = [
  "worker/**", "assets/**", "*.html", "sw.js", "manifest.webmanifest", "_headers", ".assetsignore",
  "tools/intake/*.mjs", "tools/restructure/*.mjs", "style-guides/**", "wrangler.jsonc", "package-lock.json",
].map(glob);
const SECURITY = ["worker/**", "wrangler.jsonc", "_headers", ".assetsignore"].map(glob);

// The section's text, without comments; null when there's none.
const surface = (body) => {
  const m = /^#{2,}\s*Security surface\s*$/im.exec(body ?? "");
  if (!m) return null;
  const rest = body.slice(m.index + m[0].length);
  const end = rest.search(/^#{1,}\s/m);
  return (end === -1 ? rest : rest.slice(0, end)).replace(/<!--[\s\S]*?-->/g, "").trim();
};

export function checkPR({ base, head, fork = false, labels = [], body = "", files = [] }) {
  const problems = [];
  const site = files.filter((f) => SITE_CODE.some((p) => p.test(f)));
  if (base === "main" && (head !== "develop" || fork) && !labels.includes("hotfix") && site.length) {
    problems.push(
      `This PR changes site code (${site.slice(0, 5).join(", ")}${site.length > 5 ? ", …" : ""}), and site code reaches main through develop: ` +
      "point the PR at develop (or its feature branch). If it's an urgent fix to the live site, add the \"hotfix\" label instead.",
    );
  }
  const sensitive = files.filter((f) => SECURITY.some((p) => p.test(f)));
  const text = surface(body);
  if (sensitive.length && (!text || /^none\b/i.test(text))) {
    problems.push(
      `This PR changes ${sensitive.slice(0, 5).join(", ")}${sensitive.length > 5 ? ", …" : ""}, so its description needs a "## Security surface" section saying what that changes (not "None": changing these always changes something): ` +
      "new or changed routes, data stored and who owns it, who can reach what, input drawn into pages, outside services, secrets or settings.",
    );
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = readFileSync(0, "utf8").split("\n").filter(Boolean);
  const problems = checkPR({
    base: process.env.PR_BASE, head: process.env.PR_HEAD, fork: process.env.PR_FORK !== "false", body: process.env.PR_BODY,
    labels: JSON.parse(process.env.PR_LABELS || "[]"), files,
  });
  for (const p of problems) console.log(`::error::${p}`);
  if (problems.length) process.exit(1);
  console.log(`check-pr: ${files.length} files, nothing to fix.`);
}
