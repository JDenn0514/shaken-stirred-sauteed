// The service worker (sw.js), run with a fake `self`, `caches` and `fetch`:
// which requests it answers and keeps a copy of. Security
// (docs/specs/multi-user-design.md, "The pages"): it never stores the Worker's
// answers (a member's cookbook and recipes are among them), nor the page of a
// member's recipe (recipe.html?mine=<slug>), whose address names it, so nothing
// of a member's is kept on a shared phone after Sign out. The browser tests
// can't reach it: it only registers over HTTPS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SOURCE = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://sss.test";

// Loads sw.js and asks it for `path`: what it stored, and whether it answered.
async function request(path, method = "GET") {
  const listeners = {};
  const stored = [];
  const fakeSelf = { addEventListener: (type, fn) => { listeners[type] = fn; }, skipWaiting() {}, clients: { claim() {} } };
  const fakeCaches = {
    open: async () => ({ put: async (req) => { stored.push(new URL(req.url).pathname + new URL(req.url).search); } }),
    match: async () => undefined,
  };
  const fakeFetch = async () => new Response("{}", { status: 200 });
  new Function("self", "caches", "fetch", "location", SOURCE)(fakeSelf, fakeCaches, fakeFetch, new URL(ORIGIN));
  let answered = null;
  listeners.fetch({ request: new Request(ORIGIN + path, { method }), respondWith: (p) => { answered = p; } });
  if (answered) await answered;
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { answered: !!answered, stored };
}

test("keeps a copy of the site's pages and Jacob's recipes, for offline", async () => {
  for (const path of ["/recipe.html?r=daiquiri", "/recipes/daiquiri.json", "/recipes/index.json"]) {
    assert.deepEqual(await request(path), { answered: true, stored: [path] }, path);
  }
});

test("never answers or stores anything from the Worker's /api/", async () => {
  for (const path of ["/api/cookbook", "/api/cookbook/daiquiri", "/api/me", "/api/recipe/daiquiri"]) {
    assert.deepEqual(await request(path), { answered: false, stored: [] }, path);
  }
});

test("never stores the page of a member's recipe", async () => {
  for (const path of ["/recipe.html?mine=daiquiri", "/recipe.html?mine=daiquiri#cook", "/recipe.html?x=1&mine=pesto"]) {
    assert.deepEqual((await request(path)).stored, [], path);
  }
});

test("leaves POSTs alone", async () => {
  assert.deepEqual(await request("/recipes/index.json", "POST"), { answered: false, stored: [] });
});
