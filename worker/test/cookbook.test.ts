// A member's cookbook (docs/specs/multi-user-design.md, "The cookbook API"):
// listing it, the owner having none, and everything of a member's going when
// they're taken off the invite list. The ownership law at the end checks that
// two members never see each other's recipes.
import { env } from "cloudflare:test";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { COOKBOOK_ACTIONS, type CookbookAction } from "../src/cookbook.ts";
import { SITE, browser, invite, newDay, publicRecipes, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

// Each test, and each run of a law, starts a new day: these save more than a
// day's limit, and limits.test.ts is where the limits are tested.
beforeEach(newDay);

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

// On the invite list, whether or not an earlier test here put them there.
const invited = (email: string) => env.DB.prepare(`insert or ignore into "invite" ("email", "invitedAt") values (?, ?)`).bind(email, new Date().toISOString()).run();

describe("GET /api/cookbook/<slug>", () => {
  it("opens one of a member's recipes, with its version", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await putRecipes("cook-a@example.com", { "romesco": recipe("Romesco") });
    const res = await b.fetch("/api/cookbook/romesco");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ slug: "romesco", recipe: recipe("Romesco"), version: 1 });
  });

  it("answers 404 for a recipe that isn't there, or a name that can't be one", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    for (const name of ["nothing-here", "Aioli", "%E0", "a%2Fb", "%00"]) {
      const res = await b.fetch(`/api/cookbook/${name}`);
      expect(res.status, name).toBe(404);
    }
  });

  it("answers 404 for another member's recipe, as for one that isn't there", async () => {
    await invited("cook-a@example.com");
    await invited("cook-b@example.com");
    const { b: a } = await signInWithGoogle("cookA");
    await signInWithGoogle("cookB");
    await putRecipes("cook-b@example.com", { "secret-sauce": recipe("Secret Sauce") });
    const theirs = await a.fetch("/api/cookbook/secret-sauce");
    const none = await a.fetch("/api/cookbook/no-such-sauce");
    expect(theirs.status).toBe(404);
    expect(await theirs.json()).toEqual(await none.json());
  });

  it("answers the owner 404", async () => {
    const { b } = await signIn("jacob");
    for (const method of ["GET", "POST"]) {
      expect((await b.fetch("/api/cookbook/aioli", { method })).status, method).toBe(404);
    }
  });

  it("only answers GET", async () => {
    const { b } = await signInWithGoogle("cookA");
    const res = await b.fetch("/api/cookbook/aioli", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });

  it("signed out: 401", async () => {
    expect((await browser().fetch("/api/cookbook/aioli")).status).toBe(401);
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
// cookbook, sometimes sharing slugs. Neither ever sees the other's recipes, in
// the list, opening one by name or downloading their cookbook, and what one sees doesn't change when the
// other's recipes are taken away, so someone else's recipe looks the same as
// one that doesn't exist. Each
// cookbook route joins this law as it's built. ACCESS_SEED=<seed> npm run
// test:worker runs the same cookbooks again.
const seed = Number(env.ACCESS_SEED) || Date.now() % 2 ** 31;
const SLUGS = ["pesto", "aioli", "dal", "tacos", "focaccia", "negroni", "ragu", "salsa"];
const cookbook = fc.dictionary(
  fc.constantFrom(...SLUGS),
  // Sometimes with a linked ingredient, so another member's links are in play.
  fc.tuple(fc.constantFrom("Pesto", "Aioli", "Dal", "Tacos", "Focaccia", "Ragù", "Salsa Roja", "Green Salsa"), fc.option(fc.constantFrom(...SLUGS), { nil: undefined }))
    .map(([title, to]) => (to ? { ...recipe(title), ingredients: [{ qty: "1", item: "Base", recipe: to }] } : recipe(title))),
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
    // Everything one member can see: the list, and each name opened.
    const list = async (b: typeof a) => (await (await b.fetch("/api/cookbook")).json<{ slug: string; title: string }[]>());
    const opened = (b: typeof a) => Promise.all(SLUGS.map(async (slug) => {
      const res = await b.fetch(`/api/cookbook/${slug}`);
      return [slug, res.status, await res.json()];
    }));
    // Download my cookbook (the Account page) too: every recipe, as one file.
    const downloaded = async (b: typeof a) => (await b.fetch("/api/account/download")).json<Record<string, unknown>>();
    const everything = async (b: typeof a) => ({ list: await list(b), opened: await opened(b), downloaded: await downloaded(b) });
    const clear = (email: string) => env.DB.prepare(`delete from "recipe" where "userId" = (select "id" from "user" where "email" = ?)`).bind(email).run();

    await fc.assert(fc.asyncProperty(cookbook, cookbook, async (mine, theirs) => {
      for (const [, email] of people) await clear(email);
      await putRecipes("cook-a@example.com", mine);
      await putRecipes("cook-b@example.com", theirs);
      const seen = await Promise.all(people.map(([b]) => everything(b)));
      for (const [i, own] of [mine, theirs].entries()) {
        expect(seen[i].list.map((r) => [r.slug, r.title]).sort()).toEqual(Object.entries(own).map(([slug, r]) => [slug, r.title]).sort());
        // Each name opens their own recipe, or is 404: never the other's.
        expect(seen[i].opened.map(([slug, status, body]) => [slug, status, status === 200 ? (body as { recipe: unknown }).recipe : null]))
          .toEqual(SLUGS.map((slug) => (own[slug] ? [slug, 200, own[slug]] : [slug, 404, null])));
        expect(seen[i].downloaded).toEqual(own);
      }
      // Without the other's recipes, each sees exactly what they saw with them.
      await clear("cook-b@example.com");
      expect(await everything(a)).toEqual(seen[0]);
      await putRecipes("cook-b@example.com", theirs);
      await clear("cook-a@example.com");
      expect(await everything(other)).toEqual(seen[1]);
    }), { numRuns: 60, seed });
  });

  // Saving, deleting and adding: whatever one member sends, the other's
  // cookbook is untouched, and every answer is the same as when the other has
  // no recipes at all, so nothing about theirs leaks through a refusal (a name
  // taken, a version, a link) or a copy's name (Jacob's public recipes here,
  // jacobs() below, share names with the cookbooks').
  const change = fc.record({
    what: fc.constantFrom(...COOKBOOK_ACTIONS),
    slug: fc.constantFrom(...SLUGS),
    version: fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined }),
    title: fc.constantFrom("Pesto", "Dal", "Salsa Roja"),
    linkTo: fc.option(fc.constantFrom(...SLUGS), { nil: undefined }),
  });
  type Change = typeof change extends fc.Arbitrary<infer T> ? T : never;
  it("what one member saves, deletes or adds never touches the other's cookbook, and answers as if the other had none", async () => {
    const { b: a } = await signInWithGoogle("cookA");
    const { b: other } = await signInWithGoogle("cookB");
    const clear = (email: string) => env.DB.prepare(`delete from "recipe" where "userId" = (select "id" from "user" where "email" = ?)`).bind(email).run();
    const everything = async (b: typeof a) => ({
      list: await (await b.fetch("/api/cookbook")).json(),
      opened: await Promise.all(SLUGS.map(async (slug) => (await b.fetch(`/api/cookbook/${slug}`)).json())),
    });
    const run = async (changes: Change[]) => {
      const answers = [];
      for (const c of changes) {
        const body = bodyFor[c.what]({ slug: c.slug, version: c.version, recipe: valid(c.title, c.linkTo ? { ingredients: [{ qty: "1", item: "Base", recipe: c.linkTo }] } : {}) });
        const res = await send(browser({ assets: publicRecipes(jacobs()) }, a.jar), `/api/cookbook/${c.what}`, body);
        answers.push([res.status, await res.json()]);
      }
      return answers;
    };
    // Some of the other's recipes are their copies of Jacob's, so a mix-up
    // over whose copy is whose would show.
    const copiedFrom = fc.array(fc.constantFrom(...Object.keys(jacobs())), { maxLength: 3 });
    await fc.assert(fc.asyncProperty(cookbook, cookbook, copiedFrom, fc.array(change, { maxLength: 6 }), async (mine, theirs, theirCopies, changes) => {
      for (const email of ["cook-a@example.com", "cook-b@example.com"]) await clear(email);
      await newDay();
      await putRecipes("cook-a@example.com", mine);
      await putRecipes("cook-b@example.com", theirs);
      for (const [i, slug] of Object.keys(theirs).slice(0, theirCopies.length).entries()) {
        await env.DB.prepare(`update "recipe" set "copiedFrom" = ? where "slug" = ? and "userId" = (select "id" from "user" where "email" = 'cook-b@example.com')`).bind(theirCopies[i], slug).run();
      }
      const before = await everything(other);
      const withTheirs = await run(changes);
      const after = await everything(a);
      expect(await everything(other)).toEqual(before);

      await clear("cook-a@example.com");
      await clear("cook-b@example.com");
      await newDay();
      await putRecipes("cook-a@example.com", mine);
      expect(await run(changes)).toEqual(withTheirs);
      expect(await everything(a)).toEqual(after);
    }), { numRuns: 40, seed });
  });
});

// Saving to a cookbook (multi-user step 5): the editor and the intake's
// Save for a member. Same checks as the owner's /api/save, against their
// own cookbook, in D1 at once.
const send = (b: ReturnType<typeof browser>, path: string, body: unknown, headers: Record<string, string> = {}) =>
  b.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const valid = (title: string, extra: Record<string, unknown> = {}) => ({
  title, category: "cooking", time: { total: 20 }, ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."], tags: { ingredients: ["beef"] }, ...extra,
});
// A request for each cookbook action, from one of the laws' random changes:
// an entry for every action in COOKBOOK_ACTIONS, or the type check fails.
type Asked = { slug: string; version?: number; recipe: unknown };
const bodyFor: { [A in CookbookAction]: (c: Asked) => Record<string, unknown> } = {
  save: ({ slug, version, recipe: sent }) => ({ slug, version, recipe: sent }),
  delete: ({ slug, version }) => ({ slug, version }),
  add: ({ slug }) => ({ slug }),
};

// Jacob's public recipes, for the laws' adds (Add to my cookbook reads them
// from the site's files: publicRecipes in browser.ts). They share names with
// the laws' cookbooks, and link to each other.
const jacobs = () => ({
  "pesto": valid("Pesto"), "salsa": valid("Salsa Roja"),
  "tacos": valid("Tacos", { ingredients: [{ qty: "1 cup", item: "Salsa", recipe: "salsa" }] }),
  "dal": valid("Dal", { ingredients: [{ qty: "1", item: "Pesto", recipe: "pesto" }, { qty: "1", item: "Tacos", recipe: "tacos" }] }),
});

describe("POST /api/cookbook/save", () => {
  it("saves a new recipe to the member's cookbook at once, at version 1", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    const res = await send(b, "/api/cookbook/save", { slug: "onion-soup", recipe: valid("Onion Soup") });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "onion-soup", title: "Onion Soup", version: 1 });
    expect(await (await b.fetch("/api/cookbook/onion-soup")).json()).toEqual({ slug: "onion-soup", recipe: valid("Onion Soup"), version: 1 });
    expect((await (await b.fetch("/api/cookbook")).json<{ slug: string }[]>()).map((e) => e.slug)).toContain("onion-soup");
  });

  it("saves an edit made to the version opened, and moves the version on", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "leek-soup", recipe: valid("Leek Soup") });
    const res = await send(b, "/api/cookbook/save", { slug: "leek-soup", recipe: valid("Leek and Potato Soup"), version: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "leek-soup", title: "Leek and Potato Soup", version: 2 });
    expect((await (await b.fetch("/api/cookbook/leek-soup")).json<{ recipe: { title: string } }>()).recipe.title).toBe("Leek and Potato Soup");
  });

  it("refuses a save made against an older version: changed on another device", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "chowder", recipe: valid("Chowder") });
    await send(b, "/api/cookbook/save", { slug: "chowder", recipe: valid("Other Device Chowder"), version: 1 });
    const res = await send(b, "/api/cookbook/save", { slug: "chowder", recipe: valid("This Device Chowder"), version: 1 });
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toMatch(/^This recipe changed on another device since you opened it\./);
    expect((await (await b.fetch("/api/cookbook/chowder")).json<{ recipe: { title: string } }>()).recipe.title).toBe("Other Device Chowder");
  });

  it("refuses a new recipe whose name is taken, leaving that one alone", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "gumbo", recipe: valid("Gumbo") });
    const res = await send(b, "/api/cookbook/save", { slug: "gumbo", recipe: valid("Another Gumbo") });
    expect(res.status).toBe(409);
    expect((await res.json<{ error: string }>()).error).toBe("There's already a recipe called “gumbo” in your cookbook. Give this one another title, or open that one in the editor to change it.");
    expect((await (await b.fetch("/api/cookbook/gumbo")).json<{ recipe: { title: string } }>()).recipe.title).toBe("Gumbo");
  });

  it("refuses an edit to a recipe that isn't there", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    const res = await send(b, "/api/cookbook/save", { slug: "never-saved", recipe: valid("Never Saved"), version: 1 });
    expect(res.status).toBe(404);
    expect((await b.fetch("/api/cookbook/never-saved")).status).toBe(404);
  });

  it("refuses what the build would, with the checker's own messages, and saves nothing", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    const res = await send(b, "/api/cookbook/save", { slug: "bad-soup", recipe: valid("Bad Soup", { category: "soups", steps: [] }) });
    expect(res.status).toBe(422);
    const body = await res.json<{ error: string; problems: string[] }>();
    expect(body.error).toBe("This recipe has problems to fix before it can be saved.");
    expect(body.problems).toEqual(expect.arrayContaining([expect.stringContaining("category"), expect.stringContaining("steps")]));
    expect((await b.fetch("/api/cookbook/bad-soup")).status).toBe(404);
  });

  // Security: the recipe page puts these into <img src> and <a href> (step 4),
  // so only https:// (or an images/ path) gets in, never javascript:.
  it("refuses an image or source address that isn't https, and saves nothing", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    const res = await send(b, "/api/cookbook/save", { slug: "sly-soup", recipe: valid("Sly Soup", { image: "javascript:alert(1)", source: { name: "Me", url: "javascript:alert(1)" } }) });
    expect(res.status).toBe(422);
    expect((await res.json<{ problems: string[] }>()).problems).toEqual(expect.arrayContaining([
      `"image" must be an images/ path or an https:// URL`,
      `"source.url" must start with https:// or http://`,
    ]));
    expect((await b.fetch("/api/cookbook/sly-soup")).status).toBe(404);
  });

  it("refuses a recipe the checker can't read, rather than breaking", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    const res = await send(b, "/api/cookbook/save", { slug: "odd", recipe: valid("Odd", { ingredients: [{ qty: { toString: null }, item: "Onion" }] }) });
    expect(res.status).toBe(422);
  });

  it("refuses a link to a recipe that isn't in the cookbook, even one of Jacob's or another member's", async () => {
    await invited("cook-a@example.com");
    await invited("cook-b@example.com");
    const { b: other } = await signInWithGoogle("cookB");
    await send(other, "/api/cookbook/save", { slug: "their-stock", recipe: valid("Their Stock") });
    const { b } = await signInWithGoogle("cookA");
    for (const to of ["their-stock", "lemon-bars", "no-such-stock"]) {
      const res = await send(b, "/api/cookbook/save", { slug: "risotto", recipe: valid("Risotto", { ingredients: [{ qty: "4 cups", item: "Stock", recipe: to }] }) });
      expect(res.status, to).toBe(422);
      expect((await res.json<{ problems: string[] }>()).problems, to).toEqual([`"Stock" links to recipe "${to}", which doesn't exist`]);
    }
    await send(b, "/api/cookbook/save", { slug: "my-stock", recipe: valid("My Stock") });
    const res = await send(b, "/api/cookbook/save", { slug: "risotto", recipe: valid("Risotto", { ingredients: [{ qty: "4 cups", item: "Stock", recipe: "my-stock" }] }) });
    expect(res.status).toBe(200);
  });

  it("refuses a request that isn't a save", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    for (const body of [null, [], { slug: "Bad Name", recipe: valid("X") }, { slug: "index", recipe: valid("X") }, { slug: "x", recipe: valid("X"), version: "1" }, { slug: "x", recipe: valid("X"), version: 0 }, { slug: "x" }]) {
      expect((await send(b, "/api/cookbook/save", body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("only takes saves from the site's own pages", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    const res = await send(b, "/api/cookbook/save", { slug: "elsewhere", recipe: valid("Elsewhere") }, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect((await b.fetch("/api/cookbook/elsewhere")).status).toBe(404);
  });

  it("answers the owner 404, and saves nothing", async () => {
    const { b } = await signIn("jacob");
    expect((await send(b, "/api/cookbook/save", { slug: "owners", recipe: valid("Owner's") })).status).toBe(404);
    expect(await env.DB.prepare(`select count(*) as n from "recipe" where "slug" = 'owners'`).first<number>("n")).toBe(0);
  });

  it("signed out: 401", async () => {
    expect((await send(browser(), "/api/cookbook/save", { slug: "x", recipe: valid("X") })).status).toBe(401);
  });
});

describe("POST /api/cookbook/delete", () => {
  it("takes a recipe out of the member's cookbook at once", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "goulash", recipe: valid("Goulash") });
    const res = await send(b, "/api/cookbook/delete", { slug: "goulash", version: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "goulash", title: "Goulash" });
    expect((await b.fetch("/api/cookbook/goulash")).status).toBe(404);
  });

  it("refuses while another of the member's recipes links to it, and says which", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "pizza-dough", recipe: valid("Pizza Dough") });
    await send(b, "/api/cookbook/save", { slug: "margherita", recipe: valid("Margherita", { ingredients: [{ qty: "1", item: "Dough", recipe: "pizza-dough" }] }) });
    const res = await send(b, "/api/cookbook/delete", { slug: "pizza-dough", version: 1 });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: `Margherita uses this recipe for its "Dough". Take that link out first.`,
      usedBy: [{ slug: "margherita", title: "Margherita", item: "Dough" }],
    });
    expect((await b.fetch("/api/cookbook/pizza-dough")).status).toBe(200);
    // Once the link is out, it can go.
    await send(b, "/api/cookbook/save", { slug: "margherita", recipe: valid("Margherita"), version: 1 });
    expect((await send(b, "/api/cookbook/delete", { slug: "pizza-dough", version: 1 })).status).toBe(200);
  });

  it("isn't stopped by another member's recipe linking to the same name", async () => {
    await invited("cook-a@example.com");
    await invited("cook-b@example.com");
    const { b: other } = await signInWithGoogle("cookB");
    await send(other, "/api/cookbook/save", { slug: "shared-name", recipe: valid("Their Base") });
    await send(other, "/api/cookbook/save", { slug: "their-dish", recipe: valid("Their Dish", { ingredients: [{ qty: "1", item: "Base", recipe: "shared-name" }] }) });
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "shared-name", recipe: valid("My Base") });
    expect((await send(b, "/api/cookbook/delete", { slug: "shared-name", version: 1 })).status).toBe(200);
    expect((await other.fetch("/api/cookbook/shared-name")).status).toBe(200);
  });

  it("refuses a version that isn't the latest, and a recipe that isn't there", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "stew", recipe: valid("Stew") });
    await send(b, "/api/cookbook/save", { slug: "stew", recipe: valid("Stew Again"), version: 1 });
    expect((await send(b, "/api/cookbook/delete", { slug: "stew", version: 1 })).status).toBe(409);
    expect((await send(b, "/api/cookbook/delete", { slug: "no-stew", version: 1 })).status).toBe(404);
    expect((await send(b, "/api/cookbook/delete", { slug: "stew" })).status).toBe(400);
    expect((await b.fetch("/api/cookbook/stew")).status).toBe(200);
  });

  it("only takes deletes from the site's own pages", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await send(b, "/api/cookbook/save", { slug: "kept", recipe: valid("Kept") });
    expect((await send(b, "/api/cookbook/delete", { slug: "kept", version: 1 }, { Origin: "null" })).status).toBe(403);
    expect((await b.fetch("/api/cookbook/kept")).status).toBe(200);
  });

  it("answers the owner 404", async () => {
    const { b } = await signIn("jacob");
    expect((await send(b, "/api/cookbook/delete", { slug: "kept", version: 1 })).status).toBe(404);
  });
});

// Security rule 4 (docs/specs/multi-user-security.md): a member's changes only
// count from the site's own pages. Random saves, deletes and adds, from any other
// site's address or none, are refused and change nothing.
describe(`a member's changes only count from the site's own pages: law (seed ${seed})`, { timeout: 30_000 }, () => {
  const elsewhere = fc.oneof(
    fc.constantFrom("", "null", "https://evil.example", "http://shaken-stirred-sauteed.com", "https://shaken-stirred-sauteed.com.evil.example"),
    fc.webUrl().map((u) => new URL(u).origin),
  ).filter((o) => o !== SITE);
  const change = fc.record({
    what: fc.constantFrom(...COOKBOOK_ACTIONS),
    slug: fc.constantFrom(...SLUGS),
    version: fc.option(fc.integer({ min: 1, max: 2 }), { nil: undefined }),
  });
  it("from anywhere else, every save, delete and add is refused and nothing changes", async () => {
    await invited("cook-a@example.com");
    const { b } = await signInWithGoogle("cookA");
    await fc.assert(fc.asyncProperty(cookbook, change, elsewhere, async (mine, c, origin) => {
      await env.DB.prepare(`delete from "recipe" where "userId" = (select "id" from "user" where "email" = 'cook-a@example.com')`).run();
      await putRecipes("cook-a@example.com", mine);
      const before = await (await b.fetch("/api/cookbook")).json();
      const body = bodyFor[c.what]({ slug: c.slug, version: c.version, recipe: valid("Changed") });
      const res = await browser({ assets: publicRecipes(jacobs()) }, b.jar).fetch(`/api/cookbook/${c.what}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) });
      expect(res.status, `${c.what} from "${origin}"`).toBe(403);
      expect(await (await b.fetch("/api/cookbook")).json()).toEqual(before);
    }), { numRuns: 40, seed });
  });
});
