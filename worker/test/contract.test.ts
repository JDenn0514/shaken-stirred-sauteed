// The contract between the Worker and the browser tests' fake cookbook
// (docs/specs/multi-user-design.md, "Testing Decisions"): each example answer
// in tests/contract/cookbook.json, asked for for real. The browser tests
// answer the pages with the same examples (tests/e2e/fixtures.mjs), so when
// an answer here changes, change the example, and the pages are then tested
// against the new one.
import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import contract from "../../tests/contract/cookbook.json";
import { browser, putRecipes, signIn, signInWithGoogle } from "./browser.ts";

type Example = { request: string; as?: "owner" | "member"; at?: string; recipes?: Record<string, { title: string }>; used?: Record<string, number>; send?: unknown; status: number; body: unknown };
const examples = Object.entries(contract).filter(([name]) => !name.startsWith("_")) as [string, Example][];

describe("the cookbook's example answers", () => {
  it("are all checked here", () => expect(examples.map(([name]) => name)).toEqual(["list", "empty", "owner", "open", "missing", "save", "saved-again", "changed", "problems", "delete", "linked", "limit"]));
  afterEach(() => vi.useRealTimers());

  for (const [name, example] of examples) {
    it(`${name}: ${example.request} answers as the example says`, async () => {
      const [method, path] = example.request.split(" ");
      if (example.at) {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(example.at));
      }
      let b = browser();
      if (example.as === "owner") ({ b } = await signIn("jacob"));
      else {
        // Each example starts from its own empty cookbook.
        await env.DB.batch([env.DB.prepare(`delete from "recipe"`), env.DB.prepare(`delete from "usage"`)]);
        await env.DB.prepare(`insert or ignore into "invite" ("email", "invitedAt") values ('contract@example.com', ?)`).bind(new Date().toISOString()).run();
        ({ b } = await signInWithGoogle("contract"));
        const id = await putRecipes("contract@example.com", example.recipes ?? {});
        const day = new Date().toISOString().slice(0, 10);
        for (const [kind, count] of Object.entries(example.used ?? {})) {
          await env.DB.prepare(`insert into "usage" ("userId", "day", "kind", "count") values (?, ?, ?, ?)`).bind(id, day, kind, count).run();
        }
      }
      const res = await b.fetch(path, example.send === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(example.send) });
      expect(res.status).toBe(example.status);
      expect(await res.json()).toEqual(example.body);
    });
  }
});
