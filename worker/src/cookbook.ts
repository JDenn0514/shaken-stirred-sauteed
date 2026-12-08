// A member's cookbook (docs/specs/multi-user-design.md, "The cookbook API"):
// their own recipes, in the recipe table (worker/migrations/0003_recipes.sql).
// Every query here names the user id, which comes from the session alone
// (index.ts), never from the request, so no request reaches anyone else's
// recipes.
import checks, { type IndexEntry, type Recipe, type Vocabulary } from "../../assets/recipe-checks.js";
import vocabulary from "../../recipes/vocabulary.json";
import { Refusal } from "./github.ts";
import { LIMITS, reached } from "./limits.ts";
import { PROBLEMS, checkSave, isSlug } from "./recipes.ts";

// The index entries of all a member's recipes, in the same shape and order
// (by title) as recipes/index.json, so the recipes page lists them the same
// way. A copy made by Add to my cookbook also has the public recipe it was
// copied from (copiedFrom), so a public recipe's page can say it's added.
export async function listCookbook(env: Env, userId: string): Promise<IndexEntry[]> {
  const { results } = await env.DB.prepare(`select "entry", "copiedFrom" from "recipe" where "userId" = ?`).bind(userId).all<{ entry: string; copiedFrom: string | null }>();
  return results.map((row) => ({ ...JSON.parse(row.entry), ...(row.copiedFrom ? { copiedFrom: row.copiedFrom } : {}) }) as IndexEntry).sort(checks.byTitle);
}

// One of a member's recipes, with its version (which goes up on every save),
// or null when they have none by that name. Someone else's recipe with that
// name is never read, so it looks the same as one that doesn't exist.
export async function openRecipe(env: Env, userId: string, slug: string) {
  const row = await env.DB.prepare(`select "recipe", "version" from "recipe" where "userId" = ? and "slug" = ?`)
    .bind(userId, slug).first<{ recipe: string; version: number }>();
  return row ? { slug, recipe: JSON.parse(row.recipe) as unknown, version: row.version } : null;
}

// The tags and drawings a recipe may use: the site's own, the same as the
// public recipes' (deployed with the Worker), so filters work across both.
const vocab: Vocabulary = vocabulary;

const CHANGED = "This recipe changed on another device since you opened it. Your changes are kept in this browser: reload to see the new version, then bring your changes back if you still want them.";
const NOT_FOUND = "There's no recipe with that name in your cookbook.";

// A new recipe whose name is taken.
const taken = (slug: string) => `There's already a recipe called “${slug}” in your cookbook. Give this one another title, or open that one in the editor to change it.`;

// Saves one of a member's recipes: { slug, recipe, version }, version being
// the one opened, or missing for a new recipe, whose name must be free. It's
// checked as the build checks Jacob's, against their cookbook, so a link to a
// recipe that isn't in it is refused. The write only happens if the version
// is still the one opened, so two saves at once can't both win, and if every
// recipe it links to is still there, so a delete at the same moment can't
// leave it with a broken link (the delete has the same guard the other way).
// If such a delete got in first, it's checked once more, which says so.
export async function saveToCookbook(env: Env, userId: string, change: { slug: string; recipe: Recipe; version?: number }, again = true): Promise<{ slug: string; title: unknown; version: number }> {
  const { slug, recipe, version } = change;
  const index = await listCookbook(env, userId);
  // A new recipe needs room in the cookbook (LIMITS.recipes); an edit doesn't.
  if (version === undefined && index.length >= LIMITS.recipes) throw reached("recipes");
  const { problems, patched } = checkSave(slug, recipe, vocab, index);
  if (problems.length) throw new Refusal(422, PROBLEMS, { problems });
  const mine = patched.find((e) => e.slug === slug)!;
  const linksTo = JSON.stringify((mine.links ?? []).map((l) => l.recipe));
  const linksThere = `not exists (select 1 from json_each(?6) as "to" where not exists (select 1 from "recipe" where "userId" = ?1 and "slug" = "to"."value"))`;
  // Checked again as it's written, so two new recipes at once can't both take the last place.
  const room = `(select count(*) from "recipe" where "userId" = ?1) < ?7`;
  const now = new Date().toISOString();
  const written = version === undefined
    ? await env.DB.prepare(`insert into "recipe" ("userId", "slug", "recipe", "entry", "version", "createdAt", "updatedAt") select ?1, ?2, ?3, ?4, 1, ?5, ?5 where ${linksThere} and ${room} on conflict do nothing`)
      .bind(userId, slug, JSON.stringify(recipe), JSON.stringify(mine), now, linksTo, LIMITS.recipes).run()
    : await env.DB.prepare(`update "recipe" set "recipe" = ?3, "entry" = ?4, "version" = "version" + 1, "updatedAt" = ?5 where "userId" = ?1 and "slug" = ?2 and "version" = ?7 and ${linksThere}`)
      .bind(userId, slug, JSON.stringify(recipe), JSON.stringify(mine), now, linksTo, version).run();
  if (written.meta.changes) return { slug, title: recipe.title, version: version === undefined ? 1 : version + 1 };
  const there = await openRecipe(env, userId, slug);
  // Not there, and the cookbook filled up since it was read.
  if (version === undefined && !there && (await listCookbook(env, userId)).length >= LIMITS.recipes) throw reached("recipes");
  // Still as it was opened, so a recipe it links to has just gone.
  if (version === undefined ? !there : there?.version === version) {
    if (again) return saveToCookbook(env, userId, change, false);
    throw new Refusal(409, CHANGED);
  }
  if (version === undefined) throw new Refusal(409, taken(slug));
  if (there) throw new Refusal(409, CHANGED);
  throw new Refusal(404, NOT_FOUND);
}

// Deletes one of a member's recipes: { slug, version }. Refused while another
// of their recipes links to it, so nothing of theirs is left with a broken link.
export async function deleteFromCookbook(env: Env, userId: string, change: { slug: string; version: number }, again = true): Promise<{ slug: string; title: string }> {
  const { slug, version } = change;
  const found = await openRecipe(env, userId, slug);
  if (!found) throw new Refusal(404, NOT_FOUND);
  if (found.version !== version) throw new Refusal(409, CHANGED);
  const usedBy = checks.linkedFrom(await listCookbook(env, userId), slug).filter((l) => l.slug !== slug);
  if (usedBy.length) {
    const says = usedBy.map((l) => `${l.title} uses this recipe for its "${l.item}"`);
    throw new Refusal(409, `${says.join("; ")}. Take ${usedBy.length === 1 ? "that link" : "those links"} out first.`, { usedBy });
  }
  // Only while it's still that version and still nothing links to it, should
  // another save have come in since.
  const gone = await env.DB.prepare(`delete from "recipe" where "userId" = ?1 and "slug" = ?2 and "version" = ?3 and not exists
    (select 1 from "recipe" as "other", json_each("other"."entry", '$.links') as "link" where "other"."userId" = ?1 and "other"."slug" != ?2 and json_extract("link"."value", '$.recipe') = ?2)`)
    .bind(userId, slug, version).run();
  // Not gone: changed, or linked to since. Checked once more, which says which.
  if (!gone.meta.changes) {
    if (again) return deleteFromCookbook(env, userId, change, false);
    throw new Refusal(409, CHANGED);
  }
  const { title } = found.recipe as Recipe;
  return { slug, title: typeof title === "string" && title ? title : slug };
}

// Add to my cookbook (ADR 0002): a copy of one of Jacob's public recipes, and
// of the recipes it links to, read from the site's own files (env.ASSETS),
// never from the request. All of them are written in one statement, so
// either every one is copied or none is.
export async function addToCookbook(env: Env, userId: string, slug: string, again = true): Promise<{ slug: string; title: string; added: boolean }> {
  // Already added: its copy, whatever it's called now.
  const copied = await copiesOf(env, userId);
  const already = copied.get(slug);
  if (already) {
    const copy = await openRecipe(env, userId, already);
    if (copy) return { slug: already, title: String((copy.recipe as Recipe).title), added: false };
    // Deleted on another device just now: once more, which copies it anew.
    if (again) return addToCookbook(env, userId, slug, false);
    throw new Refusal(409, "Your cookbook changed while this was being added. Try again.");
  }
  const found = await publicRecipes(env, slug, copied);
  if (!found.size) throw new Refusal(404, "There's no recipe of Jacob's with that name.");
  let index = await listCookbook(env, userId);
  // All or nothing: room for every copy, or none is made.
  if (index.length + found.size > LIMITS.recipes) throw reached("recipes");
  // Each copy keeps its public recipe's name, unless another recipe of the
  // member's has it: then the first free numbered one ("ragu-2") that no
  // other recipe being copied is called. Links follow, to new copies and old.
  const named = new Map(copied);
  const used = new Set(index.map((e) => e.slug));
  for (const from of found.keys()) {
    let to = from;
    for (let n = 2; used.has(to) || (to !== from && found.has(to)); n++) to = `${from}-${n}`;
    used.add(to);
    named.set(from, to);
  }
  const copies = [...found].map(([from, recipe]) => ({
    from, slug: named.get(from)!, recipe: relinked(credited(env, from, recipe), (to) => named.get(to) ?? to),
  }));
  // Each checked as a save is, children first, so its links are there.
  const rows = [];
  for (const copy of copies) {
    const { problems, patched } = checkSave(copy.slug, copy.recipe, vocab, index);
    if (problems.length) throw new Refusal(422, PROBLEMS, { problems });
    index = patched;
    rows.push({ slug: copy.slug, from: copy.from, recipe: JSON.stringify(copy.recipe), entry: JSON.stringify(patched.find((e) => e.slug === copy.slug)) });
  }
  // Written only if, as it's written, there's still room for them all, none
  // of these public recipes has been copied, no copy's name has been taken,
  // and every old copy linked to is still there and still that copy, should another request have
  // got in since the cookbook was read. SQLite works out the rows to insert
  // before inserting any, so these see the cookbook as it was.
  // The old copies the new ones link to, each still the copy of that public recipe.
  const linked = new Set(copies.flatMap((c) => linksOf(c.recipe)));
  const reused = JSON.stringify([...copied].filter(([from, to]) => linked.has(to) && !found.has(from)).map(([from, to]) => ({ slug: to, from })));
  const now = new Date().toISOString();
  const written = await env.DB.prepare(`insert into "recipe" ("userId", "slug", "recipe", "entry", "version", "copiedFrom", "createdAt", "updatedAt")
    select ?1, json_extract("value", '$.slug'), json_extract("value", '$.recipe'), json_extract("value", '$.entry'), 1, json_extract("value", '$.from'), ?3, ?3 from json_each(?2)
    where (select count(*) from "recipe" where "userId" = ?1) + json_array_length(?2) <= ?4
    and not exists (select 1 from "recipe", json_each(?2) as "new" where "userId" = ?1 and ("slug" = json_extract("new"."value", '$.slug') or "copiedFrom" = json_extract("new"."value", '$.from')))
    and not exists (select 1 from json_each(?5) as "old" where not exists (select 1 from "recipe" where "userId" = ?1
      and "slug" = json_extract("old"."value", '$.slug') and "copiedFrom" = json_extract("old"."value", '$.from')))`)
    .bind(userId, JSON.stringify(rows), now, LIMITS.recipes, reused).run();
  // Something changed in between: once more from the cookbook as it is now,
  // which refuses with the reason (the limit) or makes the copies anew.
  if (!written.meta.changes) {
    if (again) return addToCookbook(env, userId, slug, false);
    throw new Refusal(409, "Your cookbook changed while this was being added. Try again.");
  }
  // The one asked for is last.
  const asked = copies.at(-1)!;
  return { slug: asked.slug, title: String(asked.recipe.title), added: true };
}

// The member's copies of public recipes: the public recipe's slug -> the copy's.
async function copiesOf(env: Env, userId: string): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(`select "slug", "copiedFrom" from "recipe" where "userId" = ? and "copiedFrom" is not null`)
    .bind(userId).all<{ slug: string; copiedFrom: string }>();
  return new Map(results.map((r) => [r.copiedFrom, r.slug]));
}

// A public recipe and every public recipe it links to, however deep, each
// once, as the site serves them: slug -> recipe, those it links to before
// it, so the one asked for is last. Empty when there's none by that name.
// One already copied isn't read: the copy is used instead, as it is now.
async function publicRecipes(env: Env, slug: string, copied: Map<string, string>): Promise<Map<string, Recipe>> {
  const found = new Map<string, Recipe>();
  const seen = new Set<string>(copied.keys());
  // `from`: the recipe that links to this one. One it links to that isn't
  // on the site is refused, rather than leaving the copy's link to whatever
  // the member has by that name.
  const visit = async (at: string, from?: Recipe) => {
    if (seen.has(at)) return;
    seen.add(at);
    const recipe = await publicRecipe(env, at);
    if (!recipe) {
      if (!from) return;
      throw new Refusal(422, `${String(from.title)} uses a recipe of Jacob's that isn't on the site (“${at}”), so it can't be copied.`);
    }
    for (const to of linksOf(recipe)) await visit(to, recipe);
    found.set(at, recipe);
  };
  await visit(slug);
  return found.has(slug) ? found : new Map();
}

// The ingredients of a recipe, in groups ({ group, items }) or not.
const ingredientsOf = (recipe: Recipe): unknown[] =>
  (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).flatMap((i) => (Array.isArray((i as { items?: unknown })?.items) ? (i as { items: unknown[] }).items : [i]));
// A recipe with each ingredient's link (its "recipe") changed by `to`.
function relinked(recipe: Recipe, to: (slug: string) => string): Recipe {
  const one = (i: unknown) => {
    const link = (i as { recipe?: unknown })?.recipe;
    return typeof link === "string" ? { ...(i as object), recipe: to(link) } : i;
  };
  if (!Array.isArray(recipe.ingredients)) return recipe;
  const ingredients = recipe.ingredients.map((i) => (Array.isArray((i as { items?: unknown })?.items) ? { ...(i as object), items: (i as { items: unknown[] }).items.map(one) } : one(i)));
  return { ...recipe, ingredients } as Recipe;
}

// The names of the recipes a recipe's ingredients link to. A link that can't
// be a recipe's name is left to the checker, which refuses it.
const linksOf = (recipe: Recipe) => ingredientsOf(recipe)
  .map((i) => (i as { recipe?: unknown })?.recipe).filter((to): to is string => typeof to === "string" && isSlug(to));

// One of the public recipes, as the site serves it, or null when there's none
// by that name.
async function publicRecipe(env: Env, slug: string): Promise<Recipe | null> {
  if (!isSlug(slug)) return null;
  const res = await env.ASSETS.fetch(new Request(new URL(`/recipes/${slug}.json`, env.SITE_URL)));
  if (!res.ok) return null;
  return (await res.json()) as Recipe;
}

// A copy keeps the public recipe's own source, so credit goes where it's due;
// one of Jacob's own is credited to him, with a link to it on the site.
const JACOBS = "Jacob Dennen's recipe, Shaken, Stirred & Sautéed";
function credited(env: Env, slug: string, recipe: Recipe): Recipe {
  if (recipe.source) return recipe;
  const url = new URL("/recipe.html", env.SITE_URL);
  url.searchParams.set("r", slug);
  return { ...recipe, source: { name: JACOBS, url: url.href } };
}
