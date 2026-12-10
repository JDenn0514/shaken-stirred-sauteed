// The Account page (account.html; docs/specs/multi-user-design.md, "Leaving"):
// a member's Download my cookbook and Delete my account. The Worker is faked
// with its example answers (tests/contract/cookbook.json); the Worker itself
// is tested in worker/test/account.test.ts.
import { readFile } from "node:fs/promises";
import { COOKBOOK, expect, signIn, signInAsMember, test } from "./fixtures.mjs";

const footer = (page) => page.getByRole("contentinfo");

test("the footer links to the Account page when signed in, and not when signed out", async ({ page, baseURL }) => {
  await page.goto("recipes.html");
  await expect(footer(page).getByRole("link", { name: "Account" })).toHaveCount(0);
  await signInAsMember(page, baseURL);
  await page.reload();
  await expect(footer(page).getByRole("link", { name: "Account" })).toHaveAttribute("href", "account.html");
});

test("signed out, the page says to sign in", async ({ page }) => {
  await page.goto("account.html");
  await expect(page.getByText("Sign in to see your account.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download my cookbook" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete my account" })).toHaveCount(0);
});

// The hint cookie outlived the session: /api/me answers 401.
test("a session that has run out says to sign in, not to check the connection", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "signed-in", value: "1", url: baseURL }]);
  await page.goto("account.html");
  await expect(page.getByText("Sign in to see your account.")).toBeVisible();
  await expect(page.getByText("Couldn't load your account.")).toBeHidden();
});

test("the owner has no cookbook to download or account to delete here", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.goto("account.html");
  await expect(page.getByText("Your recipes are the site's public ones")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download my cookbook" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete my account" })).toHaveCount(0);
});

test("Download my cookbook saves one file of every recipe, slug to recipe", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("account.html");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download my cookbook" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("my-cookbook.json");
  expect(JSON.parse(await readFile(await download.path(), "utf8"))).toEqual(COOKBOOK.download.body);
});

test("Download my cookbook says so when it can't", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/account/download", (route) => route.abort("internetdisconnected"));
  await page.goto("account.html");
  await page.getByRole("button", { name: "Download my cookbook" }).click();
  await expect(page.getByText("Couldn't download your cookbook. Check your connection and try again.")).toBeVisible();
});

test("Download my cookbook says so when what comes back isn't the cookbook", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/account/download", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>Sign in to the Wi-Fi</p>" }));
  await page.goto("account.html");
  await page.getByRole("button", { name: "Download my cookbook" }).click();
  await expect(page.getByText("Couldn't download your cookbook. Check your connection and try again.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download my cookbook" })).toBeEnabled();
});

// What Delete my account sends, answered as the example `name` says.
function deleteAnswers(page, name) {
  const sent = [];
  page.route("**/api/account/delete", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: COOKBOOK[name].status, json: COOKBOOK[name].body });
  });
  return sent;
}

test("Delete my account with the wrong phrase shows the Worker's message, and stays signed in", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  const sent = deleteAnswers(page, "not-deleted");
  await page.goto("account.html");
  await page.getByLabel("Type “delete my account” to confirm").fill("delete");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText(COOKBOOK["not-deleted"].body.error)).toBeVisible();
  expect(sent).toEqual([{ confirm: "delete" }]);
  await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("Delete my account with the phrase deletes it, signs out and forgets the device, as Sign out does", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  const sent = deleteAnswers(page, "deleted");
  await page.goto("account.html");
  // What Sign out forgets: the menu, a draft, and what's kept about a member's recipe. Jacob's progress stays.
  await page.evaluate(() => {
    localStorage.setItem("sss:lineup", JSON.stringify({ dishes: [{ slug: "mine:paloma" }, { slug: "daiquiri" }] }));
    localStorage.setItem("sss:draft:paloma", JSON.stringify({ recipe: { title: "Paloma" } }));
    localStorage.setItem("sss:progress:mine:paloma", "[1]");
    localStorage.setItem("sss:progress:daiquiri", "[1]");
  });
  // An editor open in another tab hears it too, and starts again signed out.
  const other = await page.context().newPage();
  await other.goto("account.html");
  const heard = other.evaluate(() => new Promise((resolve) => window.SSS.onSignOut(() => resolve(true))));

  await page.getByLabel("Type “delete my account” to confirm").fill("Delete my account");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
  expect(sent).toEqual([{ confirm: "Delete my account" }]);
  await expect(footer(page).getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await expect(footer(page).getByRole("link", { name: "Account" })).toHaveCount(0);
  expect(await heard).toBe(true);
  expect((await page.context().cookies()).find((c) => c.name === "signed-in")).toBeUndefined();
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(["sss:progress:daiquiri"]);
});

test("Delete my account says so when it can't, and keeps everything", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.route("**/api/account/delete", (route) => route.abort("internetdisconnected"));
  await page.goto("account.html");
  await page.evaluate(() => localStorage.setItem("sss:lineup", JSON.stringify({ dishes: [{ slug: "daiquiri" }] })));
  await page.getByLabel("Type “delete my account” to confirm").fill("delete my account");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Couldn't delete your account. Check your connection and try again.")).toBeVisible();
  await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("sss:lineup"))).not.toBeNull();
});

test("Delete my account says so when what comes back isn't the Worker's answer, and keeps everything", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  // A Wi-Fi sign-in page answers 200 too, but nothing was deleted.
  await page.route("**/api/account/delete", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>Sign in to the Wi-Fi</p>" }));
  await page.goto("account.html");
  await page.evaluate(() => localStorage.setItem("sss:lineup", JSON.stringify({ dishes: [{ slug: "daiquiri" }] })));
  await page.getByLabel("Type “delete my account” to confirm").fill("delete my account");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Couldn't delete your account. Check your connection and try again.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeHidden();
  await expect(footer(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("sss:lineup"))).not.toBeNull();
});

// The owner's invite list (docs/specs/multi-user-design.md, "Invites"),
// answered with the Worker's examples: "invites" lists sam@example.com, who
// hasn't signed in, and contract@example.com, who has.
const invites = (page) => page.getByRole("list", { name: "Invited" });

// What the invite list's changes send, answered as the example `name` says.
function inviteAnswers(page, path, name) {
  const sent = [];
  page.route(`**/api/invites/${path}`, (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: COOKBOOK[name].status, json: COOKBOOK[name].body });
  });
  return sent;
}

test("a member doesn't see the invite list", async ({ page, baseURL }) => {
  await signInAsMember(page, baseURL);
  await page.goto("account.html");
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invites" })).toBeHidden();
  await expect(page.getByLabel("Email address to invite")).toBeHidden();
});

test("the owner sees who's invited and whether they've signed in", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.goto("account.html");
  await expect(page.getByRole("heading", { name: "Invites" })).toBeVisible();
  await expect(invites(page).getByRole("listitem")).toHaveText([/sam@example\.com\s*Hasn't signed in yet/, /contract@example\.com\s*Signed in/]);
});

test("the invite list says so when it can't load", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.route("**/api/invites", (route) => route.abort("internetdisconnected"));
  await page.goto("account.html");
  await expect(page.getByText("Couldn't load the invite list. Check your connection and reload the page.")).toBeVisible();
});

test("Invite puts an address on the list", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  const sent = inviteAnswers(page, "add", "invite");
  await page.goto("account.html");
  await page.getByLabel("Email address to invite").fill("Robin@Example.com");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText("Invited robin@example.com. They can sign in with Google now.")).toBeVisible();
  expect(sent).toEqual([{ email: "Robin@Example.com" }]);
  await expect(invites(page).getByRole("listitem")).toHaveText([/robin@example\.com/, /sam@example\.com/]);
  await expect(page.getByLabel("Email address to invite")).toHaveValue("");
});

test("Invite says so when what comes back doesn't name who was invited", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.route("**/api/invites/add", (route) => route.fulfill({ status: 200, json: { invites: COOKBOOK.invite.body.invites } }));
  await page.goto("account.html");
  await page.getByLabel("Email address to invite").fill("robin@example.com");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText("Couldn't change the invite list. Check your connection and try again.")).toBeVisible();
  await expect(page.getByText(/Invited/)).toHaveCount(0);
});

test("Invite shows the Worker's message for something that isn't an address", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  inviteAnswers(page, "add", "not-an-address");
  await page.goto("account.html");
  await page.getByLabel("Email address to invite").fill("robin");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText(COOKBOOK["not-an-address"].body.error)).toBeVisible();
  await expect(page.getByLabel("Email address to invite")).toHaveValue("robin");
});

test("Remove, confirmed by typing their address, says it deletes their recipes and takes them off", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  const sent = inviteAnswers(page, "remove", "uninvite");
  await page.goto("account.html");
  const remove = page.getByRole("button", { name: "Remove contract@example.com" });
  await expect(remove).toHaveAttribute("aria-expanded", "false");
  await remove.click();
  await expect(remove).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("This deletes their account and every recipe in their cookbook")).toBeVisible();
  await page.getByLabel("Type contract@example.com to confirm").fill("contract@example.com");
  await page.getByRole("button", { name: "Take contract@example.com off the list" }).click();
  await expect(page.getByText("contract@example.com is off the list, and everything of theirs is deleted.")).toBeVisible();
  expect(sent).toEqual([{ email: "contract@example.com", confirm: "contract@example.com" }]);
  await expect(invites(page).getByRole("listitem")).toHaveText([/sam@example\.com/]);
});

test("Remove with the wrong address typed shows the Worker's message, and keeps them", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  const sent = inviteAnswers(page, "remove", "not-uninvited");
  await page.goto("account.html");
  await page.getByRole("button", { name: "Remove sam@example.com" }).click();
  await page.getByLabel("Type sam@example.com to confirm").fill("sam");
  await page.getByRole("button", { name: "Take sam@example.com off the list" }).click();
  await expect(page.getByText(COOKBOOK["not-uninvited"].body.error)).toBeVisible();
  expect(sent).toEqual([{ email: "sam@example.com", confirm: "sam" }]);
  await expect(invites(page).getByRole("listitem")).toHaveCount(2);
});
