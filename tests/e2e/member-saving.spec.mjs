// A member saving to their cookbook (docs/specs/multi-user-design.md, build
// step 5): the editor writing a recipe from scratch, editing one of theirs,
// deleting one by typing its name, and the intake's "Continue in the editor",
// all through the cookbook's routes (POST /api/cookbook/save and /delete),
// answered with the Worker's own example answers (tests/contract/cookbook.json).
import { test, expect, COOKBOOK, signInAsMember } from "./fixtures.mjs";
import { ROLLS, readRecipe } from "./intake-samples.mjs";

const preview = (page) => page.getByRole("region", { name: "Recipe preview" });
const bar = (page) => page.getByRole("region", { name: "Editing" });

// Answers POST /api/cookbook/<what> with one of the contract's examples (or a
// function of how many came before), and keeps each request's body.
async function fakeCookbook(page, what, example) {
  const sent = [];
  await page.route(`**/api/cookbook/${what}`, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    const { status, body } = COOKBOOK[typeof example === "function" ? example(sent.length) : example];
    return route.fulfill({ status, json: body });
  });
  return sent;
}

async function openMine(page, baseURL) {
  await signInAsMember(page, baseURL);
  await page.goto("edit.html?mine=daiquiri");
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("My Daiquiri");
}
async function retitle(page, from, to) {
  await preview(page).getByRole("button", { name: from }).click();
  await page.getByLabel("Title").fill(to);
  await page.getByRole("button", { name: "Done" }).click();
}

test("Edit on a member's recipe opens it in the editor, from their cookbook", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("recipe.html?mine=daiquiri");
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page).toHaveURL(/edit\.html\?mine=daiquiri$/);
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("My Daiquiri");
  await expect(bar(page)).toContainText("Editing · Cocktails");
});

test("Save puts the change in the cookbook at once, sending the version opened", async ({ page, baseURL }) => {
  const sent = await fakeCookbook(page, "save", "saved-again");
  await openMine(page, baseURL);
  await retitle(page, "My Daiquiri", "Daiquiri, My Way");
  await page.getByRole("button", { name: "Save" }).click();
  const said = page.getByRole("status").filter({ hasText: "Saved to your cookbook." });
  await expect(said).toBeVisible();
  await expect(said.getByRole("link", { name: "See Daiquiri, My Way in your cookbook" })).toHaveAttribute("href", "recipe.html?mine=daiquiri");
  expect(sent).toEqual([{ slug: "daiquiri", recipe: expect.objectContaining({ title: "Daiquiri, My Way" }), version: 1 }]);
  // The next save sends the version the Worker gave back.
  await retitle(page, "Daiquiri, My Way", "Daiquiri, Again");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].version).toBe(COOKBOOK["saved-again"].body.version);
});

test("a recipe changed on another device isn't overwritten, and the change is kept on this one", async ({ page, baseURL }) => {
  await fakeCookbook(page, "save", "changed");
  await openMine(page, baseURL);
  await retitle(page, "My Daiquiri", "Daiquiri, My Way");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toContainText("This recipe changed on another device since you opened it.");
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("sss:draft:mine:daiquiri")));
  expect(draft.recipe.title).toBe("Daiquiri, My Way");
  expect(draft.base).toBe(1);
});

test("a save refused for the day's limit says so, and the change is kept for tomorrow", async ({ page, baseURL }) => {
  await fakeCookbook(page, "save", "limit");
  await openMine(page, baseURL);
  await retitle(page, "My Daiquiri", "Daiquiri, My Way");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toContainText("You've saved or deleted 100 times today");
  await expect(page.getByRole("alert")).toContainText("Try again tomorrow.");
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("sss:draft:mine:daiquiri")));
  expect(draft.recipe.title).toBe("Daiquiri, My Way");
  // Still editing it, with nothing else broken.
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("Daiquiri, My Way");
});

test("a session that has ended sends a member back to Google to sign in, coming back here, and keeps the change", async ({ page, baseURL }) => {
  await openMine(page, baseURL);
  await page.route("**/api/cookbook/save", (route) => route.fulfill({ status: 401, json: { error: "Sign in first." } }));
  await retitle(page, "My Daiquiri", "Daiquiri, My Way");
  await page.getByRole("button", { name: "Save" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Your changes are kept in this browser.");
  await expect(alert.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/api/signin?provider=google&return=%2Fedit.html%3Fmine%3Ddaiquiri");
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("sss:draft:mine:daiquiri")));
  expect(draft.recipe.title).toBe("Daiquiri, My Way");
});

test("the linked-recipe picker offers only the member's cookbook", async ({ page, baseURL }) => {
  await openMine(page, baseURL);
  await page.getByText("Details", { exact: true }).click();
  const picker = page.getByRole("group", { name: "White rum", exact: true }).getByLabel("Made by another recipe");
  expect(await picker.locator("option").allInnerTexts()).toEqual(["Not made by a recipe", ...COOKBOOK.list.body.map((e) => e.title)]);
});

test("a member deletes one of their recipes by typing its name", async ({ page, baseURL }) => {
  const sent = await fakeCookbook(page, "delete", (n) => (n === 1 ? "linked" : "delete"));
  await openMine(page, baseURL);
  await page.getByRole("button", { name: "Delete this recipe" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete My Daiquiri?" });
  await expect(dialog).toContainText("This takes it out of your cookbook for good.");
  await dialog.getByLabel("Recipe name").fill("My Daiquiri");
  // Linked from another of theirs since the editor opened: refused, and why.
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(COOKBOOK.linked.body.error);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Deleted My Daiquiri");
  await expect(page.getByText("It's gone from your cookbook.")).toBeVisible();
  await expect(page.getByRole("link", { name: "My cookbook" })).toHaveAttribute("href", "recipes.html");
  expect(sent).toEqual([{ slug: "daiquiri", version: 1 }, { slug: "daiquiri", version: 1 }]);
});

test("a recipe from scratch is saved to the cookbook, and the editor carries on with it there", async ({ page, baseURL }) => {
  const sent = await fakeCookbook(page, "save", "save");
  await signInAsMember(page, baseURL);
  await page.goto("edit.html?new=cooking");
  await expect(bar(page)).toContainText("New recipe · give it a title");
  await preview(page).getByRole("button", { name: "Add a title" }).press("Enter");
  await page.getByLabel("Title").fill("Weeknight Dal");
  await page.getByRole("button", { name: "Done" }).press("Enter");
  await expect(bar(page)).toContainText("New recipe · will be saved to your cookbook");
  await preview(page).getByRole("button", { name: "Add ingredient" }).press("Enter");
  await page.getByLabel("Amount", { exact: true }).fill("1 cup");
  await page.getByLabel("Ingredient", { exact: true }).fill("Red lentils");
  await page.getByRole("button", { name: "Done" }).press("Enter");
  await preview(page).getByRole("button", { name: "Add step" }).press("Enter");
  await page.getByLabel("Step", { exact: true }).fill("Simmer until soft.");
  await page.getByRole("button", { name: "Done" }).press("Enter");
  await page.getByRole("button", { name: "Save" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Saved to your cookbook." })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toEqual({ slug: "weeknight-dal", recipe: expect.objectContaining({ title: "Weeknight Dal" }) });
  await expect(page).toHaveURL(/edit\.html\?mine=weeknight-dal$/);
  expect(await page.evaluate(() => localStorage.getItem("sss:new:cooking"))).toBeNull();
});

test("a new recipe can't take the name of one already in the cookbook", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("edit.html?new=cocktails");
  await preview(page).getByRole("button", { name: "Add a title" }).press("Enter");
  await page.getByLabel("Title").fill("Paloma");
  await page.getByRole("button", { name: "Done" }).press("Enter");
  await expect(page.getByRole("region", { name: "Problems to fix" })).toContainText("There's already a recipe called “paloma” in your cookbook");
});

test("the intake's Continue in the editor saves the recipe to the member's cookbook", async ({ page, baseURL }) => {
  const sent = await fakeCookbook(page, "save", "save");
  await signInAsMember(page, baseURL);
  await readRecipe(page, ROLLS, "Baking");
  await page.getByRole("button", { name: "Use this time" }).click();
  await expect(page.getByText("save it to your cookbook")).toBeVisible();
  await page.getByRole("link", { name: "Continue in the editor" }).click();
  await expect(page).toHaveURL(/edit\.html\?new$/);
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("Milk Rolls");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("dialog", { name: "Check the amounts?" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved to your cookbook." })).toBeVisible();
  expect(sent.map((s) => [s.slug, s.recipe.title, s.version])).toEqual([["milk-rolls", "Milk Rolls", undefined]]);
  expect(await page.evaluate(() => localStorage.getItem("sss:intake"))).toBeNull();
});
