// A browser for the Worker's tests: cookies kept between requests, and
// signing in through the fake GitHub (fake-github.ts) or Google (fake-google.ts).
import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { expect } from "vitest";
import checks, { type Recipe } from "../../assets/recipe-checks.js";
import vocabulary from "../../recipes/vocabulary.json";
import worker from "../src/index.ts";

export const SITE = "https://shaken-stirred-sauteed.com";

// The site's files with these public recipes (slug -> recipe) in place of
// the real ones in recipes/, for Add to my cookbook, which reads the public
// recipes from the site's own files (env.ASSETS). Every other file is the real one.
export function publicRecipes(recipes: Record<string, unknown>): Fetcher {
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const slug = /^\/recipes\/([a-z0-9-]+)\.json$/.exec(new URL(request.url).pathname)?.[1];
      if (slug && slug !== "index" && slug !== "vocabulary") {
        return Object.hasOwn(recipes, slug) ? Response.json(recipes[slug]) : new Response("Not found", { status: 404 });
      }
      return env.ASSETS.fetch(request);
    },
    connect: () => {
      throw new Error("not used");
    },
  } as unknown as Fetcher;
}

// A browser's cookies for the site: sent with each request, updated from each
// response's Set-Cookie. With `site`, the site's files are those
// (publicRecipes above) rather than the real ones; with `jar`, it's signed in
// as another browser is (sharing its cookies).
export function browser(site?: { assets: Fetcher }, jar = new Map<string, string>()) {
  return {
    jar,
    async fetch(path: string, init: RequestInit = {}) {
      const headers = new Headers(init.headers);
      if (jar.size) headers.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
      if (init.method && init.method !== "GET" && !headers.has("Origin")) headers.set("Origin", SITE);
      const request = new Request(new URL(path, SITE), { ...init, headers, redirect: "manual" });
      const res = site ? await worker.fetch(request, { ...env, ASSETS: site.assets }) : await exports.default.fetch(request);
      for (const line of res.headers.getSetCookie()) {
        const { name, value, attrs } = parseCookie(line);
        if (value === "" || attrs["max-age"] === "0") jar.delete(name);
        else jar.set(name, value);
      }
      return res;
    },
  };
}

type Cookie = { name: string; value: string; attrs: Record<string, string | true> };

function parseCookie(line: string): Cookie {
  const [pair, ...rest] = line.split(";").map((s) => s.trim());
  const at = pair.indexOf("=");
  const attrs = Object.fromEntries(rest.map((a): [string, string | true] => {
    const [k, ...v] = a.split("=");
    return [k.toLowerCase(), v.length ? v.join("=") : true];
  }));
  return { name: pair.slice(0, at), value: pair.slice(at + 1), attrs };
}

export type Browser = ReturnType<typeof browser>;

export const setCookies = (res: Response) => res.headers.getSetCookie().map(parseCookie);
export const sessionCookie = (res: Response) => setCookies(res).find((c) => c.name.endsWith("session_token"));
export const hintCookie = (res: Response) => setCookies(res).find((c) => c.name === "signed-in");

// Signs in as one of the fake GitHub's people, starting on `page`.
export async function signIn(as = "jacob", page = "/recipe.html?r=lemon-bars") {
  const b = browser();
  const start = await b.fetch(`/api/signin?return=${encodeURIComponent(page)}`);
  expect(start.status).toBe(302);
  const toGitHub = new URL(start.headers.get("Location")!);
  const back = await b.fetch(`/api/auth/callback/github?code=${as}&state=${toGitHub.searchParams.get("state")}`);
  return { b, start, toGitHub, back };
}

// Signs in as one of the fake Google's people (fake-google.ts), starting on `page`.
export async function signInWithGoogle(as: string, page = "/recipe.html?r=lemon-bars") {
  const b = browser();
  const start = await b.fetch(`/api/signin?provider=google&return=${encodeURIComponent(page)}`);
  expect(start.status).toBe(302);
  const toGoogle = new URL(start.headers.get("Location")!);
  const back = await b.fetch(`/api/auth/callback/google?code=${as}&state=${toGoogle.searchParams.get("state")}`);
  return { b, start, toGoogle, back };
}

// Puts an address on the invite list, as the owner does by hand for now.
export async function invite(email: string) {
  await env.DB.prepare(`insert into "invite" ("email", "invitedAt") values (?, ?)`).bind(email.toLowerCase(), new Date().toISOString()).run();
}

// Puts recipes straight into a member's cookbook (slug -> recipe), each with
// its index entry made by the same code as recipes/index.json, at version 1.
// Unchecked, so a test can set up a cookbook in one step whatever's in it;
// POST /api/cookbook/save is how a member's recipes really get there.
export async function putRecipes(email: string, recipes: Record<string, Recipe>) {
  const user = await env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email.toLowerCase()).first<{ id: string }>();
  if (!user) throw new Error(`No user with the email ${email}: sign them in first.`);
  const now = new Date().toISOString();
  const rows = Object.entries(recipes).map(([slug, recipe]) => env.DB
    .prepare(`insert into "recipe" ("userId", "slug", "recipe", "entry", "version", "copiedFrom", "createdAt", "updatedAt") values (?, ?, ?, ?, 1, null, ?, ?)`)
    .bind(user.id, slug, JSON.stringify(recipe), JSON.stringify(checks.indexEntry(slug, recipe, vocabulary)), now, now));
  if (rows.length) await env.DB.batch(rows);
  return user.id;
}

// Clears every member's counts for the daily limits (src/limits.ts), as a new
// day does, for tests and laws that save more than a day's worth but aren't
// about the limits (limits.test.ts is).
export async function newDay() {
  await env.DB.prepare(`delete from "usage"`).run();
}
