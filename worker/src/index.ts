// The Worker's code. Cloudflare serves the site's files directly; this only
// runs for /api/ (see wrangler.jsonc) and for addresses that aren't a file.
//
// /api/ (docs/specs/recipe-editor-plan.md, slice 5):
//   GET  /api/signin?return=<page>  sign in with GitHub (the owner), then back to that page
//   GET  /api/signin?provider=google&return=<page>
//                                   sign in with Google (invited members, docs/specs/multi-user-design.md)
//   GET  /api/auth/callback/github  where GitHub sends you back (Better Auth)
//   GET  /api/auth/callback/google  where Google sends you back (Better Auth)
//   GET  /api/me                    who's signed in, as owner or member, and whether the owner can edit
//   POST /api/signout               sign out
// A member's own, which answer the owner 404 (src/cookbook.ts):
//   GET  /api/cookbook              my cookbook: its recipes' index entries
//   GET  /api/cookbook/<slug>       one recipe in my cookbook, with its version
//   POST /api/cookbook/save         { slug, recipe, version }: save it to my cookbook (version: none for a new one)
//   POST /api/cookbook/delete       { slug, version }: take it out of my cookbook
//   POST /api/cookbook/add          { slug }: copy one of Jacob's public recipes, and those it links to, into my cookbook
//   GET  /api/account/download      Download my cookbook: every recipe of mine, slug to recipe, as one JSON file
//   POST /api/account/delete        { confirm: "delete my account" }: Delete my account, everything of mine, and sign out
// The owner's own, which answer a member 404: the invite list (src/invites.ts):
//   GET  /api/invites               who's invited, newest first, and whether each has signed in
//   POST /api/invites/add           { email }: invite an address (one already there stays as it was), answering { invited, invites }
//   POST /api/invites/remove        { email, confirm }: take it off, with everything of theirs (confirm: the address again)
// For the owner and members (a member's counted against their daily limit, src/limits.ts):
//   POST /api/fetch                 a recipe website's page, for the intake (slice 7, fetch-page.ts)
// The owner's own, which answer a member 404: saving (slice 6, src/recipes.ts):
//   GET  /api/recipe/<slug>         a recipe on main, with its file's version
//   POST /api/save                  { slug, recipe, baseSha }: commit it to main
//   POST /api/delete                { slug, baseSha }: take it off main
// (both refused unless PUBLISHING is "on": staging has "off", ADR 0006)
// Everything else under /api/ needs you to be signed in: 401 if you aren't.
import { type Auth, INVITE_ONLY, INVITE_ONLY_CODE, type Who, forgetAuth, getAuth, quickLook, removeUser, roleOf } from "./auth.ts";
import { fetchPage } from "./fetch-page.ts";
import { SECURITY_HEADERS } from "./headers.ts";
import { Refusal, SIGN_IN_AGAIN, github } from "./github.ts";
import { type CookbookAction, type EntryRow, type NameRow, addToCookbook, deleteFromCookbook, downloadCookbook, isCookbookAction, listCookbook, openRecipe, readEntries, readNames, saveToCookbook } from "./cookbook.ts";
import { addInvite, emailOf, listInvites, removeInvite } from "./invites.ts";
import { deleteRecipe, isSlug, loadRecipe, saveRecipe } from "./recipes.ts";
import { LIMITS, bodyUpTo, isDatabaseLimit, reached, today, use } from "./limits.ts";
// Before any request: work each fresh copy of the Worker would otherwise do on its first one.
import "./warm-up.ts";

// The readable cookie that tells the site's pages someone is signed in, so
// they can show "Sign out" without asking the server. Nothing secret: the real
// session is the HttpOnly cookie, checked by /api/me.
const HINT = "signed-in";
const hint = (maxAge: number) => `${HINT}=${maxAge ? 1 : ""}; Path=/; Max-Age=${maxAge}; Secure; SameSite=Lax`;
const SESSION_DAYS = 30; // as in auth.ts

export default {
  async fetch(request: Request, env: Env) {
    // A copy, since the assets' responses can't be changed.
    const answered = await answer(request, env);
    const res = new Response(answered.body, answered);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.headers.set(name, value);
    return res;
  },
  // The daily clean-up (wrangler.jsonc's "triggers"): days of use before
  // today, and sessions and sign-in checks that have run out.
  async scheduled(_controller: ScheduledController, env: Env) {
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(`delete from "usage" where "day" < ?`).bind(today()),
      env.DB.prepare(`delete from "session" where "expiresAt" < ?`).bind(now),
      env.DB.prepare(`delete from "verification" where "expiresAt" < ?`).bind(now),
    ]);
  },
};

async function answer(request: Request, env: Env) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    let res: Response;
    try {
      res = await api(request, env, url);
    } catch (error) {
      console.error(error);
      // D1's own daily limit, for the whole account until midnight UTC: a 429
      // like a member's own limits, and Better Auth is fine as it is.
      if (isDatabaseLimit(error)) res = refused(reached("database"));
      else {
        forgetAuth();
        res = Response.json({ error: "Sign-in isn't working right now. Try again in a minute." }, { status: 500 });
      }
    }
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
  // A folder ("/", "/style-guides/x/"): its index.html, as GitHub Pages did.
  if (url.pathname.endsWith("/")) {
    url.pathname += "index.html";
    return env.ASSETS.fetch(new Request(url, request));
  }
  return new Response("Not found", { status: 404 });
}

async function api(request: Request, env: Env, url: URL): Promise<Response> {
  const auth = getAuth(env);
  const route = `${request.method} ${url.pathname}`;

  if (url.pathname === "/api/signin") return route === "GET /api/signin" ? signIn(auth, request, env, url) : notAllowed("GET");
  if (url.pathname === "/api/signout") return route === "POST /api/signout" ? signOut(auth, request) : notAllowed("POST");
  // Better Auth's own pages that sign-in needs: GitHub's and Google's ways
  // back, and the page it shows when sign-in fails. Its other routes aren't
  // used, so they're closed.
  if (route === "GET /api/auth/callback/github") return withHint(await onlyListed(auth, env, await auth.handler(request)));
  if (route === "GET /api/auth/callback/google") return withHint(notLinked(await auth.handler(request)));
  if (route === "GET /api/auth/error") return auth.handler(request);

  // Who they are comes from the session alone. Most requests are answered by
  // the quick look; Better Auth decides whatever that doesn't say yes to.
  let who = await quickLook(env, request.headers);
  if (!who) {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return signedOut("Sign in first.");
    // A session from before its account was taken off a list ends here, with
    // everything of theirs.
    const { id, name } = session.user;
    const listed = await roleOf(env, id);
    if (!listed) {
      await removeUser(env, id);
      return signedOut(INVITE_ONLY);
    }
    who = { id, name, role: listed };
  }
  const { role } = who;

  if (route === "GET /api/me") return me(auth, request, env, who);

  // A member's cookbook. The owner has none (the public recipes are theirs),
  // so it answers them 404, as the owner's routes below answer a member.
  const mine = /^\/api\/cookbook(?:\/([^/]+))?$/.exec(url.pathname);
  if (mine) {
    if (role !== "member") return Response.json({ error: "Not found" }, { status: 404 });
    // POST names what to do (COOKBOOK_ACTIONS: save, delete, add); GET names
    // a recipe, so a recipe may even be called "save".
    const action = isCookbookAction(mine[1]) ? mine[1] : null;
    if (request.method === "POST" && action) return changeCookbook(request, env, url, who.id, action);
    if (request.method !== "GET") return notAllowed(action ? "GET, POST" : "GET");
    if (mine[1] === undefined) return Response.json(await listCookbook(env, who.id));
    // Someone else's recipe answers as one that isn't there (security rule 2).
    const slug = decoded(mine[1]);
    const found = isSlug(slug) ? await openRecipe(env, who.id, slug) : null;
    return found ? Response.json(found) : Response.json({ error: "There's no recipe with that name in your cookbook." }, { status: 404 });
  }

  // A member's Account page (docs/specs/multi-user-design.md, "Leaving").
  // The owner has no cookbook to download or account to delete here: 404.
  if (url.pathname.startsWith("/api/account/")) {
    if (role !== "member") return Response.json({ error: "Not found" }, { status: 404 });
    if (url.pathname === "/api/account/download") {
      if (request.method !== "GET") return notAllowed("GET");
      const res = Response.json(await downloadCookbook(env, who.id));
      res.headers.set("Content-Disposition", `attachment; filename="my-cookbook.json"`);
      return res;
    }
    if (url.pathname === "/api/account/delete") {
      if (request.method !== "POST") return notAllowed("POST");
      return deleteAccount(request, env, url, who.id);
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  // The invite list (src/invites.ts): the owner's alone, so a member gets 404.
  if (url.pathname === "/api/invites" || url.pathname.startsWith("/api/invites/")) {
    if (role !== "owner") return Response.json({ error: "Not found" }, { status: 404 });
    return invites(request, env, url);
  }

  // A recipe website's page, for the intake. A member's count towards their
  // daily limit; the owner has none.
  if (url.pathname === "/api/fetch") {
    if (route !== "POST /api/fetch") return notAllowed("POST");
    // Only from the site's own pages, as every POST: a member's counts towards their limit.
    if (request.headers.get("Origin") !== url.origin) return Response.json({ error: "Getting a page only works from this site." }, { status: 403 });
    const userId = who.id;
    try {
      return await fetchPage(request, env, role === "member" ? async () => void (await use(env, userId, "fetches")) : undefined);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return refused(error);
    }
  }

  // Everything below is the owner's. A member gets 404, as for a page that
  // isn't there, and not 401, which would sign them out of the site's pages.
  if (role !== "owner") return Response.json({ error: "Not found" }, { status: 404 });

  const recipe = /^\/api\/recipe\/([^/]+)$/.exec(url.pathname);
  const saving = url.pathname === "/api/save" || url.pathname === "/api/delete";
  if (!recipe && !saving) return Response.json({ error: "Not found" }, { status: 404 });
  if (recipe && request.method !== "GET") return notAllowed("GET");
  if (saving && request.method !== "POST") return notAllowed("POST");
  // Saving only takes requests from the site's own pages.
  const origin = request.headers.get("Origin");
  if (saving && origin !== url.origin) return Response.json({ error: "Saving only works from this site." }, { status: 403 });
  // Staging (ADR 0006) reads the public recipes but never changes them. Only
  // "on" publishes, so a Worker missing the setting doesn't.
  if (saving && env.PUBLISHING !== "on") return Response.json({ error: "Publishing is off on staging." }, { status: 403 });

  try {
    const change = saving ? readChange(url.pathname, await request.json().catch(() => null)) : null;
    if (change && "error" in change) return Response.json({ error: change.error }, { status: 400 });
    const token = await githubToken(auth, request);
    if (!token) return signedOut(SIGN_IN_AGAIN);
    const gh = github(token, env.GITHUB_REPO);
    if (!change) return Response.json(await loadRecipe(gh, decoded(recipe![1])));
    if ("save" in change) return Response.json(await saveRecipe(gh, change.save));
    return Response.json(await deleteRecipe(gh, change.delete));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return error.status === 401 ? signedOut(error.message) : Response.json(error.body, { status: error.status });
  }
}

// A name from the address, %-codes decoded; "" when they're broken (%E0), which
// is no recipe's name, so it gets loadRecipe's 404.
function decoded(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
}

// A save or delete's request, read and checked: what's wrong with it, or what
// saveRecipe or deleteRecipe needs.
type Change =
  | { error: string }
  | { save: Parameters<typeof saveRecipe>[1] }
  | { delete: Parameters<typeof deleteRecipe>[1] };

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function readChange(path: string, body: unknown): Change {
  if (!isObject(body)) return { error: "Send the recipe as JSON." };
  const { slug, baseSha, recipe } = body;
  if (!isSlug(slug)) return { error: "The recipe's file name must be lowercase letters, numbers and dashes." };
  if (baseSha !== undefined && (typeof baseSha !== "string" || !/^[0-9a-f]{40}$/.test(baseSha))) return { error: "That isn't a version of a recipe." };
  if (path === "/api/delete") return baseSha === undefined ? { error: "Say which version of the recipe to delete." } : { delete: { slug, baseSha } };
  if (!isObject(recipe)) return { error: "Send the recipe to save." };
  return { save: { slug, recipe, baseSha } };
}

// One of a member's cookbook actions (src/cookbook.ts): only from the site's
// own pages, for the signed-in member alone (the user id is the session's,
// never the request's).
async function changeCookbook(request: Request, env: Env, url: URL, userId: string, action: CookbookAction) {
  if (request.headers.get("Origin") !== url.origin) return Response.json({ error: `${ACTIONS[action].doing} only works from this site.` }, { status: 403 });
  // Its size is checked before it's read as JSON, so a huge body is never parsed.
  const text = await bodyUpTo(request, LIMITS.recipeBytes);
  if (text === null) {
    const most = Math.floor(LIMITS.recipeBytes / 1000);
    return Response.json({ error: `This recipe is too long to save: a recipe can be up to ${most} KB. Your changes are kept in this browser.`, limit: "recipeSize" }, { status: 413 });
  }
  const body = parseJSON(text);
  if (!isObject(body)) return Response.json({ error: "Send the recipe as JSON." }, { status: 400 });
  if (!isSlug(body.slug)) return Response.json({ error: "The recipe's name must be lowercase letters, numbers and dashes." }, { status: 400 });
  const change = ACTIONS[action].read({ ...body, slug: body.slug });
  if ("error" in change) return Response.json({ error: change.error }, { status: 400 });
  try {
    // Every well-formed one counts as a save, even one then refused (a
    // version out of date, the checker's problems): each one reads the
    // cookbook and runs the checker. The cookbook is read in the same trip.
    const rows = await use(env, userId, "saves", change.reads(env, userId));
    return Response.json(await change.run(env, userId, rows));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return refused(error);
  }
}

// Delete my account: only from the site's own pages, and only with the phrase
// typed (any capitals or spaces around it, as a phone's keyboard may add).
// Everything of theirs goes in one batch (removeUser), every device's session
// with it, and this browser's sign-in cookies are cleared.
const DELETE_PHRASE = "delete my account";
async function deleteAccount(request: Request, env: Env, url: URL, userId: string) {
  if (request.headers.get("Origin") !== url.origin) return Response.json({ error: "Deleting your account only works from this site." }, { status: 403 });
  const body = parseJSON((await bodyUpTo(request, 1000)) ?? "");
  const typed = isObject(body) && typeof body.confirm === "string" ? body.confirm.trim().toLowerCase() : null;
  if (typed !== DELETE_PHRASE) return Response.json({ error: `Type “${DELETE_PHRASE}” to delete your account.` }, { status: 400 });
  await removeUser(env, userId);
  const res = Response.json({ deleted: true });
  const sent = (request.headers.get("Cookie") ?? "").split(";").map((c) => c.split("=")[0].trim());
  clearAuthCookies(res.headers, sent);
  res.headers.append("Set-Cookie", hint(0));
  return res;
}

// The owner's invite list: list it, invite an address, or take one off, which
// deletes everything of the member who signed in with it (removeInvite). Changes
// only from the site's own pages; taking someone off only with their address
// typed again to confirm (any capitals or spaces around it).
async function invites(request: Request, env: Env, url: URL) {
  if (url.pathname === "/api/invites") return request.method === "GET" ? Response.json(await listInvites(env)) : notAllowed("GET");
  const adding = url.pathname === "/api/invites/add";
  if (!adding && url.pathname !== "/api/invites/remove") return Response.json({ error: "Not found" }, { status: 404 });
  if (request.method !== "POST") return notAllowed("POST");
  if (request.headers.get("Origin") !== url.origin) return Response.json({ error: "Changing the invite list only works from this site." }, { status: 403 });
  const body = parseJSON((await bodyUpTo(request, 1000)) ?? "");
  const email = isObject(body) ? emailOf(body.email) : null;
  if (!email) return Response.json({ error: "That isn't an email address." }, { status: 400 });
  if (adding) return Response.json(await addInvite(env, email));
  if (!isObject(body) || emailOf(body.confirm) !== email) return Response.json({ error: "Type their email address to take them off the list." }, { status: 400 });
  try {
    return Response.json(await removeInvite(env, email));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return refused(error);
  }
}

// Clears Better Auth's cookies among `names` (its session and what it keeps
// with it), and nothing else: a name that isn't one of its is never echoed back.
function clearAuthCookies(headers: Headers, names: string[]) {
  for (const name of new Set(names.filter((n) => /^(__Secure-)?better-auth\.[\w.]+$/.test(n)))) {
    headers.append("Set-Cookie", `${name}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
  }
}

// A refusal as the browser's answer. A limit reached (429) says when to try
// again, as the body's resetsAt does.
function refused(error: Refusal) {
  const res = Response.json(error.body, { status: error.status });
  const at = error.status === 429 && typeof error.body.resetsAt === "string" ? Date.parse(error.body.resetsAt) : NaN;
  if (at) res.headers.set("Retry-After", String(Math.max(0, Math.ceil((at - Date.now()) / 1000))));
  return res;
}

const parseJSON = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const isVersion = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const NOT_A_VERSION = { error: "That isn't a version of a recipe." };

// Each cookbook action: what it's called in a refusal, and its request read
// and checked (its slug already is), giving what's wrong with it, or what it
// reads of the cookbook first and how to run it with those rows. One entry for
// every action in COOKBOOK_ACTIONS: the type check fails without it.
type Read = { error: string } | { reads(env: Env, userId: string): D1PreparedStatement; run(env: Env, userId: string, rows: unknown[]): Promise<unknown> };
const ACTIONS: { [A in CookbookAction]: { doing: string; read(body: Record<string, unknown> & { slug: string }): Read } } = {
  save: {
    doing: "Saving",
    read: ({ slug, version, recipe }) => {
      if (version !== undefined && !isVersion(version)) return NOT_A_VERSION;
      if (!isObject(recipe)) return { error: "Send the recipe to save." };
      return { reads: readEntries, run: (env, userId, rows) => saveToCookbook(env, userId, { slug, recipe, version }, rows as EntryRow[]) };
    },
  },
  delete: {
    doing: "Saving",
    read: ({ slug, version }) => {
      if (version === undefined) return { error: "Say which version of the recipe to delete." };
      if (!isVersion(version)) return NOT_A_VERSION;
      return { reads: readEntries, run: (env, userId, rows) => deleteFromCookbook(env, userId, { slug, version }, rows as EntryRow[]) };
    },
  },
  add: {
    doing: "Adding to your cookbook",
    // Only the public recipe's name: what it holds is read from the site's
    // own files, never taken from the request.
    read: ({ slug }) => ({ reads: readNames, run: (env, userId, rows) => addToCookbook(env, userId, slug, rows as NameRow[]) }),
  },
};

// The signed-in person's GitHub token. Better Auth renews GitHub's 8-hour
// token itself when it has run out; null when it can't (sign in again).
async function githubToken(auth: Auth, request: Request) {
  try {
    const accounts = await auth.api.listUserAccounts({ headers: request.headers });
    const account = accounts.find((a) => a.providerId === "github");
    if (!account) return null;
    const { accessToken } = await auth.api.getAccessToken({ body: { accountId: account.id }, headers: request.headers });
    return accessToken || null;
  } catch {
    // A refresh GitHub refused, or no GitHub account.
    return null;
  }
}

// The ways to sign in: GitHub (the default, for the owner) and Google (for
// members). Anything else in ?provider= is refused, not passed to Better Auth.
const PROVIDERS = ["github", "google"] as const;
const isProvider = (value: string): value is (typeof PROVIDERS)[number] => (PROVIDERS as readonly string[]).includes(value);

// Starts signing in. Better Auth sets a short-lived cookie that ties the
// provider's answer to this browser, so this must be a visit to the page, not a fetch.
async function signIn(auth: Auth, request: Request, env: Env, url: URL) {
  const provider = url.searchParams.get("provider") ?? "github";
  if (!isProvider(provider)) return new Response("That isn't a way to sign in here.", { status: 400 });
  const back = sitePage(url.searchParams.get("return") ?? "/", env.SITE_URL);
  if (!back) return new Response("That isn't a page on this site.", { status: 400 });
  const res = await auth.api.signInSocial({
    body: { provider, callbackURL: back },
    headers: request.headers,
    asResponse: true,
  });
  const { url: toProvider } = await res.json<{ url: string }>();
  const headers = new Headers({ Location: toProvider });
  for (const c of res.headers.getSetCookie()) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

// A page on the site to come back to after signing in: a path from the site's
// root to an .html page or a folder, with its query. Anything else is refused,
// so the sign-in link can't be used to send people to another site.
function sitePage(path: string, site: string) {
  if (!/^\/(?![/\\])/.test(path)) return null;
  const url = new URL(path, site);
  if (url.origin !== new URL(site).origin) return null;
  if (!/^\/([\w-]+\/)*([\w-]+\.html)?$/.test(url.pathname)) return null;
  return url.pathname + url.search;
}

// The sign-in error page, with the one message every refused sign-in gets.
const INVITE_ONLY_PAGE = `/api/auth/error?${new URLSearchParams({ error: INVITE_ONLY_CODE, error_description: INVITE_ONLY })}`;

// Google's way back, for a Google account with the email of a user who signed
// in another way (the owner): Better Auth refuses to join them (linking is
// off) with its own "account not linked" error, which becomes the same message
// as every other refused sign-in. Nothing was made.
function notLinked(res: Response) {
  const to = res.headers.get("Location");
  // Any base will do: it only lets a relative Location be read.
  if (!to || new URL(to, "https://x.test").searchParams.get("error") !== "account_not_linked") return res;
  return new Response(null, { status: 302, headers: { Location: INVITE_ONLY_PAGE } });
}
// GitHub's way back, for an account that isn't on the list: Better Auth has
// already made its user, account and session (D1 can't undo them as one), so
// they're deleted, its cookies cleared, and it's sent to the sign-in error page.
async function onlyListed(auth: Auth, env: Env, res: Response) {
  const set = res.headers.getSetCookie().map((c) => /^([^=;]+)=([^;]*)/.exec(c)).filter((m) => m !== null);
  const token = set.find(([, name, value]) => /^(__Secure-)?better-auth\.session_token$/.test(name) && value);
  if (!token) return res;
  const session = await auth.api.getSession({ headers: new Headers({ Cookie: `${token[1]}=${token[2]}` }) });
  if (!session || (await roleOf(env, session.user.id))) return res;
  await removeUser(env, session.user.id);
  const headers = new Headers({ Location: INVITE_ONLY_PAGE });
  clearAuthCookies(headers, set.map(([, name]) => name));
  return new Response(null, { status: 302, headers });
}

// Adds the hint cookie when Better Auth's response signs someone in.
function withHint(res: Response) {
  res = new Response(res.body, res);
  const session = res.headers.getSetCookie().find((c) => /^(__Secure-)?better-auth\.session_token=[^;]/.test(c));
  if (session) res.headers.append("Set-Cookie", hint(SESSION_DAYS * 24 * 60 * 60));
  return res;
}

// Who's signed in: { name, role }. Only the owner's answer asks GitHub, and
// adds whether they can edit (push access to the repo); a member has no
// GitHub token and never reaches GitHub.
async function me(auth: Auth, request: Request, env: Env, { name, role }: Who) {
  if (role === "member") return keepHint(Response.json({ name, role }));
  const token = await githubToken(auth, request);
  const repo = token && await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "shaken-stirred-sauteed",
    },
  });
  if (!repo || repo.status === 401) return signedOut(SIGN_IN_AGAIN);
  if (!repo.ok && repo.status !== 404 && repo.status !== 403) {
    return Response.json({ error: "Couldn't reach GitHub. Try again in a minute." }, { status: 502 });
  }
  const canEdit = repo.ok && (await repo.json<{ permissions?: { push?: boolean } }>()).permissions?.push === true;
  return keepHint(Response.json({ name, role, canEdit }));
}

// Keeps the hint for as long as the session lasts.
function keepHint(res: Response) {
  res.headers.append("Set-Cookie", hint(SESSION_DAYS * 24 * 60 * 60));
  return res;
}

// Ends the session (if there is one) and clears both cookies.
async function signOut(auth: Auth, request: Request) {
  let res: Response | null;
  try {
    res = await auth.api.signOut({ headers: request.headers, asResponse: true });
  } catch {
    res = null;
  }
  const out = Response.json({ signedOut: true });
  for (const c of res?.headers.getSetCookie() ?? []) out.headers.append("Set-Cookie", c);
  out.headers.append("Set-Cookie", hint(0));
  return out;
}

// 401, and clears a hint cookie that no longer matches a session.
function signedOut(error: string) {
  const res = Response.json({ error }, { status: 401 });
  res.headers.append("Set-Cookie", hint(0));
  return res;
}

const notAllowed = (allow: string) => new Response("Method not allowed", { status: 405, headers: { Allow: allow } });
