// Where the pages get their recipes (docs/specs/multi-user-design.md, "The
// pages"): the welcome and recipes pages' list is Jacob's public recipes
// (recipes/index.json) for a visitor, the owner, or a member browsing Jacob's,
// and a signed-in member's own cookbook (GET /api/cookbook, worker/src/cookbook.ts)
// otherwise; the recipe page opens one of a member's recipes
// (GET /api/cookbook/<slug>) at its own address, recipe.html?mine=<slug>. The
// pages draw what comes back and don't care where it came from.
//
// A cookbook is kept in memory only, for as long as the page is open: never
// in localStorage, sessionStorage or the service worker's cache (sw.js leaves
// /api/ and ?mine= pages alone), so nothing of a member's is left on a shared
// phone after Sign out, and the pages load their list again when someone signs
// out (window.SSS.onSignOut), which takes it off the screen. What's kept on the
// device about a member's recipe (its progress, timers and the menu's answers)
// goes under its id, "mine:<slug>", which Sign out forgets and no public
// recipe's slug can be (cookbookId and forgetCookbook in assets/common.js).

const { esc, getJSON } = window.SSS;
// Read when asked, not once: Sign out clears it while the page is open.
const signedIn = () => /(?:^|;\s*)signed-in=1(?:;|$)/.test(document.cookie);

const UNREACHABLE = "Couldn't reach your cookbook, so these are Jacob's recipes. Check your connection and reload.";
export const SIGN_IN = "Sign in to open the recipes in your cookbook.";

// The Worker answered 401: the session has ended (run out, or taken off the
// invite list), and it has cleared the hint cookie. That's a sign-out too, so
// what's kept about the cookbook's recipes is forgotten, and the footer offers
// the ways back in.
const ended = () => window.SSS.sessionEnded();

// The recipes to list, for `book` ("mine" or "jacob", from the page's URL):
// { member, book, recipes, note }. `member` is whether a member is signed in,
// which is when the page shows the switch between their cookbook and Jacob's;
// `book` is whose recipes these are, which is always Jacob's for anyone else.
// `note`, when there is one, says why these aren't the cookbook asked for.
//
// When the cookbook can't be reached, the page can't tell a member from the
// owner, so both get Jacob's recipes (which the service worker keeps for
// offline use) with the note: the owner's recipes are Jacob's anyway.
export async function loadRecipes(book) {
  const jacobs = async (member, note = "") => ({ member, book: "jacob", recipes: await getJSON("recipes/index.json"), note });
  if (!signedIn()) return jacobs(false);
  let res;
  try {
    res = await fetch("/api/cookbook", { cache: "no-store" });
  } catch {
    return jacobs(false, book === "jacob" ? "" : UNREACHABLE);
  }
  // 404: the owner, who has no cookbook. 401: signed out after all (the
  // Worker has cleared the hint cookie with its answer).
  if (res.status === 401) ended();
  if (res.status === 404 || res.status === 401) return jacobs(false);
  if (!res.ok) return jacobs(false, book === "jacob" ? "" : UNREACHABLE);
  const cookbook = await res.json();
  return book === "jacob" ? jacobs(true) : { member: true, book: "mine", recipes: cookbook, note: "" };
}

// The switch between a member's cookbook and Jacob's recipes, for `page`
// ("recipes.html" or "index.html"): two links, the current one marked.
export function switchHTML(book, page) {
  const link = (to, label) => `<a href="${esc(to === "jacob" ? `${page}?book=jacob` : page)}"${to === book ? ` aria-current="page"` : ""}>${esc(label)}</a>`;
  return `<nav class="whose" aria-label="Whose recipes">${link("mine", "My cookbook")}${link("jacob", "Jacob's recipes")}</nav>`;
}

// Why the list isn't the cookbook asked for (from loadRecipes' `note`).
export const noteHTML = (note) => (note ? `<p class="whose-note" role="status">${esc(note)}</p>` : "");

// What an empty cookbook says to do first: add a recipe, or browse Jacob's
// (on `page`, the page it's shown on).
export const emptyCookbookHTML = (page) => `<span class="big">🧑‍🍳</span>Your cookbook is empty.
  <a href="intake.html">Add a recipe</a> or <a href="${esc(page)}?book=jacob">Browse Jacob's recipes</a>`;

// One of a signed-in member's recipes: { recipe } or, when it can't be
// opened, { error } saying why. Kept in memory by the page that opened it, so
// cook mode carries on if the connection drops afterwards.
export async function openRecipe(slug) {
  if (!signedIn()) return { error: SIGN_IN };
  let res;
  try {
    res = await fetch(`/api/cookbook/${encodeURIComponent(slug)}`, { cache: "no-store" });
  } catch {
    return { error: "Couldn't reach your cookbook. Check your connection and reload." };
  }
  // 401: signed out after all (the Worker has cleared the hint cookie). 404:
  // not in their cookbook, or the owner, who has none.
  if (res.status === 401) {
    ended();
    return { error: SIGN_IN };
  }
  if (res.status === 404) return { error: "Recipe not found." };
  const recipe = res.ok ? await res.json().then((body) => body.recipe, () => null) : null;
  return recipe ? { recipe } : { error: "Couldn't open your recipe. Try again in a minute." };
}

// The signed-in member's cookbook (its recipes' index entries, a copy's with
// the public recipe it came from), for Add to my cookbook on Jacob's recipe
// page (copyOf in assets/recipe-list.mjs finds a copy in it). null for anyone
// else, who has no cookbook (a visitor, the owner), and when it can't be
// reached, so nothing is offered.
export async function myCookbook() {
  if (!signedIn()) return null;
  let res;
  try {
    res = await fetch("/api/cookbook", { cache: "no-store" });
  } catch {
    return null;
  }
  if (res.status === 401) ended();
  // 404: the owner, who has no cookbook.
  if (!res.ok) return null;
  const list = await res.json().catch(() => null);
  return Array.isArray(list) ? list : null;
}

// Copies Jacob's recipe `slug`, and those it links to, into the member's
// cookbook. Only its name is sent: the Worker reads the recipe from the site's
// own files. { copy, added } (added false when it was already there), or
// { error } saying why not.
export async function addToCookbook(slug) {
  let res;
  try {
    res = await fetch("/api/cookbook/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug }) });
  } catch {
    return { error: "Couldn't reach your cookbook. Check your connection and try again." };
  }
  if (res.status === 401) {
    ended();
    return { error: "Sign in to add recipes to your cookbook." };
  }
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.slug === "string") return { copy: body.slug, added: body.added !== false };
  return { error: typeof body?.error === "string" ? body.error : "Couldn't add this recipe. Try again in a minute." };
}

// ===== The lineup =====
// The menu page plans from a signed-in member's cookbook, and from Jacob's
// recipes for anyone else (a visitor, the owner, or a member whose cookbook
// can't be reached). The lineup ("sss:lineup", assets/menu-store.js) keeps a
// recipe by its id: a member's as "mine:<slug>" (SSS.cookbookId), Jacob's by
// its slug, so a copy and Jacob's recipe of the same name are never mixed up,
// and what's kept about a member's dishes is what Sign out forgets.
const { cookbookId, isCookbookId } = window.SSS;
const MINE = cookbookId("");

// A link (an ingredient's, or an index entry's) from one of a member's
// recipes, with its recipe given as an id.
const linkAsId = (l) => (typeof l?.recipe === "string" ? { ...l, recipe: cookbookId(l.recipe) } : l);
const entryAsId = (e) => ({ ...e, slug: cookbookId(e.slug), links: (e.links || []).map(linkAsId) });

// Every recipe the lineup may hold, as index entries whose `slug` is the
// recipe's id, for naming and opening what's on it: a member's cookbook and
// Jacob's recipes (one of his can go on their menu from his recipe page).
// `cookbook` is the cookbook's entries as GET /api/cookbook gives them, or
// null for anyone else.
export const lineupKnown = (cookbook, jacobs) => [...(cookbook || []).map(entryAsId), ...jacobs];

// The recipes the menu page's search picks from (`pick`), and every recipe
// the lineup may hold (`known`, from lineupKnown), as index entries by id,
// with loadRecipes' `note` (why these aren't the member's cookbook).
export async function lineupIndex() {
  const { book, recipes, note } = await loadRecipes("mine");
  if (book !== "mine") return { pick: recipes, known: recipes, note };
  const pick = recipes.map(entryAsId);
  return { pick, known: lineupKnown(recipes, await getJSON("recipes/index.json").catch(() => [])), note };
}

// The recipe with this id, or null when it can't be opened. A member's
// recipe links to others in their cookbook by slug, so its links are given as
// ids too: a nested recipe is their own, never Jacob's of the same name.
export async function lineupRecipe(id) {
  if (!isCookbookId(id)) return getJSON(`recipes/${id}.json`).catch(() => null);
  const { recipe } = await openRecipe(id.slice(MINE.length));
  if (!recipe || !Array.isArray(recipe.ingredients)) return recipe || null;
  return { ...recipe, ingredients: recipe.ingredients.map((e) => (e && Array.isArray(e.items) ? { ...e, items: e.items.map(linkAsId) } : linkAsId(e))) };
}
