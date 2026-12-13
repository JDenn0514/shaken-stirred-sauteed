// Shared setup for every browser test:
// - the page only ever talks to the local test server; requests anywhere else are blocked
// - the site loads a small, fixed set of test recipes instead of the real ones, so tests
//   don't break when recipes are added. The index is built by the real build script.
// - /api/ (the Worker: sign-in and saving) is faked: signed out, unless a test
//   answers it with its own page.route (see tests/e2e/sign-in.spec.mjs), or
//   signs in with signIn() (the owner) or signInAsMember() (a member) below
// - the page makes no sound
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";
import { buildIndex, recipe } from "../helpers/build-index.mjs";

const RECIPES = {
  "thai-basil-chicken": recipe({
    title: "Thai Basil Chicken", added: "2026-01-03", time: { total: 25 },
    ingredients: ["1 lb chicken thighs", "1 cup Thai basil"],
    tags: { cuisine: ["thai"], course: ["full-meal"], ingredients: ["chicken"] },
  }),
  "chicken-tinga": recipe({
    title: "Chicken Tinga", added: "2026-01-10", time: { total: 45 },
    ingredients: ["2 lb chicken breast", "2 chipotles in adobo"],
    tags: { cuisine: ["mexican"], course: ["protein"], ingredients: ["chicken", "chile"] },
  }),
  // The fullest recipe: grouped lists, object-style entries, notes and a source.
  "pork-carnitas": recipe({
    title: "Pork Carnitas", added: "2026-02-01", time: { prep: 20, cook: 160 },
    description: "Slow-braised, then crisped.", yield: "Serves 6",
    beforeYouStart: ["Take the pork out of the fridge an hour ahead."],
    ingredients: [
      { grams: 1400, qty: "3 lb", item: "Pork shoulder", note: "in 2-inch chunks" },
      { group: "For the braise", items: ["1 orange", { qty: "2 tsp", item: "Kosher salt" }] },
    ],
    steps: [
      "Season the pork.",
      { do: "Braise until tender.", wait: "2 1/2 hours", cue: "Falls apart with a fork" },
      { group: "To finish", items: ["Shred the pork.", "Crisp it in a hot pan."] },
    ],
    notes: ["Freezes well."],
    source: { name: "Grandma", url: "https://example.com/carnitas" },
    tags: { cuisine: ["mexican"], course: ["protein"], ingredients: ["pork"] },
  }),
  "salsa-verde": recipe({
    title: "Salsa Verde", kind: "component", time: undefined,
    ingredients: ["1 lb tomatillos", "1 bunch cilantro"],
    tags: { cuisine: ["mexican"], course: ["sauce"], ingredients: ["fresh-herbs"] },
  }),
  // The cook-mode recipe: grouped steps that say which ingredients they use, a
  // name used twice ("Sugar"), one ingredient split across two steps, and waits.
  "lemon-bars": recipe({
    title: "Lemon Bars", category: "baking", added: "2026-03-01", time: { total: 90 },
    beforeYouStart: ["Heat the oven to 350°F."],
    ingredients: [
      { group: "Crust", items: [
        { grams: 125, qty: "1 cup", item: "Flour" },
        { grams: 50, qty: "1/4 cup", item: "Sugar" },
        { grams: 115, qty: "8 tbsp", item: "Butter", note: "melted" },
      ] },
      { group: "Filling", items: [
        { grams: 200, qty: "1 cup", item: "Sugar" },
        { qty: "3 large", item: "Eggs" },
        { qty: "1/2 cup", item: "Lemon juice", note: "from 4 lemons" },
        "Powdered sugar, for dusting",
      ] },
    ],
    steps: [
      { group: "Crust", items: [
        { do: "Mix the flour, sugar and butter, and press into the pan.", uses: ["Flour", { group: "Crust", item: "Sugar" }, "Butter"] },
        { do: "Bake the crust.", wait: "15 to 18 min", cue: "Pale gold at the edges" },
      ] },
      { group: "Filling", items: [
        { do: "Whisk the sugar, eggs and half the lemon juice.", uses: [{ group: "Filling", item: "Sugar" }, "Eggs", { item: "Lemon juice", amount: "1/4 cup" }] },
        { do: "Whisk in the rest of the lemon juice.", uses: [{ item: "Lemon juice", amount: "the rest" }] },
        { do: "Pour over the crust and bake.", wait: "About 20 min", cue: "Set, with only a slight wobble" },
        { do: "Chill, then dust with powdered sugar.", wait: "At least 2 hr in the fridge", uses: ["Powdered sugar, for dusting"] },
      ] },
    ],
    notes: ["Keeps for 3 days in the fridge."],
    tags: { type: ["cookies-bars"], ingredients: ["lemon"] },
  }),
  daiquiri: recipe({
    title: "Daiquiri", category: "cocktails", added: "2025-12-01", time: { total: 5 }, standardDrinks: 1.5, glass: "Coupe",
    ingredients: ["2 oz white rum", "1 oz lime juice"],
    tags: { spirit: ["rum"], ingredients: ["lime"] },
  }),
};

const built = buildIndex(RECIPES);
if (!built.ok) throw new Error(`Test recipes don't pass the recipe checker:\n${built.output}`);
export const INDEX = built.index;

// Recipe files the page can open but that aren't in the index. This one would
// fail the recipe checker; it stands in for a bad file that slipped past it.
export const PAGE_ONLY = {
  "sneaky-recipe": {
    title: `Sneaky <img src="x" class="injected">`,
    category: "cooking",
    description: `<b class="injected">bold</b>`,
    ingredients: [`<script class="injected">1</script> flour`],
    steps: [{ do: `<i class="injected">Stir</i>`, cue: `<u class="injected">done</u>` }],
    notes: [`<a class="injected" href="https://example.com">link</a>`],
    source: { name: "Bad link", url: "javascript:alert(1)" },
  },
};
// Every way the real recipes write a wait, one per step, for cook mode's timers.
// Each step's text is the timer its wait should get ("none" for no timer).
const WAITS = ["15 to 18 min", "About 20 min", "~90 min", "1 1/2 to 2 1/2 hr", "4 hr, ideally overnight",
  "30 min ice bath, then about 1 hr fridge", "10 min or more", "2 1/2 hours", "1 hr 15 min", "45 sec", "Until it sets"];
const TIMERS = ["15 min", "20 min", "1 hr 30 min", "1 hr 30 min", "4 hr", "30 min", "10 min", "2 hr 30 min", "1 hr 15 min", "45 sec", "none"];
PAGE_ONLY["every-wait"] = recipe({
  title: "Every Wait",
  steps: WAITS.map((wait, n) => ({ do: TIMERS[n], wait })),
});
// Recipes for menus (the lineup), with planning data. They're page-only so
// adding them changes no counts; tests put them on the menu through
// localStorage (see `onMenu` below).
Object.assign(PAGE_ONLY, {
  // A hot main in the oven, with a nested recipe (herb butter) and a gather item.
  "roast-chicken": recipe({
    title: "Roast Chicken", description: "Crisp skin, juicy inside.", serve: "hot", sits: "10 min",
    beforeYouStart: ["Have a meat thermometer ready."],
    ingredients: [
      { qty: "1", item: "Chicken", note: "about 1.5 kg" },
      { qty: "2 tbsp", item: "Herb butter", recipe: "herb-butter" },
    ],
    steps: [
      { do: "Rub the herb butter under the skin.", prep: true, hands: "5 min", uses: ["Chicken", "Herb butter"] },
      { do: "Roast until golden.", oven: "200C", hands: "2 min", wait: "40 to 50 min", cue: "Juices run clear" },
      { do: "Take it out, rest it, carve and serve hot.", oven: false, hands: "5 min", wait: "10 min" },
    ],
  }),
  "herb-butter": recipe({
    title: "Herb Butter", kind: "component",
    ingredients: [{ grams: 115, qty: "8 tbsp", item: "Butter", note: "soft" }, { qty: "2 tbsp", item: "Parsley", note: "chopped" }],
    steps: [
      { do: "Chop the parsley.", prep: true, hands: "3 min", uses: ["Parsley"] },
      { do: "Mash the parsley into the butter.", hands: "2 min", uses: ["Butter", "Parsley"] },
    ],
  }),
  // A hot side on the stove that can't sit long.
  "green-beans": recipe({
    title: "Green Beans", serve: "hot", sits: "5 min",
    ingredients: [{ grams: 400, qty: "1 lb", item: "Green beans" }],
    steps: [
      { do: "Trim the beans.", prep: true, hands: "5 min", uses: ["Green beans"] },
      { do: "Boil the beans.", burner: true, hands: "1 min", wait: "5 to 7 min" },
      { do: "Drain and toss with butter, then serve.", hands: "2 min" },
    ],
  }),
  // Prep first or as written: an added prep step (prepOnly), prep written
  // mid-recipe, and prep that's left where it is ("just before").
  "veg-stir-fry": recipe({
    title: "Veg Stir-Fry", serve: "hot", sits: "5 min",
    ingredients: [
      { qty: "2", item: "Peppers", note: "sliced" }, { qty: "2 cloves", item: "Garlic", note: "minced" },
      { grams: 200, item: "Tofu" }, { qty: "2 tbsp", item: "Soy sauce" },
    ],
    steps: [
      { do: "Slice the peppers and mince the garlic.", prep: true, prepOnly: true, uses: ["Peppers", "Garlic"] },
      { do: "Heat the wok until it smokes.", burner: true },
      { do: "Stir the soy sauce into a splash of water.", prep: true, uses: ["Soy sauce"] },
      { do: "Pat the tofu dry.", prep: "just before", uses: ["Tofu"] },
      { do: "Stir-fry everything.", burner: true, wait: "3 min", uses: ["Peppers", "Garlic", "Tofu"] },
      { do: "Pour in the sauce, toss and serve.", uses: ["Soy sauce"] },
    ],
  }),
  // Two steps with the same text: a plain one first, then, in a group, a prep
  // step that uses an ingredient. Prep first, the prep "Stir." comes first.
  "twin-steps": recipe({
    title: "Twin Steps",
    ingredients: [{ qty: "1 cup", item: "Lemon juice" }],
    steps: [
      "Stir.",
      { group: "Sauce", items: [{ do: "Stir.", prep: true, uses: ["Lemon juice"] }, "Serve."] },
    ],
  }),
  // Two hot dishes that each end with 15 minutes at the stove and can wait
  // only 2: one cook can't get both there on time, so one comes out early.
  "fried-rice": recipe({
    title: "Fried Rice", serve: "hot", sits: "2 min",
    ingredients: [{ qty: "3 cups", item: "Rice" }],
    steps: [{ do: "Fry the rice.", burner: true, hands: "15 min", uses: ["Rice"] }],
  }),
  "crispy-fish": recipe({
    title: "Crispy Fish", serve: "hot", sits: "2 min",
    ingredients: [{ qty: "2", item: "Fish fillets" }],
    steps: [{ do: "Fry the fish.", burner: true, hands: "15 min", uses: ["Fish fillets"] }],
  }),
  // A dessert that keeps once baked and cooled, so it's worth making ahead.
  "slow-cake": recipe({
    title: "Slow Cake", category: "baking", pan: "8 in round cake pan", heatLabel: "Oven", heat: "150C",
    ingredients: [{ qty: "2 cups", item: "Flour" }, { qty: "1 cup", item: "Cream" }],
    steps: [
      { do: "Mix the batter.", hands: "10 min", uses: ["Flour"] },
      { do: "Bake low and slow.", oven: "150C", hands: "2 min", wait: "2 hr" },
      { do: "Cool it completely.", oven: false, hands: "1 min", wait: "1 hr", holds: true },
      { do: "Whip the cream and pile it on.", hands: "5 min", uses: ["Cream"] },
    ],
    notes: ["Keeps two days, unfrosted."],
  }),
  // A recipe that doesn't say how long a wait is, or how it's served.
  "mystery-stew": recipe({
    title: "Mystery Stew",
    ingredients: [{ qty: "1 kg", item: "Beef" }],
    steps: [
      { do: "Brown the beef.", burner: true, hands: "10 min", uses: ["Beef"] },
      { do: "Bake for about 25 minutes.", oven: "180C", hands: "1 min" },
    ],
  }),
  // A bake with no time in a step that waits for cooling, then a wait with no time.
  "cooling-buns": recipe({
    title: "Cooling Buns", category: "baking", serve: "keeps",
    ingredients: [{ qty: "1", item: "Dough" }],
    steps: [
      { do: "Shape the buns.", hands: "10 min", uses: ["Dough"] },
      { do: "Bake until deep golden. Then let them cool on a rack, at least 15 minutes.", oven: "180C", hands: "1 min", wait: "At least 15 min" },
      { do: "Glaze them and let the glaze set.", hands: "2 min" },
    ],
  }),
  // Two recipes that each need the other: no order works.
  "loop-a": recipe({ title: "Loop A", ingredients: [{ qty: "1", item: "Loop B", recipe: "loop-b" }], steps: [{ do: "Use loop B.", uses: ["Loop B"] }] }),
  "loop-b": recipe({ title: "Loop B", ingredients: [{ qty: "1", item: "Loop A", recipe: "loop-a" }], steps: [{ do: "Use loop A.", uses: ["Loop A"] }] }),
});
// Recipes for the editor (edit.html). Page-only, so they change no counts; the
// editor tests see them in EDITOR_INDEX (below), which the linked-recipe
// picker and the link checks read.
export const EDITOR_RECIPES = {
  // Fields the editor has no control for (nutrition, origin, an unknown
  // field), and lineup data (`wait: false` too), which must come out of an edit unchanged.
  // Says "kind": "dish" outright, which the editor keeps as written.
  "old-fashioned": {
    title: "Old Fashioned", category: "cocktails", kind: "dish", wobble: { kept: ["as", "is"] },
    abv: "32%", standardDrinks: 1.6, nutrition: "Mostly sugar", origin: "Louisville, 1880s", glass: "Rocks",
    serve: "soon", sits: "5 min",
    ingredients: [
      { qty: "2 oz", ml: 60, item: "Bourbon" },
      { qty: "1 tsp", item: "Demerara syrup" },
      { qty: "2 dashes", item: "Bitters", optional: true },
    ],
    steps: [
      { do: "Stir the bourbon, syrup and bitters with ice.", hands: "1 min", wait: "30 sec", watch: true, uses: ["Bourbon", "Demerara syrup", "Bitters"] },
      // Checked by a person: it doesn't wait.
      { do: "Strain over a large cube.", hands: "30 sec", wait: false },
    ],
    tags: { spirit: ["whiskey"], ingredients: ["orange"] },
    time: { total: 5 },
  },
  // Two linked recipes: the bread uses the butter. The bread's bake mentions
  // the oven without saying it uses it, so the checker warns.
  "garlic-bread": recipe({
    title: "Garlic Bread", serve: "hot", sits: "5 min",
    ingredients: [{ qty: "1", item: "Baguette" }, { qty: "4 tbsp", item: "Garlic butter", recipe: "garlic-butter" }],
    steps: [
      { do: "Split the baguette and spread on the garlic butter.", hands: "3 min", uses: ["Baguette", "Garlic butter"] },
      { do: "Bake in the oven until crisp.", hands: "1 min", wait: "10 min" },
      { do: "Slice and serve.", hands: "2 min" },
    ],
    tags: { course: ["side"], ingredients: ["garlic"] },
  }),
  // A step with three times in it, as the intake read the garlic soup's
  // (docs/ideas.md): its wait is the first time, not the last.
  "garlic-soup": recipe({
    title: "Garlic Soup", serve: "hot", sits: "10 min", times: [["Active", "20 min"], ["Total", "45 min"]],
    ingredients: [{ qty: "40 cloves", item: "Garlic" }, { qty: "2 tbsp", item: "Butter" }, { qty: "1", item: "Onion" }, { qty: "1", item: "Potato" }, { qty: "4 cups", item: "Stock" }],
    steps: [
      { do: "Peel the garlic.", prep: true, hands: "10 min", uses: ["Garlic"] },
      { do: "Cook garlic 5 minutes in butter. Onion 2 minutes, potato 1 minute then add stock and simmer.", hands: "2 min",
        uses: ["Garlic", "Butter", "Onion", "Potato", "Stock"], wait: "5 min", cue: "Soft but not brown", burner: true },
    ],
    tags: { course: ["soup"], ingredients: ["garlic"] },
  }),
  "garlic-butter": recipe({
    title: "Garlic Butter", kind: "component", serve: "keeps",
    ingredients: [{ grams: 115, qty: "8 tbsp", item: "Butter", note: "soft" }, { qty: "4 cloves", item: "Garlic", note: "grated" }],
    steps: [{ do: "Mash the garlic into the butter.", hands: "3 min", uses: ["Butter", "Garlic"] }],
    tags: { course: ["sauce"], ingredients: ["garlic"] },
  }),
};
Object.assign(PAGE_ONLY, EDITOR_RECIPES);
const editorBuilt = buildIndex({ ...RECIPES, ...EDITOR_RECIPES });
if (!editorBuilt.ok) throw new Error(`Editor test recipes don't pass the recipe checker:\n${editorBuilt.output}`);
export const EDITOR_INDEX = editorBuilt.index;

const FILES = { ...RECIPES, ...PAGE_ONLY };

// A test recipe's file version, as GET /api/recipe/:slug gives it (the Worker
// gives git's blob SHA; any 40 hex characters will do here).
export const versionOf = (slug) => createHash("sha1").update(`test ${slug}`).digest("hex");

// Signed in, as far as the site can tell: the readable "signed-in" hint
// cookie, /api/me answering, and the Worker's GET /api/recipe/:slug giving the
// test recipes, as main has them, and the invite list. Saving and deleting are left to each test.
export async function signIn(page, baseURL) {
  await page.context().addCookies([{ name: "signed-in", value: "1", url: baseURL }]);
  await page.route("**/api/me", (route) => route.fulfill({ json: { name: "Tester", role: "owner", canEdit: true } }));
  // The owner has no cookbook: the Worker answers them 404.
  await page.route("**/api/cookbook", (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
  // The invite list on the Account page answers as COOKBOOK's "invites"
  // example; inviting and taking off are left to each test.
  await page.route("**/api/invites", (route) => route.fulfill({ status: COOKBOOK.invites.status, json: COOKBOOK.invites.body }));
  await page.route("**/api/recipe/*", (route) => {
    const slug = new URL(route.request().url()).pathname.split("/").pop();
    return FILES[slug]
      ? route.fulfill({ json: { slug, recipe: FILES[slug], sha: versionOf(slug) } })
      : route.fulfill({ status: 404, json: { error: "There's no recipe with that name." } });
  });
}

// The Worker's example answers for a member's cookbook (tests/contract/cookbook.json).
// worker/test/contract.test.ts checks the real Worker gives these same
// answers, so the fake below can't drift from it.
export const COOKBOOK = JSON.parse(readFileSync(new URL("../contract/cookbook.json", import.meta.url), "utf8"));

// Signed in as a member, whose cookbook answers as one of COOKBOOK's examples
// ("list", two recipes, or "empty"). Opening one recipe answers as the example
// for its address ("open", their own "daiquiri", not Jacob's, and
// "open-linked", their "daiquiri-flight" made from it), and as "missing" for
// any other. Download my cookbook answers as "download". Saving, deleting and
// Delete my account are left to each test.
export async function signInAsMember(page, baseURL, example = "list") {
  const { status, body } = COOKBOOK[example];
  await page.context().addCookies([{ name: "signed-in", value: "1", url: baseURL }]);
  await page.route("**/api/me", (route) => route.fulfill({ json: { name: "A Member", role: "member" } }));
  await page.route("**/api/cookbook", (route) => route.fulfill({ status, json: body }));
  await page.route("**/api/account/download", (route) => route.fulfill({ status: COOKBOOK.download.status, json: COOKBOOK.download.body }));
  // Saving and deleting (POST) are left to each test (member-saving.spec.mjs).
  await page.route("**/api/cookbook/*", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const { pathname } = new URL(route.request().url());
    const answer = Object.values(COOKBOOK).find((e) => e?.request === `GET ${pathname}`) ?? COOKBOOK.missing;
    return route.fulfill({ status: answer.status, json: answer.body });
  });
}

// Puts dishes on the menu before the page loads: onMenu(page, ["roast-chicken"])
// or with each dish's choices, onMenu(page, [{ slug: "slow-cake", course: "Main" }]).
export async function onMenu(page, dishes, extra = {}) {
  const menu = { dishes: dishes.map((d) => (typeof d === "string" ? { slug: d } : d)), ...extra };
  await page.addInitScript((m) => {
    if (!sessionStorage.getItem("menu-seeded")) {
      localStorage.setItem("sss:lineup", JSON.stringify(m));
      sessionStorage.setItem("menu-seeded", "1");
    }
  }, menu);
}

export const test = base.extend({
  // Serve the test recipes in place of the real ones. Turn off with
  // test.use({ testRecipes: false }) to check the real recipes.
  testRecipes: [true, { option: true }],
  page: async ({ page, baseURL, testRecipes }, use) => {
    const origin = new URL(baseURL).origin;
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort("blockedbyclient");
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 401, json: { error: "Sign in first." } });
      if (testRecipes) {
        if (url.pathname.endsWith("/recipes/index.json")) return route.fulfill({ json: INDEX });
        const slug = /\/recipes\/([a-z0-9-]+)\.json$/.exec(url.pathname)?.[1];
        if (slug && slug !== "vocabulary") {
          return FILES[slug] ? route.fulfill({ json: FILES[slug] }) : route.fulfill({ status: 404 });
        }
      }
      return route.continue();
    });
    // Playwright mutes Chrome but can't mute WebKit, so the timer alarm would
    // beep out loud. Every sound goes to the speakers through a volume of zero.
    await page.addInitScript(() => {
      const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "destination").get;
      const muted = new WeakMap();
      Object.defineProperty(BaseAudioContext.prototype, "destination", {
        get() {
          if (!muted.has(this)) {
            const volume = this.createGain();
            volume.gain.value = 0;
            volume.connect(speakers.call(this));
            muted.set(this, volume);
          }
          return muted.get(this);
        },
      });
    });
    await use(page);
  },
});

export { expect };

// On a laptop the ingredients follow you down the page beside the steps.
// Scrolls the page from top to bottom and returns what the ingredients ever
// covered there (the names of the other parts of the recipe they overlapped),
// so a test can expect none.
export async function whatIngredientsCover(page) {
  return page.evaluate(async () => {
    const ingredients = [...document.querySelectorAll(".recipe .section")].find((s) => s.querySelector(".ingredients"));
    const others = [...document.querySelectorAll(".recipe .section, .recipe .tag-groups, .recipe .source, .recipe .edit-adds")]
      .filter((el) => el !== ingredients && !ingredients.contains(el) && !el.querySelector(".steps"));
    const name = (el) => el.querySelector("h2")?.textContent.trim() || el.className;
    const covered = new Set();
    for (let y = 0; y <= document.documentElement.scrollHeight; y += 40) {
      window.scrollTo(0, y);
      await new Promise(requestAnimationFrame);
      const a = ingredients.getBoundingClientRect();
      for (const el of others) {
        const b = el.getBoundingClientRect();
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) covered.add(name(el));
      }
    }
    return [...covered];
  });
}
