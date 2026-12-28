// A session that ends while a page is open (it ran out, or the member was
// taken off the invite list): the page finds out from the Worker's 401, and
// its footer changes from "Sign out" to the ways back in, without a reload.
// What the footer shows when /api/me itself answers 401 is in sign-in.spec.mjs.
import { test, expect, signIn, signInAsMember } from "./fixtures.mjs";

const footer = (page) => page.getByRole("contentinfo");
const google = (page) => footer(page).getByRole("link", { name: "Sign in with Google" });
const signOut = (page) => footer(page).getByRole("button", { name: "Sign out" });

// The Worker's answer once the session has ended, which clears the hint cookie.
const ended = (error = "Sign in first.") => (route) =>
  route.fulfill({ status: 401, json: { error }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } });

async function offersBothWaysIn(page) {
  const { pathname, search } = new URL(page.url());
  const back = encodeURIComponent(pathname + search);
  await expect(google(page)).toHaveAttribute("href", `/api/signin?provider=google&return=${back}`);
  await expect(footer(page).getByRole("link", { name: "Owner sign-in" })).toHaveAttribute("href", `/api/signin?return=${back}`);
  await expect(signOut(page)).toHaveCount(0);
}

for (const [what, url, api] of [
  ["the welcome page's cookbook", "index.html", "**/api/cookbook"],
  ["the recipes page's cookbook", "recipes.html", "**/api/cookbook"],
  ["a member's recipe", "recipe.html?mine=daiquiri", "**/api/cookbook/*"],
  ["the menu's cookbook", "menu.html", "**/api/cookbook"],
]) {
  test(`${what} finds the session has ended: the footer offers both ways back in`, async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route(api, ended());
    await page.goto(url);
    await offersBothWaysIn(page);
  });
}

test("Add to my cookbook finds the session has ended: the footer offers both ways back in", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/cookbook/add", ended());
  await page.goto("recipe.html?r=chicken-tinga");
  await page.getByRole("button", { name: "Add to my cookbook", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sign in to add recipes to your cookbook." })).toBeVisible();
  await offersBothWaysIn(page);
});

test("the intake's Get the recipe finds the session has ended: “Sign in” is at the bottom of the page, as it says", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/fetch", ended());
  await page.goto("intake.html");
  await expect(footer(page)).toContainText("Signed in as A Member");
  await page.getByRole("radio", { name: "Baking" }).check();
  await page.getByLabel("Recipe's web address").fill("https://kitchen.example/honey-oat-bars");
  await page.getByRole("button", { name: "Get the recipe" }).click();
  await expect(page.getByRole("form", { name: "Add a recipe" }).getByRole("alert")).toContainText("“Sign in” is at the bottom of the page");
  await offersBothWaysIn(page);
});

for (const [what, url, api] of [
  ["opening a recipe", "edit.html?mine=daiquiri", "**/api/cookbook/*"],
  ["listing the cookbook for it", "edit.html?mine=daiquiri", "**/api/cookbook"],
  ["starting from scratch", "edit.html?new=cooking", "**/api/cookbook"],
]) {
  test(`the editor, ${what}, finds the session has ended: it says to sign in again, not to check the connection`, async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route(api, ended());
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in again");
    await offersBothWaysIn(page);
  });
}

test("a member's refused save: the footer offers both ways back in, and the change is kept", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/cookbook/save", ended());
  await page.goto("edit.html?mine=daiquiri");
  await page.getByRole("region", { name: "Recipe preview" }).getByRole("button", { name: "My Daiquiri" }).click();
  await page.getByLabel("Title").fill("Daiquiri, My Way");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").getByRole("link", { name: "Sign in again" })).toBeVisible();
  await offersBothWaysIn(page);
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("sss:draft:mine:daiquiri")));
  expect(draft.recipe.title).toBe("Daiquiri, My Way");
});

test("the owner's refused save, when only their GitHub sign-in has expired: the footer offers Sign in again", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.route("**/api/save", ended("Your GitHub sign-in has expired. Sign in again."));
  await page.goto("edit.html?r=pork-carnitas");
  await page.getByRole("region", { name: "Recipe preview" }).getByRole("button", { name: "Pork Carnitas" }).click();
  await page.getByLabel("Title").fill("Crispy Carnitas");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(footer(page).getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/api/signin?return=%2Fedit.html%3Fr%3Dpork-carnitas");
  await expect(google(page)).toHaveCount(0);
  await expect(signOut(page)).toHaveCount(0);
});

test("the Account page's download finds the session has ended: the footer offers both ways back in", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/account/download", ended());
  await page.goto("account.html");
  await page.getByRole("button", { name: "Download my cookbook" }).click();
  await expect(page.getByText("Sign in first.")).toBeVisible();
  await offersBothWaysIn(page);
});

test("the owner's invite list finds the session has ended: it says to sign in, not to check the connection", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.route("**/api/invites", ended());
  await page.goto("account.html");
  await expect(page.getByText("Sign in to see the invite list.")).toBeVisible();
  await offersBothWaysIn(page);
});

test("found out in another tab, this one's footer offers both ways back in too", async ({ context, page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("privacy.html");
  await expect(signOut(page)).toBeVisible();
  const other = await context.newPage();
  await other.route("**/api/cookbook", ended());
  await other.goto("recipes.html");
  await offersBothWaysIn(page);
});

test("an answer about who's signed in that comes after the session ended doesn't bring Sign out back", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  let answer;
  await page.route("**/api/me", (route) => { answer = () => route.fulfill({ json: { name: "A Member", role: "member" } }); });
  await page.route("**/api/cookbook", ended());
  await page.goto("intake.html");
  await offersBothWaysIn(page);
  const answered = page.waitForResponse("**/api/me");
  await answer();
  await (await answered).finished();
  await page.evaluate(() => window.SSS.me);
  await offersBothWaysIn(page);
});

// Reached by keyboard: focus isn't dropped when the button under it goes.
test("focus on Sign out moves to Sign in with Google when the session is found to have ended", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  let answer;
  await page.route("**/api/cookbook", (route) => { answer = () => ended()(route); });
  await page.goto("recipes.html");
  await expect.poll(() => typeof answer).toBe("function");
  await signOut(page).focus();
  await answer();
  await expect(google(page)).toBeFocused();
});

test("focus on Privacy stays there when the session is found to have ended", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  let answer;
  await page.route("**/api/cookbook", (route) => { answer = () => ended()(route); });
  await page.goto("recipes.html");
  await expect.poll(() => typeof answer).toBe("function");
  await footer(page).getByRole("link", { name: "Privacy" }).focus();
  await answer();
  await offersBothWaysIn(page);
  await expect(footer(page).getByRole("link", { name: "Privacy" })).toBeFocused();
});

// Cooking a menu in one tab, the owner saves in another: only GitHub's
// sign-in has expired, so nothing is forgotten and cook mode stays open.
test("the owner's GitHub sign-in expiring in one tab leaves the others alone", async ({ context, page, baseURL }) => {
  await signIn(page, baseURL);
  await page.goto("recipes.html");
  await page.evaluate(() => window.SSS.onCookbookGone(() => { document.title = "gone"; }));
  const other = await context.newPage();
  await other.route("**/api/me", ended("Your GitHub sign-in has expired. Sign in again."));
  await other.route("**/api/cookbook", (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
  await other.goto("intake.html");
  await expect(footer(other).getByRole("link", { name: "Sign in again" })).toBeVisible();
  await expect(signOut(page)).toBeVisible();
  await expect(page).not.toHaveTitle("gone");
});

test("the owner, who has no cookbook, stays signed in", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.goto("recipes.html");
  await page.waitForLoadState("networkidle");
  await expect(signOut(page)).toBeVisible();
});
