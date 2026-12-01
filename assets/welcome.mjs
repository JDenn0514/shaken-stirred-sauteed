// Welcome page: fills in the recipe counts on the section doors and the
// "Browse all" button, and the count on the link to your menu. The links and
// search work without it. A signed-in member sees their cookbook's counts,
// with a switch to Jacob's recipes (assets/recipe-source.mjs), and an empty
// cookbook says what to do first.
import { emptyCookbookHTML, loadRecipes, noteHTML, switchHTML } from "./recipe-source.mjs";

// "Your menu · 2 →" once something's on it.
const menuLink = document.getElementById("menu-link");
if (menuLink && window.SSSMenu && window.SSSMenu.count()) menuLink.textContent = window.SSSMenu.linkText("Your menu");

const whose = document.getElementById("whose");
const empty = document.getElementById("empty");
const doors = [...document.querySelectorAll(".doors a, a.browse-all")].map((a) => [a, a.getAttribute("href")]);
let loads = 0;

// Loaded again after Sign out, which takes a cookbook's counts off the page;
// an answer that a newer load has replaced (a cookbook arriving after Sign
// out) is dropped.
function load() {
  const n = ++loads;
  const asked = new URLSearchParams(location.search).get("book") === "jacob" ? "jacob" : "mine";
  loadRecipes(asked).then(({ member, book, recipes, note }) => {
    if (n !== loads) return;
    whose.innerHTML = (member ? switchHTML(book, "index.html") : "") + noteHTML(note);
    whose.hidden = !whose.innerHTML;
    // The doors, Browse all and the search go to the same recipes.
    const jacobs = member && book === "jacob";
    for (const [a, href] of doors) {
      const url = new URL(href, location.href);
      a.setAttribute("href", jacobs ? `recipes.html?${new URLSearchParams([["book", "jacob"], ...url.searchParams])}` : href);
    }
    const form = document.querySelector(".hero-search");
    form.querySelector('input[name="book"]')?.remove();
    if (jacobs) form.prepend(Object.assign(document.createElement("input"), { type: "hidden", name: "book", value: "jacob" }));
    empty.hidden = !(member && book === "mine" && !recipes.length);
    empty.innerHTML = empty.hidden ? "" : emptyCookbookHTML("index.html");

    const count = { all: recipes.length };
    for (const r of recipes) count[r.category] = (count[r.category] || 0) + 1;
    for (const el of document.querySelectorAll("[data-count]")) {
      const c = count[el.dataset.count] || 0;
      el.textContent = el.dataset.count === "all" ? `all ${c}` : `${c} recipe${c === 1 ? "" : "s"}`;
    }
  }).catch(() => {});
}
load();
window.SSS.onCookbookGone(load);
