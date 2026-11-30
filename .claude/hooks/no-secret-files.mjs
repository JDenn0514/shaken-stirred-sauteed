// PreToolUse hook: stops Claude reading, searching or changing files that hold
// secrets (.env*, .dev.vars*, private keys: the names scripts/check-files.mjs
// refuses), so a secret never lands in a transcript or gets pasted somewhere by
// mistake (ADR 0006). It looks at the paths a tool names, so a recursive search
// of a whole folder isn't caught. Examples with no
// secrets in them (*.example) are fine. The reason goes back to Claude.
import { readFileSync } from "node:fs";

const { tool_input: input = {} } = JSON.parse(readFileSync(0, "utf8"));

const secret = (path) => {
  const name = path.split("/").pop() ?? "";
  if (name.endsWith(".example")) return false;
  return /^\.env(rc|\..+)?$/.test(name) || /^\.dev\.vars(\..+)?$/.test(name) || /\.(pem|key|p8|p12|pfx)$/.test(name) ||
    /^(id_rsa|id_ed25519|id_ecdsa|credentials\.json)$/.test(name);
};

const paths = [input.file_path, input.path, input.notebook_path].filter(Boolean);
// In a command, any word that names such a file.
if (input.command) paths.push(...input.command.split(/[\s"'`;&|<>()=]+/));

const hit = paths.find(secret);
if (hit) {
  process.stderr.write(
    `Blocked: ${hit} holds secrets, and what Claude reads can end up in a transcript. ` +
    "Ask the owner for the setting's name or what it's for instead; secrets live in .dev.vars and Cloudflare's dashboard.\n",
  );
  process.exit(2);
}
