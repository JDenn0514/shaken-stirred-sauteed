// A member's cookbook on the welcome and recipes pages (docs/specs/multi-user-design.md,
// "My cookbook", stories 22 to 25): their own recipes when signed in, a switch
// to Jacob's and back, and what to do first when it's empty. The cookbook is
// faked with the Worker's example answers (signInAsMember in fixtures.mjs);
// the list's rules are unit tests (tests/unit/recipe-list.test.mjs).
import { test, expect, signIn, signInAsMember, COOKBOOK } from "./fixtures.mjs";

const titles = (page) => page.locator("#grid h2");
const whose = (page) => page.getByRole("navigation", { name: "Whose recipes" });

test.describe("a member's recipes page", () => {
  test("shows their cookbook, each recipe at its own address", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipes.html");
    await expect(titles(page)).toHaveText(["Nana’s Meatballs", "Paloma"]);
    await expect(page.locator("#count")).toHaveText("2 recipes");
    await expect(whose(page).getByRole("link", { name: "My cookbook" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: /Paloma/ })).toHaveAttribute("href", "recipe.html?mine=paloma");
  });

  test("searches and sorts their cookbook as on Jacob's", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipes.html");
    await page.getByRole("searchbox", { name: "Search recipes" }).fill("grapefruit");
    await expect(titles(page)).toHaveText(["Paloma"]);
    await page.getByRole("searchbox", { name: "Search recipes" }).fill("");
    await page.getByLabel("Sort").selectOption("new");
    await expect(titles(page)).toHaveText(["Paloma", "Nana’s Meatballs"]);
    await page.locator('#tabs [data-cat="cocktails"]').click();
    await expect(titles(page)).toHaveText(["Paloma"]);
  });

  test("switches to Jacob's recipes and back in one tap", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipes.html");
    await whose(page).getByRole("link", { name: "Jacob's recipes" }).click();
    await expect(page).toHaveURL(/recipes\.html\?book=jacob$/);
    await expect(page.locator("#count")).toHaveText("6 recipes");
    await expect(whose(page).getByRole("link", { name: "Jacob's recipes" })).toHaveAttribute("aria-current", "page");
    // Jacob's recipes open at their usual address.
    await expect(page.getByRole("link", { name: /Daiquiri/ })).toHaveAttribute("href", "recipe.html?r=daiquiri");
    // Picking a section keeps you on Jacob's.
    await page.locator('#tabs [data-cat="baking"]').click();
    await expect(page).toHaveURL(/\?book=jacob&cat=baking$/);
    await whose(page).getByRole("link", { name: "My cookbook" }).click();
    await expect(page.locator("#count")).toHaveText("2 recipes");
  });

  test("Clear filters on Jacob's recipes stays on Jacob's", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipes.html?book=jacob&q=zzzz");
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page.locator("#count")).toHaveText("6 recipes");
    await expect(page).toHaveURL(/recipes\.html\?book=jacob$/);
  });

  // A slow connection: Sign out finishes before the cookbook arrives, which
  // must then not be drawn on the signed-out page.
  test("a cookbook that arrives after Sign out isn't shown", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/cookbook", async (route) => { await held; await route.fulfill({ json: COOKBOOK.list.body }); });
    await page.goto("recipes.html");
    await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator("#count")).toHaveText("6 recipes");
    release();
    await page.waitForTimeout(300);
    await expect(page.getByText("Paloma")).toHaveCount(0);
    await expect(page.locator("#count")).toHaveText("6 recipes");
  });

  test("an empty cookbook says what to do first", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL, "empty");
    await page.goto("recipes.html");
    await expect(page.getByText("Your cookbook is empty.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Add a recipe" })).toHaveAttribute("href", "intake.html");
    await page.getByRole("link", { name: "Browse Jacob's recipes" }).click();
    await expect(page.locator("#count")).toHaveText("6 recipes");
  });

  // Offline, the service worker can still give Jacob's recipes, so the page
  // shows them, and says why. The owner, whose recipes they are, gets the same.
  test("when the cookbook can't be reached, shows Jacob's recipes and says why", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/cookbook", (route) => route.abort("internetdisconnected"));
    await page.goto("recipes.html");
    await expect(page.getByRole("status").filter({ hasText: "Couldn't reach your cookbook" })).toHaveText("Couldn't reach your cookbook, so these are Jacob's recipes. Check your connection and reload.");
    await expect(page.locator("#count")).toHaveText("6 recipes");
  });

  test("Sign out takes the cookbook off the page", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    await page.goto("recipes.html");
    await expect(titles(page)).toHaveText(["Nana’s Meatballs", "Paloma"]);
    await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator("#count")).toHaveText("6 recipes");
    await expect(page.getByText("Paloma")).toHaveCount(0);
    await expect(whose(page)).toHaveCount(0);
  });
});

test.describe("a member's welcome page", () => {
  test("counts their cookbook, and switches to Jacob's", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("index.html");
    await expect(page.getByRole("link", { name: "Browse all 2 recipes" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Cocktails/ })).toContainText("1 recipe");
    await whose(page).getByRole("link", { name: "Jacob's recipes" }).click();
    await expect(page).toHaveURL(/index\.html\?book=jacob$/);
    await expect(page.getByRole("link", { name: "Browse all 6 recipes" })).toHaveAttribute("href", "recipes.html?book=jacob");
    await expect(page.getByRole("link", { name: /^Baking/ })).toHaveAttribute("href", "recipes.html?book=jacob&cat=baking");
    await whose(page).getByRole("link", { name: "My cookbook" }).click();
    await expect(page.getByRole("link", { name: "Browse all 2 recipes" })).toHaveAttribute("href", "recipes.html");
  });

  test("when the cookbook can't be reached, counts Jacob's recipes and says why", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/cookbook", (route) => route.abort("internetdisconnected"));
    await page.goto("index.html");
    await expect(page.getByRole("status").filter({ hasText: "Couldn't reach your cookbook" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Browse all 6 recipes" })).toBeVisible();
  });

  test("Sign out takes the cookbook's counts off the page", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    await page.goto("index.html");
    await expect(page.getByRole("link", { name: "Browse all 2 recipes" })).toBeVisible();
    await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Browse all 6 recipes" })).toBeVisible();
    await expect(whose(page)).toHaveCount(0);
  });

  test("a cookbook that arrives after Sign out isn't counted", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/cookbook", async (route) => { await held; await route.fulfill({ json: COOKBOOK.list.body }); });
    await page.goto("index.html");
    await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Browse all 6 recipes" })).toBeVisible();
    release();
    await page.waitForTimeout(300);
    await expect(page.getByRole("link", { name: "Browse all 6 recipes" })).toBeVisible();
    await expect(whose(page)).toHaveCount(0);
  });

  test("an empty cookbook says what to do first", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL, "empty");
    await page.goto("index.html");
    await expect(page.getByText("Your cookbook is empty.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Browse Jacob's recipes" })).toHaveAttribute("href", "index.html?book=jacob");
  });
});

test.describe("everyone else", () => {
  for (const [who, setUp] of [["a visitor", async () => {}], ["the owner", signIn]]) {
    test(`${who} sees Jacob's recipes, with no switch`, async ({ page, baseURL }) => {
      await setUp(page, baseURL);
      await page.goto("recipes.html");
      await expect(page.locator("#count")).toHaveText("6 recipes");
      await expect(whose(page)).toHaveCount(0);
      await page.goto("index.html");
      await expect(page.getByRole("link", { name: "Browse all 6 recipes" })).toBeVisible();
      await expect(whose(page)).toHaveCount(0);
    });
  }
});

// Security: a member's recipes are kept in memory only, never on the device,
// where the next person on a shared phone could find them after Sign out.
test("nothing from the cookbook is kept on the device", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("recipes.html");
  await expect(titles(page)).toHaveText(["Nana’s Meatballs", "Paloma"]);
  await page.goto("index.html");
  await expect(page.getByRole("link", { name: "Browse all 2 recipes" })).toBeVisible();
  const kept = await page.evaluate(async () => JSON.stringify({
    local: { ...localStorage }, session: { ...sessionStorage },
    caches: "caches" in self ? await caches.keys() : [],
  }));
  expect(kept).not.toMatch(/Meatballs|Paloma|nanas-meatballs/);
});
