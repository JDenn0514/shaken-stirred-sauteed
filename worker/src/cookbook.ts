// A member's cookbook (docs/specs/multi-user-design.md, "The cookbook API"):
// their own recipes, in the recipe table (worker/migrations/0003_recipes.sql).
// Every query here names the user id, which comes from the session alone
// (index.ts), never from the request, so no request reaches anyone else's
// recipes.
import checks, { type IndexEntry, type Recipe, type Vocabulary } from "../../assets/recipe-checks.js";
import vocabulary from "../../recipes/vocabulary.json";
import { Refusal } from "./github.ts";
import { LIMITS, reached } from "./limits.ts";
import { PROBLEMS, checkSave } from "./recipes.ts";

// The index entries of all a member's recipes, in the same shape and order
// (by title) as recipes/index.json, so the recipes page lists them the same way.
export async function listCookbook(env: Env, userId: string): Promise<IndexEntry[]> {
  const { results } = await env.DB.prepare(`select "entry" from "recipe" where "userId" = ?`).bind(userId).all<{ entry: string }>();
  return results.map((row) => JSON.parse(row.entry) as IndexEntry).sort(checks.byTitle);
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
