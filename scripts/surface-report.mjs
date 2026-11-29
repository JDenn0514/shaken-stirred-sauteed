// Prints a release's security surface (ADR 0006): what the branch adds, since
// it left main, that someone could reach or that changes who can reach what.
// CI puts it in the release PR's summary, and the release audit starts from it
// along with each PR's own "Security surface" section. It finds the
// mechanical part; what it means is for the audit.
//
//   node scripts/surface-report.mjs [base]   (base defaults to origin/main)
import { spawnSync } from "node:child_process";

const base = process.argv[2] ?? "origin/main";
const git = (...args) => {
  const run = spawnSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout;
};
const lines = (text) => text.split("\n").filter(Boolean);
const from = `${base}...HEAD`;
const show = (ref, path) => {
  const run = spawnSync("git", ["show", `${ref}:${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : "";
};
const mergeBase = git("merge-base", base, "HEAD").trim();
const added = lines(git("diff", "--name-only", "--diff-filter=A", from));
const changed = lines(git("diff", "--name-only", "--diff-filter=AM", from));
// The lines a file gains, without the leading "+".
const gained = (path) => lines(git("diff", "-U0", from, "--", path)).filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
const diff = (path) => git("diff", "-U1", from, "--", path).split("\n").filter((l) => /^[ +-]/.test(l) && !/^(\+\+\+|---)/.test(l)).join("\n");

const sections = [];
const list = (title, items) => items.length && sections.push(`### ${title}\n\n${items.map((i) => `- ${i}`).join("\n")}`);
const block = (title, text) => text.trim() && sections.push(`### ${title}\n\n\`\`\`diff\n${text}\n\`\`\``);

// Routes: "/api/…" the Worker's code names now and didn't before.
const routes = (ref) => {
  const names = new Set();
  for (const f of lines(git("ls-tree", "-r", "--name-only", ref, "worker/src"))) {
    for (const [, r] of show(ref, f).matchAll(/["'`](\/api\/[\w/-]*)/g)) names.add(r);
  }
  return names;
};
const before = routes(mergeBase);
list("Routes", [...routes("HEAD")].filter((r) => !before.has(r)).sort().map((r) => `\`${r}\``));

// Tables and columns from new or changed migrations.
list("Database", changed.filter((f) => f.startsWith("worker/migrations/")).flatMap((f) =>
  gained(f).filter((l) => /\b(CREATE|ALTER|DROP)\s+(TABLE|INDEX)\b/i.test(l)).map((l) => `\`${f}\`: \`${l.trim()}\``)));

block("Settings and bindings (`wrangler.jsonc`)", diff("wrangler.jsonc"));
block("Headers (`_headers`)", diff("_headers"));

// Added files the site would serve.
const ignored = new Set(lines(git("ls-files", "--cached", "--ignored", "--exclude-from=.assetsignore")));
list("Newly published files", added.filter((f) => !ignored.has(f) && f !== ".assetsignore").map((f) => `\`${f}\``));

// Packages new or at a new version.
const packages = (ref) => {
  try { return JSON.parse(show(ref, "package-lock.json")).packages ?? {}; } catch { return {}; }
};
const [was, now] = [packages(mergeBase), packages("HEAD")];
list("Dependencies", Object.keys(now).filter((k) => k.startsWith("node_modules/")).sort().flatMap((k) => {
  const name = k.slice("node_modules/".length);
  if (!was[k]) return [`\`${name}\` ${now[k].version} (new)`];
  return was[k].version !== now[k].version ? [`\`${name}\` ${was[k].version} → ${now[k].version}`] : [];
}));

// New places that write HTML, where a recipe or a fetched page could slip in.
list("HTML written into a page", changed.filter((f) => /\.(m?js|ts|html)$/.test(f) && !f.startsWith("tests/")).flatMap((f) =>
  gained(f).filter((l) => /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML\(|document\.write\(/.test(l)).map((l) => `\`${f}\`: \`${l.trim()}\``)));

console.log(`## Security surface\n\nWorked out from the diff against \`${base}\` by \`scripts/surface-report.mjs\`. The release audit starts here, along with each PR's own "Security surface" section.\n`);
console.log(sections.length ? sections.join("\n\n") : "Nothing found: no new routes, tables, settings, headers, published files, dependencies or HTML writes.");
