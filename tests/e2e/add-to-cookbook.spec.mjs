// Add to my cookbook (docs/specs/multi-user-design.md, stories 44 to 53;
// issue #113): a member copies one of Jacob's recipes into their cookbook from
// its page. The Worker's answers are faked with its example answers
// (tests/contract/cookbook.json, checked against the real Worker): "add"
// copies Jacob's "chicken-tinga", "copied" is a cookbook that already has it.
import { test, expect, signIn, signInAsMember, COOKBOOK } from "./fixtures.mjs";

const button = (page) => page.getByRole("button", { name: "Add to my cookbook", exact: true });
const inCookbook = (page) => page.getByRole("link", { name: "In my cookbook", exact: true });
// Answers Add to my cookbook with one of COOKBOOK's examples, and keeps what was sent.
const addAnswers = async (page, example = "add") => {
  const sent = [];
  await page.route("**/api/cookbook/add", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: COOKBOOK[example].status, json: COOKBOOK[example].body });
  });
  return sent;
};

test.describe("Add to my cookbook", () => {
  test("copies Jacob's recipe, sending only its name, then links to the copy", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    const sent = await addAnswers(page);
    await page.goto("recipe.html?r=chicken-tinga");
    await button(page).click();
    await expect(inCookbook(page)).toHaveAttribute("href", "recipe.html?mine=chicken-tinga");
    await expect(page.getByRole("status").filter({ hasText: "Added to your cookbook." })).toBeVisible();
    await expect(inCookbook(page)).toBeFocused();
    await expect(button(page)).toHaveCount(0);
    expect(sent).toEqual([{ slug: "chicken-tinga" }]);
  });

  test("on a recipe already added, says so and opens the copy", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL, "copied");
    await page.goto("recipe.html?r=chicken-tinga");
    await expect(inCookbook(page)).toHaveAttribute("href", "recipe.html?mine=chicken-tinga");
    await expect(button(page)).toHaveCount(0);
    // Another of Jacob's recipes can still be added.
    await page.goto("recipe.html?r=pork-carnitas");
    await expect(button(page)).toBeVisible();
  });

  test("added from another device since the page opened, it says it was already there", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await addAnswers(page, "added-already");
    await page.goto("recipe.html?r=chicken-tinga");
    await button(page).click();
    await expect(inCookbook(page)).toHaveAttribute("href", "recipe.html?mine=chicken-tinga");
    await expect(page.getByRole("status").filter({ hasText: "Already in your cookbook." })).toBeVisible();
  });

  test("refused, it says why and the button stays", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await addAnswers(page, "limit");
    await page.goto("recipe.html?r=chicken-tinga");
    await button(page).click();
    await expect(page.getByRole("status").filter({ hasText: COOKBOOK.limit.body.error })).toBeVisible();
    await expect(button(page)).toBeEnabled();
    await expect(inCookbook(page)).toHaveCount(0);
  });

  test("without a connection, it says so and the button stays", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?r=chicken-tinga");
    await page.route("**/api/cookbook/add", (route) => route.abort("internetdisconnected"));
    await button(page).click();
    await expect(page.getByRole("status").filter({ hasText: "Couldn't reach your cookbook. Check your connection and try again." })).toBeVisible();
    await expect(button(page)).toBeEnabled();
  });

  test("isn't offered to a visitor, or on a member's own recipe", async ({ page, baseURL }) => {
    await page.goto("recipe.html?r=chicken-tinga");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Chicken Tinga");
    await expect(button(page)).toHaveCount(0);
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(COOKBOOK.open.body.recipe.title);
    await expect(button(page)).toHaveCount(0);
  });

  test("isn't offered to the owner", async ({ page, baseURL }) => {
    await signIn(page, baseURL);
    await page.goto("recipe.html?r=chicken-tinga");
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
    await expect(button(page)).toHaveCount(0);
  });

  test("signing out takes it away", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    await page.goto("recipe.html?r=chicken-tinga");
    await expect(button(page)).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(button(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Chicken Tinga");
  });

  test("signed out while the cookbook is being asked about, it isn't offered", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    let answer;
    await page.route("**/api/cookbook", (route) => { answer = () => route.fulfill({ json: COOKBOOK.list.body }); });
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    await page.goto("recipe.html?r=chicken-tinga");
    await expect.poll(() => typeof answer).toBe("function");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
    answer();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Chicken Tinga");
    await page.waitForLoadState("networkidle");
    await expect(button(page)).toHaveCount(0);
  });
});
