// A member's cookbook (docs/specs/multi-user-design.md, "The cookbook API"):
// listing it, the owner having none, and everything of a member's going when
// they're taken off the invite list. The ownership law at the end checks that
// two members never see each other's recipes.
import { env } from "cloudflare:test";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { browser, invite, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

const recipe = (title: string, category = "cooking") => ({
  title, category, ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."],
});

describe("GET /api/cookbook", () => {
  it("lists a member's recipes as index entries, by title", async () => {
    await invite("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await putRecipes("cook-a@example.com", { "zucchini-bread": recipe("Zucchini Bread", "baking"), "aioli": recipe("Aioli") });
    const res = await b.fetch("/api/cookbook");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const list = await res.json<any[]>();
    expect(list.map((r) => [r.slug, r.title, r.category])).toEqual([["aioli", "Aioli", "cooking"], ["zucchini-bread", "Zucchini Bread", "baking"]]);
    // The same fields the recipes page reads from recipes/index.json.
    expect(Object.keys(list[0])).toEqual(expect.arrayContaining(["slug", "title", "category", "kind", "facets", "search", "totalMinutes", "links"]));
  });

  it("is empty for a new member", async () => {
    await invite("cook-b@example.com");
    const { b } = await signInWithGoogle("cookB");
    const res = await b.fetch("/api/cookbook");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it("answers the owner 404: the public recipes are theirs, and they have no cookbook", async () => {
    const { b } = await signIn("jacob");
    for (const method of ["GET", "POST"]) {
      const res = await b.fetch("/api/cookbook", { method });
      expect(res.status, method).toBe(404);
    }
  });

  it("only answers GET", async () => {
    const { b } = await signInWithGoogle("cookA");
    const res = await b.fetch("/api/cookbook", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });

  it("signed out: 401", async () => {
    expect((await browser().fetch("/api/cookbook")).status).toBe(401);
  });
});

describe("taken off the invite list", () => {
  // Security rule 8 (docs/specs/multi-user-security.md): nothing of theirs is left.
  it("their recipes are deleted with their account, and nobody else's", async () => {
    await invite("cook-removed@example.com");
    const { b } = await signInWithGoogle("cookRemoved");
    const id = await putRecipes("cook-removed@example.com", { "aioli": recipe("Aioli"), "pesto": recipe("Pesto") });
    const others = await env.DB.prepare(`select count(*) as n from "recipe" where "userId" != ?`).bind(id).first<number>("n");

    await env.DB.prepare(`delete from "invite" where "email" = ?`).bind("cook-removed@example.com").run();
    expect((await b.fetch("/api/cookbook")).status).toBe(401);
    expect(await env.DB.prepare(`select count(*) as n from "recipe" where "userId" = ?`).bind(id).first<number>("n")).toBe(0);
    expect(await env.DB.prepare(`select count(*) as n from "recipe" where "userId" != ?`).bind(id).first<number>("n")).toBe(others);
  });
});

// The ownership law (security rule 2): two members, each with a random
// cookbook, sometimes sharing slugs. Neither ever sees the other's recipes,
// and what one sees doesn't change when the other's recipes are taken away,
// so someone else's recipe looks the same as one that doesn't exist. Each
// cookbook route joins this law as it's built. ACCESS_SEED=<seed> npm run
// test:worker runs the same cookbooks again.
const seed = Number(env.ACCESS_SEED) || Date.now() % 2 ** 31;
const cookbook = fc.dictionary(
  fc.constantFrom("pesto", "aioli", "dal", "tacos", "focaccia", "negroni", "ragu", "salsa"),
  fc.constantFrom("Pesto", "Aioli", "Dal", "Tacos", "Focaccia", "Ragù", "Salsa Roja", "Green Salsa").map((title) => recipe(title)),
  { maxKeys: 5 },
);

describe(`the ownership law (seed ${seed})`, { timeout: 30_000 }, () => {
  it("two members never see each other's recipes, and someone else's looks the same as none", async () => {
    for (const email of ["cook-a@example.com", "cook-b@example.com"]) {
      await env.DB.prepare(`insert or ignore into "invite" ("email", "invitedAt") values (?, ?)`).bind(email, new Date().toISOString()).run();
    }
    const { b: a } = await signInWithGoogle("cookA");
    const { b: other } = await signInWithGoogle("cookB");
    const people = [[a, "cook-a@example.com"], [other, "cook-b@example.com"]] as const;
    const list = async (b: typeof a) => (await (await b.fetch("/api/cookbook")).json<{ slug: string; title: string }[]>());
    const clear = (email: string) => env.DB.prepare(`delete from "recipe" where "userId" = (select "id" from "user" where "email" = ?)`).bind(email).run();

    await fc.assert(fc.asyncProperty(cookbook, cookbook, async (mine, theirs) => {
      for (const [, email] of people) await clear(email);
      await putRecipes("cook-a@example.com", mine);
      await putRecipes("cook-b@example.com", theirs);
      const seen = await Promise.all(people.map(([b]) => list(b)));
      expect(seen[0].map((r) => [r.slug, r.title]).sort()).toEqual(Object.entries(mine).map(([slug, r]) => [slug, r.title]).sort());
      expect(seen[1].map((r) => [r.slug, r.title]).sort()).toEqual(Object.entries(theirs).map(([slug, r]) => [slug, r.title]).sort());
      // Without the other's recipes, each sees exactly what they saw with them.
      await clear("cook-b@example.com");
      expect(await list(a)).toEqual(seen[0]);
      await putRecipes("cook-b@example.com", theirs);
      await clear("cook-a@example.com");
      expect(await list(other)).toEqual(seen[1]);
    }), { numRuns: 60, seed });
  });
});
