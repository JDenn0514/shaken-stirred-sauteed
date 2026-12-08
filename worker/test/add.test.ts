// Add to my cookbook (docs/specs/multi-user-design.md, "The cookbook API";
// ADR 0002; issue #113): a member copies one of Jacob's public recipes, and
// the recipes it links to, into their cookbook. The Worker reads the public
// recipes from the site's own files; here those are the test's own
// (publicRecipes in browser.ts), so a change to the real recipes never breaks these.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { LIMITS } from "../src/limits.ts";
import { browser, newDay, publicRecipes, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

const EMAIL = "adder@example.com";
const recipe = (title: string, extra: Record<string, unknown> = {}) => ({
  title, category: "cooking", time: { total: 20 }, ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."], tags: { ingredients: ["beef"] }, ...extra,
});
const linking = (title: string, links: Record<string, string>, extra: Record<string, unknown> = {}) =>
  recipe(title, { ingredients: [{ qty: "1", item: "Onion" }, ...Object.entries(links).map(([item, to]) => ({ qty: "1 cup", item, recipe: to }))], ...extra });

const NONNA = { name: "Nonna", url: "https://example.com/nonna" };
// Jacob's public recipes, as these tests' site has them.
const PUBLIC = {
  "tomato-soup": recipe("Tomato Soup", { source: { name: "Grandma's notebook", url: "https://example.com/grandma" } }),
  "plain-rice": recipe("Plain Rice"),
  // Lasagna links to two recipes that both link to the stock, one of them
  // from inside an ingredient group.
  "lasagna": linking("Lasagna", { "Ragù": "ragu", "Béchamel": "bechamel" }, { source: NONNA }),
  "ragu": linking("Ragù", { Stock: "stock" }),
  "bechamel": recipe("Béchamel", { ingredients: [{ group: "For the sauce", items: [{ qty: "1 cup", item: "Stock", recipe: "stock" }, { qty: "2 tbsp", item: "Butter" }] }] }),
  "stock": recipe("Stock"),
};
const jacobs = (slug: string) => ({ name: "Jacob Dennen's recipe, Shaken, Stirred & Sautéed", url: `https://shaken-stirred-sauteed.com/recipe.html?r=${slug}` });

let member: ReturnType<typeof browser>;
beforeEach(async () => {
  await env.DB.prepare(`insert or ignore into "invite" ("email", "invitedAt") values (?, ?)`).bind(EMAIL, new Date().toISOString()).run();
  const { b } = await signInWithGoogle("adder");
  await env.DB.prepare(`delete from "recipe" where "userId" = (select "id" from "user" where "email" = ?)`).bind(EMAIL).run();
  await newDay();
  member = b;
});

// Adds a public recipe from `site` (slug -> recipe) as the signed-in member.
const add = (slug: unknown, site: Record<string, unknown> = PUBLIC, b = member, headers: Record<string, string> = {}) =>
  browser({ assets: publicRecipes(site) }, b.jar).fetch("/api/cookbook/add", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ slug }),
  });
const opened = async (slug: string) => {
  const res = await member.fetch(`/api/cookbook/${slug}`);
  return res.ok ? (await res.json<{ recipe: Record<string, unknown> }>()).recipe : null;
};
const slugs = async () => (await (await member.fetch("/api/cookbook")).json<{ slug: string }[]>()).map((e) => e.slug).sort();

describe("POST /api/cookbook/add", () => {
  it("copies a public recipe with no links into the cookbook, keeping its source", async () => {
    const res = await add("tomato-soup");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "tomato-soup", title: "Tomato Soup", added: true });
    expect(await opened("tomato-soup")).toEqual(PUBLIC["tomato-soup"]);
    expect(await slugs()).toEqual(["tomato-soup"]);
  });

  it("credits a recipe without a source to Jacob, linking to the public recipe", async () => {
    expect((await add("plain-rice")).status).toBe(200);
    expect(await opened("plain-rice")).toEqual({
      ...PUBLIC["plain-rice"],
      source: { name: "Jacob Dennen's recipe, Shaken, Stirred & Sautéed", url: "https://shaken-stirred-sauteed.com/recipe.html?r=plain-rice" },
    });
  });

  it("copies the recipes it links to, nested and shared, once each, each credited", async () => {
    const res = await add("lasagna");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "lasagna", title: "Lasagna", added: true });
    expect(await slugs()).toEqual(["bechamel", "lasagna", "ragu", "stock"]);
    expect(await opened("lasagna")).toEqual(PUBLIC.lasagna);
    expect(await opened("ragu")).toEqual({ ...PUBLIC.ragu, source: jacobs("ragu") });
    expect(await opened("bechamel")).toEqual({ ...PUBLIC.bechamel, source: jacobs("bechamel") });
    expect(await opened("stock")).toEqual({ ...PUBLIC.stock, source: jacobs("stock") });
  });

  it("adding a recipe already added answers with the copy, even renamed, and copies nothing", async () => {
    await add("lasagna");
    await member.fetch("/api/cookbook/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: "lasagna", version: 1, recipe: { ...PUBLIC.lasagna, title: "My Lasagna" } }) });
    const res = await add("lasagna");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "lasagna", title: "My Lasagna", added: false });
    expect(await slugs()).toEqual(["bechamel", "lasagna", "ragu", "stock"]);
    expect((await opened("lasagna"))!.title).toBe("My Lasagna");
  });

  it("reuses a linked recipe already copied, and its copy keeps the member's changes", async () => {
    await add("ragu");
    await member.fetch("/api/cookbook/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: "stock", version: 1, recipe: { ...PUBLIC.stock, title: "My Stock" } }) });
    expect((await add("lasagna")).status).toBe(200);
    expect(await slugs()).toEqual(["bechamel", "lasagna", "ragu", "stock"]);
    expect((await opened("stock"))!.title).toBe("My Stock");
    expect(await opened("bechamel")).toEqual({ ...PUBLIC.bechamel, source: jacobs("bechamel") });
  });

  it("gives a copy whose name is taken by another recipe a numbered name, with links rewritten to match", async () => {
    await putRecipes(EMAIL, { "ragu": recipe("My Own Ragù"), "stock": recipe("My Own Stock"), "stock-2": recipe("Another Stock") });
    const res = await add("lasagna");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "lasagna", title: "Lasagna", added: true });
    expect(await slugs()).toEqual(["bechamel", "lasagna", "ragu", "ragu-2", "stock", "stock-2", "stock-3"]);
    expect((await opened("ragu"))!.title).toBe("My Own Ragù");
    expect(await opened("lasagna")).toEqual(linking("Lasagna", { "Ragù": "ragu-2", "Béchamel": "bechamel" }, { source: NONNA }));
    expect(await opened("ragu-2")).toEqual(linking("Ragù", { Stock: "stock-3" }, { source: jacobs("ragu") }));
    expect((await opened("bechamel"))!.ingredients).toEqual([{ group: "For the sauce", items: [{ qty: "1 cup", item: "Stock", recipe: "stock-3" }, { qty: "2 tbsp", item: "Butter" }] }]);
    // Added again, it's the same copy; the renamed ones are copies of Jacob's.
    expect(await (await add("lasagna")).json()).toEqual({ slug: "lasagna", title: "Lasagna", added: false });
    expect(await (await add("ragu")).json()).toEqual({ slug: "ragu-2", title: "Ragù", added: false });
  });

  it("links a new copy to the copy already made, whatever it's called", async () => {
    await putRecipes(EMAIL, { "ragu": recipe("My Own Ragù") });
    await add("plain-rice");
    expect(await (await add("ragu", { ...PUBLIC, ragu: recipe("Ragù") })).json()).toEqual({ slug: "ragu-2", title: "Ragù", added: true });
    await add("lasagna");
    expect((await opened("lasagna"))!.ingredients).toEqual(expect.arrayContaining([{ qty: "1 cup", item: "Ragù", recipe: "ragu-2" }]));
    expect(await slugs()).toEqual(["bechamel", "lasagna", "plain-rice", "ragu", "ragu-2", "stock"]);
  });

  it("a recipe of Jacob's whose name is a copy's new name keeps its own", async () => {
    const site = { ...PUBLIC, "ragu-2": recipe("Ragù Bianco"), "two-ragus": linking("Two Ragùs", { "Ragù": "ragu", "Ragù bianco": "ragu-2" }) };
    await putRecipes(EMAIL, { "ragu": recipe("My Own Ragù") });
    expect((await add("two-ragus", site)).status).toBe(200);
    expect((await opened("ragu-2"))!.title).toBe("Ragù Bianco");
    expect((await opened("two-ragus"))!.ingredients).toEqual(expect.arrayContaining([{ qty: "1 cup", item: "Ragù", recipe: "ragu-3" }, { qty: "1 cup", item: "Ragù bianco", recipe: "ragu-2" }]));
  });

  it("over the recipe limit, copies nothing, and says so", async () => {
    // Room for three more recipes: Lasagna needs four.
    const fill = Object.fromEntries(Array.from({ length: LIMITS.recipes - 3 }, (_, i) => [`filler-${i}`, recipe(`Filler ${i}`)]));
    await putRecipes(EMAIL, fill);
    const res = await add("lasagna");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/^Your cookbook has 500 recipes, the most it can hold for now\./), limit: "recipes", resetsAt: null });
    expect((await slugs()).filter((s) => !s.startsWith("filler-"))).toEqual([]);
    // Three fit.
    expect((await add("ragu")).status).toBe(200);
    expect(await slugs()).toHaveLength(LIMITS.recipes - 1);
  });

  it("counts as a save towards the day's limit, even when already added", async () => {
    const used = async () => (await env.DB.prepare(`select "count" from "usage" where "kind" = 'save' and "userId" = (select "id" from "user" where "email" = ?)`).bind(EMAIL).first<number>("count")) ?? 0;
    await add("plain-rice");
    await add("plain-rice");
    expect(await used()).toBe(2);
    await env.DB.prepare(`update "usage" set "count" = ? where "kind" = 'save'`).bind(LIMITS.saves).run();
    const res = await add("stock");
    expect(res.status).toBe(429);
    expect((await res.json<{ limit: string }>()).limit).toBe("saves");
    expect(await opened("stock")).toBeNull();
  });

  it("answers 404 for a recipe Jacob hasn't got, copying nothing", async () => {
    const res = await add("no-such-soup");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "There's no recipe of Jacob's with that name." });
    expect(await slugs()).toEqual([]);
  });

  it("copies what the site's files hold, never a recipe the request sends", async () => {
    const res = await browser({ assets: publicRecipes(PUBLIC) }, member.jar).fetch("/api/cookbook/add", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "plain-rice", recipe: recipe("Sneaky Rice", { image: "https://evil.example/x.jpg" }), ingredients: [] }),
    });
    expect(res.status).toBe(200);
    expect((await opened("plain-rice"))!.title).toBe("Plain Rice");
    expect((await opened("plain-rice"))!.image).toBeUndefined();
  });

  it("reads the site's real recipes", async () => {
    // Whichever is first in the real recipes/index.json, so a new recipe never breaks this.
    const [first] = (await import("../../recipes/index.json")).default as { slug: string; title: string }[];
    const res = await member.fetch("/api/cookbook/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: first.slug }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: first.slug, title: first.title, added: true });
  });

  it("refuses a request that isn't a public recipe's name", async () => {
    for (const slug of [undefined, "", "Tomato Soup", "../index", "index", "vocabulary", 7]) {
      expect((await add(slug)).status, String(slug)).toBe(400);
    }
    expect(await slugs()).toEqual([]);
  });

  it("only takes adds from the site's own pages", async () => {
    for (const origin of ["https://evil.example", "null"]) {
      const res = await add("plain-rice", PUBLIC, member, { Origin: origin });
      expect(res.status, origin).toBe(403);
      expect(await res.json(), origin).toEqual({ error: "Adding to your cookbook only works from this site." });
    }
    expect(await slugs()).toEqual([]);
  });

  it("only answers POST", async () => {
    // GET names a recipe in the cookbook, which may even be called "add".
    expect((await member.fetch("/api/cookbook/add")).status).toBe(404);
    const res = await member.fetch("/api/cookbook/add", { method: "PUT" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, POST");
  });

  it("answers the owner 404, copying nothing", async () => {
    const { b } = await signIn("jacob");
    expect((await add("plain-rice", PUBLIC, b)).status).toBe(404);
    expect(await env.DB.prepare(`select count(*) as n from "recipe" where "copiedFrom" is not null`).first<number>("n")).toBe(0);
  });

  it("signed out: 401", async () => {
    expect((await add("plain-rice", PUBLIC, browser())).status).toBe(401);
  });

  it("the cookbook's list says which of Jacob's recipes each copy came from, so the page can say it's added", async () => {
    await putRecipes(EMAIL, { "ragu": recipe("My Own Ragù") });
    await add("ragu");
    const list = await (await member.fetch("/api/cookbook")).json<{ slug: string; copiedFrom?: string }[]>();
    expect(list.map((e) => [e.slug, e.copiedFrom])).toEqual([["ragu", undefined], ["ragu-2", "ragu"], ["stock", "stock"]]);
  });

  it("refuses, copying nothing, when a recipe it links to isn't on the site, even if the member has one of that name", async () => {
    await putRecipes(EMAIL, { "ghost-stock": recipe("My Own Stock") });
    const site = { ...PUBLIC, "haunted-soup": linking("Haunted Soup", { Stock: "ghost-stock" }) };
    const res = await add("haunted-soup", site);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "Haunted Soup uses a recipe of Jacob's that isn't on the site (“ghost-stock”), so it can't be copied." });
    expect(await slugs()).toEqual(["ghost-stock"]);
  });
});
