# Shaken, Stirred & Sautéed

My collection of baking, cooking, and cocktail recipes, as a phone-friendly website.

**Live site:** https://shaken-stirred-sauteed.com/

## Features

- A calm welcome page (`index.html`): a search box, one large entry point per section, and a link to the full index (`recipes.html`)
- Search by name, ingredient, or tag
- Baking, Cooking and Cocktails sections, each with its own filters (cuisine, flavor, base spirit…), plus shared ones (ingredients, time, occasion, season, diet). Pick several options in a filter to widen it; combine filters to narrow down. Sort A–Z, newest, or quickest
- Tap ingredients to check them off and tap steps to mark them done. Your progress is saved on your phone.
- Prep first: a recipe's steps start with its prep (chopping, measuring, getting things ready), under a "Prep" heading, then the cooking. Switch "Prep first" off to see the recipe as written. The choice is saved, applies to cook mode too, and is the same one as the menu's "Prep everything first". Recipes whose order would be the same both ways have no switch.
- "Keep screen on" button so the phone doesn't lock mid-recipe
- Cook mode ("Start baking", "Start cooking", "Start mixing"): the steps one screen at a time, with each step's ingredients and amounts to tick off, a peek at what's up next, and timers for waits. Timers keep running as you move on, even into another recipe, and ring while cook mode is open on screen. It shares its progress with the recipe page.
- Your menu (`menu.html`): cook several recipes together, such as a whole dinner, or one dessert made from a few recipes. Add a recipe with "+ Add to menu" on its page, or search on the menu page. The menu card shows each course, the recipes a dish needs (Make it or Already made), and anything worth making ahead. "Start cooking" walks through every dish's steps in one order, planned so hot dishes are ready together. It re-plans each time you move on. Waits get a screen of their own, a ringing timer says what to do next, "Already done" on a step that waits skips its wait (a marinade you started earlier), and the menu ends with one "Plate up" step. Steps done here count as done on each recipe's own page.
- Add recipes on the site: "Add recipe" (when signed in) takes a recipe website's address, a PDF, or text pasted from a photo, asks only what it couldn't read (such as how long a step bakes, or how a dish is served), then opens it in the editor with the original beside it, to fix and check before saving. Each recipe page has **Edit** for changes and deleting. Saving publishes straight to the site. See "Adding a recipe".
- Sign in from the footer of any page: "Sign in with Google" for invited members, "Owner sign-in" (GitHub) for the site's owner. Only the owner can save to the site. A signed-in member's welcome and recipes pages show their own **cookbook**, with search, sections, filters and sorting as on Jacob's, and a switch to Jacob's recipes and back ("My cookbook" / "Jacob's recipes", `?book=jacob` in the address); an empty cookbook says to add a recipe or browse Jacob's. A member's recipe opens on the recipe page at its own address, `recipe.html?mine=<slug>`, which never opens Jacob's recipe of the same name, and cooks in cook mode, which keeps going if the connection drops once the recipe is open; its progress and timers are kept apart from Jacob's recipe of the same name. Signed out, it asks you to sign in, and without a connection it says the cookbook couldn't be reached. A member adds recipes the way the owner does, with "Add recipe" (a recipe website's address, within their daily limit, pasted text or a PDF) or from scratch, and each of their recipes has **Edit**, at `edit.html?mine=<slug>`: Save puts it in their cookbook at once, a change made on another device since it was opened is refused rather than overwritten, the linked-recipe picker offers only their cookbook, and Delete (typing the name) is refused while another of their recipes links to it. Their unsaved drafts stay on the device, as the owner's do, until Sign out. On one of Jacob's recipes, a member has **Add to my cookbook** beside Start: it copies the recipe, and the recipes it links to, into their cookbook, then becomes "In my cookbook", a link to their copy (as it is from the start on a recipe they've already added). The copy is theirs: it never changes when Jacob's does. A member's recipe goes on the menu with "+ Add to menu" on its page, and the menu page's search picks from their cookbook (Jacob's recipes for anyone else, and for a member whose cookbook can't be reached, which the page says); a member's dish is planned with the recipes it's made from in their cookbook, never Jacob's recipe of the same name. Everyone else sees the site as before.
- An Account page (`account.html`, linked from the footer when signed in): a member's **Download my cookbook** (one file, `my-cookbook.json`, of every recipe in their cookbook, slug to recipe, in the repo's recipe format) and **Delete my account** (confirmed by typing "delete my account"), which deletes everything of theirs and then signs this device out and forgets it as Sign out does. The owner, whose recipes are the public ones, has neither: their Account page has the **invite list** instead, each address with whether they've signed in, an **Invite** form (an address already on the list stays as it was), and **Remove** beside each, confirmed by typing the address, which says it deletes their account and every recipe in their cookbook and takes them off the list.
- A privacy page (`privacy.html`, linked from every footer): what the site keeps about people who sign in, who else sees it, and how to have it deleted. It's the privacy policy Google's sign-in asks for, so it changes, with its date, whenever what the Worker keeps does.
- Add it to your phone's home screen and it opens like an app. Recipes you've already opened also work offline.
- Clean print layout
- Each section has its own colour (baking persimmon, cooking holly green, cocktails cobalt), and every recipe has its own drawing: its glass for cocktails, its dish for food
- A designed dark mode for cooking at night

No frameworks and no build step: it's plain HTML, CSS, and JavaScript, served by Cloudflare (see "Hosting").

## Adding a recipe

The quickest way is the intake, `intake.html` on the site (its "Add recipe" link shows only when you're signed in, but the page works for anyone at its address): give it a recipe website's address (signed in), choose a PDF, or paste the recipe's text (from a photo, copy it with Live Text); then answer its questions. Signed in as the site's owner, **Continue in the editor** opens it in the editor as a new recipe, with the original beside it: fix what was read wrong, check the reader's guesses, add tags, and press **Save**. That publishes it straight to the site: the Worker commits the recipe and `recipes/index.json` to `main` in one commit, and Cloudflare deploys it a minute or two later. Signed out, or with "Copy instead" on the intake, it gives you the recipe file to copy into `recipes/`; then carry on from step 3. See `tools/intake/README.md`.

To change or delete a recipe, sign in and press **Edit** at the top of its page. That opens the editor (`edit.html?r=<recipe-name>`), which saves the same way. Delete asks you to type the recipe's name, and is off while another recipe uses it.

By hand:

1. Copy `recipes/_template.json` to `recipes/<recipe-name>.json`. Use lowercase letters, numbers, and dashes only, e.g. `brown-butter-cookies.json`.
2. Fill it in. `category` must be `baking`, `cooking`, or `cocktails`. Times are in minutes.
3. Rebuild the index (needs [Node.js](https://nodejs.org)):

   ```sh
   node scripts/build-index.mjs
   ```

4. Commit and push. The site updates within a minute or two.

GitHub Actions re-runs the index check on every pull request and push to main, and flags any recipe with a mistake.

### Recipe fields

| Field | Required | Notes |
|---|---|---|
| `title` | yes | |
| `category` | yes | `baking`, `cooking`, or `cocktails` |
| `ingredients` | yes | List of ingredients, or `{ "group": "For the sauce", "items": [...] }` sections. An ingredient is a string, or `{ "grams": 150, "qty": "3/4 cup", "ml": 60, "item": "Sugar", "note": "softened" }` (only `item` is required). Add `"recipe": "garlic-paste"` when another recipe makes it, and `"optional": true` when the dish works without it (the page labels it "optional"). See "Writing ingredients" below |
| `steps` | yes | Same list format. A step is a string, or `{ "do": "...", "wait": "10 min", "cue": "Golden at the edges", "uses": [...] }`. A `wait` that starts with a time ("12 to 15 min", "About 1 hr in the fridge") gets a timer in cook mode, set to the shortest time. See "Step ingredients" below for `uses`, and "Planning a lineup" for the fields the lineup planner reads |
| `kind` | | `dish` (the default) or `component`, for things made to go into other recipes: sauces, curds, syrups, homemade pasta |
| `description` | | Short blurb shown on the card |
| `tags` | | Filter tags, e.g. `{ "cuisine": ["thai"], "ingredients": ["chicken", "lime"] }`. See "Tags" below |
| `added` | | Date added (`YYYY-MM-DD`), used by "Newest" sort |
| `yield` | | e.g. `"Makes 24 cookies"`, `"Serves 6"` |
| `times` | | Times as written, e.g. `[["Active", "15 min"], ["Marinate", "4 to 8 hours"]]` |
| `time` | | `{ "prep": 15, "cook": 30, "chill": 60 }` in minutes; `total` is optional and is otherwise added up. Used by "Quickest" sort, and shown when there's no `times` |
| `beforeYouStart` | | List of prep to do before step 1 |
| `notes` | | List of tips, or `{ "group": "Substitutions", "items": [...] }` sections |
| `image` | | Path like `images/brown-butter-cookies.jpg` |
| `icon` | | The drawing on the card and recipe page. Usually leave it out: it's picked from the cocktail's `glass`, the baking `type` or the cooking `course`. Set it when that guess is wrong, e.g. `"icon": "donut"`. Allowed values are listed in `assets/recipe-icons.js` |
| `source` | | `{ "name": "Grandma", "url": "" }`. Leave it out for your own recipe |
| `serve`, `sits` | | For the lineup: `"hot"`, `"soon"` or `"keeps"`, and how long a hot or soon dish can wait once done, e.g. `"sits": "10 min"`. See "Planning a lineup" below |

Category-specific display fields:

| Category | Fields |
|---|---|
| Any | `origin` (e.g. `Milan, Italy`), `nutrition` |
| Baking | `pan` (shown as "Equipment": a tart pan, a saucepan, whatever it needs), `heat` with `heatLabel` (`Oven` or `Heat`) |
| Cocktails | `glass`, `ice`, `garnish`, `method`, `keeps`, `abv`, `standardDrinks` |

### Writing ingredients

So every recipe reads the same way, the build fails (and the editor won't save) when an ingredient is written differently. Plain-string ingredients aren't checked. The recipe intake writes its drafts this way for you: capitals, lowercase amounts, slash fractions, "about", and grams or ml moved out of the amount.

- **Names start with a capital:** `"Olive oil"`, not `"olive oil"`.
- **Prep goes in `note`, not the name:** `{ "qty": "2", "item": "Carrots", "note": "peeled and chopped" }`, not `"item": "carrots, peeled and chopped"`. It looks for prep words after a comma (chopped, minced, sliced, peeled, to taste, plus more, for serving…), so a comma that's part of the name ("Boneless, skinless chicken thighs") or inside brackets is fine.
- **Amounts are lowercase:** `"4 tbsp"`, `"pinch"`, not `"4 Tbsp"`.
- **Grams and millilitres go in `grams` and `ml`,** as numbers, not in `qty`: `{ "grams": 300, "qty": "10.5 oz", "item": "Yellow noodles" }`, shown as "300 g · 10.5 oz". A recipe that gives only a metric amount leaves `qty` out.
- **Write "about", not "~",** and fractions with a slash (`1 1/2`), not `½`.
- **Optional is said once,** with `"optional": true`, which the page shows. Don't also write "optional" in the amount, name or note.

### Step ingredients

A step's `uses` lists the ingredients it needs, so cook mode can show them with their amounts. Name each by its `item` (or, for a plain-string ingredient, its whole text):

```json
"uses": ["Flour", { "group": "Filling", "item": "Sugar" }, { "item": "Lemon juice", "amount": "half" }]
```

- Add `"group"` when two ingredients share a name (sugar in the crust and in the filling).
- Add `"amount"` when the step uses only part of an ingredient: `"100 g"`, `"half"`, `"the rest"`. Cook mode shows that instead of the full amount, and ticks each use separately.
- Leave `uses` out of steps that don't use any ingredients.

The build fails if a step names an ingredient the recipe doesn't have, or one that matches more than one ingredient.

### Planning a lineup

The lineup cooks several recipes in one order (`docs/specs/meal-planner-design.md`). It plans from these optional fields, and every one has a fallback, so a recipe without them still gets a rough plan. Nothing is guessed from a step's wording.

On a step:

| Field | Means | Without it |
|---|---|---|
| `hands` | How long your hands are busy, e.g. `"10 min"`, `"30 sec"`, `"3 to 4 min"` | The recipe's active or prep time, spread over the steps without one; otherwise 2 min |
| `wait` | Besides the time (see `steps` above), `false` says a person checked the step and it doesn't wait, though its wording sounds like it does ("let it rest a moment"). The lineup then stops asking how long it takes. The editor sets it with "It doesn't wait" under a step's "For the lineup", and shows it as an empty wait that says "Doesn't wait" | The lineup asks about a step whose wording waits (bakes, rises, chills…) |
| `watch` | `true` when the step's `wait` needs you there (searing, whisking a curd). Needs a `wait` | The wait runs on its own |
| `oven` | The setting the step needs while it runs: `"200C"`, `"400F"`, `"broil"` or `"off"`. `false` says a step that mentions the oven doesn't use it ("set somewhere warm, away from the oven"), or takes the dish out ("Take the potatoes out of the oven"): after the dish's last oven step, the planner keeps the oven for it until that step is done. The editor turns a temperature typed as "400°F", "400 F" or "200 degrees C" into `"400F"` or `"200C"` | No oven |
| `preheat` | The step heats the oven to this setting (`"200C"`, `"400F"`, `"broil"`), in the background | The planner adds a heating step when a dish needs the oven, or needs it hotter than its earlier steps left it |
| `burner`, `grill`, `microwave` | `true` when the step uses one. `false` says a step that mentions one doesn't ("press the dough into the pan") | Not used |
| `prep` | Knife work, measuring, getting ready. `true` can be done ahead, before any cooking; `"just before"` is done close to when it's needed (cut apples that brown, salting a steak) | Not prep |
| `prepOnly` | `true` on an added prep step that brings out prep hidden in an ingredient line ("Mince the garlic"). It shows only when steps are in prep-first order | Shown in both orders |
| `during` | `true` on a step that runs while an earlier step waits, such as frying the pork while the congee simmers. Several in a row run one after another during that wait, and the next step waits for both. The earlier step needs a `wait` without `watch`; a step written as plain text doesn't wait. The editor offers "Done during an earlier step's wait" only where that holds, and never on an added prep step; elsewhere it says why | Steps run one after another |
| `holds` | `true` on the step after which the dish keeps as long as you like (the pavlova's cooled meringue). One per recipe | A hot dish is tied to serving from its first step |

On the recipe, `serve` is `"hot"`, `"soon"` or `"keeps"`, and `sits` is how long a hot or soon dish can wait once done. Without them, components and baking keep, cocktails are soon (5 min), and cooking dishes are hot (10 min).

On an ingredient, `recipe` is the file name of the recipe that makes it. A required ingredient with a recipe is **nested**: it joins the lineup with its dish. An `optional` one is **connected**: it's a dish of its own you add yourself. Either way, the planner has it ready before the first step whose `uses` names it. A nested recipe starts on "Make it" in the lineup; add `"alreadyMade": true` when you'd usually buy it or have it on hand (homemade pasta in a soup), so it starts on "Already made" instead.

```json
"ingredients": [{ "qty": "1 tsp", "item": "garlic paste", "recipe": "garlic-paste" }],
"steps": [
  { "do": "Heat the oven to 200°C / 400°F.", "hands": "1 min", "preheat": "200C" },
  { "do": "Stir in the garlic paste.", "hands": "2 min", "prep": true, "uses": ["garlic paste"] },
  { "do": "Bake 40 minutes.", "hands": "3 min", "wait": "40 min", "oven": "200C" }
]
```

The build fails on a `wait` that isn't a time or `false`, a `hands` or `sits` it can't read as a time, an oven setting it doesn't know, `watch` without a `wait`, more than one `holds`, a `recipe` that doesn't exist (or a list of them, which the planner can't follow yet), and links that loop. It warns when a step mentions the oven, broiler, a pan, the grill or the microwave but has no equipment field, when an ingredient says "optional" but isn't marked `optional`, and when no step uses a linked ingredient. An ingredient that's marked `optional` and says it too is refused (see "Writing ingredients").

### Tags

Every filter and its allowed values live in `recipes/vocabulary.json`. To tag a recipe, list values by filter key:

```json
"tags": {
  "course": ["full-meal"],
  "cuisine": ["chinese-taiwanese"],
  "flavor": ["umami", "sweet-savory"],
  "ingredients": ["pork", "soy-sauce", "rice"],
  "occasion": ["meal-prep"],
  "season": ["fall", "winter"],
  "diet": ["dairy-free"]
}
```

| Section | Filters |
|---|---|
| All sections | `ingredients` (1–4 key ingredients), `occasion`, `season`, `diet` |
| Cooking | `course`, `cuisine`, `flavor`, `method` |
| Baking | `type`, `flavor`, `usesUp` |
| Cocktails | `spirit`, `style`, `flavor` |

Time, cocktail strength and dish/component are worked out automatically from `time`, `standardDrinks` and `kind`, so don't tag them.

The build fails if a recipe uses a value that isn't in the vocabulary, or a filter from another section. It warns about recipes with no total time or no key ingredients, and about vocabulary values no recipe uses yet. To add a new value (a new cuisine, say), add it to `recipes/vocabulary.json` first.

### Source PDFs

`source-pdfs/` holds the original phone-sized recipe cards each recipe was converted from. They stay in the repo but aren't published on the site.

## Look and feel

The site uses the **Field Guide** style (Vivid botanical colours, warm night): `assets/style.css`, with fonts in `assets/fonts/`, recipe drawings in `assets/icons/` and botanical plates in `assets/*.svg`. The full style guide is at `style-guides/field-guide-vivid-warm/` (open its `index.html`).

Two alternative styles are kept in case you change your mind: `style-guides/field-guide-spice/` (Spice cabinet colours) and `style-guides/order-up-hybrid/` (Order Up). Each has its own style guide and a `preview/` that runs the real site in that style. See `style-guides/README.md` for how to switch.

## Hosting

The site is on Cloudflare's free plan, at shaken-stirred-sauteed.com. Cloudflare publishes `main` a minute or two after every push.

### Branches and releases

New features reach the site through `develop` and staging, so a whole feature is tried and checked for security before anyone else sees it (`docs/adr/0006-features-release-through-develop-and-staging.md`):

- A feature of one PR is merged into `develop`. A bigger one is built on `feature/<name>` (its PRs merge there once CI passes), and that branch is merged into `develop` once the feature is complete.
- `develop` is deployed to **staging**, `staging.shaken-stirred-sauteed.com`: the Worker `shaken-stirred-sauteed-staging` (`env.staging` in `wrangler.jsonc`). Cloudflare Access lets only the people listed there load any page. It has its own database (`shaken-stirred-sauteed-staging`, starting empty, never a copy of live data), its own secrets and its own read-only GitHub App for signing in, and it never publishes: Save there says "Publishing is off on staging."
- A **release** is a PR from `develop` into `main`. It's merged, by the owner or by Claude when the owner asks, once CI passes, the owner has tried the feature on staging, the README is up to date, and the security check is done: a full `security-audit` run, repeated until it finds nothing new, when the release touches the Worker, sign-in, the database or people's data, and otherwise a `REVIEW.md` review of the whole diff. The audit starts from the release's security surface, which CI writes into the release PR's checks summary (`scripts/surface-report.mjs`), and each PR's own "Security surface" section. CI runs `npm audit` on it too.
- Recipe saves, docs, tests and CI changes go straight to `main`, and so does an urgent fix to the live site with the `hotfix` label. A GitHub workflow merges every push to `main` into `develop`, and opens a PR instead when that merge has a conflict.
- CI enforces this (`scripts/check-pr.mjs`): a PR into `main` that changes site code fails unless it comes from `develop` or has the `hotfix` label, and a PR that changes `worker/`, `wrangler.jsonc`, `_headers` or `.assetsignore` fails until its description has a "Security surface" section saying what it changes (the PR template has one).
- Every pushed branch is public, so secrets are stopped before they're committed, not at release: a pre-commit hook, the pre-push hook and CI refuse files that must never be committed (`.env*`, `.dev.vars*`, keys, database copies, security reports) and files the site would publish without being meant for the web (`scripts/check-files.mjs`), and run gitleaks for secrets inside files. The hooks need it installed: `brew install gitleaks`.

### How it's set up

- `wrangler.jsonc` sets it up: one Worker that serves the site's files as they are, at the same addresses as before (`recipe.html?r=…`). Only `/api/` runs code (`worker/src/`): signing in, saving and deleting recipes, and getting a recipe website's page for the intake (`/api/fetch`, signed in only), and a daily clean-up (a Cron Trigger at 04:17 UTC, in `wrangler.jsonc`) that removes days of use before today and run-out sessions and sign-in checks. The design is `docs/specs/recipe-editor-design.md`, and for members and their cookbooks `docs/specs/multi-user-design.md`, built to the rules in `docs/specs/multi-user-security.md`. The owner's Save commits to `main` with the owner's own GitHub token, so those commits show as theirs, and CI checks them like any other push; a member's Save goes to their cookbook in D1.
- The Worker is its own small program in `worker/`, with its own `package.json` (Better Auth for signing in). It's an npm workspace, so `npm install` at the top installs it too, and Cloudflare installs and bundles it when it deploys.
- The Worker and its tests are written in TypeScript; the site's pages stay plain JavaScript. Nothing is compiled: Wrangler and the Worker's tests run the `.ts` files as they are, and `npm run typecheck` (part of `npm run check`) checks the types without writing anything. The Workers runtime's types and the settings in `wrangler.jsonc` are in `worker/worker-configuration.d.ts`, made by `wrangler types`: after changing `wrangler.jsonc`, run `npm run types:worker` and commit the result (the type check fails until it's done). The secrets, which `wrangler.jsonc` doesn't list, are typed in `worker/env.d.ts`. The recipe checker stays one JavaScript file shared with the site; `assets/recipe-checks.d.ts` describes the part the Worker uses.
- **Signing in**: the owner signs in with GitHub, through a GitHub App installed only on this repo ("Owner sign-in" in every page's footer); invited members sign in with Google ("Sign in with Google"). Only the GitHub accounts listed in `ALLOWED_GITHUB_IDS` (`wrangler.jsonc`, by account ID) can sign in with GitHub, whatever their email. Google lets in only an address Google has verified that's on the invite list (the `invite` table in D1, lower case, kept by the owner on the Account page), checked before Better Auth makes the user and on every later Google sign-in. `/api/me` answers `{ name, role }` (`owner` or `member`), and only the owner's answer asks GitHub whether they can edit; a member gets 404 from the owner's routes (`/api/recipe`, `/api/save`, `/api/delete`), and can use `/api/fetch` within their daily limit (from the site's own pages only, as for saving). `GET /api/cookbook` answers a member the index entries of their cookbook's recipes, in the same shape and order as `recipes/index.json` (the `recipe` table in D1, one row per recipe, read only by the signed-in member's own user id); the owner, who has no cookbook, gets 404 from it. `GET /api/cookbook/<slug>` answers a member one of their recipes, `{ slug, recipe, version }`; someone else's recipe, and one that isn't there, both answer 404, and so does the owner. `POST /api/cookbook/save` (`{ slug, recipe, version }`, no version for a new recipe) and `POST /api/cookbook/delete` (`{ slug, version }`) change a member's cookbook at once, only from the site's own pages (the `Origin` check `/api/save` has): a save runs the recipe checker against their cookbook and refuses what the build would, with its messages, including a link to a recipe not in their cookbook; a save or delete made against an older version is refused as changed on another device; a delete is refused while another of their recipes links to it. `POST /api/cookbook/add` (`{ slug }`, a public recipe's name, from the site's own pages only) is Add to my cookbook: the Worker reads that recipe, and every public recipe it links to however deep, from the site's own files (never from the request), and copies the ones not already copied into the member's cookbook in one statement, so all or none (none over the recipe limit), answering `{ slug, title, added }` with the copy's name. A copy records the public recipe it came from (`copiedFrom`, which `GET /api/cookbook` includes in a copy's entry); a public recipe already copied isn't copied again (links go to the existing copy, and adding it again answers `added: false` with that copy), a name already taken in the cookbook gets the first free numbered one (`ragu-2`) with links rewritten to match, and a copy keeps the recipe's `source`, or without one is credited `{ "name": "Jacob Dennen's recipe, Shaken, Stirred & Sautéed", "url": <the public recipe's page> }`. It counts as a save. `GET /api/account/download` is Download my cookbook: every one of the member's recipes, `{ slug: recipe }` by name, as kept, as an attachment called `my-cookbook.json`. `POST /api/account/delete` (`{ confirm: "delete my account" }`, any capitals or spaces around it; from the site's own pages only) is Delete my account: in one batch it deletes their recipes, their counts of use, their invite, their sessions on every device, their accounts and the user (the same batch as taking someone off the invite list, `removeUser` in `worker/src/auth.ts`; a GitHub sign-in turned away never takes an invite with it), and answers `{ deleted: true }` with the session and `signed-in` cookies cleared; anything else is refused with 400 and nothing deleted. Nothing about a deleted account is kept. The owner gets 404 from both. The invite list is the owner's alone, and answers a member 404: `GET /api/invites` answers `{ invites }`, newest first, each `{ email, invitedAt, signedIn }` (whether a user has that address); `POST /api/invites/add` (`{ email }`, trimmed and kept in lower case; one already there stays as it was) answers `{ invited, invites }`, the address as kept and the new list, and `POST /api/invites/remove` (`{ email, confirm }`, the address typed again, any capitals or spaces around it) answers `{ invites }`, the new list; both only from the site's own pages. Taking an address off deletes everything of the member who signed in with it in the same batch as Delete my account (`removeUser`), so they're signed out on their next request; a user with a GitHub account (the owner) is never deleted that way, only the invite. Something that isn't an address is refused with 400, as is a removal without the address typed, and an address not on the list answers 404. **Limits** (`worker/src/limits.ts`, the one place to change them; ADR 0005): each member may keep 500 recipes, and each UTC day make 100 saves (deletes and Add to my cookbook included; every well-formed one from the site's own pages counts, even one then refused, as for a version that's out of date) and get 30 web pages with `/api/fetch` (an address refused before asking the site doesn't count). The counts are in the `usage` table, one row per member per kind per day. A limit reached answers 429 `{ error, limit, resetsAt }` (`limit` is `saves`, `fetches` or `recipes`; `resetsAt` is the next midnight UTC, or null for the recipe limit, which only deleting frees) with a `Retry-After` header, and the editor shows the message with the change kept in the browser. A save's request over 48,000 bytes (four times the largest real recipe) is refused with 413 (`limit: "recipeSize"`) before it's read as JSON. When the whole account reaches D1's own daily limit, every `/api/` request answers the same 429 (`limit: "database"`) until midnight UTC, rather than 500. The owner has no limits. The tags allowed are the site's own (`recipes/vocabulary.json`, deployed with the Worker). The pages get their recipes through `assets/recipe-source.mjs`, which keeps a cookbook and a member's open recipe in memory only, never on the device; the service worker never stores `/api/` answers or a `?mine=` page. On the device, a member's recipe's progress, timers, the menu's answers about it and its place on the menu are kept under its id, `mine:<slug>`, which no public recipe's slug can be. The example answers the Worker's contract test and the browser tests' fake cookbook share are in `tests/contract/cookbook.json`. Every refused sign-in (not invited, unverified, a Google account with the owner's email, a GitHub account not on the list) is sent to the sign-in error page with the one message "This site is invite-only for now." and nothing of theirs kept, and an account taken off the list (or one that signed in before the list existed) is signed out on its next request, its rows deleted, its cookbook's recipes and counts of use included. Accounts are never linked by email, so a GitHub or Google account with the owner's email is still turned away, and taking an address off the invite list signs that member out on their next request, their rows deleted. Of those, only an account that can push to this repo can edit the site. Without a `BETTER_AUTH_SECRET` of at least 32 characters, sign-in refuses to start. Its users, sessions and GitHub tokens (encrypted), the invite list and members' cookbooks are in a D1 database, `shaken-stirred-sauteed-auth` (the name is from before it held cookbooks; D1 can't rename a database). Its secrets (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` for a Google OAuth client whose redirect address is `/api/auth/callback/google`, and `BETTER_AUTH_SECRET`) are set in Cloudflare's dashboard, never in the repo. When a page finds the session has ended (the Worker answers it 401), its footer changes from "Sign out" to both ways back in, "Sign in with Google" and "Owner sign-in", without a reload, and so do the site's other open tabs; when only the owner's GitHub sign-in has expired, the page that finds out offers "Sign in again", with GitHub. A save refused because the session has ended keeps the change in the browser and offers "Sign in again", with Google for a member and GitHub for the owner. Each comes back to the same page. Signing out forgets the editor's unsaved drafts and the intake's review on that device (it asks first, naming them), the menu, and everything kept about a member's recipes (progress, timers, the menu's answers, their dishes on the menu: anything on the device that names one by its id, wherever it's kept, apart from what's being edited), which a page also forgets when it finds the Worker has ended the session (a 401), or opens signed out (the session may have run out unseen); an editor or intake left open in another tab starts again signed out, and a member's recipe or cookbook left open is taken off the screen, in another tab too, and when Back brings the page back after Sign out; an open menu is drawn again without them. It only works on shaken-stirred-sauteed.com and on staging, each with its own sign-in apps: branch previews can't sign in, since GitHub and Google only send you back to those addresses, and previews get no database or secrets.
- **The database's tables** are made by the files in `worker/migrations/`. A new one is applied once, from a computer signed in to Cloudflare (`npx wrangler login`), before the change that needs it is merged:

  ```sh
  npx wrangler d1 migrations apply shaken-stirred-sauteed-auth --remote
  ```

  It asks "continue?" first; answer yes, or nothing is applied. Then check that it says "No migrations to apply!":

  ```sh
  npx wrangler d1 migrations list shaken-stirred-sauteed-auth --remote
  ```

  If a migration is missing, every `/api/` request fails with "Sign-in isn't working right now", and the Worker's logs say "Database schema mismatch".

  Staging's database needs each migration too, before the change reaches `develop`. It's set up under `env.staging` in `wrangler.jsonc`, so wrangler only finds it with `--env staging` (without it: "Couldn't find a D1 DB with the name or binding"):

  ```sh
  npx wrangler d1 migrations apply shaken-stirred-sauteed-staging --env staging --remote
  npx wrangler d1 migrations list shaken-stirred-sauteed-staging --env staging --remote
  ```

  When Better Auth is updated or its settings change, `node worker/scripts/auth-schema.mjs` prints the SQL for the next migration (the Worker's tests fail until it's added).
- `_headers` adds security headers to every file Cloudflare serves: no other site may show the pages in a frame, files are only what their type says, and other sites see only the site's address as the referrer. The Worker adds the same ones to what it answers (`worker/src/headers.ts`); a test checks the two lists agree.
- `.assetsignore` lists what isn't published: tests, notes, settings, `source-pdfs/` and the like. Anything new that isn't part of the site goes there; `npm run check:files` fails for a file that would be published and isn't on its list of what's meant for the web.
- The old address, jdenn0514.github.io/shaken-stirred-sauteed/, shows a "moved" page (`moved/`) that sends visitors to the same page here. It's published by the "Old address: moved page" GitHub workflow, run by hand.

## Running locally

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

That serves the site's files, so recipes, the menu, cook mode, and the intake with pasted text or a PDF all work. Anything that needs the Worker doesn't: signing in, Save, a recipe website's address. Signing in only works on shaken-stirred-sauteed.com and on staging (see "Hosting"); the tests fake the Worker instead. Nothing the scripts, git hooks, workflows or tests run reaches the live database or its secrets (`tests/unit/live-database.test.mjs` checks it); only the migrations do, run by hand with `--remote` (see "Hosting"). A `wrangler dev` started by hand would read a `.dev.vars` file, so keep the live secrets out of one.

## Tests

The tests need [Node.js](https://nodejs.org) 22.18 or newer (it runs the Worker's TypeScript files as they are) and Google Chrome. They're for development only. The site itself has one dependency, committed as files rather than installed: pdf.js (`assets/vendor/pdfjs/`, with its licence), loaded only by the recipe intake when a PDF is chosen. (The Worker in `worker/` has its own, installed by the same `npm install`.)

```sh
npm install                      # once
npx playwright install webkit    # once, and again when Playwright updates
npm test                         # the quick checks, then the browser tests in Chrome
npm run test:all                 # the same, with the browser tests in WebKit too, like CI
```

If the browser tests stop with "port already used", something else (often a test server left running by another checkout) has port 8123: stop it, or run with `TEST_PORT=8124`. If they stop with "Another browser test run is already going", wait for that run to finish: two at once slow each other down badly.

`npm test` leaves WebKit to CI, which runs every browser test in both, because running both locally doubles the wait. Run `npm run test:all` before pushing a change that could behave differently in Safari, such as focus, scrolling, dates, timers or layout. `npx playwright test --project=webkit` runs only the WebKit half, and naming a file (`npx playwright test cook-mode`) runs just that file's tests.

- `npm run check` runs the quick checks in a few seconds: lint (Oxlint, with the site's own rules in `lint/sss.mjs`: the Worker retries through `twice()` in `worker/src/retry.ts`, and asks `assets/recipe-checks.js` about a recipe's ingredients rather than reading them itself; tested in `tests/unit/lint-rules.test.mjs`), the Worker's type check (which also fails when one of a member's cookbook actions, `COOKBOOK_ACTIONS` in `worker/src/cookbook.ts`, has no handler), broken links (`scripts/check-links.mjs`: every page, stylesheet font, app icon, recipe photo and recipe drawing the site points at must exist), the recipes, the tests in `tests/unit/` and the Worker's tests. After `npm install` it also runs before every `git push`, and stops the push if something fails.
- `tests/unit/` checks the recipe checker (`scripts/build-index.mjs`, whose checks live in `assets/recipe-checks.js` so the editor can share them): what it rejects, what it warns about, and what it writes into the index, and that patching one recipe's entry into the index gives the same index as a full rebuild. It also checks the link checker, what the recipes page lists (`assets/recipe-list.mjs`: search, sections, filters and their option counts, sorting, and the page's URL), the lineup planner (`assets/planner.mjs`), what the menu's cook mode makes of a plan (`assets/menu-plan.mjs`), the editor's changes to a recipe (`assets/edit-model.mjs`), the old address's "moved" page (`moved/moved.js`), and the recipe intake: reading text and web pages into a draft (`tools/intake/`, `tools/restructure/`), and what its review screen asks, shows to confirm and checks (`tools/intake/review.mjs`).
- `tests/unit/` also checks the security settings that live in files: `_headers` and the Worker give the same security headers (`security-headers.test.mjs`), the service worker never keeps the Worker's answers or a member's recipe page (`service-worker.test.mjs`), the Claude hook keeps secret files out of Claude's reach (`no-secret-files.test.mjs`), and local runs and branch previews can't reach the live database (`live-database.test.mjs`: no remote binding in `wrangler.jsonc` or the Worker's test settings, an empty `previews` block, staging's own database, nothing in the npm scripts, git hooks or workflows run with `--remote`, and a stand-in in the Worker's tests for every secret it reads, so a `.dev.vars` file never reaches them).
- `worker/test/` tests the Worker (`npm run test:worker`) with Vitest in Cloudflare's real Workers runtime, with a local D1 database, a fake GitHub and a fake Google: access laws on random requests (`access-laws.test.ts`: every route the code names is listed, a visitor gets 401 from all but sign-in's own, and no request answers 500; `ACCESS_SEED=<seed>` replays a run), signing in and out, Google sign-in for invited members only (verified, any capitals, never joined to the owner, taken off the list), members getting 404 from the owner's routes, the cookies it sets, where sign-in may send you back to, who's signed in and whether they can edit, that only the accounts in `ALLOWED_GITHUB_IDS` can sign in (and an account taken off the list is signed out, its rows deleted), that sign-in refuses to start without a long enough secret, renewing GitHub's 8-hour token, the security headers on what it answers, that the migrations make every table Better Auth needs, each member's limits (each refused at its value and reset the next UTC day, the recipe size checked before parsing, D1's own daily limit answered as 429, the daily clean-up, and no counts left after a member is taken off the list), and `/api/fetch` (with fake outside websites): signed in only, from the site's own pages only, https only, never a private or local address (even after a redirect), and its size and time limits. And saving and deleting, against a small git repository in the fake GitHub: one commit holding the recipe and `recipes/index.json`, a recipe changed since it was opened refused with nothing committed, changes to other recipes kept, one more try when `main` moves mid-save, the checker's problems and broken links between recipes refused, and a recipe another uses kept from being deleted. A member's cookbook: listing and opening, saving and deleting (the checker's messages, a version that's out of date, a link outside the cookbook, a name taken, a linked recipe kept, only from the site's own pages), Add to my cookbook (`add.test.ts`: no links, nested and shared links, a linked recipe already copied, a name clash, a second add, both credits, the recipe limit, a linked recipe missing from the site, the real recipe files read), trying once more when something changed mid-way (`retry.test.ts`), the owner getting 404, the invite list (`invites.test.ts`: the owner's alone, an address in lower case and invited twice changing nothing, taking someone off confirmed by typing, leaving nothing of theirs and signing them out, never deleting the owner), the Account page's routes (`account.test.ts`: Download my cookbook gives every recipe in the recipe format; Delete my account needs the phrase and the site's own pages, and leaves nothing of theirs in any table the migrations make, read from them so a new table fails until it says how a person's rows are found), and an ownership law: two members with random cookbooks, downloading too, sending random saves, deletes and adds, never see or change each other's recipes, and get the same answers as if the other had none. The example answers in `tests/contract/cookbook.json` are checked against the real routes.
- `tests/e2e/` opens the site in Chrome and again in WebKit, the engine behind Safari and every browser on an iPhone. It uses a small set of test recipes, not the real ones, and covers:
  - the index page: that the search box, tabs, filter panel, chips and Sort menu work, and that the URL keeps them, for Back and shared links
  - the recipe page: what it shows, checking things off, the current step, and handling bad recipe files
  - cook mode: moving through the steps, each step's ingredients, and timers (on a clock the test controls)
  - laws for recipe files (`recipe-laws.spec.mjs`): any recipe the recipe checker accepts shows on the recipe page and walks through cook mode, step by step with each step's ingredients. They're checked on random recipes in every shape a recipe file can take (`tests/helpers/recipe-arb.mjs`), so the real recipes aren't opened one by one: a new recipe that passes the checker is covered already. Each run uses new random recipes; the seed is in the test group's name, `RECIPE_SEED=<seed>` runs the same ones again, and `RECIPE_RUNS=100` checks more of them
  - prep first or as written: the order of a recipe's steps on its page and in cook mode, that progress follows the step either way, and that the switch works from the keyboard
  - your menu: adding dishes, the menu card and its choices, the questions it asks, the links from other pages, and cooking a menu (waits, timers and what follows them, plating up, the part made ahead)
  - the recipe editor (`edit.html`, from a recipe's Edit link when signed in): the preview of the card and page, editing in place by keyboard, the facts box, each step's lineup settings, Details, the checker's problems and to-dos, the unsaved draft, that fields the editor has no control for come out unchanged, and that it asks you to sign in
  - saving and deleting, with the Worker faked: the published message and its link, a recipe changed since it was opened, sign-in running out, an account that can't edit, the delete confirmation, and the intake's Finish
  - a new recipe from the intake in the editor (`edit.html?new`): the guesses and the original, a title that's taken, and the first Save
  - a member saving to their cookbook (`member-saving.spec.mjs`), with the Worker faked by its example answers: Edit on their recipe, Save and its version, a recipe changed on another device, a save refused for the day's limit (its message, the change kept), the linked-recipe picker offering only their cookbook, Delete, a recipe from scratch and one from the intake
  - laws for what a signed-out device keeps (`forget-laws.spec.mjs`): random storage with a member's recipe ids in known and unknown keys and fields; a session that ends leaves none of them (drafts aside) and changes nothing else, and Sign out leaves none. `FORGET_SEED=<seed>` runs the same storage again
  - the menu on a member's cookbook (`member-menu.spec.mjs`): the search picking from their cookbook, a dish of theirs planned with their own nested recipes, the recipes page's tape and menu beside it, Sign out forgetting the menu, and the note when their cookbook can't be reached
  - a member's cookbook on the welcome and recipes pages (`cookbook.spec.mjs`): their own recipes, searched and sorted as Jacob's are, the switch to Jacob's and back, an empty cookbook, one that can't be reached, and nothing of it kept on the device or shown after Sign out
  - a member's recipe (`member-recipe.spec.mjs`): its own address, `recipe.html?mine=<slug>`, never opening Jacob's recipe of the same name, Edit and Add to menu, cook mode (carrying on when the connection drops), its progress kept apart from Jacob's, what it says signed out or without a connection, and Sign out forgetting it on the device
  - Add to my cookbook on Jacob's recipe (`add-to-cookbook.spec.mjs`): the button and what it sends, "In my cookbook" on a recipe already added, a refusal's message, and that only a member is offered it
  - the Account page (`account.spec.mjs`): the footer's link, Download my cookbook's file, Delete my account with the wrong phrase and the right one (signed out, the device forgotten as Sign out does, in other tabs too), each failing without a connection, what a visitor sees, and the owner's invite list: who's invited and whether they've signed in, Invite (and its refusal), and Remove confirmed by typing (and the wrong address typed)
  - light and dark mode
  - a session that ends while a page is open (`session-ended.spec.mjs`): each page that can find out, the footer's ways back in, in other tabs too, and that the editor keeps the change
  - signing in and out from the footer, with the Worker faked, and that signing out asks first, then forgets the editor's drafts, the intake's review and the menu
  - the recipe intake (`intake.html`): its questions (times for steps that wait, how a dish is served) and what it holds back until they're answered, its preview (with Prep first, and the original beside it, one tap away on a phone), an unfinished review kept across a reload, and its three ways in: pasted text, a recipe website's address (with `/api/fetch` faked by saved pages in `tests/samples/`) and a PDF (`tests/samples/recipe.pdf`, made by `tests/samples/make-pdfs.mjs`)
  - an automated accessibility scan of every page in both modes

GitHub Actions runs all of them on every pull request and every push to main (`.github/workflows/ci.yml`). The quick checks and the browser tests run side by side, and the browser tests are split across several machines, so a run takes about as long as one slice of the browser tests. Dependabot opens a pull request when the test tools or the GitHub Actions have a new version. Each Action is pinned to a commit, with its version in a comment beside it, and the project's plugins (`.claude/settings.json`) to a commit of their marketplace (mattpocock's v1.3.2, and Trail of Bits' security plugins: `insecure-defaults`, `differential-review`, `spec-to-code-compliance` and `supply-chain-risk-auditor`), which needs Claude Code 2.1.324 or later. `tests/unit/pins.test.mjs` checks the pins, and that every plugin turned on comes from a pinned marketplace. To move a pin, read what changed between the two commits first. `npm run check` also fails when the Worker's dependencies (the packages it ships, from `package-lock.json`) differ from the ones last audited (`worker/audited-dependencies.json`): so a Dependabot update to Better Auth waits until Trail of Bits' `supply-chain-risk-auditor` has looked at it and `node scripts/check-deps.mjs --record` has recorded it. Its report goes in `~/security-audit-skill/`, outside this repo.
