// Work done once as the Worker loads, so no request pays for it out of the
// free plan's 10 ms of CPU (docs/specs/multi-user-design.md, "CPU time").
// Here it counts against Cloudflare's 1-second startup limit instead.
// Without it, the first request in a fresh copy of the Worker sets up Better
// Auth (about 20 ms), the first title sort builds the runtime's sort tables
// (6–13 ms measured, 2026-12-13), and the first copy or save compiles the code
// it runs. So this sets up Better Auth, checks a recipe as a save does, and
// goes once through adding a recipe to a cookbook, from the session on, with
// stand-ins for the database and the site's files.
// It asks for nothing outside the Worker (Cloudflare doesn't allow it here),
// and it's only ever a head start: should any of it fail, the Worker still
// loads (an error here would otherwise stop every request until the next
// deploy) and requests do the work instead.
// Checked by worker/test/warm-up.test.ts.
import { env } from "cloudflare:workers";
import checks from "../../assets/recipe-checks.js";
import vocabulary from "../../recipes/vocabulary.json";
import { getAuth, quickLook } from "./auth.ts";
import { type NameRow, addToCookbook, readNames } from "./cookbook.ts";
import { use } from "./limits.ts";
import { checkSave } from "./recipes.ts";

// A recipe with a bit of everything the checker reads. If the checker ever
// refused it, the sort would be skipped: the test fails then, so change the
// recipe to suit the checker.
const recipe = {
  title: "Warm-up",
  category: "cooking",
  serve: "hot",
  sits: "5 min",
  time: { total: 10 },
  ingredients: [{ qty: "1", item: "Onion", note: "chopped" }, { group: "For the sauce", items: [{ qty: "2 tbsp", item: "Butter" }, { qty: "1 cup", item: "Stock" }] }],
  steps: [{ do: "Melt the butter in a pan.", uses: ["Butter", { item: "Stock", group: "For the sauce", amount: "half" }], burner: true, hands: "2 min" }, { do: "Roast it in the oven.", oven: "200C", wait: "10 min" }, "Eat it."],
  tags: { ingredients: ["beef"] },
};

// Each part on its own, so one failing leaves the others done.
export const warmedUp = Promise.all([sortAndCheck, setUpSignIn, addOnce].map(async (part) => {
  try {
    await part();
    return true;
  } catch (error) {
    console.error("Warm-up failed; requests will do it instead.", error);
    return false;
  }
}));

// Among one other recipe, so the index is sorted by title. A few dozen times,
// since the runtime compiles code it has seen run often into something faster:
// that takes about 2 ms off the first copy, and more rounds take off no more.
function sortAndCheck() {
  for (let round = 0; round < 30; round++) {
    const { problems } = checkSave("warm-up", recipe, vocabulary, [checks.indexEntry("another", { ...recipe, title: "Another" }, vocabulary)]);
    if (problems.length) throw new Error(problems.join("; "));
  }
}

// The Better Auth that requests use, with the real settings.
async function setUpSignIn() {
  await getAuth(env).$context;
}

// Add to my cookbook as index.ts runs it, for a made-up member of a made-up
// database. The secret their session is signed with protects nothing: no real
// session is, and it's never the one requests are checked with.
async function addOnce() {
  const secret = "stand-in-for-the-warm-up-only-protects-nothing";
  const token = "warm-up";
  const member = { expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), id: "u", name: "Warm-up", accountId: "g", providerId: "google", invited: 1 };
  const prepare = (sql: string) => {
    const answer = async () => ({ success: true, results: sql.includes(`from "session"`) ? [member] : [], meta: { changes: 1 } });
    const statement = { bind: () => statement, run: answer, all: answer };
    return statement;
  };
  const standIn = {
    ...env,
    BETTER_AUTH_SECRET: secret,
    DB: { prepare, batch: (all: ReturnType<typeof prepare>[]) => Promise.all(all.map((s) => s.run())) } as unknown as D1Database,
    ASSETS: { fetch: async () => ({ ok: true, json: async () => recipe }) } as unknown as Fetcher,
  };
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode(token)))));
  const who = await quickLook(standIn, new Headers({ Cookie: `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}` }));
  if (who?.role !== "member") throw new Error("The warm-up's own member isn't signed in.");
  const rows = await use(standIn, who.id, "saves", readNames(standIn, who.id));
  await addToCookbook(standIn, who.id, "warm-up", rows as NameRow[]);
}
