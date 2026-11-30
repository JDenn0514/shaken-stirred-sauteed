// The rules CI checks on every pull request (scripts/check-pr.mjs, ADR 0006):
// site code reaches main only through a release from develop or a hotfix, and
// a PR that changes the Worker or what's served says what it changes for
// security.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPR } from "../../scripts/check-pr.mjs";

const SURFACE = "## What\n\nA change.\n\n## Security surface\n\nAdds `/api/cookbook`, members' own recipes only.\n";
const pr = (over) => ({ base: "develop", head: "claude/x", fork: false, labels: [], body: SURFACE, files: ["assets/app.js"], ...over });

test("a feature PR into develop passes", () => {
  assert.deepEqual(checkPR(pr()), []);
});

test("site code into main needs a release from develop or the hotfix label", () => {
  const [problem] = checkPR(pr({ base: "main" }));
  assert.match(problem, /site code reaches main through develop/);
  assert.match(problem, /hotfix/);
  assert.deepEqual(checkPR(pr({ base: "main", head: "develop" })), []);
  assert.deepEqual(checkPR(pr({ base: "main", labels: ["hotfix"] })), []);
});

test("a branch called develop in someone's fork isn't a release", () => {
  assert.equal(checkPR(pr({ base: "main", head: "develop", fork: true })).length, 1);
});

for (const file of ["worker/src/index.ts", "index.html", "sw.js", "_headers", ".assetsignore", "wrangler.jsonc", "package-lock.json", "tools/intake/intake.mjs", "style-guides/order-up-hybrid/preview/index.html"]) {
  test(`${file} counts as site code`, () => {
    assert.equal(checkPR(pr({ base: "main", files: [file] })).length, 1);
  });
}

test("recipes, docs, tests and CI go straight to main", () => {
  const files = ["recipes/pavlova.json", "recipes/index.json", "docs/adr/0006-x.md", "README.md", "tests/unit/x.test.mjs", ".github/workflows/ci.yml", "scripts/check-files.mjs"];
  assert.deepEqual(checkPR(pr({ base: "main", files, body: "" })), []);
});

for (const file of ["worker/src/index.ts", "worker/migrations/0002_cookbook.sql", "wrangler.jsonc", "_headers", ".assetsignore"]) {
  test(`changing ${file} needs a Security surface section that says what changed`, () => {
    for (const body of ["## What\n\nA change.", "## Security surface\n\nNone", "## Security surface\n\nNone.", "## Security surface\n\n<!-- what changed -->\n\n## Tests\n\nAll pass."]) {
      const [problem] = checkPR(pr({ files: [file], body }));
      assert.match(problem, /Security surface/, body);
      assert.match(problem, new RegExp(file.replaceAll(".", "\\.")));
    }
    assert.deepEqual(checkPR(pr({ files: [file] })), []);
  });
}

test("a hotfix that changes the Worker needs the section too", () => {
  assert.equal(checkPR(pr({ base: "main", labels: ["hotfix"], files: ["worker/src/index.ts"], body: "" })).length, 1);
});

test("a page-only PR doesn't need the section", () => {
  assert.deepEqual(checkPR(pr({ body: "", files: ["assets/recipe.js"] })), []);
});
