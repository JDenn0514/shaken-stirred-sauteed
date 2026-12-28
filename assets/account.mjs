// The Account page (docs/specs/multi-user-design.md, "Leaving"): for a member,
// Download my cookbook and Delete my account (the Worker's /api/account/
// routes). The owner has neither (their recipes are the public ones), and
// has the invite list instead (/api/invites): who's invited, inviting an
// address, and taking one off, which deletes everything of theirs.
const { signedIn, me, forgetDevice, sessionEnded } = window.SSS;
const $ = (id) => document.getElementById(id);
const show = (id) => {
  for (const part of ["account-loading", "account-signed-out", "account-owner", "account-error", "account-member", "account-deleted"]) $(part).hidden = part !== id;
};

// A refusal's message from the Worker, or `fallback` when it sent none.
const messageOf = async (res, fallback) => (await res.json().catch(() => null))?.error || fallback;

// Asks the Worker at `path`: a GET, or a POST of `send` as JSON, with `button`
// disabled meanwhile. Comes back with { body }, the answer's JSON, when it's
// one `expected` accepts. Otherwise `problem` says what went wrong (the
// Worker's own message for a refusal, `failed` for anything else, a Wi-Fi
// sign-in page say) and null comes back.
async function ask(path, { send, button, problem, failed, expected = () => true }) {
  problem.textContent = "";
  button.disabled = true;
  let res, body;
  try {
    res = await fetch(path, send === undefined
      ? { cache: "no-store" }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(send) });
    if (res.ok) body = await res.json().catch(() => undefined);
  } catch {
    res = null;
  } finally {
    button.disabled = false;
  }
  if (res?.ok && expected(body)) return { body };
  problem.textContent = res && !res.ok ? await messageOf(res, failed) : failed;
  if (res?.status === 401) sessionEnded(problem.textContent);
  return null;
}

// Signed out, or found to be: a session that ran out (/api/me's 401) clears
// the sign-in cookie, and that's no fault of the connection.
const hinted = () => /(?:^|;\s*)signed-in=1(?:;|$)/.test(document.cookie);
if (!signedIn) show("account-signed-out");
else {
  const who = await me;
  show(who ? (who.role === "member" ? "account-member" : "account-owner") : hinted() ? "account-error" : "account-signed-out");
  if (who?.role === "owner") loadInvites();
}

// Download my cookbook: the Worker's file, saved as my-cookbook.json, laid
// out to be read.
const DOWNLOAD_FAILED = "Couldn't download your cookbook. Check your connection and try again.";
$("download").addEventListener("click", async (e) => {
  const answer = await ask("/api/account/download", {
    button: e.currentTarget,
    problem: $("download-problem"),
    failed: DOWNLOAD_FAILED,
    // Anything but the cookbook is a failure too.
    expected: (recipes) => Boolean(recipes) && typeof recipes === "object",
  });
  if (!answer) return;
  const recipes = answer.body;
  const url = URL.createObjectURL(new Blob([JSON.stringify(recipes, null, 2) + "\n"], { type: "application/json" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "my-cookbook.json" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// Delete my account: what's typed goes to the Worker, which checks the phrase.
// Once it's done, this device is signed out and forgotten as Sign out does
// it, so open editor and intake tabs start again signed out.
const DELETE_FAILED = "Couldn't delete your account. Check your connection and try again.";
$("delete-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const answer = await ask("/api/account/delete", {
    send: { confirm: $("delete-confirm").value },
    button: e.target.querySelector("button"),
    problem: $("delete-problem"),
    failed: DELETE_FAILED,
    // A Wi-Fi sign-in page answers 200 too, and deleted nothing.
    expected: (body) => body?.deleted === true,
  });
  if (!answer) return;
  forgetDevice();
  show("account-deleted");
  document.querySelector("#account-deleted h2").focus();
});

// The invite list, drawn from the Worker's answer ({ invites }). Addresses
// are put in as text, never as HTML (security rule 6).
async function loadInvites() {
  let res, body;
  try {
    res = await fetch("/api/invites", { cache: "no-store" });
    if (res.ok) body = await res.json();
  } catch {
    res = null;
  }
  if (res?.status === 401) {
    sessionEnded(await messageOf(res));
    $("invites-problem").textContent = "Sign in to see the invite list.";
    return;
  }
  if (!Array.isArray(body?.invites)) {
    $("invites-problem").textContent = "Couldn't load the invite list. Check your connection and reload the page.";
    return;
  }
  drawInvites(body.invites);
}

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const visuallyHidden = (text) => el("span", { className: "visually-hidden", textContent: text });

function drawInvites(invites) {
  $("invites-none").hidden = invites.length > 0;
  $("invite-list").replaceChildren(...invites.map(inviteRow));
}

// One address: whether they've signed in, and Remove, which opens the typed
// confirmation under it.
let rowIds = 0;
function inviteRow({ email, signedIn: hasSignedIn }) {
  const id = `remove-${++rowIds}`;
  const toggle = el("button", { className: "btn", type: "button" }, "Remove", visuallyHidden(` ${email}`));
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", id);
  const input = el("input", { id: `${id}-confirm`, type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: false });
  const problem = el("p", { className: "account-problem" });
  problem.setAttribute("role", "alert");
  const form = el("form", { id, className: "account-form", hidden: true, noValidate: true },
    el("p", { textContent: hasSignedIn
      ? "This deletes their account and every recipe in their cookbook, at once and for good, and signs them out on every device."
      : "They haven't signed in yet, so there's nothing of theirs to delete: they just won't be able to sign in." }),
    el("label", { htmlFor: input.id, textContent: `Type ${email} to confirm` }),
    input,
    el("button", { className: "btn account-danger", type: "submit", textContent: `Take ${email} off the list` }),
    problem);
  toggle.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    form.hidden = !open;
    if (open) input.focus();
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = await changeInvites("remove", { email, confirm: input.value }, problem, form.querySelector("[type=submit]"));
    if (body) done(`${email} is off the list, and everything of theirs is deleted.`);
  });
  return el("li", {}, el("div", { className: "invite-row" },
    el("span", { className: "invite-email", textContent: email }),
    el("span", { className: "invite-status", textContent: hasSignedIn ? "Signed in" : "Hasn't signed in yet" }),
    toggle), form);
}

// Says what just changed, where focus goes once the row it was on is redrawn.
function done(message) {
  $("invite-done").textContent = message;
  $("invite-done").focus();
}

// Invites or takes off an address; the Worker answers with the new list,
// drawn here (and, for an invite, the address as kept). What went wrong goes
// in `problem`, and null comes back.
const CHANGE_FAILED = "Couldn't change the invite list. Check your connection and try again.";
const answers = {
  add: (body) => Array.isArray(body?.invites) && typeof body.invited === "string",
  remove: (body) => Array.isArray(body?.invites),
};
async function changeInvites(action, request, problem, button) {
  $("invite-done").textContent = "";
  const answer = await ask(`/api/invites/${action}`, { send: request, button, problem, failed: CHANGE_FAILED, expected: answers[action] });
  if (!answer) return null;
  drawInvites(answer.body.invites);
  return answer.body;
}

$("invite-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("invite-email");
  // The Worker answers with the address as it keeps it ({ invited, invites }).
  const body = await changeInvites("add", { email: input.value }, $("invite-problem"), e.target.querySelector("button"));
  if (!body) return;
  input.value = "";
  done(`Invited ${body.invited}. They can sign in with Google now.`);
});
