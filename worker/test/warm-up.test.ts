// The free plan's 10 ms of CPU a request (docs/specs/multi-user-design.md,
// "CPU time"). The first title sort in a fresh copy of the Worker builds the
// runtime's sort tables (6–13 ms measured, 2026-12-13). src/warm-up.ts does
// it as the Worker loads, which counts against Cloudflare's 1-second startup
// limit instead of the first save, Add to my cookbook or cookbook list. Each
// test file runs in a fresh copy of the Worker, so this is the first sort
// after loading. The warm-up only sorts once the checker has accepted its
// recipe, so this also fails if a checker change starts refusing it.
// Timed with the runtime's clock, which here moves in whole milliseconds:
// the limit leaves room for a slow machine and stays under the 6 ms it saves.
// (The checker's own first run, about 2 ms, is warmed too, but too close to
// the clock's step to test without flaking.)
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import "../src/index.ts";
import { warmedUp } from "../src/warm-up.ts";

it("once the Worker has loaded, sorting recipes by title is already quick", () => {
  const start = performance.now();
  "Béchamel".localeCompare("Bread");
  expect(performance.now() - start).toBeLessThan(4);
});

// The rest of the warm-up (Better Auth's set-up, one copy with stand-ins) only
// logs when it fails, so that the Worker still loads: this is what notices.
it("every part of the warm-up works, and leaves nothing in the database", async () => {
  expect(await warmedUp).toEqual([true, true, true]);
  const { n } = (await env.DB.prepare(`select (select count(*) from "recipe") + (select count(*) from "usage") + (select count(*) from "user") as n`).first<{ n: number }>())!;
  expect(n).toBe(0);
});
