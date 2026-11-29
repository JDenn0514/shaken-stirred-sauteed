// The release's security surface (scripts/surface-report.mjs, ADR 0006): what
// a release adds that an attacker could reach, worked out from the diff, so
// the release audit starts there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { surfaceReport } from "../helpers/surface-report.mjs";

const LOCK = (pkgs) => ({ packages: { "": {}, ...Object.fromEntries(Object.entries(pkgs).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });
const BASE = {
  ".assetsignore": "worker\nREADME.md\n",
  "README.md": "# Site",
  "index.html": "<!doctype html>",
  "worker/src/index.ts": 'if (url.pathname === "/api/me") return me();\n',
  "worker/migrations/0001_auth.sql": "create table user (id text);\n",
  "wrangler.jsonc": '{ "vars": { "SITE_URL": "https://x.test" } }\n',
  "_headers": "/*\n  X-Frame-Options: DENY\n",
  "assets/page.js": "el.textContent = name;\n",
  "package-lock.json": LOCK({ zod: "4.0.0" }),
};

test("says when a release adds nothing to the surface", () => {
  const report = surfaceReport({ base: BASE, head: { "README.md": "# Site, now with more" } });
  assert.match(report, /^## Security surface/m);
  assert.match(report, /Nothing found/);
});

test("lists new routes, tables, settings, headers, published files, dependencies and HTML writes", () => {
  const report = surfaceReport({
    base: BASE,
    head: {
      "worker/src/index.ts": 'if (url.pathname === "/api/me") return me();\nif (url.pathname === "/api/cookbook") return cookbook();\n',
      "worker/migrations/0002_cookbook.sql": "CREATE TABLE recipe (id text, user_id text);\nALTER TABLE user ADD COLUMN role text;\n",
      "wrangler.jsonc": '{ "vars": { "SITE_URL": "https://x.test", "INVITES": "on" } }\n',
      "_headers": "/*\n  X-Frame-Options: SAMEORIGIN\n",
      "notes.txt": "x",
      "assets/page.js": "el.textContent = name;\nel.innerHTML = recipe.title;\n",
      "package-lock.json": LOCK({ zod: "4.1.0", jose: "6.1.0" }),
    },
  });
  assert.match(report, /### Routes\n\n- `\/api\/cookbook`/);
  assert.doesNotMatch(report, /`\/api\/me`/);
  assert.match(report, /### Database\n\n- `worker\/migrations\/0002_cookbook\.sql`: `CREATE TABLE recipe/);
  assert.match(report, /`ALTER TABLE user ADD COLUMN role text;`/);
  assert.match(report, /### Settings and bindings \(`wrangler\.jsonc`\)\n\n```diff\n[^`]*\+.*INVITES/);
  assert.match(report, /### Headers \(`_headers`\)\n\n```diff\n[^`]*\+  X-Frame-Options: SAMEORIGIN/);
  assert.match(report, /### Newly published files\n\n- `notes\.txt`/);
  assert.match(report, /### Dependencies\n\n- `jose` 6\.1\.0 \(new\)\n- `zod` 4\.0\.0 → 4\.1\.0/);
  assert.match(report, /### HTML written into a page\n\n- `assets\/page\.js`: `el\.innerHTML = recipe\.title;`/);
});
