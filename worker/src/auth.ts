// Sign-in, run by Better Auth: GitHub for the owner (docs/specs/recipe-editor-design.md,
// "Signing in"), Google for invited members (docs/specs/multi-user-design.md,
// "Who's who"). Its tables are in the D1 database (worker/migrations).
import { betterAuth, type BetterAuthOptions } from "better-auth";

// A secret as typed or pasted into Cloudflare's dashboard, without the spaces
// or invisible characters that can come with it: zero-width space, zero-width
// non-joiner and joiner, word joiner, and byte-order mark.
const clean = <T extends string | undefined>(value: T) => value?.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim() as T;

// The settings Better Auth needs; worker/scripts/auth-schema.mjs passes only these.
type AuthEnv = Pick<Env, "SITE_URL" | "BETTER_AUTH_SECRET" | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET"> & { DB?: D1Database };

// The one message for every refused sign-in, so it never says whether an
// address was invited (docs/specs/multi-user-design.md, story 6).
export const INVITE_ONLY = "This site is invite-only for now.";
// The error code Better Auth puts on its error page's address for it.
export const INVITE_ONLY_CODE = "invite_only";

// Whether an address is on the invite list. Addresses are kept in lower case.
async function invited(db: D1Database, email: string) {
  return !!(await db.prepare(`select 1 from "invite" where "email" = ?`).bind(email.toLowerCase()).first());
}
export type Auth = ReturnType<typeof betterAuth<ReturnType<typeof authOptions>>>;

// Better Auth's settings. Also used by worker/scripts/auth-schema.mjs, which
// writes the SQL for the tables these settings need.
export function authOptions(env: AuthEnv, database: BetterAuthOptions["database"] = env.DB) {
  return {
    appName: "Shaken, Stirred & Sautéed",
    // Sign-in only works on the real domain: GitHub sends you back to the
    // callback URL set in the GitHub App, which is on this address. Branch
    // previews can't sign in.
    baseURL: env.SITE_URL,
    basePath: "/api/auth",
    secret: clean(env.BETTER_AUTH_SECRET),
    database,
    socialProviders: {
      github: {
        clientId: clean(env.GITHUB_CLIENT_ID),
        clientSecret: clean(env.GITHUB_CLIENT_SECRET),
        // A GitHub App ignores scopes: its permissions are set on the app.
        disableDefaultScope: true,
      },
      google: {
        clientId: clean(env.GOOGLE_CLIENT_ID),
        clientSecret: clean(env.GOOGLE_CLIENT_SECRET),
      },
    },
    user: {
      // Who may sign in with Google: an address Google has verified that's on
      // the invite list. It runs before Better Auth makes the user ("create-user"),
      // so a refused sign-in leaves no row, and again on each later Google
      // sign-in ("sign-in"), so someone taken off the list can't come back.
      // GitHub is the one way past it: its list is checked after the callback
      // (onlyListed in index.ts), and the owner never needs an invite. Any
      // other way in, now or added later, needs the invite.
      async validateUserInfo({ user, source }) {
        if (source.oauth?.providerId === "github") return;
        const db = env.DB;
        const ok = !!db && user.emailVerified === true && typeof user.email === "string" && (await invited(db, user.email));
        return ok ? undefined : { error: INVITE_ONLY_CODE, errorDescription: INVITE_ONLY };
      },
    },
    // The GitHub token can commit to the repo, so it's encrypted in D1. No
    // linking: Better Auth would otherwise attach a new GitHub account to an
    // existing user with the same verified email, so whoever verified the
    // owner's old address on GitHub would become the owner's user.
    account: { encryptOAuthTokens: true, accountLinking: { enabled: false } },
    // Signed in for 30 days from the last visit (Better Auth renews it once a
    // day of use). GitHub's own token lasts 8 hours and is renewed by Better
    // Auth with its refresh token, which lasts 6 months.
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    advanced: {
      useSecureCookies: true,
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: "lax" },
    },
    telemetry: { enabled: false },
  } satisfies BetterAuthOptions;
}

// One Better Auth per Worker instance: its settings don't change between
// requests. forgetAuth() drops it after an error, so a failed start (the
// database out of reach, or its tables not made yet) is retried on the next
// request rather than kept until Cloudflare restarts the Worker.
let auth: Auth | undefined;
export function getAuth(env: Env) {
  // Better Auth would quietly use a public default without one (it only
  // refuses when NODE_ENV is "production", which Workers don't set), and the
  // secret is what encrypts the GitHub tokens: no secret, no sign-in.
  if ((clean(env.BETTER_AUTH_SECRET) ?? "").length < 32) throw new Error("BETTER_AUTH_SECRET is missing or shorter than 32 characters");
  return (auth ??= betterAuth(authOptions(env)));
}
export const forgetAuth = () => { auth = undefined; };

export type Role = "owner" | "member";

// Who may stay signed in, and as what; null for nobody, whose rows are then
// deleted (docs/specs/multi-user-design.md, "Who's who"):
// - the owner: a user with a GitHub account, all of whose GitHub accounts are
//   in ALLOWED_GITHUB_IDS (wrangler.jsonc), whatever its email. A GitHub
//   account not on that list is never let in, even with an invited email.
// - a member: a user whose only accounts are Google ones, with a verified
//   email on the invite list.
export async function roleOf(env: Env, userId: string): Promise<Role | null> {
  const { results: accounts } = await env.DB.prepare(`select "accountId", "providerId" from "account" where "userId" = ?`).bind(userId).all<{ accountId: string; providerId: string }>();
  const github = accounts.filter((a) => a.providerId === "github");
  if (github.length) {
    const ids = new Set(String(env.ALLOWED_GITHUB_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
    return github.every((a) => ids.has(String(a.accountId))) ? "owner" : null;
  }
  if (!accounts.length || accounts.some((a) => a.providerId !== "google")) return null;
  const user = await env.DB.prepare(`select "email", "emailVerified" from "user" where "id" = ?`).bind(userId).first<{ email: string; emailVerified: number }>();
  return user && user.emailVerified === 1 && (await invited(env.DB, user.email)) ? "member" : null;
}

// Deletes everything kept for a person: their cookbook's recipes, their counts
// for the daily limits, their invite, their sessions, their accounts (with
// their tokens) and the user itself, as one batch (security rule 8): when
// they delete their account, are taken off the invite list, or are turned
// away at GitHub's way back. The recipes and counts go first: their tables
// refuse to lose their user while they're there (worker/migrations/0003_recipes.sql,
// 0004_usage.sql), and the invite before the user, whose email finds it.
// A GitHub user's email never takes an invite with it: a stranger turned away
// at GitHub's way back mustn't take away an invite that's someone else's.
// Nothing else is kept (account.test.ts checks every table).
export async function removeUser(env: Env, userId: string) {
  await env.DB.batch([
    env.DB.prepare(`delete from "recipe" where "userId" = ?`).bind(userId),
    env.DB.prepare(`delete from "invite" where "email" = (select lower("email") from "user" where "id" = ?1)
      and not exists (select 1 from "account" where "userId" = ?1 and "providerId" = 'github')`).bind(userId),
    env.DB.prepare(`delete from "usage" where "userId" = ?`).bind(userId),
    env.DB.prepare(`delete from "session" where "userId" = ?`).bind(userId),
    env.DB.prepare(`delete from "account" where "userId" = ?`).bind(userId),
    env.DB.prepare(`delete from "user" where "id" = ?`).bind(userId),
  ]);
}
