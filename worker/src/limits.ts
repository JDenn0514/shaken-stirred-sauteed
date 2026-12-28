// Each member's limits (docs/specs/multi-user-design.md, "Limits"; ADR 0005;
// security rule 7), so no one person can use up the free plan's daily
// allowance that everyone shares. The owner has none. Days are UTC, matching
// Cloudflare's own reset; the counts are in the usage table
// (worker/migrations/0004_usage.sql).
import { Refusal } from "./github.ts";

// The limits, in one place, to tune during the beta.
export const LIMITS = {
  // Recipes in one cookbook.
  recipes: 500,
  // Saves a day, deletes and Add to my cookbook included.
  saves: 100,
  // Web pages got for the intake a day (POST /api/fetch).
  fetches: 30,
  // A save's request, in bytes: the largest real recipe (chicken-shawarma-salad,
  // about 12 KB on 2026-12-07) four times over.
  recipeBytes: 48_000,
};

export type Daily = "saves" | "fetches";
// The kind each daily limit is counted under in the usage table.
const KIND: Record<Daily, string> = { saves: "save", fetches: "fetch" };

export const today = () => new Date().toISOString().slice(0, 10);
// The next midnight UTC, when the daily limits (Cloudflare's included) reset.
export function nextReset() {
  const at = new Date();
  at.setUTCHours(24, 0, 0, 0);
  return at.toISOString();
}

const SAY: Record<Daily | "recipes" | "database", string> = {
  saves: `You've saved or deleted ${LIMITS.saves} times today, the most for one day. Try again tomorrow. Anything you haven't saved is kept in this browser.`,
  fetches: `You've got ${LIMITS.fetches} web pages today, the most for one day. Try again tomorrow, or copy the recipe's text from the site and paste it below.`,
  recipes: `Your cookbook has ${LIMITS.recipes} recipes, the most it can hold for now. Delete one to make room. Your changes are kept in this browser.`,
  database: "The site has used up its database's allowance for today, so saving and signing in are paused. Try again tomorrow (after midnight UTC). Recipes you have open keep working.",
};

// A limit reached, as a refusal: 429, which limit, and when it resets (none
// for the recipe limit, which only deleting a recipe frees).
export const reached = (limit: Daily | "recipes" | "database") =>
  new Refusal(429, SAY[limit], { limit, resetsAt: limit === "recipes" ? null : nextReset() });

// Counts one use of a daily limit for a member, or refuses it when today's
// count is already at the limit. One statement, so two requests at once can't
// both take the last one. With `read`, a query to run in the same trip to
// D1 (each costs CPU time): answers with its rows. It runs even when the use is
// then refused, which costs no more rows than opening the cookbook does.
export async function use(env: Env, userId: string, limit: Daily, read?: D1PreparedStatement): Promise<unknown[]> {
  const count = env.DB.prepare(`insert into "usage" ("userId", "day", "kind", "count") values (?1, ?2, ?3, 1)
    on conflict ("userId", "day", "kind") do update set "count" = "count" + 1 where "count" < ?4`)
    .bind(userId, today(), KIND[limit], LIMITS[limit]);
  const [counted, rows] = await env.DB.batch(read ? [count, read] : [count]);
  if (!counted.meta.changes) throw reached(limit);
  return rows?.results ?? [];
}

// D1's own "Your account has exceeded D1's free tier daily row read limit"
// (or "row write"; docs: developers.cloudflare.com/d1/observability/debug-d1,
// read 2026-12-07), which lasts until midnight UTC, wherever it's wrapped.
// Matched loosely, as the exact wording isn't promised.
export function isDatabaseLimit(error: unknown): boolean {
  for (let e = error, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if (/exceeded D1.{0,40}daily.{0,40}limit/i.test(String((e as { message?: unknown }).message ?? e))) return true;
  }
  return false;
}

// A request's body as text, or null when it's longer than `max` bytes. The
// length is checked as it's read, before anything parses it, so a huge body
// is never held whole.
export async function bodyUpTo(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("Content-Length")) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}
