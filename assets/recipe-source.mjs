// Where the welcome and recipes pages get their list of recipes
// (docs/specs/multi-user-design.md, "The pages"): Jacob's public recipes
// (recipes/index.json) for a visitor, the owner, or a member browsing Jacob's;
// a signed-in member's own cookbook (GET /api/cookbook, worker/src/cookbook.ts)
// otherwise. The pages draw what comes back and don't care where it came from.
//
// A cookbook is kept in memory only, for as long as the page is open: never
// in localStorage, sessionStorage or the service worker's cache (sw.js leaves
// /api/ alone), so nothing of a member's is left on a shared phone after
// Sign out, and the pages load their list again when someone signs out
// (window.SSS.onSignOut), which takes it off the screen. Anything a later
// step keeps on the device goes under a key Sign out forgets (editingKeys in
// assets/common.js).

const { esc, getJSON } = window.SSS;
// Read when asked, not once: Sign out clears it while the page is open.
const signedIn = () => /(?:^|;\s*)signed-in=1(?:;|$)/.test(document.cookie);

const UNREACHABLE = "Couldn't reach your cookbook, so these are Jacob's recipes. Check your connection and reload.";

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
