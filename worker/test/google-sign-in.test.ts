// Members sign in with Google (docs/specs/multi-user-design.md, "Who's who"):
// only an address Google has verified that's on the invite list, compared in
// lower case. Everyone else is refused with one message, and nothing of theirs
// is kept. The owner keeps GitHub, and a Google account is never joined to them.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { SITE, browser, invite, sessionCookie, signIn, signInWithGoogle } from "./browser.ts";

const INVITE_ONLY = "This site is invite-only for now.";

const rowsFor = async (email: string) => ({
  users: (await env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email).all()).results.length,
  accounts: (await env.DB.prepare(`select a."id" from "account" a join "user" u on u."id" = a."userId" where u."email" = ?`).bind(email).all()).results.length,
  sessions: (await env.DB.prepare(`select s."id" from "session" s join "user" u on u."id" = s."userId" where u."email" = ?`).bind(email).all()).results.length,
});
const NONE = { users: 0, accounts: 0, sessions: 0 };
const ONE = { users: 1, accounts: 1, sessions: 1 };

// A refused sign-in: sent to the sign-in error page with the shared message,
// signed out, nothing kept.
async function expectRefused(back: Response, jar: Map<string, string>, email: string) {
  expect(back.status).toBe(302);
  const to = new URL(back.headers.get("Location")!, SITE);
  expect(to.pathname).toBe("/api/auth/error");
  expect(to.searchParams.get("error")).toBe("invite_only");
  expect(to.searchParams.get("error_description")).toBe(INVITE_ONLY);
  expect(sessionCookie(back)?.value || "").toBe("");
  expect(jar.has("signed-in")).toBe(false);
  expect([...jar.keys()].some((k) => k.endsWith("session_token"))).toBe(false);
  expect(await rowsFor(email)).toEqual(NONE);
}

describe("GET /api/signin?provider=google", () => {
  it("sends you to Google's sign-in, asking for your email", async () => {
    const { toGoogle } = await signInWithGoogle("ana");
    expect(toGoogle.origin + toGoogle.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(toGoogle.searchParams.get("client_id")).toBe("test-google-client-id");
    expect(toGoogle.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/callback/google`);
    expect(toGoogle.searchParams.get("scope")?.split(" ")).toContain("email");
  });

  it("refuses a provider it doesn't offer", async () => {
    for (const provider of ["facebook", "GOOGLE", "", "github,google"]) {
      const res = await browser().fetch(`/api/signin?provider=${encodeURIComponent(provider)}&return=/`);
      expect(res.status, provider).toBe(400);
      expect(res.headers.get("Location"), provider).toBeNull();
    }
  });

  it("refuses to come back to another site", async () => {
    const res = await browser().fetch(`/api/signin?provider=google&return=${encodeURIComponent("//evil.example/")}`);
    expect(res.status).toBe(400);
    expect(res.headers.get("Location")).toBeNull();
  });
});

describe("an invited member", () => {
  it("signs in with Google and comes back to the page they were on, as a member", async () => {
    await invite("ana@example.com");
    const { b, back } = await signInWithGoogle("ana", "/recipes.html?q=soup");
    expect(back.status).toBe(302);
    expect(new URL(back.headers.get("Location")!, SITE).href).toBe(`${SITE}/recipes.html?q=soup`);
    expect(b.jar.get("signed-in")).toBe("1");
    expect(await rowsFor("ana@example.com")).toEqual(ONE);

    const me = await b.fetch("/api/me");
    expect(me.status).toBe(200);
    expect(await me.json<any>()).toEqual({ name: "Ana Invited", role: "member" });
  });

  it("is let in however the address's capitals are typed, on either side", async () => {
    await invite("MIXED.case@example.COM");
    const { b, back } = await signInWithGoogle("capitals");
    expect(new URL(back.headers.get("Location")!, SITE).pathname).toBe("/recipe.html");
    expect((await b.fetch("/api/me")).status).toBe(200);
  });

  it("gets 404 from the owner's routes, and stays signed in", async () => {
    // ana was invited above; the test files' databases are their own, but tests in a file share one.
    const { b } = await signInWithGoogle("ana");
    const asked = [
      await b.fetch("/api/recipe/lemon-bars"),
      await b.fetch("/api/save", { method: "POST", body: JSON.stringify({ slug: "lemon-bars", recipe: {} }) }),
      await b.fetch("/api/delete", { method: "POST", body: JSON.stringify({ slug: "lemon-bars", baseSha: "0".repeat(40) }) }),
    ];
    // (/api/fetch is a member's too, with a daily limit: limits.test.ts.)
    expect(asked.map((r) => r.status)).toEqual([404, 404, 404]);
    expect(b.jar.get("signed-in")).toBe("1");
    expect((await b.fetch("/api/me")).status).toBe(200);
  });
});

describe("a Google sign-in that isn't let in", () => {
  it("not invited: refused, with nothing kept", async () => {
    const { b, back } = await signInWithGoogle("uninvited");
    await expectRefused(back, b.jar, "nobody@example.com");
  });

  it("an address Google hasn't verified: refused even when invited", async () => {
    await invite("unverified@example.com");
    const { b, back } = await signInWithGoogle("unverified");
    await expectRefused(back, b.jar, "unverified@example.com");
  });

  it("the owner's email: refused, never joined to the owner", async () => {
    const { b: owner } = await signIn("ownerGoogle");
    await invite("owner-google@example.com");
    expect(await rowsFor("owner-google@example.com")).toEqual(ONE);

    const { b, back } = await signInWithGoogle("ownerOnGoogle");
    expect(back.status).toBe(302);
    const to = new URL(back.headers.get("Location")!, SITE);
    expect(to.pathname).toBe("/api/auth/error");
    expect(to.searchParams.get("error")).toBe("invite_only");
    expect(to.searchParams.get("error_description")).toBe(INVITE_ONLY);
    expect(sessionCookie(back)?.value || "").toBe("");
    expect(b.jar.has("signed-in")).toBe(false);
    // Still one user, with only its GitHub account, and the owner still signed in.
    expect(await rowsFor("owner-google@example.com")).toEqual(ONE);
    const providers = await env.DB.prepare(`select a."providerId" from "account" a join "user" u on u."id" = a."userId" where u."email" = ?`).bind("owner-google@example.com").all();
    expect(providers.results).toEqual([{ providerId: "github" }]);
    expect(await (await owner.fetch("/api/me")).json<any>()).toMatchObject({ role: "owner" });
  });

  it("taken off the invite list: signed out on the next request, nothing of theirs left, and can't sign in again", async () => {
    await invite("removed@example.com");
    const { b } = await signInWithGoogle("removed");
    expect((await b.fetch("/api/me")).status).toBe(200);

    await env.DB.prepare(`delete from "invite" where "email" = ?`).bind("removed@example.com").run();
    const res = await b.fetch("/api/me");
    expect(res.status).toBe(401);
    expect((await res.json<any>()).error).toBe(INVITE_ONLY);
    expect(await rowsFor("removed@example.com")).toEqual(NONE);

    const again = await signInWithGoogle("removed");
    await expectRefused(again.back, again.b.jar, "removed@example.com");
  });
});

describe("GitHub sign-in", () => {
  it("a GitHub account not on the list whose email is invited: refused, with nothing kept", async () => {
    await invite("stranger-invited@example.com");
    const { b, back } = await signIn("invitedStranger");
    await expectRefused(back, b.jar, "stranger-invited@example.com");
    // The invite is whoever owns that address on Google, not this stranger's to take away.
    expect(await env.DB.prepare(`select 1 from "invite" where "email" = ?`).bind("stranger-invited@example.com").first()).not.toBeNull();
  });

  it("the owner's first sign-in, on an empty database with an empty invite list, still works", async () => {
    await env.DB.batch(["usage", "session", "account", "user", "invite"].map((t) => env.DB.prepare(`delete from "${t}"`)));
    const { b, back } = await signIn("jacob");
    expect(new URL(back.headers.get("Location")!, SITE).pathname).toBe("/recipe.html");
    expect(await (await b.fetch("/api/me")).json<any>()).toEqual({ name: "Jacob Dennen", role: "owner", canEdit: true });
  });
});
