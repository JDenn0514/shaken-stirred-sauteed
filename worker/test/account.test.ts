// A member's Account page (docs/specs/multi-user-design.md, "Leaving"):
// Download my cookbook, and Delete my account, which leaves nothing of theirs
// in any table (security rule 8). The owner gets 404 from both.
import { env } from "cloudflare:test";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { SITE, browser, hintCookie, invite, newDay, putRecipes, sessionCookie, signIn, signInWithGoogle } from "./browser.ts";

beforeEach(newDay);

const recipe = (title: string, extra: Record<string, unknown> = {}) => ({
  title, category: "cooking", ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."], ...extra,
});
// Only this file's people's recipes: the test files run side by side.
const clear = (email: string) => env.DB.prepare(`delete from "recipe" where "userId" = (select "id" from "user" where "email" = ?)`).bind(email).run();
// On the invite list, whether or not an earlier test here put them there.
const invited = (email: string) => env.DB.prepare(`insert or ignore into "invite" ("email", "invitedAt") values (?, ?)`).bind(email, new Date().toISOString()).run();

describe("GET /api/account/download", () => {
  it("gives every recipe in the member's cookbook as one JSON file, slug to recipe, as they're kept", async () => {
    await invited("keeper@example.com");
    const { b } = await signInWithGoogle("keeper");
    const pesto = recipe("Pesto", { source: { name: "Nonna" } });
    const dal = recipe("Dal", { ingredients: [{ qty: "1 cup", item: "Pesto", recipe: "pesto" }] });
    await clear("keeper@example.com");
    await putRecipes("keeper@example.com", { pesto, dal });
    const res = await b.fetch("/api/account/download");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Disposition")).toBe(`attachment; filename="my-cookbook.json"`);
    const body = await res.json<Record<string, unknown>>();
    expect(body).toEqual({ dal, pesto });
    // By name, so the file is the same each time.
    expect(Object.keys(body)).toEqual(["dal", "pesto"]);
  });

  it("is an empty file for an empty cookbook", async () => {
    await invited("neighbour@example.com");
    const { b } = await signInWithGoogle("neighbour");
    await clear("neighbour@example.com");
    const res = await b.fetch("/api/account/download");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
  });

  it("never has another member's recipes", async () => {
    await invited("keeper@example.com");
    await invited("neighbour@example.com");
    const { b: a } = await signInWithGoogle("keeper");
    await signInWithGoogle("neighbour");
    await clear("keeper@example.com");
    await clear("neighbour@example.com");
    await putRecipes("keeper@example.com", { aioli: recipe("Aioli") });
    await putRecipes("neighbour@example.com", { "secret-sauce": recipe("Secret Sauce") });
    expect(Object.keys(await (await a.fetch("/api/account/download")).json<object>())).toEqual(["aioli"]);
  });

  it("answers the owner 404", async () => {
    const { b } = await signIn("jacob");
    expect((await b.fetch("/api/account/download")).status).toBe(404);
  });

  it("only answers GET", async () => {
    await invited("keeper@example.com");
    const { b } = await signInWithGoogle("keeper");
    const res = await b.fetch("/api/account/download", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });

  it("signed out: 401", async () => {
    expect((await browser().fetch("/api/account/download")).status).toBe(401);
  });
});

// Every table the migrations make, and how a person's rows in it are found.
// A table added by a later migration fails "covers every table" until it's
// here, so Delete my account can't leave it behind.
const MIGRATIONS = import.meta.glob<string>("../migrations/*.sql", { query: "?raw", import: "default", eager: true });
const tables = [...new Set(Object.values(MIGRATIONS).flatMap((sql) => [...sql.matchAll(/create table (?:if not exists )?"?(\w+)"?/gi)].map((m) => m[1])))];
type Person = { id: string; email: string };
const ROWS: Record<string, (p: Person) => D1PreparedStatement> = {
  user: ({ id }) => env.DB.prepare(`select * from "user" where "id" = ?`).bind(id),
  session: ({ id }) => env.DB.prepare(`select * from "session" where "userId" = ?`).bind(id),
  account: ({ id }) => env.DB.prepare(`select * from "account" where "userId" = ?`).bind(id),
  recipe: ({ id }) => env.DB.prepare(`select * from "recipe" where "userId" = ?`).bind(id),
  usage: ({ id }) => env.DB.prepare(`select * from "usage" where "userId" = ?`).bind(id),
  invite: ({ email }) => env.DB.prepare(`select * from "invite" where "email" = ?`).bind(email),
  // Short-lived checks while signing in (Better Auth's OAuth state), tied to
  // no user: any that names them would be theirs.
  verification: ({ id, email }) => env.DB.prepare(`select * from "verification" where instr("value", ?1) or instr("value", ?2) or instr("identifier", ?1) or instr("identifier", ?2)`).bind(id, email),
};
const theirRows = async (p: Person) => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await ROWS[t](p).all()).results.length])));
const NOTHING = () => Object.fromEntries(tables.map((t) => [t, 0]));
const userOf = (email: string) => env.DB.prepare(`select "id", "email" from "user" where "email" = ?`).bind(email).first<Person>();

const PHRASE = "delete my account";
const deleting = (b: ReturnType<typeof browser>, body: unknown, headers: Record<string, string> = {}) =>
  b.fetch("/api/account/delete", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("POST /api/account/delete", () => {
  it("covers every table the migrations make", () => {
    expect(tables.length, "no tables found in ../migrations/*.sql").toBeGreaterThan(0);
    expect(tables.filter((t) => !ROWS[t]), "add these to ROWS in account.test.ts: how a person's rows are found").toEqual([]);
  });

  it("with the phrase typed, leaves nothing of theirs in any table, signs them out and touches nobody else", async () => {
    await invite("leaving@example.com");
    const { b } = await signInWithGoogle("leaving");
    // On a second device too.
    const { b: phone } = await signInWithGoogle("leaving");
    await putRecipes("leaving@example.com", { aioli: recipe("Aioli"), pesto: recipe("Pesto") });
    await b.fetch("/api/cookbook/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: "dal", recipe: recipe("Dal") }) });
    await invited("neighbour@example.com");
    await signInWithGoogle("neighbour");
    await clear("neighbour@example.com");
    await putRecipes("neighbour@example.com", { "ragu-b": recipe("Ragù") });
    const me = (await userOf("leaving@example.com"))!;
    const other = (await userOf("neighbour@example.com"))!;
    const before = await theirRows(me);
    expect(before.recipe).toBe(3);
    expect(before.usage).toBe(1);
    expect(before.session).toBe(2);
    const othersBefore = await theirRows(other);

    // Capitals and spaces as a phone's keyboard might add them.
    const res = await deleting(b, { confirm: "  Delete my account " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(sessionCookie(res)?.value).toBe("");
    expect(sessionCookie(res)?.attrs["max-age"]).toBe("0");
    expect(hintCookie(res)?.attrs["max-age"]).toBe("0");
    expect(b.jar.size).toBe(0);

    expect(await theirRows(me)).toEqual(NOTHING());
    expect(await theirRows(other)).toEqual(othersBefore);
    expect((await phone.fetch("/api/me")).status).toBe(401);
    // Their invite went too: signing in again is refused.
    const again = await signInWithGoogle("leaving");
    expect(new URL(again.back.headers.get("Location")!, SITE).pathname).toBe("/api/auth/error");
    expect(await userOf("leaving@example.com")).toBeNull();
  });

  for (const [what, body] of [["no phrase", {}], ["the wrong phrase", { confirm: "delete" }], ["not a string", { confirm: ["delete my account"] }], ["no JSON", null]] as const) {
    it(`with ${what}: refused, and nothing deleted`, async () => {
      await invited("keeper@example.com");
      const { b } = await signInWithGoogle("keeper");
      const me = (await userOf("keeper@example.com"))!;
      const before = await theirRows(me);
      const res = await deleting(b, body);
      expect(res.status).toBe(400);
      expect((await res.json<{ error: string }>()).error).toBe(`Type “${PHRASE}” to delete your account.`);
      expect(await theirRows(me)).toEqual(before);
      expect((await b.fetch("/api/me")).status).toBe(200);
    });
  }

  it("only from the site's own pages: another site's request is refused, and nothing deleted", async () => {
    await invited("keeper@example.com");
    const { b } = await signInWithGoogle("keeper");
    const me = (await userOf("keeper@example.com"))!;
    const before = await theirRows(me);
    for (const origin of ["https://evil.example", "null"]) {
      const res = await deleting(b, { confirm: PHRASE }, { Origin: origin });
      expect(res.status, origin).toBe(403);
    }
    expect(await theirRows(me)).toEqual(before);
  });

  // Security rule 4 as a law: from anywhere but the site's own pages, whatever
  // is typed, nothing is deleted. ACCESS_SEED=<seed> replays it.
  const seed = Number(env.ACCESS_SEED) || Date.now() % 2 ** 31;
  it(`another site's request never deletes anything, whatever it sends (seed ${seed})`, { timeout: 30_000 }, async () => {
    await invited("keeper@example.com");
    const { b } = await signInWithGoogle("keeper");
    const me = (await userOf("keeper@example.com"))!;
    const before = await theirRows(me);
    const elsewhere = fc.oneof(
      fc.constantFrom("", "null", "https://evil.example", "http://shaken-stirred-sauteed.com", "https://shaken-stirred-sauteed.com.evil.example"),
      fc.webUrl().map((u) => new URL(u).origin),
    ).filter((o) => o !== SITE);
    const phrase = fc.oneof(fc.constantFrom(PHRASE, " Delete My Account "), fc.string({ maxLength: 20 }));
    await fc.assert(fc.asyncProperty(elsewhere, phrase, async (origin, confirm) => {
      const res = await deleting(b, { confirm }, { Origin: origin });
      expect(res.status, `from "${origin}"`).toBe(403);
      expect(await theirRows(me)).toEqual(before);
    }), { numRuns: 60, seed });
  });

  it("answers the owner 404, and deletes nothing", async () => {
    const { b } = await signIn("jacob");
    const res = await deleting(b, { confirm: PHRASE });
    expect(res.status).toBe(404);
    expect((await b.fetch("/api/me")).status).toBe(200);
  });

  it("only answers POST", async () => {
    await invited("keeper@example.com");
    const { b } = await signInWithGoogle("keeper");
    const res = await b.fetch("/api/account/delete");
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  it("signed out: 401", async () => {
    expect((await deleting(browser(), { confirm: PHRASE })).status).toBe(401);
  });
});
