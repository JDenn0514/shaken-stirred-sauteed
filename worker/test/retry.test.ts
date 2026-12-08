// twice (src/retry.ts): how every change that can lose a race (main moving
// under a commit, another device changing a cookbook) tries once more.
import { describe, expect, it } from "vitest";
import { Refusal } from "../src/github.ts";
import { twice } from "../src/retry.ts";

const CHANGED = "It changed. Try again.";
// An attempt that answers each of `answers` in turn, counting how often it ran.
const attempts = (...answers: (string | null | Error)[]) => {
  let ran = 0;
  const attempt = async () => {
    const answer = answers[ran++];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { attempt, ran: () => ran };
};

describe("twice", () => {
  it("answers with the first attempt that gets through", async () => {
    const a = attempts("done");
    expect(await twice(a.attempt, CHANGED)).toBe("done");
    expect(a.ran()).toBe(1);
  });

  it("tries once more when the first attempt finds things changed", async () => {
    const a = attempts(null, "done");
    expect(await twice(a.attempt, CHANGED)).toBe("done");
    expect(a.ran()).toBe(2);
  });

  it("refuses with 409 and the message when the second finds them changed too, and tries no more", async () => {
    const a = attempts(null, null, "never");
    await expect(twice(a.attempt, CHANGED)).rejects.toEqual(new Refusal(409, CHANGED));
    await expect(twice(attempts(null, null).attempt, CHANGED)).rejects.toMatchObject({ status: 409, body: { error: CHANGED } });
    expect(a.ran()).toBe(2);
  });

  it("doesn't try again after a refusal: it's the answer", async () => {
    const a = attempts(new Refusal(422, "Problems."), "never");
    await expect(twice(a.attempt, CHANGED)).rejects.toMatchObject({ status: 422 });
    expect(a.ran()).toBe(1);
  });
});
