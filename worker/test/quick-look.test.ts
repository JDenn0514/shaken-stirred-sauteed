// The quick look at who's signed in (quickLook in src/auth.ts), which most
// requests are answered by without asking Better Auth: it may only say yes
// where Better Auth and the lists would, and it's what keeps a request's
// trips to D1 few (docs/specs/multi-user-design.md, "CPU time").
import { env } from "cloudflare:test";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetAuth, getAuth, quickLook, roleOf } from "../src/auth.ts";
import worker from "../src/index.ts";
import { type Browser, SITE, invite, newDay, publicRecipes, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

const EMAIL = "adder@example.com";
const NAME = "__Secure-better-auth.session_token";
const cookies = (b: Browser) => [...b.jar].map(([k, v]) => `${k}=${v}`).join("; ");
const look = (cookie: string) => quickLook(env, new Headers(cookie ? { Cookie: cookie } : {}));
const idOf = (email: string) => env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email).first<string>("id");
const days = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();

let member: Browser;
beforeEach(async () => {
  await env.DB.prepare(`delete from "invite"`).run();
  await invite(EMAIL);
  await newDay();
  ({ b: member } = await signInWithGoogle("adder"));
});

// A session cookie signed with a secret of the test's choosing.
async function signed(token: string, secret: string) {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(token)))));
  return `${NAME}=${encodeURIComponent(`${token}.${signature}`)}`;
}
const tokenOf = (b: Browser) => decodeURIComponent(b.jar.get(NAME)!).split(".")[0];

describe("the quick look", () => {
  it("knows a member and the owner by their session", async () => {
    expect(await look(cookies(member))).toEqual({ id: await idOf(EMAIL), name: "Adder", role: "member" });
    const { b: owner } = await signIn("jacob");
    expect(await look(cookies(owner))).toMatchObject({ role: "owner" });
  });

  it("says nothing without a cookie, or with one that isn't signed with our secret", async () => {
    const token = tokenOf(member);
    // The same token signed with our secret is fine, so it's the signature that's refused.
    expect(await look(await signed(token, env.BETTER_AUTH_SECRET))).not.toBeNull();
    for (const cookie of ["", `${NAME}=`, `${NAME}=${token}`, `${NAME}=${token}.`, `${NAME}=%E0`, `better-auth.session_token=${member.jar.get(NAME)}`,
      await signed(token, "another-secret-that-is-also-long-enough"), await signed("no-such-session", env.BETTER_AUTH_SECRET)]) {
      expect(await look(cookie), cookie).toBeNull();
    }
    // The warm-up's stand-in secret (src/warm-up.ts), which anyone can read, opens nothing.
    expect(await look(await signed("warm-up", "stand-in-for-the-warm-up-only-protects-nothing"))).toBeNull();
    expect(await look(await signed(token, "stand-in-for-the-warm-up-only-protects-nothing"))).toBeNull();
  });

  it("says nothing with two session cookies: Better Auth decides", async () => {
    for (const other of [`${NAME}=x`, `${NAME} =x`, `${NAME}\t=x`]) {
      expect(await look(`${cookies(member)}; ${other}`), other).toBeNull();
      expect(await look(`${other}; ${cookies(member)}`), other).toBeNull();
    }
  });

  it("says nothing once the session has run out, and the request is refused", async () => {
    await env.DB.prepare(`update "session" set "expiresAt" = ?`).bind(days(-1)).run();
    expect(await look(cookies(member))).toBeNull();
    expect((await member.fetch("/api/me")).status).toBe(401);
  });

  it("says nothing once signed out, even to a copy of the cookie", async () => {
    const copy = cookies(member);
    await member.fetch("/api/signout", { method: "POST" });
    expect(await look(copy)).toBeNull();
  });

  it("says nothing once off the invite list, and the request removes them", async () => {
    await env.DB.prepare(`delete from "invite"`).run();
    expect(await look(cookies(member))).toBeNull();
    expect((await member.fetch("/api/me")).status).toBe(401);
    expect(await idOf(EMAIL)).toBeNull();
  });

  it("says nothing for an address that isn't verified, or an account from somewhere else as well", async () => {
    await env.DB.prepare(`update "user" set "emailVerified" = 0 where "email" = ?`).bind(EMAIL).run();
    expect(await look(cookies(member))).toBeNull();
    await env.DB.prepare(`update "user" set "emailVerified" = 1 where "email" = ?`).bind(EMAIL).run();
    expect(await look(cookies(member))).not.toBeNull();
    await env.DB.prepare(`insert into "account" ("id", "accountId", "providerId", "userId", "createdAt", "updatedAt") values ('other', '666', 'github', ?1, ?2, ?2)`).bind(await idOf(EMAIL), days(0)).run();
    expect(await look(cookies(member))).toBeNull();
    await env.DB.prepare(`delete from "account" where "id" = 'other'`).run();
  });

  it("leaves a session more than a day old to Better Auth, which renews it for 30 days", async () => {
    await env.DB.prepare(`update "session" set "expiresAt" = ?`).bind(days(28.9)).run();
    expect(await look(cookies(member))).toBeNull();
    expect((await member.fetch("/api/me")).status).toBe(200);
    const until = await env.DB.prepare(`select "expiresAt" from "session" where "token" = ?`).bind(tokenOf(member)).first<string>("expiresAt");
    expect(Date.parse(until!)).toBeGreaterThan(Date.parse(days(29.9)));
    expect(await look(cookies(member))).not.toBeNull();
  });

  // The law behind the examples: whatever the cookie, a yes is one Better Auth
  // and the lists agree with.
  it("never says yes where Better Auth says no", async () => {
    const real = member.jar.get(NAME)!;
    const token = tokenOf(member);
    const cookie = fc.oneof(
      fc.constant(real),
      fc.tuple(fc.nat(real.length - 1), fc.constantFrom("", "A", ".", "=", "%", " ", ";", ",", '"')).map(([at, c]) => real.slice(0, at) + c + real.slice(at + 1)),
      fc.stringMatching(/^[A-Za-z0-9+/]{43}$/).map((s) => encodeURIComponent(`${token}.${s}=`)),
      fc.string({ maxLength: 60 }).filter((s) => /^[\x20-\x7e]*$/.test(s)),
    );
    const name = fc.constantFrom(NAME, `${NAME} `, ` ${NAME}`, `x${NAME}`, "a");
    const header = fc.array(fc.tuple(name, fc.oneof(fc.constant(real), cookie)), { minLength: 1, maxLength: 3 }).map((all) => all.map(([n, v]) => `${n}=${v}`).join(";"));
    await fc.assert(fc.asyncProperty(header, async (c) => {
      const quick = await look(c);
      if (!quick) return;
      const session = await getAuth(env).api.getSession({ headers: new Headers({ Cookie: c }) });
      expect(session?.user.id).toBe(quick.id);
      expect(await roleOf(env, quick.id)).toBe(quick.role);
    }), { numRuns: 200 });
  });
});

// It's set up as the Worker loads (src/warm-up.ts), before there's a request
// whose error would drop it.
it("a Better Auth that couldn't start isn't kept: the next request gets a new one", async () => {
  forgetAuth();
  const DB = new Proxy({}, { has() { throw new Error("no database"); } }) as unknown as D1Database;
  await expect(getAuth({ ...env, DB }).$context).rejects.toThrow("no database");
  const res = await worker.fetch(new Request(`${SITE}/api/me`), env);
  expect(res.status).toBe(401);
});

// Each trip to D1 costs CPU time as well as waiting, so a new one on these
// routes should be a decision, not an accident.
describe("trips to D1", () => {
  const recipe = (title: string) => ({ title, category: "cooking", ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."] });
  async function trips(path: string, body?: unknown) {
    const asked: string[] = [];
    const inner = new WeakMap<object, D1PreparedStatement>();
    const watch = (s: D1PreparedStatement, sql: string): D1PreparedStatement => {
      const go = (how: "all" | "run") => () => { asked.push(sql); return s[how](); };
      const seen = { bind: (...v: unknown[]) => watch(s.bind(...v), sql), all: go("all"), run: go("run"), first: (c: string) => { asked.push(sql); return s.first(c); } } as unknown as D1PreparedStatement;
      inner.set(seen, s);
      return seen;
    };
    const DB = {
      prepare: (sql: string) => watch(env.DB.prepare(sql), sql),
      batch: (all: D1PreparedStatement[]) => { asked.push(`batch of ${all.length}`); return env.DB.batch(all.map((s) => inner.get(s)!)); },
    } as unknown as D1Database;
    const init: RequestInit = body ? { method: "POST", headers: { Cookie: cookies(member), Origin: SITE }, body: JSON.stringify(body) } : { headers: { Cookie: cookies(member) } };
    const res = await worker.fetch(new Request(SITE + path, init), { ...env, DB, ASSETS: publicRecipes({ rice: recipe("Rice") }) });
    expect(res.status, path).toBe(200);
    return asked;
  }

  it("one to know who's asking", async () => {
    expect(await trips("/api/me")).toHaveLength(1);
  });

  it("three to add a recipe, reading only names from the cookbook, however many recipes are in it", async () => {
    await env.DB.prepare(`delete from "recipe"`).run();
    await putRecipes(EMAIL, Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`dish-${i}`, recipe(`Dish ${i}`)])));
    const asked = await trips("/api/cookbook/add", { slug: "rice" });
    expect(asked, asked.join("\n")).toHaveLength(3);
    await env.DB.prepare(`delete from "recipe"`).run();
  });

  it("three to save one", async () => {
    expect(await trips("/api/cookbook/save", { slug: "dal", recipe: recipe("Dal") })).toHaveLength(3);
    await env.DB.prepare(`delete from "recipe"`).run();
  });
});
