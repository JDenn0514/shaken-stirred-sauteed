// The owner's invite list (docs/specs/multi-user-design.md, "Invites"): who's
// invited and whether they've signed in, inviting an address, and taking one
// off the list, which deletes everything of theirs at once, as Delete my
// account does. Only the owner reaches these; a member gets 404.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { SITE, browser, newDay, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

beforeEach(newDay);

type Invite = { email: string; invitedAt: string; signedIn: boolean };
const recipe = (title: string) => ({ title, category: "cooking", ingredients: [{ qty: "1", item: "Onion" }], steps: ["Cook it."] });
const send = (b: ReturnType<typeof browser>, path: string, body: unknown, headers: Record<string, string> = {}) =>
  b.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const inviteRow = (email: string) => env.DB.prepare(`select * from "invite" where "email" = ?`).bind(email).first<{ email: string; invitedAt: string }>();
const userOf = (email: string) => env.DB.prepare(`select "id" from "user" where "email" = ?`).bind(email).first<{ id: string }>();
// Starts each test from an empty invite list (each test file has its own D1, test/setup.ts).
beforeEach(async () => {
  await env.DB.prepare(`delete from "invite"`).run();
});

describe("GET /api/invites", () => {
  it("gives the owner every invite, newest first, and whether each has signed in", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "stays@example.com" });
    await signInWithGoogle("stays");
    await send(b, "/api/invites/add", { email: "invitee@example.com" });
    const res = await b.fetch("/api/invites");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { invites } = await res.json<{ invites: Invite[] }>();
    expect(invites.map(({ email, signedIn }) => ({ email, signedIn }))).toEqual([
      { email: "invitee@example.com", signedIn: false },
      { email: "stays@example.com", signedIn: true },
    ]);
    expect(Number.isNaN(Date.parse(invites[0].invitedAt))).toBe(false);
  });

  it("answers a member 404", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invite-member@example.com" });
    const { b: member } = await signInWithGoogle("inviteMember");
    expect((await member.fetch("/api/me")).status).toBe(200);
    expect((await member.fetch("/api/invites")).status).toBe(404);
  });

  it("only answers GET", async () => {
    const { b } = await signIn("jacob");
    const res = await b.fetch("/api/invites", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });

  it("signed out: 401", async () => {
    expect((await browser().fetch("/api/invites")).status).toBe(401);
  });
});

describe("POST /api/invites/add", () => {
  it("puts the address on the list in lower case, and answers with it as kept and the list", async () => {
    const { b } = await signIn("jacob");
    const res = await send(b, "/api/invites/add", { email: "  Invitee@Example.COM " });
    expect(res.status).toBe(200);
    const { invited, invites } = await res.json<{ invited: string; invites: Invite[] }>();
    expect(invited).toBe("invitee@example.com");
    expect(invites.map((i) => i.email)).toEqual(["invitee@example.com"]);
    expect(await inviteRow("invitee@example.com")).not.toBeNull();
    // And they can sign in.
    const { back } = await signInWithGoogle("invitee");
    expect(new URL(back.headers.get("Location")!, SITE).pathname).not.toBe("/api/auth/error");
  });

  it("inviting the same address twice changes nothing", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invitee@example.com" });
    const first = await inviteRow("invitee@example.com");
    const res = await send(b, "/api/invites/add", { email: "INVITEE@example.com" });
    expect(res.status).toBe(200);
    const { invited, invites } = await res.json<{ invited: string; invites: Invite[] }>();
    expect(invited).toBe("invitee@example.com");
    expect(invites.map((i) => i.email)).toEqual(["invitee@example.com"]);
    expect(await inviteRow("invitee@example.com")).toEqual(first);
  });

  for (const [what, body] of [["no address", {}], ["not an address", { email: "invitee" }], ["two addresses", { email: "a@example.com b@example.com" }], ["not a string", { email: ["invitee@example.com"] }], ["a very long one", { email: `${"a".repeat(250)}@example.com` }], ["no JSON", null]] as const) {
    it(`with ${what}: refused, and nothing added`, async () => {
      const { b } = await signIn("jacob");
      const res = await send(b, "/api/invites/add", body);
      expect(res.status).toBe(400);
      expect((await res.json<{ error: string }>()).error).toBe("That isn't an email address.");
      expect((await env.DB.prepare(`select count(*) as n from "invite"`).first<{ n: number }>())!.n).toBe(0);
    });
  }

  it("only from the site's own pages", async () => {
    const { b } = await signIn("jacob");
    for (const origin of ["https://evil.example", "null"]) {
      const res = await send(b, "/api/invites/add", { email: "invitee@example.com" }, { Origin: origin });
      expect(res.status, origin).toBe(403);
    }
    expect(await inviteRow("invitee@example.com")).toBeNull();
  });

  it("answers a member 404, and adds nothing", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invite-member@example.com" });
    const { b: member } = await signInWithGoogle("inviteMember");
    expect((await send(member, "/api/invites/add", { email: "invitee@example.com" })).status).toBe(404);
    expect(await inviteRow("invitee@example.com")).toBeNull();
  });

  it("only answers POST", async () => {
    const { b } = await signIn("jacob");
    const res = await b.fetch("/api/invites/add");
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });
});

describe("POST /api/invites/remove", () => {
  // Every table a person has rows in (account.test.ts checks that list is complete for Delete my account).
  const theirRows = async (id: string, email: string) => Object.fromEntries(await Promise.all(
    [["user", `select * from "user" where "id" = ?`, id], ["session", `select * from "session" where "userId" = ?`, id], ["account", `select * from "account" where "userId" = ?`, id],
      ["recipe", `select * from "recipe" where "userId" = ?`, id], ["usage", `select * from "usage" where "userId" = ?`, id], ["invite", `select * from "invite" where "email" = ?`, email]]
      .map(async ([table, sql, by]) => [table, (await env.DB.prepare(sql).bind(by).all()).results.length]),
  ));
  const NOTHING = { user: 0, session: 0, account: 0, recipe: 0, usage: 0, invite: 0 };

  it("typed to confirm, deletes everything of theirs and signs them out, and touches nobody else", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invitee@example.com" });
    await send(b, "/api/invites/add", { email: "stays@example.com" });
    const { b: theirs } = await signInWithGoogle("invitee");
    await signInWithGoogle("stays");
    await putRecipes("invitee@example.com", { aioli: recipe("Aioli") });
    await send(theirs, "/api/cookbook/save", { slug: "dal", recipe: recipe("Dal") });
    await putRecipes("stays@example.com", { pesto: recipe("Pesto") });
    const { id } = (await userOf("invitee@example.com"))!;
    const other = (await userOf("stays@example.com"))!;
    // Sessions from this file's earlier tests too, so at least the one above.
    expect(await theirRows(id, "invitee@example.com")).toEqual({ user: 1, session: expect.any(Number), account: 1, recipe: 2, usage: 1, invite: 1 });
    expect((await theirRows(id, "invitee@example.com")).session).toBeGreaterThan(0);
    const othersBefore = await theirRows(other.id, "stays@example.com");

    // Capitals and spaces as a phone's keyboard might add them.
    const res = await send(b, "/api/invites/remove", { email: "invitee@example.com", confirm: " Invitee@example.com " });
    expect(res.status).toBe(200);
    expect((await res.json<{ invites: Invite[] }>()).invites.map((i) => i.email)).toEqual(["stays@example.com"]);
    expect(await theirRows(id, "invitee@example.com")).toEqual(NOTHING);
    expect(await theirRows(other.id, "stays@example.com")).toEqual(othersBefore);
    expect((await theirs.fetch("/api/me")).status).toBe(401);
    // And they can't sign in again.
    const again = await signInWithGoogle("invitee");
    expect(new URL(again.back.headers.get("Location")!, SITE).pathname).toBe("/api/auth/error");
    expect(await userOf("invitee@example.com")).toBeNull();
    // The owner is still signed in.
    expect((await b.fetch("/api/me")).status).toBe(200);
  });

  it("takes off an address that never signed in", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invitee@example.com" });
    const res = await send(b, "/api/invites/remove", { email: "invitee@example.com", confirm: "invitee@example.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ invites: [] });
  });

  it("never deletes the owner, even with the owner's own address on the list", async () => {
    const { b } = await signIn("jacob");
    const owner = (await env.DB.prepare(`select "email" from "user" join "account" on "account"."userId" = "user"."id" where "providerId" = 'github' and "accountId" = '1'`).first<{ email: string }>())!;
    const added = await send(b, "/api/invites/add", { email: owner.email });
    // No member has signed in with it: the owner's user isn't one.
    expect((await added.json<{ invites: Invite[] }>()).invites).toEqual([expect.objectContaining({ email: owner.email.toLowerCase(), signedIn: false })]);
    const res = await send(b, "/api/invites/remove", { email: owner.email, confirm: owner.email });
    expect(res.status).toBe(200);
    expect(await inviteRow(owner.email.toLowerCase())).toBeNull();
    expect((await b.fetch("/api/me")).status).toBe(200);
  });

  for (const [what, confirm] of [["no confirmation", undefined], ["another address typed", "stays@example.com"], ["not a string", ["invitee@example.com"]]] as const) {
    it(`with ${what}: refused, and nothing deleted`, async () => {
      const { b } = await signIn("jacob");
      await send(b, "/api/invites/add", { email: "invitee@example.com" });
      await signInWithGoogle("invitee");
      const { id } = (await userOf("invitee@example.com"))!;
      const before = await theirRows(id, "invitee@example.com");
      const res = await send(b, "/api/invites/remove", { email: "invitee@example.com", confirm });
      expect(res.status).toBe(400);
      expect((await res.json<{ error: string }>()).error).toBe("Type their email address to take them off the list.");
      expect(await theirRows(id, "invitee@example.com")).toEqual(before);
    });
  }

  it("an address that isn't on the list: 404", async () => {
    const { b } = await signIn("jacob");
    const res = await send(b, "/api/invites/remove", { email: "invitee@example.com", confirm: "invitee@example.com" });
    expect(res.status).toBe(404);
    expect((await res.json<{ error: string }>()).error).toBe("That address isn't on the invite list.");
  });

  it("only from the site's own pages: nothing deleted", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invitee@example.com" });
    for (const origin of ["https://evil.example", "null"]) {
      const res = await send(b, "/api/invites/remove", { email: "invitee@example.com", confirm: "invitee@example.com" }, { Origin: origin });
      expect(res.status, origin).toBe(403);
    }
    expect(await inviteRow("invitee@example.com")).not.toBeNull();
  });

  it("answers a member 404, and deletes nothing", async () => {
    const { b } = await signIn("jacob");
    await send(b, "/api/invites/add", { email: "invite-member@example.com" });
    await send(b, "/api/invites/add", { email: "stays@example.com" });
    const { b: member } = await signInWithGoogle("inviteMember");
    const res = await send(member, "/api/invites/remove", { email: "stays@example.com", confirm: "stays@example.com" });
    expect(res.status).toBe(404);
    expect(await inviteRow("stays@example.com")).not.toBeNull();
  });

  it("only answers POST", async () => {
    const { b } = await signIn("jacob");
    const res = await b.fetch("/api/invites/remove");
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });
});
