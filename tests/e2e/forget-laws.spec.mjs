// Laws for what a signed-out device keeps (security: the next person on a
// shared phone finds nothing of a member's recipes). A member's recipe is
// kept on the device by its id, "mine:<slug>" (SSS.cookbookId), so "mine:"
// anywhere in localStorage is something of theirs.
//
// fast-check plants random storage, with ids scattered through it: as keys
// and values, in the menu ("sss:lineup") and its fields, in timers, progress
// and answers, and in keys and fields the site doesn't have yet, so a new
// thing kept about a member's recipe is forgotten without anyone having to
// remember to add it. When a law fails, it prints the storage: copy it into an
// example test first (member-recipe.spec.mjs, "a session that has ended").
//
// Each run uses new storage. The seed is in the test group's name;
// FORGET_SEED=<seed> npx playwright test forget-laws runs the same again.
import fc from "fast-check";
import { test, expect, signInAsMember } from "./fixtures.mjs";

const SEED = Number(process.env.FORGET_SEED) || 0;
const MINE = "mine:";
// What's being edited (the editor's drafts and the intake's review): kept
// when a session ends, until Sign out, which asks about them first.
const EDITING = /^sss:(draft:|new:|intake$)/;

const id = fc.constantFrom("mine:paloma", "mine:daiquiri", "daiquiri", "lemon-bars");
const json = fc.letrec((tie) => ({
  v: fc.oneof({ depthSize: "small", withCrossShrink: true },
    id, fc.integer(), fc.boolean(), fc.constant(null), fc.string({ maxLength: 3 }),
    fc.array(tie("v"), { maxLength: 3 }),
    fc.dictionary(fc.oneof(id, fc.constantFrom("a", "made-mine:paloma")), tie("v"), { maxKeys: 3 })),
})).v;
// A menu in the shape assets/menu-store.js keeps, with a field it may gain.
const lineup = fc.record({
  dishes: fc.array(fc.record({ slug: id }), { maxLength: 4 }),
  ahead: fc.dictionary(id, fc.boolean(), { maxKeys: 2 }),
  cooking: json,
  future: json,
}, { requiredKeys: ["dishes"] });
const key = fc.oneof(
  fc.constantFrom("sss:lineup", "sss:timers", "sss:prep-first", "sss:future", "sss:intake"),
  ...["progress", "answers", "draft", "future"].map((k) => id.map((i) => `sss:${k}:${i}`)),
);
const value = fc.oneof(json.map((v) => JSON.stringify(v)), lineup.map((v) => JSON.stringify(v)), fc.constantFrom("mine:paloma", "not json {"));
const storage = fc.dictionary(key, value, { minKeys: 1, maxKeys: 6 });

const mentions = (s) => s.includes(MINE);

test.describe(`laws for what a signed-out device keeps (seed ${SEED})`, () => {
  test("a session that ends forgets everything of a member's recipes, and nothing else", async ({ page }) => {
    await page.goto("privacy.html");
    await fc.assert(fc.asyncProperty(storage, async (planted) => {
      const left = await page.evaluate((p) => {
        localStorage.clear();
        for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v);
        window.SSS.forgetCookbook();
        return Object.fromEntries(Object.entries(localStorage));
      }, planted);
      for (const [k, v] of Object.entries(left)) {
        if (EDITING.test(k)) continue;
        expect(mentions(k) || mentions(v), `${k} = ${v}`).toBe(false);
      }
      for (const [k, v] of Object.entries(planted)) {
        if (EDITING.test(k) || !(mentions(k) || mentions(v))) expect(left[k], `${k} kept as it was`).toBe(v);
      }
      const menu = (() => { try { return JSON.parse(planted["sss:lineup"]); } catch { return null; } })();
      if (Array.isArray(menu?.dishes) && planted["sss:lineup"].includes(MINE)) {
        expect(JSON.parse(left["sss:lineup"]).dishes, "Jacob's dishes stay on the menu").toEqual(menu.dishes.filter((d) => !d.slug.startsWith(MINE)));
      }
    }), { seed: SEED, numRuns: 100 });
  });

  test("Sign out forgets everything of a member's recipes", async ({ page, baseURL }) => {
    await signInAsMember(page, baseURL);
    await page.route("**/api/signout", (route) => route.fulfill({ json: { signedOut: true }, headers: { "Set-Cookie": "signed-in=; Path=/; Max-Age=0" } }));
    await page.goto("menu.html");
    const planted = fc.sample(storage, { seed: SEED, numRuns: 1 })[0];
    await page.evaluate((p) => { for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v); }, planted);
    page.on("dialog", (d) => d.accept());
    await page.getByRole("contentinfo").getByRole("button", { name: "Sign out" }).click();
    await expect.poll(() => page.evaluate(() => JSON.stringify({ ...localStorage })), { message: JSON.stringify(planted) }).not.toContain(MINE);
  });
});
