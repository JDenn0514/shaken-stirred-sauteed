// Where the editor's recipes come from and are saved to: the editor's saving
// part, swapped for who's signed in (docs/specs/recipe-editor-design.md,
// "Built so the multi-user version can reuse it"; multi-user-design.md, "The
// pages").
//
// - The owner edits Jacob's public recipes: opened from main through the
//   Worker (GET /api/recipe/<slug>, with the file's version, git's blob SHA),
//   saved by committing to main (POST /api/save, /api/delete), at
//   edit.html?r=<slug>. The site shows the change a minute or two later.
// - A member edits their own cookbook: opened from it (GET /api/cookbook/<slug>,
//   with its version, a number), saved to it at once (POST /api/cookbook/save,
//   /api/cookbook/delete), at edit.html?mine=<slug>. Their linked-recipe
//   picker, and the checks for links and taken names, use their cookbook
//   (GET /api/cookbook), never Jacob's recipes.
//
// The editor draws and checks the recipe the same way for both.

const { esc, getJSON, sessionEnded } = window.SSS;

const KEPT = "Your changes are kept in this browser.";

// Sends a save or delete to the Worker. The answer's JSON, or { error, problems, signIn }.
async function send(path, body) {
  let res;
  try {
    res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) });
  } catch {
    return { error: `Couldn't reach the site. Check your connection and try again. ${KEPT}` };
  }
  const answer = await res.json().catch(() => ({}));
  if (res.ok) return answer;
  if (res.status === 401) {
    sessionEnded(answer.error);
    return { error: `Your sign-in has run out. ${KEPT}`, signIn: true };
  }
  return { error: answer.error || `Something went wrong (${res.status}). ${KEPT}`, problems: answer.problems };
}

// Opens a recipe: { recipe, version }, or { status } when the Worker said no
// (401 signed out, 404 not there). Throws when it can't be reached.
async function open(path, versionOf) {
  const res = await fetch(path, { cache: "no-store", credentials: "same-origin" });
  if (res.status === 401) sessionEnded((await res.json().catch(() => null))?.error);
  if (res.status === 401 || res.status === 404) return { status: res.status };
  if (!res.ok) throw new Error(res.status);
  const body = await res.json();
  return { recipe: body.recipe, version: versionOf(body) };
}

const enc = encodeURIComponent;

const SITE = {
  member: false,
  param: "r",
  open: (slug) => open(`/api/recipe/${slug}`, (b) => b.sha),
  // The site's other recipes, for links and names already taken.
  index: () => getJSON("recipes/index.json").catch(() => []),
  save: async (slug, recipe, version) => {
    const done = await send("/api/save", { slug, recipe, baseSha: version ?? undefined });
    return done.error ? done : { version: done.sha };
  },
  remove: (slug, version) => send("/api/delete", { slug, baseSha: version }),
  editHref: (slug) => `edit.html?r=${enc(slug)}`,
  draftKey: (slug) => `sss:draft:${slug}`,
  unreachable: "The site couldn't reach GitHub. Check your connection, then reload to try again.",
  // Words for what's different about where it's saved (HTML where it says so).
  savedAs: (name) => `will be saved as <code>recipes/${esc(name)}.json</code>`,
  unnamed: "give it a title, and its file name is made from it",
  taken: (name) => `There's already a recipe called recipes/${name}.json: give this one another "title", or open that one in the editor to change it.`,
  where: "on the site",
  saveTo: "save it to the site",
  missingLink: "not on the site",
  checkBefore: "this goes on the site",
  saved: (slug, title) => `Published. The site updates in a minute or two. <a href="recipe.html?r=${enc(slug)}">See ${esc(title)} on the site</a>`,
  deleteSays: "This takes it off the site for good.",
  deleted: { text: "The site updates in a minute or two.", link: ["recipes.html", "All recipes"] },
};

const COOKBOOK = {
  member: true,
  param: "mine",
  open: (slug) => open(`/api/cookbook/${enc(slug)}`, (b) => b.version),
  // A member's cookbook is kept in memory only, like the pages' (recipe-source.mjs).
  index: async () => {
    const res = await fetch("/api/cookbook", { cache: "no-store", credentials: "same-origin" });
    if (res.status === 401) sessionEnded();
    if (!res.ok) throw new Error(res.status, { cause: res.status });
    return res.json();
  },
  save: async (slug, recipe, version) => {
    const done = await send("/api/cookbook/save", { slug, recipe, version: version ?? undefined });
    return done.error ? done : { version: done.version };
  },
  remove: (slug, version) => send("/api/cookbook/delete", { slug, version }),
  editHref: (slug) => `edit.html?mine=${enc(slug)}`,
  // Under its own prefix, so it's never taken for a draft of Jacob's recipe
  // with the same name; Sign out forgets it with the others (assets/common.js).
  draftKey: (slug) => `sss:draft:mine:${slug}`,
  unreachable: "Couldn't reach your cookbook. Check your connection, then reload to try again.",
  savedAs: () => "will be saved to your cookbook",
  unnamed: "give it a title",
  taken: (name) => `There's already a recipe called “${name}” in your cookbook: give this one another "title", or open that one in the editor to change it.`,
  where: "in your cookbook",
  saveTo: "save it to your cookbook",
  missingLink: "not in your cookbook",
  checkBefore: "saving",
  saved: (slug, title) => `Saved to your cookbook. <a href="recipe.html?mine=${enc(slug)}">See ${esc(title)} in your cookbook</a>`,
  deleteSays: "This takes it out of your cookbook for good.",
  deleted: { text: "It's gone from your cookbook.", link: ["recipes.html", "My cookbook"] },
};

// The store for who's signed in: "member" or the owner.
export const storeFor = (role) => (role === "member" ? COOKBOOK : SITE);
