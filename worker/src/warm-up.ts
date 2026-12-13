// Work done once as the Worker loads, so no request pays for it out of the
// free plan's 10 ms of CPU (docs/specs/multi-user-design.md, "CPU time").
// The first title sort in a fresh copy of the Worker builds the runtime's
// sort tables (6–13 ms measured, 2026-12-13), and the recipe checker's first
// run takes about 2 ms more. Here they count against Cloudflare's 1-second
// startup limit instead. A save, Add to my cookbook or a cookbook of two
// recipes or more would otherwise pay for it on whichever request came first.
// Checked by worker/test/warm-up.test.ts.
import checks from "../../assets/recipe-checks.js";
import vocabulary from "../../recipes/vocabulary.json";
import { checkSave } from "./recipes.ts";

const recipe = {
  title: "Warm-up",
  category: "cooking",
  time: { total: 10 },
  ingredients: [{ qty: "1", item: "Onion", note: "chopped" }, { group: "For the sauce", items: [{ qty: "2 tbsp", item: "Butter" }] }],
  steps: ["Cook it."],
  tags: {},
};
// Checked as a save is, among one other recipe, so the index is sorted by
// title. If the checker ever refused this recipe, the sort would be skipped:
// the test fails then, so change the recipe to suit the checker. Only ever a
// head start: should it throw, the Worker still loads (an error here would
// otherwise stop every request until the next deploy) and the first request
// does the work instead.
try {
  checkSave("warm-up", recipe, vocabulary, [checks.indexEntry("another", { ...recipe, title: "Another" }, vocabulary)]);
} catch (error) {
  console.error("Warm-up failed; requests will do it instead.", error);
}
