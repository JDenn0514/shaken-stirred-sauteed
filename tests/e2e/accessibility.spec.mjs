// Automated accessibility scan (axe) of each page, in light and dark mode,
// against WCAG 2.1 A and AA, and 2.2 for the editor. It catches things like
// low colour contrast and missing labels; it can't judge everything, so it's a
// floor, not a guarantee.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { test, expect, onMenu, signIn, signInAsMember, COOKBOOK, EDITOR_INDEX } from "./fixtures.mjs";
import { ROLLS, CHICKEN, NOODLES, readRecipe } from "./intake-samples.mjs";

// Save is off until something changes, so the saving states change a step first.
async function changeThenSave(page) {
  await editorPreview(page).getByRole("button", { name: "Edit step 1" }).click();
  await page.getByLabel("Step", { exact: true }).fill("Season the pork well.");
  await page.getByRole("button", { name: "Save" }).click();
}

const PAGES = [
  ["welcome page", "index.html", (page) => expect(page.locator('[data-count="all"]')).toHaveText("all 6")],
  ["index page", "recipes.html", (page) => expect(page.locator("#count")).toHaveText("6 recipes")],
  // A member's cookbook (tests/e2e/cookbook.spec.mjs), with the switch to Jacob's.
  ["index page, a member's cookbook", "recipes.html", (page) => expect(page.locator("#count")).toHaveText("2 recipes"), null, member()],
  ["index page, a member's cookbook, empty", "recipes.html", (page) => expect(page.getByText("Your cookbook is empty.")).toBeVisible(), null, member("empty")],
  ["welcome page, a member's cookbook, empty", "index.html", (page) => expect(page.getByText("Your cookbook is empty.")).toBeVisible(), null, member("empty")],
  ["index page with a filter open", "recipes.html?cat=cooking&cuisine=mexican", async (page) => {
    await page.locator("#filters").getByRole("button", { name: /^Cuisine/ }).click();
    const sheet = page.getByRole("dialog", { name: "Cuisine" });
    await expect(sheet).toBeVisible();
    // Scan the panel once it has faded in, not halfway.
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  }],
  ["recipe page", "recipe.html?r=pork-carnitas", (page) => expect(page.getByRole("heading", { level: 1 })).toBeVisible()],
  ["recipe page part-way through", "recipe.html?r=pork-carnitas", async (page) => {
    await page.getByRole("checkbox").first().check();
    await page.locator("ol.steps li").first().click();
    await expect(page.locator(`ol.steps li[aria-current="step"]`)).toHaveCount(1);
  }],
  ["recipe page in prep-first order, part-way through the prep", "recipe.html?r=veg-stir-fry", async (page) => {
    await expect(page.getByRole("switch", { name: "Prep first" })).toBeChecked();
    await page.locator("ol.steps li").first().click();
    await expect(page.locator(`ol.steps li[aria-current="step"]`)).toHaveCount(1);
  }],
  ["recipe page as written, with its Prep first switch off", "recipe.html?r=veg-stir-fry", async (page) => {
    await page.getByRole("switch", { name: "Prep first" }).click();
    await expect(page.getByRole("switch", { name: "Prep first" })).not.toBeChecked();
  }],
  ["cook mode in the prep stage", "recipe.html?r=veg-stir-fry", async (page) => {
    await page.getByRole("button", { name: "Start cooking" }).click();
    await expect(cook(page).getByTestId("step-label")).toHaveText("Prep · Step 1 of 6");
  }],
  ["cocktail recipe", "recipe.html?r=daiquiri", (page) => expect(page.getByRole("heading", { level: 1 })).toBeVisible()],
  // A member's own recipe (tests/e2e/member-recipe.spec.mjs): no Edit or menu button yet.
  ["recipe page, a member's recipe", "recipe.html?mine=daiquiri", (page) => expect(page.getByRole("heading", { level: 1 })).toHaveText("My Daiquiri"), null, member()],
  // Add to my cookbook on Jacob's recipe (tests/e2e/add-to-cookbook.spec.mjs): offered, and once already added.
  ["recipe page, Add to my cookbook", "recipe.html?r=chicken-tinga", (page) => expect(page.getByRole("button", { name: "Add to my cookbook", exact: true })).toBeVisible(), null, member()],
  ["recipe page, already in my cookbook", "recipe.html?r=chicken-tinga", (page) => expect(page.getByRole("link", { name: "In my cookbook", exact: true })).toBeVisible(), null, member("copied")],
  ["cook mode, before you start", "recipe.html?r=lemon-bars", async (page) => {
    await page.getByRole("button", { name: "Start baking" }).click();
    await expect(cook(page).getByRole("heading", { name: "Before you start" })).toBeVisible();
  }],
  ["cook mode on a step, an ingredient ticked and up next open", "recipe.html?r=lemon-bars", async (page) => {
    await page.getByRole("button", { name: "Start baking" }).click();
    await cookButton(page, "Next step").click();
    await cook(page).getByRole("checkbox").first().check();
    await cook(page).getByRole("button", { name: /^Up next/ }).click();
    await expect(cook(page).getByRole("button", { name: /^Up next/ })).toHaveAttribute("aria-expanded", "true");
  }],
  ["cook mode with a timer running", "recipe.html?r=lemon-bars", async (page) => {
    await toCrustBake(page);
    await cookButton(page, "Next step").click();
    await expect(cook(page).getByRole("timer")).toBeVisible();
  }],
  ["cook mode with a timer ringing", "recipe.html?r=lemon-bars", async (page) => {
    await toCrustBake(page);
    await page.clock.fastForward("16:00");
    await expect(cook(page).getByRole("button", { name: "+2 min" })).toBeVisible();
  }],
  ["cook mode, all done", "recipe.html?r=pork-carnitas", async (page) => {
    await page.getByRole("button", { name: "Start cooking" }).click();
    for (let i = 0; i < 5; i++) await cook(page).getByRole("button", { name: /^(Next step|Finish)$/ }).click();
    await expect(cook(page).getByRole("heading", { name: "All done" })).toBeVisible();
  }],
  ["cocktail cook mode", "recipe.html?r=daiquiri", async (page) => {
    await page.getByRole("button", { name: "Start mixing" }).click();
    await expect(cook(page)).toBeVisible();
  }],
  ["privacy page", "privacy.html", (page) => expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy")],
  // The Account page (tests/e2e/account.spec.mjs): a member's buttons, a wrong
  // phrase's message, the account deleted, the owner's invite list, and signed out.
  ["account page, a member", "account.html", (page) => expect(page.getByRole("button", { name: "Delete my account" })).toBeVisible(), null, member()],
  ["account page, a member who typed the wrong phrase", "account.html", async (page) => {
    await page.route("**/api/account/delete", (route) => route.fulfill({ status: COOKBOOK["not-deleted"].status, json: COOKBOOK["not-deleted"].body }));
    await page.getByLabel("Type “delete my account” to confirm").fill("delete");
    await page.getByRole("button", { name: "Delete my account" }).click();
    await expect(page.getByText(COOKBOOK["not-deleted"].body.error)).toBeVisible();
  }, null, member()],
  ["account page, the account deleted", "account.html", async (page) => {
    await page.route("**/api/account/delete", (route) => route.fulfill({ status: COOKBOOK.deleted.status, json: COOKBOOK.deleted.body }));
    await page.getByLabel("Type “delete my account” to confirm").fill("delete my account");
    await page.getByRole("button", { name: "Delete my account" }).click();
    await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
  }, null, member()],
  // The owner's: the invite list, a Remove's typed confirmation open with the
  // Worker's message for the wrong address, and an invite refused.
  ["account page, the owner", "account.html", (page) => expect(page.getByRole("list", { name: "Invited" }).getByRole("listitem")).toHaveCount(2), null, (page) => signIn(page, test.info().project.use.baseURL)],
  ["account page, the owner taking someone off the list", "account.html", async (page) => {
    await page.route("**/api/invites/remove", (route) => route.fulfill({ status: COOKBOOK["not-uninvited"].status, json: COOKBOOK["not-uninvited"].body }));
    await page.getByRole("button", { name: "Remove sam@example.com" }).click();
    await page.getByLabel("Type sam@example.com to confirm").fill("sam");
    await page.getByRole("button", { name: "Take sam@example.com off the list" }).click();
    await expect(page.getByText(COOKBOOK["not-uninvited"].body.error)).toBeVisible();
  }, null, (page) => signIn(page, test.info().project.use.baseURL)],
  ["account page, the owner's invite refused", "account.html", async (page) => {
    await page.route("**/api/invites/add", (route) => route.fulfill({ status: COOKBOOK["not-an-address"].status, json: COOKBOOK["not-an-address"].body }));
    await page.getByLabel("Email address to invite").fill("robin");
    await page.getByRole("button", { name: "Invite", exact: true }).click();
    await expect(page.getByText(COOKBOOK["not-an-address"].body.error)).toBeVisible();
  }, null, (page) => signIn(page, test.info().project.use.baseURL)],
  ["account page, signed out", "account.html", (page) => expect(page.getByText("Sign in to see your account.")).toBeVisible()],
  ["account page, after a session that has ended", "account.html",
    (page) => expect(page.getByRole("contentinfo").getByRole("link", { name: "Sign in with Google" })).toBeVisible(), null,
    signedIn((page) => page.route("**/api/me", (route) => route.fulfill({ status: 401, json: { error: "Sign in first." } })))],
  ["menu page, empty", "menu.html", (page) => expect(page.getByRole("heading", { level: 1 })).toHaveText("Let's make something")],
  ["menu page, searching", "menu.html?q=lemon", (page) => expect(page.getByRole("button", { name: "+ Add" })).toBeVisible()],
  // A member whose cookbook can't be reached (tests/e2e/member-menu.spec.mjs).
  ["menu page, a member's cookbook out of reach", "menu.html", (page) => expect(page.getByText(/^Couldn't reach your cookbook/)).toBeVisible(), null, async (page) => {
    await member()(page);
    await page.route("**/api/cookbook", (route) => route.abort("internetdisconnected"));
  }],
  ["menu page with dishes, a nested recipe and a make-ahead line", "menu.html", async (page) => {
    await expect(page.getByRole("region", { name: "Ahead of time" })).toBeVisible();
  }, ["roast-chicken", "green-beans", "slow-cake"]],
  ["menu page with a dish's menu open", "menu.html", async (page) => {
    await page.getByRole("button", { name: "Green Beans", exact: true }).click();
    await expect(page.getByRole("menu")).toBeVisible();
  }, ["roast-chicken", "green-beans"]],
  ["menu page asking what a recipe doesn't say", "menu.html", async (page) => {
    await expect(page.getByRole("region", { name: /the recipes don't say/ })).toBeVisible();
  }, ["mystery-stew"]],
  ["menu page with a step split by an answer", "menu.html", async (page) => {
    await expect(page.getByRole("region", { name: "Steps split by your answers" })).toBeVisible();
  }, ["cooling-buns"], (page) => page.addInitScript(() => localStorage.setItem("sss:answers:cooling-buns",
    JSON.stringify({ splits: { 1: { sentence: "Bake until deep golden.", wait: "25 min" } } })))],
  ["menu page when no order works", "menu.html", (page) => expect(page.getByRole("alert")).toBeVisible(), ["loop-a"]],
  ["recipe page on your menu, with its menu open", "recipe.html?r=lemon-bars", async (page) => {
    await page.getByRole("button", { name: /On your menu/ }).click();
    await expect(page.getByRole("menu")).toBeVisible();
  }, ["lemon-bars"]],
  ["index page with a recipe on your menu", "recipes.html", (page) => expect(page.getByText("On your menu")).toBeVisible(), ["lemon-bars"]],
  ["welcome page with a menu", "index.html", (page) => expect(page.getByRole("link", { name: "Your menu · 1 →" })).toBeVisible(), ["lemon-bars"]],
  ["menu cook mode, gathering", "menu.html", async (page) => {
    await startMenu(page);
    await expect(cook(page).getByRole("heading", { name: "Before you start" })).toBeVisible();
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode on a step", "menu.html", async (page) => {
    await startMenu(page, 1);
    await expect(cook(page).getByTestId("instruction")).toHaveText("Chop the parsley.");
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode on a wait", "menu.html", async (page) => {
    await startMenu(page, 6);
    await expect(cookButton(page, "Start 15 min timer")).toBeVisible();
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode on a wait, timer running", "menu.html", async (page) => {
    await startMenu(page, 6);
    await cookButton(page, "Start 15 min timer").click();
    await expect(cookButton(page, "Pause")).toBeVisible();
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode, the wait is up", "menu.html", async (page) => {
    await startMenu(page, 6);
    await cookButton(page, "Start 15 min timer").click();
    await page.clock.fastForward("15:01");
    await expect(cookButton(page, "Stop")).toBeVisible();
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode, the wait is up without its timer", "menu.html", async (page) => {
    await startMenu(page, 6);
    await page.clock.fastForward("15:01");
    await expect(page.getByRole("region", { name: "Cook mode" })).toContainText("Time's up. Go on to the next step when you're ready.");
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode with another timer ringing", "menu.html", async (page) => {
    await startMenu(page, 8);
    await page.clock.fastForward("40:01");
    await expect(cook(page).getByRole("timer", { name: "Roast Chicken" })).toContainText("Time's up.");
  }, ["roast-chicken", "green-beans"]],
  ["menu cook mode, plating up and all done", "menu.html", async (page) => {
    // 13: Next moves on from each wait early, so the beans follow the chicken
    // straight away, with no wait for a serve time planned at the start.
    await startMenu(page, 13);
    await expect(cook(page).getByRole("heading", { name: "Plate up the main" })).toBeVisible();
    await cookButton(page, "Finish").click();
    await expect(cook(page).getByRole("heading", { name: "All done" })).toBeVisible();
  }, ["roast-chicken", "green-beans"]],
  ["index page with your menu beside it", "recipes.html?cat=cooking", (page) => expect(page.getByRole("region", { name: "Your menu" }).getByRole("link", { name: "Pork Carnitas" })).toBeVisible(), ["pork-carnitas", "lemon-bars"]],
  ["index page on a phone with your menu open", "recipes.html", async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Your menu" }).click();
    await expect(page.getByRole("link", { name: "Your menu →" })).toBeVisible();
  }, ["pork-carnitas", "lemon-bars"]],
  ["recipe intake, before reading", "intake.html", (page) => expect(page.getByRole("button", { name: "Read the recipe" })).toBeVisible()],
  ["recipe intake with questions, guesses and checks", "intake.html", (page) => readRecipe(page, CHICKEN, "Cooking")],
  ["recipe intake, finished and copied", "intake.html", async (page) => {
    await readRecipe(page, ROLLS, "Baking");
    await page.getByRole("button", { name: "Use this time" }).click();
    await page.getByRole("button", { name: "Copy recipe" }).click();
    await expect(page.getByLabel("Recipe file")).toBeVisible();
  }],
  ["recipe intake offering an unfinished review back", "intake.html", async (page) => {
    await readRecipe(page, ROLLS, "Baking");
    await page.reload();
    await expect(page.getByRole("button", { name: "Carry on" })).toBeVisible();
  }],
  ["recipe intake in prep-first order", "intake.html", async (page) => {
    await readRecipe(page, NOODLES, "Cooking");
    await expect(page.getByRole("switch", { name: "Prep first" })).toBeChecked();
  }],
  ["recipe intake as written", "intake.html", async (page) => {
    await readRecipe(page, NOODLES, "Cooking");
    await page.getByRole("switch", { name: "Prep first" }).uncheck();
    await expect(page.getByRole("switch", { name: "Prep first" })).not.toBeChecked();
  }],
  ["recipe intake on a phone with the original open", "intake.html", async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await readRecipe(page, ROLLS, "Baking");
    await page.getByRole("button", { name: "Show the original" }).click();
    await expect(page.getByRole("button", { name: "Hide the original" })).toBeVisible();
  }],
  // From a recipe website or a PDF (tests/e2e/intake-import.spec.mjs)
  ["recipe intake with a website's recipe and its source", "intake.html", async (page) => {
    await page.getByRole("radio", { name: "Baking" }).check();
    await page.getByLabel("Recipe's web address").fill("https://kitchen.example/honey-oat-bars");
    await page.getByRole("button", { name: "Get the recipe" }).click();
    await expect(page.getByRole("region", { name: "Preview" }).getByRole("link", { name: "Sam Example, Example Kitchen" })).toBeVisible();
  }, null, signedIn((page) => page.route("**/api/fetch", (route) => route.fulfill({
    json: { html: readFileSync(new URL("../samples/recipe-page.html", import.meta.url), "utf8"), url: "https://kitchen.example/honey-oat-bars" },
  })))],
  ["recipe intake when a site refuses", "intake.html", async (page) => {
    await page.getByRole("radio", { name: "Cooking" }).check();
    await page.getByLabel("Recipe's web address").fill("https://refuses.example/recipe");
    await page.getByRole("button", { name: "Get the recipe" }).click();
    await expect(page.getByRole("alert")).toContainText("won't share");
  }, null, signedIn((page) => page.route("**/api/fetch", (route) => route.fulfill({
    status: 502, json: { error: "refuses.example won't share its pages with other sites. Open the recipe on that site, copy its text, and paste it below.", refused: true },
  })))],
  ["recipe intake with a PDF that has no text", "intake.html", async (page) => {
    await page.getByRole("radio", { name: "Baking" }).check();
    await page.getByLabel("Choose a PDF").setInputFiles(new URL("../samples/scanned.pdf", import.meta.url).pathname);
    await expect(page.getByRole("alert")).toContainText("no text");
  }],
  ["recipe page signed in, with Edit and Sign out in the footer", "recipe.html?r=pork-carnitas", async (page) => {
    await expect(page.getByRole("contentinfo").getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
  }, null, signedIn()],
  ["recipe intake signed in to an account that can't edit the site", "intake.html",
    (page) => expect(page.getByRole("contentinfo")).toContainText("This account can't edit this site."), null,
    signedIn((page) => page.route("**/api/me", (route) => route.fulfill({ json: { name: "A Friend", role: "owner", canEdit: false } })))],
  ["index page after a sign-out that failed", "recipes.html", async (page) => {
    await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("contentinfo").getByRole("status")).not.toBeEmpty();
  }, null, signedIn((page) => page.route("**/api/signout", (route) => route.abort("internetdisconnected")))],
  ["editor, signed out", "edit.html?r=pork-carnitas", (page) => expect(page.getByRole("heading", { name: "Sign in to edit" })).toBeVisible()],
  ["editor with a recipe", "edit.html?r=pork-carnitas", (page) => expect(editorPreview(page).getByRole("heading", { level: 1 })).toBeVisible(), null, editor],
  ["editor with a step open for editing", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Braise until tender." }).click();
    await expect(page.getByRole("button", { name: "Split here" })).toBeVisible();
  }, null, editor],
  ["editor with a step open that can be split at each time", "edit.html?r=garlic-soup", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 2" }).click();
    await expect(page.getByRole("button", { name: "Split at each time" })).toBeVisible();
  }, null, editor],
  ["editor with no notes or Before you start, inviting you in", "edit.html?r=old-fashioned",
    (page) => expect(editorPreview(page).getByRole("button", { name: "No notes yet. Add one" })).toBeVisible(), null, editor],
  ["editor with a note open for editing", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit note 1" }).click();
    await expect(page.getByRole("button", { name: "Add a note after this" })).toBeVisible();
  }, null, editor],
  ["editor with a step open in prep-first order, which can't be moved there", "edit.html?r=veg-stir-fry", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Heat the wok until it smokes." }).click();
    await expect(page.getByRole("button", { name: "Switch to As written to reorder" })).toBeVisible();
  }, null, editor],
  ["editor with the facts open: the yield, the times as printed, and the minutes", "edit.html?r=garlic-soup", async (page) => {
    await editorPreview(page).getByRole("button", { name: "45 min" }).click();
    await page.getByRole("form", { name: "Facts" }).getByLabel("Prep").fill("30");
    await page.getByRole("form", { name: "Facts" }).getByLabel("Total").fill("5");
    await expect(page.getByRole("form", { name: "Facts" })).toContainText("is less than");
  }, null, editor],
  ["editor with a cocktail's facts open", "edit.html?r=old-fashioned", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Rocks" }).click();
    await expect(page.getByRole("form", { name: "Facts" }).getByRole("group", { name: "The drink" })).toBeVisible();
  }, null, editor],
  ["editor pasting lines", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Paste ingredients" }).click();
    await expect(page.getByRole("dialog", { name: "Paste ingredients" })).toBeVisible();
  }, null, editor],
  ["editor with a plain-text ingredient open, which can be split", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "1 orange", exact: true }).click();
    await expect(page.getByRole("button", { name: "Split into amount and name" })).toBeVisible();
  }, null, editor],
  ["editor asking where to split a step", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 2" }).click();
    await page.getByRole("button", { name: "Split here" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Put the cursor where the new step starts." })).toBeVisible();
  }, null, editor],
  ["editor on a phone, typing in a line, the site header out of the way", "edit.html?r=lemon-bars", async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await editorPreview(page).getByRole("button", { name: "Edit step 2" }).press("Enter");
    await expect(page.locator(".site-header")).toBeHidden();
  }, null, editor],
  ["editor after a rename that also changed a step", "edit.html?r=lemon-bars", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit Butter" }).click();
    await page.getByLabel("Ingredient", { exact: true }).fill("Ghee");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Also updated step 1" })).toBeVisible();
  }, null, editor],
  ["editor after an undo, with Redo on", "edit.html?r=lemon-bars", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit Butter" }).click();
    await page.getByLabel("Ingredient", { exact: true }).fill("Ghee");
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: "Redo" })).toBeEnabled();
  }, null, editor],
  ["editor with a problem in an added prep step it isn't showing", "edit.html?r=veg-stir-fry", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Slice the peppers and mince the garlic." }).click();
    const fold = page.getByRole("group", { name: "For the lineup" });
    await fold.getByText(/^For the lineup/).click();
    await fold.getByLabel("Hands-on time").fill("soon");
    await fold.getByLabel("Hands-on time").press("Tab");
    await page.getByRole("button", { name: "Done" }).click();
    await editorPreview(page).getByRole("switch", { name: "Prep first" }).click();
    await expect(page.getByRole("button", { name: "Show prep first" })).toBeVisible();
  }, null, editor],
  ["editor showing check errors", "edit.html?r=lemon-bars", async (page) => {
    // An ingredient with no name is an error (a rename isn't: it carries through to the steps).
    await editorPreview(page).getByRole("button", { name: "8 tbsp Butter melted" }).click();
    await page.getByLabel("Ingredient", { exact: true }).fill("");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("region", { name: "Problems to fix" })).toBeVisible();
  }, null, editor],
  ["editor with Details open", "edit.html?r=garlic-bread", async (page) => {
    await page.getByText("Details", { exact: true }).click();
    await expect(page.getByLabel("Made by another recipe").first()).toBeVisible();
  }, null, editor],
  ["editor on a phone, a step open at full width, saying why During isn't offered", "edit.html?r=lemon-bars", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 4" }).press("Enter");
    const fold = page.getByRole("group", { name: "For the lineup" });
    await fold.locator("summary").click();
    await expect(fold).toContainText("isn't offered");
  }, null, async (page) => { await editor(page); await page.setViewportSize({ width: 390, height: 844 }); }],
  ["editor on a wide laptop, with the side rail open", "edit.html?r=salsa-verde", async (page) => {
    const rail = page.getByRole("complementary", { name: "Checks and details" });
    await rail.getByText(/things? to check/).click();
    await rail.getByText("Details", { exact: true }).click();
    await expect(rail.getByRole("region", { name: "To do" })).toBeVisible();
  }, null, async (page) => { await editor(page); await page.setViewportSize({ width: 1440, height: 900 }); }],
  ["editor asking before a drink moves out of Cocktails", "edit.html?r=old-fashioned", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Old Fashioned" }).first().press("Enter");
    await page.getByLabel("Section", { exact: true }).selectOption({ label: "Cooking" });
    await expect(page.getByRole("group", { name: "Move to Cooking?" })).toContainText("Glass: Rocks");
  }, null, editor],
  ["editor with a skip link showing", "edit.html?r=lemon-bars", async (page) => {
    await page.getByRole("navigation", { name: "Skip links" }).getByRole("link", { name: "Skip to the recipe" }).focus();
    await expect(page.getByRole("link", { name: "Skip to the recipe" })).toBeInViewport();
  }, null, editor],
  ["editor showing the keyboard shortcuts", "edit.html?r=lemon-bars", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 2" }).focus();
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  }, null, editor],
  ["editor with key ingredients narrowed and a drawing chosen", "edit.html?r=pork-carnitas", async (page) => {
    await page.getByText("Details", { exact: true }).click();
    await page.getByRole("searchbox", { name: "Find an ingredient" }).fill("lim");
    await expect(page.getByRole("group", { name: "Key ingredients" }).getByRole("checkbox")).toHaveCount(2);
    await page.getByRole("group", { name: "Drawing" }).getByRole("radio", { name: "Soup" }).check();
  }, null, editor],
  ["editor with no key ingredient matching", "edit.html?r=pork-carnitas", async (page) => {
    await page.getByText("Details", { exact: true }).click();
    await page.getByRole("searchbox", { name: "Find an ingredient" }).fill("zzz");
    await expect(page.getByRole("group", { name: "Key ingredients" })).toContainText("No");
  }, null, editor],
  ["editor with a step's lineup settings open", "edit.html?r=garlic-bread", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 2" }).click();
    const fold = page.getByRole("group", { name: "For the lineup" });
    await fold.getByLabel("Oven", { exact: true }).selectOption({ label: "At a temperature" });
    await expect(fold.getByLabel("Oven temperature")).toBeVisible();
  }, null, editor],
  ["editor with a step's Uses chips under group names", "edit.html?r=lemon-bars", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 3" }).click();
    const fold = page.getByRole("group", { name: "For the lineup" });
    await fold.getByText(/^For the lineup/).click();
    await expect(fold.getByRole("group", { name: "Filling", exact: true })).toBeVisible();
  }, null, editor],
  ["editor with a step's lineup settings open on a step with no wait", "edit.html?r=garlic-bread", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit step 3" }).click();
    const fold = page.getByRole("group", { name: "For the lineup" });
    await fold.getByText(/^For the lineup/).click();
    await fold.getByRole("checkbox", { name: "Done during an earlier step's wait" }).check();
    await expect(fold.getByRole("checkbox", { name: "It doesn't wait" })).toBeVisible();
  }, null, editor],
  ["editor with Millilitres added to an ingredient", "edit.html?r=garlic-bread", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit Baguette", exact: true }).click();
    await page.getByRole("button", { name: "Add ml" }).click();
    await expect(page.getByLabel("Millilitres")).toBeVisible();
  }, null, editor],
  ["editor asking before a move to another section", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Pork Carnitas" }).first().click();
    await page.getByLabel("Section", { exact: true }).selectOption({ label: "Cocktails" });
    await expect(page.getByRole("group", { name: "Move to Cocktails?" })).toBeVisible();
  }, null, editor],
  ["editor with its things to check folded", "edit.html?r=garlic-bread", (page) => expect(page.getByText("1 thing to check")).toBeVisible(), null, editor],
  ["editor with its to-do list open", "edit.html?r=garlic-bread", async (page) => {
    await page.getByText("1 thing to check").click();
    await expect(page.getByRole("region", { name: "To do" })).toBeVisible();
  }, null, editor],
  ["editor in prep-first order", "edit.html?r=veg-stir-fry", (page) => expect(editorPreview(page).getByRole("switch", { name: "Prep first" })).toBeChecked(), null, editor],
  ["editor after publishing", "edit.html?r=pork-carnitas", async (page) => {
    await changeThenSave(page);
    await expect(page.getByRole("link", { name: "See Pork Carnitas on the site" })).toBeVisible();
  }, null, editorSaving({ json: { slug: "pork-carnitas", title: "Pork Carnitas", sha: "1".repeat(40), commit: "c".repeat(40) } })],
  ["editor when the recipe changed since it was opened", "edit.html?r=pork-carnitas", async (page) => {
    await changeThenSave(page);
    await expect(page.getByRole("alert")).toBeVisible();
  }, null, editorSaving({ status: 409, json: { error: "This recipe changed since you opened it. Your changes are kept in this browser: reload to see the new version, then bring your changes back if you still want them." } })],
  ["editor with problems the Worker found, and sign in again", "edit.html?r=pork-carnitas", async (page) => {
    await changeThenSave(page);
    await expect(page.getByRole("alert")).toBeVisible();
  }, null, editorSaving({ status: 401, json: { error: "Your GitHub sign-in has expired. Sign in again." } })],
  ["editor's delete confirmation", "edit.html?r=pork-carnitas", async (page) => {
    await page.getByRole("button", { name: "Delete this recipe" }).click();
    await page.getByRole("dialog").getByLabel("Recipe name").fill("Pork Carnitas");
    await expect(page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true })).toBeEnabled();
  }, null, editor],
  ["editor's delete confirmation, refused", "edit.html?r=pork-carnitas", async (page) => {
    await page.getByRole("button", { name: "Delete this recipe" }).click();
    await page.getByRole("dialog").getByLabel("Recipe name").fill("Pork Carnitas");
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).not.toBeEmpty();
  }, null, editorSaving({ status: 409, json: { error: "This recipe changed since you opened it." } }, "delete")],
  ["editor after deleting", "edit.html?r=pork-carnitas", async (page) => {
    await page.getByRole("button", { name: "Delete this recipe" }).click();
    await page.getByRole("dialog").getByLabel("Recipe name").fill("Pork Carnitas");
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Deleted Pork Carnitas");
  }, null, editorSaving({ json: { slug: "pork-carnitas", title: "Pork Carnitas", commit: "c".repeat(40) } }, "delete")],
  ["editor with Delete off for a recipe another uses", "edit.html?r=garlic-butter",
    (page) => expect(page.getByRole("button", { name: "Delete this recipe" })).toBeDisabled(), null, editor],
  ["recipe intake signed in, ready to continue in the editor", "intake.html", async (page) => {
    await readRecipe(page, ROLLS, "Baking");
    await page.getByRole("button", { name: "Use this time" }).click();
    await expect(page.getByRole("link", { name: "Continue in the editor" })).toBeVisible();
  }, null, editor],
  // A new recipe from the intake, in the editor (tests/e2e/intake-to-editor.spec.mjs)
  ["editor with a new recipe: the reader's guesses and checks, and the original", "intake.html", (page) => newRecipe(page), null, editor],
  ["editor with a new recipe, an ingredient open for editing", "intake.html", async (page) => {
    await newRecipe(page);
    await editorPreview(page).getByRole("button", { name: "Edit bread flour" }).click();
    await expect(page.getByLabel("Amount")).toBeVisible();
  }, null, editor],
  ["editor with a new recipe on a phone, the original open", "intake.html", async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await newRecipe(page);
    await page.getByRole("button", { name: "Show the original" }).click();
    await expect(page.getByRole("button", { name: "Hide the original" })).toBeVisible();
  }, null, editor],
  ["editor with a new recipe whose title is taken", "intake.html", async (page) => {
    await newRecipe(page);
    await editorPreview(page).getByRole("button", { name: "Milk Rolls" }).click();
    await page.getByLabel("Title").fill("Pork Carnitas");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("region", { name: "Problems to fix" })).toBeVisible();
  }, null, editor],
  ["editor with a new recipe, an amount ticked Checked, and the first Save's reminder", "intake.html", async (page) => {
    await newRecipe(page);
    await editorPreview(page).getByRole("checkbox", { name: /^Checked/ }).first().check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Check the amounts?" })).toBeVisible();
  }, null, editor],
  ["editor with a new recipe, published", "intake.html", async (page) => {
    await newRecipe(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    // A new import's first Save names the amounts not ticked Checked.
    await page.getByRole("dialog", { name: "Check the amounts?" }).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("link", { name: "See Milk Rolls on the site" })).toBeVisible();
  }, null, editorSaving({ json: { slug: "milk-rolls", title: "Milk Rolls", sha: "1".repeat(40), commit: "c".repeat(40) } })],
  ["editor with a new recipe, a save refused", "intake.html", async (page) => {
    await newRecipe(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    // A new import's first Save names the amounts not ticked Checked.
    await page.getByRole("dialog", { name: "Check the amounts?" }).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
  }, null, editorSaving({ status: 409, json: { error: "There's already a recipe called recipes/milk-rolls.json. Open it in the editor to change it." } })],
  ["editor choosing how to start a new recipe", "edit.html?new", (page) => expect(page.getByRole("heading", { name: "Add a recipe" })).toBeVisible(), null, editor],
  ["editor with a blank recipe from scratch", "edit.html?new=cocktails", (page) => expect(page.getByRole("region", { name: "Problems to fix" })).toBeVisible(), null, editor],
  ["editor checking what's changed before a save", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Edit Kosher salt" }).click();
    await page.getByLabel("Amount", { exact: true }).fill("1 tbsp");
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog", { name: "Check what's changed" })).toBeVisible();
  }, null, editor],
  ["editor offering an unsaved draft back", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Pork Carnitas" }).click();
    await page.getByLabel("Title").fill("Carnitas, Edited");
    await page.getByRole("button", { name: "Done" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Bring back my changes" })).toBeVisible();
  }, null, editor],
  ["editor offering back a draft made before a newer save", "edit.html?r=pork-carnitas", async (page) => {
    await editorPreview(page).getByRole("button", { name: "Pork Carnitas" }).click();
    await page.getByLabel("Title").fill("Carnitas, Edited");
    await page.getByRole("button", { name: "Done" }).click();
    await page.evaluate(() => {
      const kept = JSON.parse(localStorage.getItem("sss:draft:pork-carnitas"));
      localStorage.setItem("sss:draft:pork-carnitas", JSON.stringify({ ...kept, base: "0".repeat(40) }));
    });
    await page.reload();
    await expect(page.getByText("The recipe has been saved since you made these changes")).toBeVisible();
  }, null, editor],
];

// Signed in: the hint cookie the Worker sets, and no cookbook, as the owner
// (the rest of /api/ is faked by the fixture),
// then anything else the page needs faked.
function signedIn(more = () => {}) {
  return async (page) => {
    await page.context().addCookies([{ name: "signed-in", value: "1", url: test.info().project.use.baseURL }]);
    await page.route("**/api/cookbook", (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
    await more(page);
  };
}

// Signed in as a member, with one of the cookbook's example answers.
function member(example = "list") {
  return (page) => signInAsMember(page, test.info().project.use.baseURL, example);
}

// The editor, signed in (faked), with the editor's test recipes in the index.
async function editor(page) {
  await signIn(page, test.info().project.use.baseURL);
  await page.route("**/recipes/index.json", (route) => route.fulfill({ json: EDITOR_INDEX }));
}
// The editor, with the Worker's POST /api/save (or /api/delete) answering `reply`.
function editorSaving(reply, what = "save") {
  return async (page) => {
    await editor(page);
    await page.route(`**/api/${what}`, (route) => route.fulfill(reply));
  };
}
function editorPreview(page) { return page.getByRole("region", { name: "Recipe preview" }); }
// Milk Rolls read on the intake, its question answered, then on to the editor.
async function newRecipe(page) {
  await readRecipe(page, ROLLS, "Baking");
  await page.getByRole("button", { name: "Use this time" }).click();
  await page.getByRole("link", { name: "Continue in the editor" }).click();
  await expect(editorPreview(page).getByRole("heading", { level: 1 })).toBeVisible();
}

function cook(page) { return page.getByRole("region", { name: "Cook mode" }); }
function cookButton(page, name) { return cook(page).getByRole("button", { name, exact: true }); }
// Starts cooking the menu (on a clock the test controls) and presses Next step
// that many times.
async function startMenu(page, nexts = 0) {
  await page.clock.install();
  await page.getByRole("button", { name: /^Start cooking/ }).click();
  for (let i = 0; i < nexts; i++) {
    const before = await cook(page).textContent();
    await cookButton(page, "Next step").click();
    await expect(cook(page)).not.toHaveText(before);
  }
}
// Lemon Bars step 2, with its 15-minute timer started (on a clock the test controls).
async function toCrustBake(page) {
  await page.clock.install();
  await page.getByRole("button", { name: "Start baking" }).click();
  await cookButton(page, "Next step").click();
  await cookButton(page, "Next step").click();
  await cook(page).getByRole("button", { name: "Start 15 min timer" }).click();
}

// One line per problem, so a failure reads as a to-do list.
const summarize = (violations) => violations.flatMap((v) =>
  v.nodes.map((n) => `${v.id} (${v.impact}): ${n.failureSummary.split("\n").slice(1).join(" ").trim()}\n    at ${n.target.join(" ")}`));

// Each page state is set up once and scanned in light mode, then in dark: the
// theme follows the system setting live, so switching it needs no reload.
// Reduced motion turns off the stylesheet's colour transitions, so the dark
// scan never catches a colour halfway through changing.
test.use({ colorScheme: "light", reducedMotion: "reduce" });

// The editor is also held to WCAG 2.2 (build step 27 in
// docs/specs/editor-redesign.md): its targets are at least 24px, among others.
const scan = async (page) => {
  const editing = new URL(page.url()).pathname.endsWith("/edit.html");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", ...(editing ? ["wcag22a", "wcag22aa"] : [])])
    .analyze();
  return summarize(violations);
};

// Elements marked hidden that a stylesheet rule shows anyway: screen readers
// and the page disagree about what's there. A sheet that's closing stays shown
// until it has slid away, so a state that closes one waits for its animations
// first (as "index page with a filter open" does when opening).
const hiddenButShown = (page) => page.locator("[hidden]").evaluateAll((els) =>
  els.filter((el) => getComputedStyle(el).display !== "none").map((el) => el.outerHTML.slice(0, 100)));

for (const [name, url, ready, menu, before] of PAGES) {
  test(`${name} has no detectable accessibility problems, in light or dark mode`, async ({ page }) => {
    if (menu) await onMenu(page, menu);
    if (before) await before(page);
    await page.goto(url);
    await ready(page);
    expect.soft(await hiddenButShown(page), "marked hidden, but shown").toEqual([]);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect.soft(await scan(page), "light mode").toEqual([]);

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await scan(page), "dark mode").toEqual([]);
  });
}
