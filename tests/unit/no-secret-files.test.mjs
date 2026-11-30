// The Claude hook that keeps secret files out of Claude's context
// (.claude/hooks/no-secret-files.mjs, ADR 0006): what Claude reads can end up
// in a transcript, a file or a command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("../../.claude/hooks/no-secret-files.mjs", import.meta.url));
const run = (tool_name, tool_input) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8" });
  return { blocked: r.status === 2, message: r.stderr };
};

for (const [tool, input] of [
  ["Read", { file_path: "/repo/worker/.dev.vars" }],
  ["Read", { file_path: "/repo/.env" }],
  ["Read", { file_path: "/repo/.env.production" }],
  ["Read", { file_path: "/Users/me/keys/github-app.pem" }],
  ["Edit", { file_path: "/repo/.dev.vars.staging" }],
  ["Grep", { pattern: "SECRET", path: "/repo/worker/.dev.vars" }],
  ["Bash", { command: "cat worker/.dev.vars" }],
  ["Bash", { command: "grep SECRET .env | head" }],
  ["Bash", { command: "cp app.key /tmp/x" }],
  ["Read", { file_path: "/Users/me/.ssh/id_ed25519" }],
  ["Read", { file_path: "/repo/.envrc" }],
]) {
  test(`blocks ${tool} on ${input.file_path ?? input.path ?? input.command}`, () => {
    const r = run(tool, input);
    assert.ok(r.blocked);
    assert.match(r.message, /secret/i);
  });
}

for (const [tool, input] of [
  ["Read", { file_path: "/repo/worker/.dev.vars.example" }],
  ["Read", { file_path: "/repo/.env.example" }],
  ["Read", { file_path: "/repo/worker/src/env.ts" }],
  ["Read", { file_path: "/repo/assets/keys.mjs" }],
  ["Bash", { command: "npm test" }],
  ["Bash", { command: "cat worker/env.d.ts" }],
]) {
  test(`allows ${tool} on ${input.file_path ?? input.command}`, () => {
    assert.ok(!run(tool, input).blocked);
  });
}
