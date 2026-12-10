// A fake Google for the Worker's tests (runs in Node, outside the Worker): the
// token endpoint Better Auth trades the sign-in code at. Its answer carries an
// ID token naming the person; Better Auth reads it straight from Google over
// HTTPS, so it isn't signed here. The sign-in code is the person's name below.
// The test files share this fake, so each person is used by one test file.
type Person = { sub: string; email: string; verified: boolean; name: string };
const PEOPLE: Record<string, Person> = {
  // For google-sign-in.test.ts.
  ana: { sub: "g-ana", email: "ana@example.com", verified: true, name: "Ana Invited" },
  uninvited: { sub: "g-uninvited", email: "nobody@example.com", verified: true, name: "Not Invited" },
  unverified: { sub: "g-unverified", email: "unverified@example.com", verified: false, name: "Not Verified" },
  capitals: { sub: "g-capitals", email: "Mixed.Case@Example.com", verified: true, name: "Mixed Case" },
  // Has the same email as the GitHub person "ownerGoogle" (fake-github.ts).
  ownerOnGoogle: { sub: "g-owner", email: "owner-google@example.com", verified: true, name: "Owner On Google" },
  removed: { sub: "g-removed", email: "removed@example.com", verified: true, name: "Taken Off" },
  // For api.test.ts and access-laws.test.ts.
  member: { sub: "g-member", email: "member@example.com", verified: true, name: "A Member" },
  lawMember: { sub: "g-law-member", email: "law-member@example.com", verified: true, name: "Law Member" },
  // For save.test.ts.
  saveMember: { sub: "g-save-member", email: "save-member@example.com", verified: true, name: "Save Member" },
  // For cookbook.test.ts.
  cookA: { sub: "g-cook-a", email: "cook-a@example.com", verified: true, name: "Cook A" },
  cookB: { sub: "g-cook-b", email: "cook-b@example.com", verified: true, name: "Cook B" },
  cookRemoved: { sub: "g-cook-removed", email: "cook-removed@example.com", verified: true, name: "Cook Removed" },
  // For add.test.ts.
  adder: { sub: "g-adder", email: "adder@example.com", verified: true, name: "Adder" },
  // For account.test.ts.
  keeper: { sub: "g-keeper", email: "keeper@example.com", verified: true, name: "Keeper" },
  neighbour: { sub: "g-neighbour", email: "neighbour@example.com", verified: true, name: "Neighbour" },
  leaving: { sub: "g-leaving", email: "leaving@example.com", verified: true, name: "Leaving" },
  // For invites.test.ts.
  invitee: { sub: "g-invitee", email: "invitee@example.com", verified: true, name: "Invitee" },
  stays: { sub: "g-stays", email: "stays@example.com", verified: true, name: "Stays" },
  inviteMember: { sub: "g-invite-member", email: "invite-member@example.com", verified: true, name: "Invite Member" },
  // For contract.test.ts.
  contract: { sub: "g-contract", email: "contract@example.com", verified: true, name: "Contract Member" },
};

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export async function fakeGoogle(request: Request) {
  const url = new URL(request.url);
  if (`${request.method} ${url.origin}${url.pathname}` !== "POST https://oauth2.googleapis.com/token") {
    return new Response(`The fake Google doesn't know ${request.method} ${url.href}`, { status: 599 });
  }
  const form = new URLSearchParams(await request.text());
  const code = form.get("code") ?? "";
  // For limits.test.ts: a new member for each test, "limits1", "limits2", …
  const who = PEOPLE[code] ?? (/^limits\d+$/.test(code) ? { sub: `g-${code}`, email: `${code}@example.com`, verified: true, name: code } : undefined);
  if (!who) return Response.json({ error: "invalid_grant" }, { status: 400 });
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://accounts.google.com", aud: "test-google-client-id", azp: "test-google-client-id",
    sub: who.sub, email: who.email, email_verified: who.verified, name: who.name,
    picture: `https://pictures.example/${who.sub}`, iat: now, exp: now + 3600,
  };
  return Response.json({
    access_token: `ya29.${who.sub}`, expires_in: 3599, token_type: "Bearer", scope: "openid email profile",
    id_token: `${base64url({ alg: "RS256", kid: "fake", typ: "JWT" })}.${base64url(claims)}.not-signed`,
  });
}
