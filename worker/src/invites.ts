// The invite list, which only the owner sees and changes (docs/specs/multi-user-design.md,
// "Invites"): the email addresses allowed to sign in with Google, kept in lower
// case (worker/migrations/0002_invites.sql). Whether someone has signed in
// comes from the user table.
import { removeUser } from "./auth.ts";
import { Refusal } from "./github.ts";

export type Invite = { email: string; invitedAt: string; signedIn: boolean };

// An address as typed, trimmed and in lower case; null when it isn't one.
// Only the shape is checked: Google decides which addresses are real.
export function emailOf(value: unknown) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

// A user who signed in with Google, not the owner with GitHub, whose email
// may be on the list too but is never a member's.
const NOT_GITHUB = `not exists (select 1 from "account" where "account"."userId" = "user"."id" and "providerId" = 'github')`;

// Every invite, newest first, and whether a member has signed in with it.
export async function listInvites(env: Env): Promise<{ invites: Invite[] }> {
  const { results } = await env.DB.prepare(`select "email", "invitedAt",
      exists (select 1 from "user" where lower("user"."email") = "invite"."email" and ${NOT_GITHUB}) as "signedIn"
    from "invite" order by "invitedAt" desc, "email"`).all<{ email: string; invitedAt: string; signedIn: number }>();
  return { invites: results.map(({ email, invitedAt, signedIn }) => ({ email, invitedAt, signedIn: signedIn === 1 })) };
}

// Puts an address on the list, and answers with it as kept and the new list.
// One already there keeps its invite as it was.
export async function addInvite(env: Env, email: string): Promise<{ invited: string; invites: Invite[] }> {
  await env.DB.prepare(`insert or ignore into "invite" ("email", "invitedAt") values (?, ?)`).bind(email, new Date().toISOString()).run();
  return { invited: email, ...(await listInvites(env)) };
}

// Takes an address off the list and deletes everything of the member who
// signed in with it, sessions included, as Delete my account does (removeUser),
// so they're signed out on their next request. A user with a GitHub account
// (the owner) is never deleted here, only the invite.
// The invite goes first, so nobody can start signing in with it once the
// member is looked up; one who signed in just before is found and removed,
// and any sign-in still mid-way is ended on its next request (roleOf).
export async function removeInvite(env: Env, email: string) {
  if (!(await env.DB.prepare(`delete from "invite" where "email" = ? returning "email"`).bind(email).first())) {
    throw new Refusal(404, "That address isn't on the invite list.");
  }
  const member = await env.DB.prepare(`select "id" from "user" where lower("email") = ? and ${NOT_GITHUB}`).bind(email).first<{ id: string }>();
  if (member) await removeUser(env, member.id);
  return listInvites(env);
}
