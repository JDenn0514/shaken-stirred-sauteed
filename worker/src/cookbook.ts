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
