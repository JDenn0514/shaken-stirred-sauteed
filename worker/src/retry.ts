// Trying once more. A change that can lose a race (main moving between
// reading it and committing, or another device changing a cookbook between
// reading and writing it) is an attempt that answers null when it lost: it's
// run once more, from things as they are now, and if that loses too, it's
// refused with 409 and `changed`, saying so. A refusal from an attempt is its
// answer, not tried again. Every retry in the Worker goes through this (a lint
// rule, lint/sss.mjs, refuses a true/false "again" argument instead).
import { Refusal } from "./github.ts";

export async function twice<T>(attempt: () => Promise<T | null>, changed: string): Promise<T> {
  for (let n = 0; n < 2; n++) {
    const done = await attempt();
    if (done !== null) return done;
  }
  throw new Refusal(409, changed);
}
