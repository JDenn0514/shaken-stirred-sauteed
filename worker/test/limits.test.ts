// Each member's limits (docs/specs/multi-user-design.md, "Limits"; security
// rule 7): a limit reached answers 429 with which one and when it resets,
// breaks nothing else, and the next UTC day starts afresh. The owner has none.
import { createScheduledController, env } from "cloudflare:test";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetAuth } from "../src/auth.ts";
import worker from "../src/index.ts";
import { SITE, invite, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

const recipe = (title: string) => ({ title, category: "cooking", ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."] });
const post = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// A member of their own, so no other test's use counts against them.
let n = 0;
async function member() {
  const name = `limits${++n}`;
  await invite(`${name.toLowerCase()}@example.com`);
  const { b } = await signInWithGoogle(name);
  return { b, email: `${name.toLowerCase()}@example.com` };
}

// Today's count of one kind of use, as if they'd used it that many times.
async function used(email: string, kind: string, count: number, by = "email") {
  const user = await env.DB.prepare(`select "id" from "user" where "${by}" = ?`).bind(email).first<{ id: string }>();
  const day = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(`insert into "usage" ("userId", "day", "kind", "count") values (?, ?, ?, ?)`).bind(user!.id, day, kind, count).run();
}

afterEach(() => vi.useRealTimers());

describe("100 saves a day", () => {
  it("refuses the 101st save of the day, saying which limit and when it resets, and saves nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T15:00:00Z"));
    const { b, email } = await member();
    await used(email, "save", 99);
    expect((await b.fetch("/api/cookbook/save", post({ slug: "dal", recipe: recipe("Dal") }))).status).toBe(200);
    const res = await b.fetch("/api/cookbook/save", post({ slug: "soup", recipe: recipe("Soup") }));
    expect(res.status).toBe(429);
    const body = await res.json<any>();
    expect(body).toMatchObject({ limit: "saves", resetsAt: "2026-12-08T00:00:00.000Z" });
    expect(body.error).toMatch(/100/);
    expect(body.error).toMatch(/tomorrow/);
    expect(res.headers.get("Retry-After")).toBe(String(9 * 60 * 60));
    expect((await b.fetch("/api/cookbook/soup")).status).toBe(404);
    // Nothing else is broken: the cookbook still opens.
    expect((await b.fetch("/api/cookbook/dal")).status).toBe(200);
  });

  it("counts deletes too", async () => {
    const { b, email } = await member();
    await putRecipes(email, { dal: recipe("Dal") });
    await used(email, "save", 100);
    const res = await b.fetch("/api/cookbook/delete", post({ slug: "dal", version: 1 }));
    expect(res.status).toBe(429);
    expect((await b.fetch("/api/cookbook/dal")).status).toBe(200);
  });

  it("starts afresh the next UTC day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T23:59:00Z"));
    const { b, email } = await member();
    await used(email, "save", 100);
    expect((await b.fetch("/api/cookbook/save", post({ slug: "dal", recipe: recipe("Dal") }))).status).toBe(429);
    vi.setSystemTime(new Date("2026-12-08T00:01:00Z"));
    expect((await b.fetch("/api/cookbook/save", post({ slug: "dal", recipe: recipe("Dal") }))).status).toBe(200);
  });

  it("is one member's alone", async () => {
    const { email } = await member();
    await used(email, "save", 100);
    const { b: other } = await member();
    expect((await other.fetch("/api/cookbook/save", post({ slug: "dal", recipe: recipe("Dal") }))).status).toBe(200);
  });
});

describe("500 recipes in a cookbook", () => {
  it("refuses a new recipe once the cookbook holds 500, saying it doesn't reset by itself, but still saves an edit", async () => {
    const { b, email } = await member();
    await putRecipes(email, Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`dish-${i}`, recipe(`Dish ${i}`)])));
    const res = await b.fetch("/api/cookbook/save", post({ slug: "one-more", recipe: recipe("One More") }));
    expect(res.status).toBe(429);
    const body = await res.json<any>();
    expect(body).toMatchObject({ limit: "recipes", resetsAt: null });
    expect(body.error).toMatch(/500/);
    expect(res.headers.get("Retry-After")).toBeNull();
    expect((await b.fetch("/api/cookbook/one-more")).status).toBe(404);
    expect((await b.fetch("/api/cookbook/save", post({ slug: "dish-0", recipe: recipe("Dish Zero"), version: 1 }))).status).toBe(200);
  });
});

// Every real recipe, as text, to check the size limit leaves room for them.
const REAL = import.meta.glob<string>("../../recipes/*.json", { query: "?raw", import: "default", eager: true });

describe("a recipe's size", () => {
  it("refuses a save too big to be a recipe before reading it as JSON, and saves nothing", async () => {
    const { b } = await member();
    const huge = JSON.stringify({ slug: "huge", recipe: { ...recipe("Huge"), description: "x".repeat(60_000) } });
    const res = await b.fetch("/api/cookbook/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: huge });
    expect(res.status).toBe(413);
    expect(await res.json<any>()).toMatchObject({ limit: "recipeSize" });
    expect((await b.fetch("/api/cookbook/huge")).status).toBe(404);
    // Not even read as JSON: too big and broken is "too big", not "not JSON".
    const broken = await b.fetch("/api/cookbook/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: `{${"x".repeat(60_000)}` });
    expect(broken.status).toBe(413);
  });

  it("leaves room for the biggest real recipe at twice its size", async () => {
    const { b } = await member();
    const [slug, text] = Object.entries(REAL).filter(([p]) => !/\/(index|vocabulary)\.json$/.test(p))
      .map(([p, t]) => [p.replace(/^.*\/(.*)\.json$/, "$1"), t]).sort((x, y) => y[1].length - x[1].length)[0];
    const real = JSON.parse(text);
    const doubled = { ...real, description: `${real.description ?? ""}${" ".repeat(text.length)}` };
    const res = await b.fetch("/api/cookbook/save", post({ slug, recipe: doubled }));
    expect(res.status, slug).not.toBe(413);
  });
});

describe("30 web pages a day", () => {
  const getPage = (b: Awaited<ReturnType<typeof member>>["b"], url: string) => b.fetch("/api/fetch", post({ url }));
  const reached = async () => (await fetch("https://fake-sites.test/reached")).json<string[]>();

  it("gets a member the 30th page of the day, and refuses the 31st without asking the site", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T20:30:00Z"));
    const { b, email } = await member();
    await used(email, "fetch", 29);
    expect((await getPage(b, "https://recipes.example/lemon-bars")).status).toBe(200);
    const res = await getPage(b, "https://recipes.example/lemon-bars?31st");
    expect(res.status).toBe(429);
    const body = await res.json<any>();
    expect(body).toMatchObject({ limit: "fetches", resetsAt: "2026-12-08T00:00:00.000Z" });
    expect(body.error).toMatch(/30/);
    expect(body.error).toMatch(/tomorrow/);
    expect(body.error).toMatch(/paste/);
    expect(await reached()).not.toContain("https://recipes.example/lemon-bars?31st");
    // Saving isn't touched by it.
    expect((await b.fetch("/api/cookbook/save", post({ slug: "dal", recipe: recipe("Dal") }))).status).toBe(200);
  });

  it("doesn't count an address it refuses before asking anyone", async () => {
    const { b, email } = await member();
    await used(email, "fetch", 29);
    expect((await getPage(b, "http://recipes.example/lemon-bars")).status).toBe(400);
    expect((await getPage(b, "https://recipes.example/lemon-bars")).status).toBe(200);
  });

  it("starts afresh the next UTC day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    const { b, email } = await member();
    await used(email, "fetch", 30);
    expect((await getPage(b, "https://recipes.example/lemon-bars")).status).toBe(429);
    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    expect((await getPage(b, "https://recipes.example/lemon-bars")).status).toBe(200);
  });

  it("only counts a page asked for from the site's own pages: from anywhere else, refused and not counted", async () => {
    const { b, email } = await member();
    await used(email, "fetch", 29);
    const elsewhere = await b.fetch("/api/fetch", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ url: "https://recipes.example/lemon-bars?elsewhere" }) });
    expect(elsewhere.status).toBe(403);
    expect(await reached()).not.toContain("https://recipes.example/lemon-bars?elsewhere");
    expect((await getPage(b, "https://recipes.example/lemon-bars")).status).toBe(200);
  });

  it("doesn't apply to the owner, who has no limits", async () => {
    const { b } = await signIn("jacob");
    await used("Jacob Dennen", "fetch", 30, "name");
    expect((await getPage(b, "https://recipes.example/lemon-bars")).status).toBe(200);
  });
});

describe("taken off the invite list", () => {
  it("leaves no usage rows behind (security rule 8)", async () => {
    const { b, email } = await member();
    expect((await b.fetch("/api/cookbook/save", post({ slug: "dal", recipe: recipe("Dal") }))).status).toBe(200);
    expect((await b.fetch("/api/fetch", post({ url: "https://recipes.example/lemon-bars" }))).status).toBe(200);
    const id = (await env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email).first<{ id: string }>())!.id;
    await env.DB.prepare(`delete from "invite" where "email" = ?`).bind(email).run();
    expect((await b.fetch("/api/me")).status).toBe(401);
    expect((await env.DB.prepare(`select count(*) as n from "usage" where "userId" = ?`).bind(id).first<{ n: number }>())!.n).toBe(0);
    expect(await env.DB.prepare(`select 1 from "user" where "id" = ?`).bind(id).first()).toBeNull();
  });
});

// The database as it is once the account has used up D1's free daily rows:
// every query fails, until midnight UTC, with D1's own message.
const D1_SAYS = "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Please upgrade to a Workers Paid plan or wait until 00:00 UTC to continue.";
function usedUp(db: D1Database): D1Database {
  const fail = () => Promise.reject(new Error(D1_SAYS));
  const statement = { bind: () => statement, run: fail, all: fail, first: fail, raw: fail };
  return new Proxy(db, { get: (target, key) => (key === "prepare" ? () => statement : key === "batch" || key === "exec" ? fail : Reflect.get(target, key)) });
}

describe("D1's own daily limit", () => {
  it("answers 429, saying when it resets, never 500, and Better Auth carries on after", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T22:00:00Z"));
    const { b } = await member();
    const cookie = [...b.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    forgetAuth();
    try {
      for (const [method, path] of [["GET", "/api/cookbook"], ["GET", "/api/me"], ["POST", "/api/cookbook/save"]]) {
        const res = await worker.fetch(new Request(`${SITE}${path}`, {
          method, headers: { Cookie: cookie, Origin: SITE, "Content-Type": "application/json" },
          ...(method === "POST" ? { body: JSON.stringify({ slug: "dal", recipe: recipe("Dal") }) } : {}),
        }), { ...env, DB: usedUp(env.DB) });
        expect(res.status, `${method} ${path}`).toBe(429);
        expect(await res.json<any>(), path).toMatchObject({ limit: "database", resetsAt: "2026-12-08T00:00:00.000Z" });
        expect(res.headers.get("Retry-After")).toBe(String(2 * 60 * 60));
        // Still signed in, as far as the pages know.
        expect(res.headers.getSetCookie().join(), path).not.toMatch(/signed-in=;/);
      }
    } finally {
      forgetAuth();
    }
    expect((await b.fetch("/api/cookbook")).status).toBe(200);
  });
});

describe("the daily clean-up", () => {
  it("removes the days of use before today, expired sessions and expired sign-in checks, and nothing current", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T04:00:00Z"));
    const { b, email } = await member();
    const id = (await env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email).first<{ id: string }>())!.id;
    const at = "2026-12-01T00:00:00.000Z";
    await env.DB.batch([
      env.DB.prepare(`insert into "usage" values (?1, '2026-12-05', 'save', 3), (?1, '2026-12-06', 'fetch', 2), (?1, '2026-12-07', 'save', 1)`).bind(id),
      env.DB.prepare(`insert into "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId") values ('old-session', '2026-12-07T03:59:59.000Z', 'old-token', ?2, ?2, ?1)`).bind(id, at),
      env.DB.prepare(`insert into "verification" values ('old-check', 'x', 'y', '2026-12-07T03:00:00.000Z', ?1, ?1), ('new-check', 'x', 'y', '2026-12-07T04:10:00.000Z', ?1, ?1)`).bind(at),
    ]);

    await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: "17 4 * * *" }), env);

    const all = async (sql: string) => (await env.DB.prepare(sql).bind(id).all()).results;
    expect(await all(`select "day", "kind", "count" from "usage" where "userId" = ?`)).toEqual([{ day: "2026-12-07", kind: "save", count: 1 }]);
    expect((await all(`select "id" from "session" where "userId" = ?`)).map((r) => r.id)).not.toContain("old-session");
    expect((await env.DB.prepare(`select "id" from "verification" where "id" in ('old-check', 'new-check')`).all()).results).toEqual([{ id: "new-check" }]);
    // Their current session is kept: still signed in.
    expect((await b.fetch("/api/cookbook")).status).toBe(200);
  });
});

// Security rule 2 for the usage table: whatever one member uses, the other's
// allowance is untouched, and the first gets the same answers whatever the
// other has used. ACCESS_SEED=<seed> replays it, as for the access laws.
const seed = Number(env.ACCESS_SEED) || Date.now() % 2 ** 31;
describe(`the usage ownership law (seed ${seed})`, { timeout: 30_000 }, () => {
  it("one member's use never counts against another's, nor shows in their answers", async () => {
    const a = await member();
    const other = await member();
    const ids = await Promise.all([a, other].map(async ({ email }) => (await env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email).first<{ id: string }>())!.id));
    const count = (id: string, kind: string, times: number) => env.DB.prepare(`insert into "usage" ("userId", "day", "kind", "count") values (?, ?, ?, ?)`).bind(id, new Date().toISOString().slice(0, 10), kind, times);
    const start = (mine: number[], theirs: number[]) => env.DB.batch([env.DB.prepare(`delete from "usage"`), env.DB.prepare(`delete from "recipe"`),
      count(ids[0], "save", mine[0]), count(ids[0], "fetch", mine[1]), count(ids[1], "save", theirs[0]), count(ids[1], "fetch", theirs[1])]);
    const act = (b: typeof a.b, what: string, i: number) => (what === "save"
      ? b.fetch("/api/cookbook/save", post({ slug: `dish-${i}`, recipe: recipe(`Dish ${i}`) }))
      : b.fetch("/api/fetch", post({ url: "https://recipes.example/lemon-bars" })));
    // Today's saves and fetches so far, either side of their limits.
    const sofar = fc.tuple(fc.integer({ min: 95, max: 101 }), fc.integer({ min: 26, max: 31 }));
    await fc.assert(fc.asyncProperty(sofar, sofar, sofar, fc.array(fc.constantFrom("save", "fetch"), { maxLength: 6 }), async (mine, theirs, otherTheirs, actions) => {
      await start(mine, theirs);
      const answers = [];
      for (const [i, what] of actions.entries()) answers.push((await act(a.b, what, i)).status);
      // The other's allowance is as it was: their next save and fetch answer as their own counts say.
      expect((await act(other.b, "save", 99)).status).toBe(theirs[0] < 100 ? 200 : 429);
      expect((await act(other.b, "fetch", 0)).status).toBe(theirs[1] < 30 ? 200 : 429);
      // The same actions, with the other having used something else, answer the same.
      await start(mine, otherTheirs);
      const again = [];
      for (const [i, what] of actions.entries()) again.push((await act(a.b, what, i)).status);
      expect(again).toEqual(answers);
    }), { numRuns: 30, seed });
  });
});
