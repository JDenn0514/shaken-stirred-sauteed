// Branch previews and local runs never touch the live database or its secret
// (docs/specs/multi-user-security.md, rule 9). This is the repo's half of that
// rule: what wrangler.jsonc and the npm scripts would let a run on this
// computer, or a branch's preview, reach. The dashboard's half (what a preview
// version is given there, and where the secrets are set) is checked by hand.
//
// Local runs today are the Worker's tests, which read wrangler.jsonc but get a
// local D1 database and stand-in secrets (worker/vitest.config.ts). They would
// reach the real one only if a binding said "remote": true, or a script ran
// wrangler against Cloudflare with --remote. These are tripwires for the
// usual ways in, not proof: a wrangler command that only works remotely
// (`d1 info`, `d1 time-travel`) needs no --remote, and nothing here can see a
// local secrets file or what someone runs by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
// wrangler's own reader, so the config is read as wrangler reads it (comments
// and all). It's experimental: if a wrangler update renames it, this import
// fails, and the reader to use instead is in wrangler's exports.
import { experimental_readRawConfig } from "wrangler";

const root = new URL("../../", import.meta.url);
const config = () => experimental_readRawConfig({ config: fileURLToPath(new URL("wrangler.jsonc", root)) }).rawConfig;

// Every place in the config that says "remote", with its path, for the message.
function remotes(value, path = "") {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) =>
    (/remote/i.test(key) && v) ? [`${path}${key}`] : remotes(v, `${path}${key}.`));
}

test("no binding in wrangler.jsonc reaches the live database from a local run", () => {
  assert.deepEqual(remotes(config()), [],
    'A binding with "remote": true makes the Worker\'s tests and `wrangler dev` use the real database. Take it out: local runs get a local D1 made from the migrations.');
});

test("branch previews get no bindings, settings or secrets", () => {
  assert.deepEqual(config().previews, {},
    'wrangler.jsonc\'s "previews" block must stay empty, so a branch\'s preview (Dependabot\'s too) gets no database, vars or secrets. See the comment above it.');
});

test("staging has a database of its own, and no preview database is the live one", () => {
  const c = config();
  const live = c.d1_databases.map((d) => d.database_id);
  const staging = c.env?.staging?.d1_databases ?? [];
  assert.ok(staging.length, "env.staging has no database of its own, so it would get none, or the live one if someone copies it in.");
  for (const [name, env] of [["(top level)", c], ...Object.entries(c.env ?? {})]) {
    for (const d of env.d1_databases ?? []) {
      if (env !== c) assert.ok(!live.includes(d.database_id), `env.${name}'s ${d.binding} is the live database (${d.database_id}). Give it its own.`);
      assert.ok(!live.includes(d.preview_database_id),
        `${name}'s ${d.binding} has the live database as its preview_database_id, which \`wrangler dev --remote\` would use.`);
    }
  }
});

test("no npm script, git hook or workflow runs wrangler against the live database", async () => {
  for (const file of ["package.json", "worker/package.json"]) {
    const { scripts = {} } = JSON.parse(await readFile(new URL(file, root), "utf8"));
    for (const [name, line] of Object.entries(scripts)) {
      assert.ok(!/--remote\b/.test(line), `${file}'s "${name}" script runs with --remote, which reaches the live database. Run that by hand, as README's "Hosting" says.`);
    }
  }
  const others = [".githooks/", ".github/workflows/"];
  for (const dir of others) {
    for (const name of await readdir(new URL(dir, root))) {
      const text = await readFile(new URL(dir + name, root), "utf8");
      assert.ok(!/--remote\b/.test(text), `${dir}${name} runs something with --remote, which reaches the live database. Run that by hand, as README's "Hosting" says.`);
    }
  }
});

// The secrets the Worker reads (worker/env.d.ts, all but the optional ones,
// which only the tests set). Each needs a stand-in in the tests' bindings,
// which win over anything wrangler finds itself, so a real secret kept in a
// .dev.vars file on this computer never reaches them.
test("the Worker's tests stand in for every secret it reads", async () => {
  const types = await readFile(new URL("worker/env.d.ts", root), "utf8");
  const secrets = [...types.matchAll(/^\s*([A-Z][A-Z0-9_]*): string;/gm)].map((m) => m[1]);
  assert.ok(secrets.includes("BETTER_AUTH_SECRET"), "Couldn't find the secrets in worker/env.d.ts");
  const testSettings = await readFile(new URL("worker/vitest.config.ts", root), "utf8");
  const bindings = testSettings.slice(testSettings.indexOf("bindings: {"), testSettings.indexOf("outboundService"));
  for (const name of secrets) {
    assert.match(bindings, new RegExp(`\\b${name}: "`),
      `worker/vitest.config.ts has no stand-in for ${name}, so the tests would take it from a .dev.vars file if one is there. Add one to its miniflare bindings.`);
  }
});

test("the Worker's tests ask for nothing remote", async () => {
  const text = await readFile(new URL("worker/vitest.config.ts", root), "utf8");
  assert.ok(!/remoteBindings\s*:\s*true|\bremote\s*:\s*true/.test(text),
    "worker/vitest.config.ts turns on remote bindings, which gives the tests the live database. Keep them local.");
});
