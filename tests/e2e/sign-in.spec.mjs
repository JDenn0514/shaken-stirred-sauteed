// Signing in (docs/specs/recipe-editor-plan.md, slice 5). The footer of every
// page has quiet "Sign in with Google" and "Owner sign-in" links, or "Sign out" when the signed-in hint
// cookie is there. The Worker's /api/ is faked here; the Worker itself is
// tested in worker/test.
import { test, expect } from "./fixtures.mjs";

const PAGES = ["index.html", "recipes.html", "recipe.html?r=pork-carnitas", "menu.html", "intake.html"];
const footer = (page) => page.getByRole("contentinfo");

// What the Worker sets on signing in: a readable cookie, nothing secret in it.
// Its cookbook answers as the owner's does, 404: a 401 would end the session.
const signedIn = async (page, baseURL) => {
  await page.context().addCookies([{ name: "signed-in", value: "1", url: baseURL }]);
  await page.route("**/api/cookbook", (route) => route.fulfill({ status: 404, json: { error: "Not found" } }));
};
// A fake GET /api/me.
const me = (page, status, json) => page.route("**/api/me", (route) => route.fulfill({ status, json }));

for (const path of PAGES) {
  // Members sign in with Google; the owner keeps GitHub (docs/specs/multi-user-design.md).
  test(`${path}: signed out, the footer has Sign in with Google and the owner's sign-in, both coming back to this page`, async ({ page }) => {
    await page.goto(path);
    const back = new URL(page.url());
    const google = footer(page).getByRole("link", { name: "Sign in with Google" });
    const owner = footer(page).getByRole("link", { name: "Owner sign-in" });
    await expect(google).toBeVisible();
    await expect(owner).toBeVisible();
    await expect(footer(page).getByRole("button", { name: "Sign out" })).toHaveCount(0);
    const toGoogle = new URL(await google.getAttribute("href"), page.url());
    expect(toGoogle.pathname).toBe("/api/signin");
    expect(toGoogle.searchParams.get("provider")).toBe("google");
    expect(toGoogle.searchParams.get("return")).toBe(back.pathname + back.search);
    const toGitHub = new URL(await owner.getAttribute("href"), page.url());
    expect(toGitHub.pathname).toBe("/api/signin");
    expect(toGitHub.searchParams.get("provider")).toBeNull();
    expect(toGitHub.searchParams.get("return")).toBe(back.pathname + back.search);
  });

  test(`${path}: signed in, the footer reads Sign out`, async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await me(page, 200, { name: "Jacob Dennen", role: "owner", canEdit: true });
    await page.goto(path);
    await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(footer(page).getByRole("link", { name: /sign.in/i })).toHaveCount(0);
  });
}

// The privacy page (privacy.html), linked from every footer, signed in or out.
for (const path of [...PAGES, "privacy.html"]) {
  test(`${path}: the footer links to the privacy page, signed out and signed in`, async ({ page, baseURL }) => {
    await page.goto(path);
    await expect(footer(page).getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "privacy.html");
    await signedIn(page, baseURL);
    await me(page, 200, { name: "Jacob Dennen", role: "owner", canEdit: true });
    await page.reload();
    await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(footer(page).getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "privacy.html");
  });
}

test("Sign out signs you out and the footer goes back to Sign in", async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  const signOuts = [];
  await page.route("**/api/signout", (route) => {
    signOuts.push(route.request().method());
    return route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } });
  });
  await page.goto("recipes.html");
  await footer(page).getByRole("button", { name: "Sign out" }).click();
  await expect(footer(page).getByRole("link", { name: "Sign in with Google" })).toBeFocused();
  expect(signOuts).toEqual(["POST"]);
  await page.reload();
  await expect(footer(page).getByRole("link", { name: "Sign in with Google" })).toBeVisible();
});

// What's kept while editing: a draft of a recipe on the site, a new recipe's
// draft (no title yet), and the intake's review of Milk Rolls.
const EDITING = {
  "sss:draft:pork-carnitas": JSON.stringify({ recipe: { title: "Pork Carnitas" } }),
  "sss:new:baking": JSON.stringify({ recipe: {} }),
  "sss:intake": JSON.stringify({ state: { recipe: { title: "Milk Rolls" } } }),
};
// A visitor's own, which signing out keeps; the menu ("sss:lineup") it forgets
// (member-menu.spec.mjs).
const OWN = { "sss:progress": "{}", "sss:answers": "{}" };
const store = (page, items) => page.evaluate((i) => { for (const [k, v] of Object.entries(i)) localStorage.setItem(k, v); }, items);
const stored = (page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));

test("with unsaved changes, Sign out asks first, naming them, then forgets them and the menu, and keeps the rest", async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true } }));
  await page.goto("recipes.html");
  await store(page, { ...OWN, ...EDITING, "sss:lineup": JSON.stringify({ dishes: [{ slug: "lemon-bars" }] }) });
  const asked = [];
  page.once("dialog", (d) => { asked.push(d.message()); d.accept(); });
  await footer(page).getByRole("button", { name: "Sign out" }).click();
  await expect(footer(page).getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  expect(asked).toEqual(["Signing out forgets your unsaved changes to Pork Carnitas, Milk Rolls and a new recipe on this device. Sign out anyway?"]);
  expect(await stored(page)).toEqual(OWN);
});

test("saying no to the question keeps you signed in, with your changes", async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  const signOuts = [];
  await page.route("**/api/signout", (route) => { signOuts.push(1); return route.fulfill({ json: { signedOut: true } }); });
  await page.goto("recipes.html");
  await store(page, EDITING);
  page.once("dialog", (d) => d.dismiss());
  await footer(page).getByRole("button", { name: "Sign out" }).click();
  await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(signOuts).toEqual([]);
  expect(await stored(page)).toEqual(EDITING);
});

test("a failed sign-out keeps the drafts", async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  await page.route("**/api/signout", (route) => route.abort("internetdisconnected"));
  await page.goto("recipes.html");
  await store(page, EDITING);
  page.once("dialog", (d) => d.accept());
  await footer(page).getByRole("button", { name: "Sign out" }).click();
  await expect(footer(page).getByRole("status")).toHaveText("Couldn't sign out. Check your connection and try again.");
  expect(await stored(page)).toEqual(EDITING);
});

test("a failed sign-out says so and stays signed in", async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  await page.route("**/api/signout", (route) => route.abort("internetdisconnected"));
  await page.goto("recipes.html");
  await footer(page).getByRole("button", { name: "Sign out" }).click();
  await expect(footer(page).getByRole("status")).toHaveText("Couldn't sign out. Check your connection and try again.");
  await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
});

test.describe("the Add recipe page says who's signed in", () => {
  test("an account that can edit the site", async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await me(page, 200, { name: "Jacob Dennen", role: "owner", canEdit: true });
    await page.goto("intake.html");
    await expect(footer(page)).toContainText("Signed in as Jacob Dennen");
    await expect(footer(page)).not.toContainText("can't edit");
  });

  test("an account that can't edit the site", async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await me(page, 200, { name: "A Friend", role: "owner", canEdit: false });
    await page.goto("intake.html");
    await expect(footer(page)).toContainText("Signed in as A Friend");
    await expect(footer(page)).toContainText("This account can't edit this site.");
  });

  test("a member: their name, and nothing about editing the site", async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await me(page, 200, { name: "Ana Invited", role: "member" });
    await page.goto("intake.html");
    await expect(footer(page)).toContainText("Signed in as Ana Invited.");
    await expect(footer(page)).not.toContainText("can't edit");
  });

  test("a sign-in that has run out asks you to sign in again", async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await me(page, 401, { error: "Your GitHub sign-in has expired. Sign in again." });
    await page.goto("intake.html");
    await expect(footer(page).getByRole("link", { name: "Sign in again" })).toBeVisible();
    await expect(footer(page).getByRole("button", { name: "Sign out" })).toHaveCount(0);
  });

  test("signed out, it doesn't ask the server", async ({ page }) => {
    const asked = [];
    page.on("request", (r) => r.url().includes("/api/") && asked.push(r.url()));
    await page.goto("intake.html");
    await expect(footer(page).getByRole("link", { name: "Sign in with Google" })).toBeVisible();
    expect(asked).toEqual([]);
  });
});

// The session ran out while the hint cookie stayed. The Worker can't say whose
// it was, so the footer offers a member and the owner their own way back in.
for (const path of ["account.html", "intake.html", "edit.html?mine=daiquiri"]) {
  test(`${path}: a session that has ended offers Sign in with Google and the owner's sign-in, both coming back to this page`, async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await me(page, 401, { error: "Sign in first." });
    await page.goto(path);
    const back = encodeURIComponent(`/${path}`);
    await expect(footer(page).getByRole("link", { name: "Sign in with Google" })).toHaveAttribute("href", `/api/signin?provider=google&return=${back}`);
    await expect(footer(page).getByRole("link", { name: "Owner sign-in" })).toHaveAttribute("href", `/api/signin?return=${back}`);
    await expect(footer(page).getByRole("button", { name: "Sign out" })).toHaveCount(0);
  });
}

test("other pages don't ask the server who's signed in", async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  const asked = [];
  page.on("request", (r) => r.url().includes("/api/") && asked.push(r.url()));
  await page.goto("recipe.html?r=pork-carnitas");
  await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Jacob's recipe asks for the cookbook, once, to offer a member Add to my
  // cookbook (add-to-cookbook.spec.mjs), and nothing else.
  expect(asked.map((u) => new URL(u).pathname)).toEqual(["/api/cookbook"]);
});
