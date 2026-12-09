// The lineup on a member's cookbook (docs/specs/multi-user-design.md, stories
// 55 to 57 and 11; issue #114). Signed in as a member, the menu picks from
// their cookbook, and a dish of theirs is kept on the device by its id,
// "mine:<slug>", so it's never mixed up with Jacob's recipe of the same name:
// the fake cookbook's "open-linked" example is their "Daiquiri Flight", made
// from their own "daiquiri", and the test recipes have Jacob's "Daiquiri".
// The Worker's answers are faked with its example answers (signInAsMember in
// fixtures.mjs).
import { test, expect, onMenu, signInAsMember } from "./fixtures.mjs";

const card = (page) => page.getByRole("region", { name: "Your menu" });
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("sss:lineup") || "null"));

test("the menu's search picks from my cookbook, not Jacob's recipes", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("menu.html");
  await page.getByRole("searchbox", { name: "Search recipes" }).fill("a");
  const row = page.getByRole("listitem").filter({ hasText: "Paloma" });
  await expect(row.getByRole("link", { name: /Paloma/ })).toHaveAttribute("href", "recipe.html?mine=paloma");
  await expect(page.getByRole("listitem").filter({ hasText: "Nana’s Meatballs" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Daiquiri" })).toHaveCount(0);
  await row.getByRole("button", { name: "+ Add" }).click();
  await expect(row.getByText("✓ Added")).toBeVisible();
  expect((await saved(page)).dishes).toEqual([{ slug: "mine:paloma" }]);
});

test("a dish of mine is planned with the recipes it's made from in my cookbook, not Jacob's of the same name", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await onMenu(page, ["mine:daiquiri-flight"]);
  await page.goto("menu.html");
  await card(page).getByRole("button", { name: "Daiquiri Flight", exact: true }).click();
  await expect(card(page).getByRole("menuitem", { name: "Open the recipe" })).toHaveAttribute("href", "recipe.html?mine=daiquiri-flight");
  await expect(card(page).getByRole("radiogroup", { name: "My Daiquiri" })).toBeVisible();
  await expect(card(page).getByRole("radiogroup", { name: "Daiquiri", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Start cooking/ })).toBeVisible();
});

// Security: the next person on a shared phone doesn't find the member's menu.
test("Sign out forgets the menu on this device, and takes it off the screen", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
  await onMenu(page, ["mine:daiquiri-flight", "lemon-bars"]);
  await page.goto("menu.html");
  await expect(card(page).getByRole("button", { name: "Daiquiri Flight", exact: true })).toBeVisible();
  await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Let's make something");
  await expect(page.getByText("Daiquiri Flight")).toHaveCount(0);
  expect(await saved(page)).toBeNull();
  // Searching now picks from Jacob's recipes.
  await page.getByRole("searchbox", { name: "Search recipes" }).fill("daiquiri");
  await expect(page.getByRole("link", { name: /^Daiquiri/ })).toHaveAttribute("href", "recipe.html?r=daiquiri");
});

test("my cookbook tapes the cards of my recipes on the menu, and the menu beside it opens mine", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInAsMember(page, baseURL);
  await onMenu(page, ["mine:paloma"]);
  await page.goto("recipes.html");
  const cardOf = (title) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
  await expect(cardOf("Paloma")).toContainText("On your menu");
  await expect(cardOf("Nana’s Meatballs")).not.toContainText("On your menu");
  const peek = page.getByRole("region", { name: "Your menu" });
  await expect(peek.getByRole("link", { name: "Paloma", exact: true })).toHaveAttribute("href", "recipe.html?mine=paloma");
});

test("on Jacob's recipes, the menu beside them still names and opens my dishes", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInAsMember(page, baseURL);
  await onMenu(page, ["mine:paloma", "lemon-bars"]);
  await page.goto("recipes.html?book=jacob");
  const peek = page.getByRole("region", { name: "Your menu" });
  await expect(peek.getByRole("link", { name: "Paloma", exact: true })).toHaveAttribute("href", "recipe.html?mine=paloma");
  await expect(peek.getByRole("link", { name: "Lemon Bars" })).toHaveAttribute("href", "recipe.html?r=lemon-bars");
});

// A member can still put one of Jacob's recipes on the menu from its page:
// the menu beside the search names it, and opens it, as it does theirs.
test("while searching, the menu beside the search names my dishes and Jacob's", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await signInAsMember(page, baseURL);
  await onMenu(page, ["mine:paloma", "lemon-bars"]);
  await page.goto("menu.html?q=");
  const peek = page.getByRole("region", { name: "Your menu" });
  await expect(peek.getByRole("link", { name: "Paloma", exact: true })).toHaveAttribute("href", "recipe.html?mine=paloma");
  await expect(peek.getByRole("link", { name: "Lemon Bars" })).toHaveAttribute("href", "recipe.html?r=lemon-bars");
});

// Offline, the service worker can still give Jacob's recipes, so the search
// picks from those, and the page says why, as the recipes page does.
test("when my cookbook can't be reached, the search picks from Jacob's recipes and says why", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/cookbook", (route) => route.abort("internetdisconnected"));
  await page.goto("menu.html");
  await expect(page.getByRole("status").filter({ hasText: "Couldn't reach your cookbook" })).toHaveText("Couldn't reach your cookbook, so these are Jacob's recipes. Check your connection and reload.");
  await page.getByRole("searchbox", { name: "Search recipes" }).fill("Daiquiri");
  await expect(page.getByRole("listitem").filter({ hasText: "Daiquiri" }).first()).toBeVisible();
});
