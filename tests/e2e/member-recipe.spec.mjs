// A member's recipe on the recipe page and in cook mode
// (docs/specs/multi-user-design.md, stories 26 to 29 and 54; issue #110). It
// opens at its own address, recipe.html?mine=<slug>, which never opens Jacob's
// recipe of the same name: the fake cookbook's "open" example is the member's
// own "daiquiri", and the test recipes have Jacob's. The Worker's answers are
// faked with its example answers (signInAsMember in fixtures.mjs).
import { test, expect, signInAsMember, COOKBOOK } from "./fixtures.mjs";

const mine = COOKBOOK.open.body.recipe;
const cook = (page) => page.getByRole("region", { name: "Cook mode" });
const next = (page) => cook(page).getByRole("button", { name: /^(Next step|Finish)$/ });
const stepLabel = (page) => cook(page).getByTestId("step-label");
const signOutAnswers = (page) => page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));

test.describe("a member's recipe page", () => {
  test("shows their own recipe, with its notes and source, not Jacob's of the same name", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine.title);
    await expect(page).toHaveTitle(`${mine.title} · Shaken, Stirred & Sautéed`);
    await expect(page.getByText("Taste before you strain.")).toBeVisible();
    await expect(page.getByText("Grandpa's notebook")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /White rum/ })).toBeVisible();
    // Jacob's is still at its own address.
    await page.goto("recipe.html?r=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Daiquiri");
  });

  // Edit opens the member's own recipe, never Jacob's of the same name
  // (member-saving.spec.mjs).
  test("has Edit for their own recipe", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine.title);
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveAttribute("href", "edit.html?mine=daiquiri");
  });

  // On the menu by its id, so Jacob's Daiquiri isn't on it too
  // (member-menu.spec.mjs).
  test("Add to menu puts their own recipe on the menu, not Jacob's of the same name", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await page.getByRole("button", { name: "+ Add to menu" }).click();
    await expect(page.getByRole("button", { name: /On your menu/ })).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("sss:lineup")).dishes)).toEqual([{ slug: "mine:daiquiri" }]);
    await page.goto("recipe.html?r=daiquiri");
    await expect(page.getByRole("button", { name: "+ Add to menu" })).toBeVisible();
  });

  test("one that isn't in their cookbook says so", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=negroni");
    await expect(page.getByText("Recipe not found.")).toBeVisible();
  });

  test("signed out, it asks you to sign in", async ({ page }) => {
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByText("Sign in to open the recipes in your cookbook.")).toBeVisible();
    await expect(page.getByRole("contentinfo").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  });

  test("without a connection, it says the cookbook couldn't be reached", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/cookbook/*", (route) => route.abort("internetdisconnected"));
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByText("Couldn't reach your cookbook. Check your connection and reload.")).toBeVisible();
  });
});

test.describe("cooking a member's recipe", () => {
  test("cook mode walks through it", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await page.getByRole("button", { name: "Start mixing" }).click();
    await expect(stepLabel(page)).toHaveText("Step 1 of 3");
    await next(page).click();
    await expect(cook(page).getByTestId("instruction")).toHaveText("Shake hard with ice.");
    await expect(page).toHaveURL(/recipe\.html\?mine=daiquiri#cook$/);
  });

  test("carries on when the connection drops once the recipe is open", async ({ page, baseURL, context }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine.title);
    await context.setOffline(true);
    await page.getByRole("button", { name: "Start mixing" }).click();
    await next(page).click();
    await cook(page).getByRole("button", { name: "Start 15 sec timer" }).click();
    await expect(cook(page).getByRole("timer", { name: "Step 2" })).toBeVisible();
    await next(page).click();
    await expect(stepLabel(page)).toHaveText("Step 3 of 3");
    await cook(page).getByRole("button", { name: "Close cook mode" }).click();
    await expect(page.locator("ol.steps li.done")).toHaveCount(2);
    await context.setOffline(false);
  });

  // Security: progress for a member's recipe is kept apart from Jacob's recipe
  // of the same name, so neither shows the other's ticks.
  test("its progress is its own, apart from Jacob's recipe of the same name", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await page.locator("ol.steps li", { hasText: "Chill the glass." }).click();
    await expect(page.locator("ol.steps li.done")).toHaveCount(1);
    await page.goto("recipe.html?r=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Daiquiri");
    await expect(page.locator("ol.steps li.done")).toHaveCount(0);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.locator("ol.steps li.done")).toHaveCount(1);
  });
});

// Security: Sign out forgets everything kept on the device for a member's
// recipe (its progress, the menu's answers about it, its timers), and takes
// the recipe off the screen. Jacob's recipes' progress is a visitor's own, and stays.
test("Sign out forgets a member's recipe on this device, and Jacob's progress stays", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await signOutAnswers(page);
  await page.goto("recipe.html?r=daiquiri");
  await page.locator("ol.steps li").first().click();
  await page.goto("recipe.html?mine=daiquiri");
  await page.evaluate(() => localStorage.setItem("sss:answers:mine:daiquiri", JSON.stringify({ ahead: true })));
  await page.locator("ol.steps li", { hasText: "Chill the glass." }).click();
  await page.getByRole("button", { name: "Start mixing" }).click();
  await cook(page).getByRole("button", { name: "Start 15 sec timer" }).click();
  await cook(page).getByRole("button", { name: "Close cook mode" }).click();

  await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: mine.title })).toHaveCount(0);
  await expect(page.getByText("Sign in to open the recipes in your cookbook.")).toBeVisible();
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(kept).not.toMatch(/mine:|My Daiquiri/);
  expect(Object.keys(JSON.parse(kept))).toContain("sss:progress:daiquiri");
});

// Security: a session the Worker has ended (expired, or taken off the invite
// list) is a sign-out too, so what's kept about a member's recipes is
// forgotten when a page finds out, as with the Sign out button.
test.describe("a session that has ended", () => {
  const kept = { "sss:progress:mine:daiquiri": JSON.stringify({ ing: [], steps: [0] }), "sss:progress:daiquiri": JSON.stringify({ ing: [], steps: [0] }),
    "sss:timers": JSON.stringify([{ id: "t1", slug: "mine:daiquiri", title: "My Daiquiri", step: 1, cue: "", ends: null, left: 9000, total: 15000 }]),
    "sss:lineup": JSON.stringify({ dishes: [{ slug: "mine:daiquiri" }, { slug: "daiquiri" }], ahead: { "mine:daiquiri": true }, aheadDone: { "mine:daiquiri": true } }) };
  const plant = (page) => page.addInitScript((k) => {
    if (sessionStorage.getItem("planted")) return;
    for (const [key, value] of Object.entries(k)) localStorage.setItem(key, value);
    sessionStorage.setItem("planted", "1");
  }, kept);
  const left = (page) => page.evaluate(() => JSON.stringify({ ...localStorage }));
  // Forgotten: the member's recipes, and their dishes on the menu. Kept:
  // Jacob's recipe's progress and his dishes on the menu (only Sign out
  // forgets the whole menu).
  const forgot = async (page) => {
    await expect.poll(() => left(page)).not.toMatch(/mine:|My Daiquiri/);
    const rest = JSON.parse(await left(page));
    expect(Object.keys(rest)).toContain("sss:progress:daiquiri");
    expect(JSON.parse(rest["sss:lineup"]).dishes).toEqual([{ slug: "daiquiri" }]);
  };
  const ended = (route) => route.fulfill({ status: 401, json: { error: "Sign in first." }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } });

  for (const [where, url, api] of [
    ["opening a member's recipe", "recipe.html?mine=daiquiri", "**/api/cookbook/*"],
    ["listing the cookbook", "recipes.html", "**/api/cookbook"],
    ["asking who's signed in", "intake.html", "**/api/me"],
  ]) {
    test(`found out ${where}, forgets the cookbook's recipes on this device`, async ({ page, baseURL }) => {
      await signInAsMember(page, baseURL);
      await page.route(api, ended);
      await plant(page);
      await page.goto(url);
      await forgot(page);
    });
  }

  // From tests/e2e/forget-laws.spec.mjs: a key the site doesn't have yet, and
  // a field the menu may gain, are forgotten too, without listing them; a
  // draft stays until Sign out, which asks about it first.
  test("forgets what's kept about a member's recipe wherever it's kept, but not a draft", async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("planted")) return;
      localStorage.setItem("sss:answers:lemon-bars", JSON.stringify("mine:paloma"));
      localStorage.setItem("sss:lineup", JSON.stringify({ dishes: [{ slug: "daiquiri" }, { slug: "mine:paloma" }], notes: { "mine:paloma": "x", daiquiri: "y" } }));
      localStorage.setItem("sss:draft:mine:paloma", JSON.stringify({ recipe: { title: "Paloma" } }));
      sessionStorage.setItem("planted", "1");
    });
    await page.goto("index.html");
    await expect.poll(() => page.evaluate(() => ({ ...localStorage }))).toEqual({
      "sss:lineup": JSON.stringify({ dishes: [{ slug: "daiquiri" }], notes: { daiquiri: "y" } }),
      "sss:draft:mine:paloma": JSON.stringify({ recipe: { title: "Paloma" } }),
    });
  });

  // Another tab found out: this one takes the recipe off the screen, so a tick
  // can't keep anything of it on the device again.
  test("found out in another tab, an open member's recipe is taken off the screen", async ({ context, page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine.title);
    const other = await context.newPage();
    await other.route("**/api/cookbook", ended);
    await other.goto("recipes.html");
    await expect(page.getByText("Sign in to open the recipes in your cookbook.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
  });

  // The session and its hint cookie ran out while the phone was put away, so
  // no page gets a 401: any page opened signed out forgets them instead.
  for (const url of ["index.html", "recipe.html?r=daiquiri"]) {
    test(`ran out unseen, ${url} forgets the cookbook's recipes when opened signed out`, async ({ page }) => {
      await plant(page);
      await page.goto(url);
      await forgot(page);
    });
  }
});

// Back after Sign out: the browser can bring back a page exactly as it was
// left (the back/forward cache), which didn't hear the Sign out. Shown again
// signed out, it takes the member's things off the screen.
test.describe("shown again from the back/forward cache after Sign out", () => {
  const restored = async (page) => {
    await page.context().clearCookies({ name: "signed-in" });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  };

  test("a member's recipe isn't shown", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.goto("recipe.html?mine=daiquiri");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine.title);
    await restored(page);
    await expect(page.getByText("Sign in to open the recipes in your cookbook.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
  });

  for (const [url, theirs] of [["recipes.html", "Paloma"], ["index.html", "Browse all 2 recipes"]]) {
    test(`their cookbook isn't shown on ${url}`, async ({ page, baseURL }) => {
      await signInAsMember(page, baseURL);
      await page.goto(url);
      await expect(page.getByText(theirs)).toBeVisible();
      await restored(page);
      await expect(page.getByText(theirs)).toHaveCount(0);
    });
  }
});
