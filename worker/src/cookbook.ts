// A member's cookbook (docs/specs/multi-user-design.md, "The cookbook API"):
// their own recipes, in the recipe table (worker/migrations/0003_recipes.sql).
// Every query here names the user id, which comes from the session alone
// (index.ts), never from the request, so no request reaches anyone else's
// recipes.
import checks, { type IndexEntry } from "../../assets/recipe-checks.js";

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
