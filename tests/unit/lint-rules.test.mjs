// The site's own lint rules (lint/sss.mjs), through the repo's real lint
// config: each refuses what it's for, with a message that says the fix, and
// leaves alone what it isn't for.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { lint } from "../helpers/lint.mjs";

const refused = (files, rule, says) => {
  const { ok, output } = lint(files);
  assert.equal(ok, false, output);
  assert.match(output, new RegExp(`sss\\(${rule}\\)`), output);
  assert.match(output, says, output);
};
const allowed = (files) => {
  const { ok, output } = lint(files);
  assert.equal(ok, true, output);
};

describe("sss/retry-with-twice", () => {
  test("refuses a true/false argument with a default in the Worker's code, pointing at twice()", () => refused({
    "worker/src/x.ts": "export async function save(slug: string, again = true): Promise<string> { return again ? save(slug, false) : slug; }\n",
  }, "retry-with-twice", /twice\(\) from src\/retry\.ts/));

  test("in an arrow function too, and false as well as true", () => refused({
    "worker/src/x.ts": "export const go = (n: number, retried = false) => (retried ? n : go(n, true));\n",
  }, "retry-with-twice", /twice/));

  test("leaves other defaults alone, and code outside the Worker's", () => allowed({
    "worker/src/x.ts": "export const pick = (n = 3, name = \"x\", opts: { a?: boolean } = {}) => [n, name, opts];\n",
    "assets/x.mjs": "export const show = (open = false) => open;\n",
  }));
});

describe("sss/recipe-shape-in-checks", () => {
  test("refuses reading a recipe's ingredients in the Worker's code, pointing at recipe-checks.js", () => refused({
    "worker/src/x.ts": "export const first = (recipe: { ingredients: unknown[] }) => recipe.ingredients[0];\n",
  }, "recipe-shape-in-checks", /assets\/recipe-checks\.js/));

  test("and a group's items", () => refused({
    "worker/src/x.ts": "export const all = (group: { items: unknown[] }) => group.items.length;\n",
  }, "recipe-shape-in-checks", /recipe-checks/));

  test("leaves other fields alone, and the pages, which draw ingredients", () => allowed({
    "worker/src/x.ts": "export const name = (recipe: { title: string; source?: { url: string } }) => [recipe.title, recipe.source?.url];\n",
    "assets/x.mjs": "export const count = (r) => r.ingredients.length;\n",
  }));
});
