// The Account page (docs/specs/multi-user-design.md, "Leaving"): for a member,
// Download my cookbook and Delete my account (the Worker's /api/account/
// routes). The owner has neither: their recipes are the public ones.
const { signedIn, me, forgetDevice } = window.SSS;
const $ = (id) => document.getElementById(id);
const show = (id) => {
  for (const part of ["account-loading", "account-signed-out", "account-owner", "account-error", "account-member", "account-deleted"]) $(part).hidden = part !== id;
};

// A refusal's message from the Worker, or `fallback` when it sent none.
const messageOf = async (res, fallback) => (await res.json().catch(() => null))?.error || fallback;

// Signed out, or found to be: a session that ran out (/api/me's 401) clears
// the sign-in cookie, and that's no fault of the connection.
const hinted = () => /(?:^|;\s*)signed-in=1(?:;|$)/.test(document.cookie);
if (!signedIn) show("account-signed-out");
else {
  const who = await me;
  show(who ? (who.role === "member" ? "account-member" : "account-owner") : hinted() ? "account-error" : "account-signed-out");
}

// Download my cookbook: the Worker's file, saved as my-cookbook.json, laid
// out to be read.
const DOWNLOAD_FAILED = "Couldn't download your cookbook. Check your connection and try again.";
$("download").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  const problem = $("download-problem");
  problem.textContent = "";
  button.disabled = true;
  let res, recipes;
  try {
    res = await fetch("/api/account/download", { cache: "no-store" });
    // Anything but the cookbook (a Wi-Fi sign-in page, say) is a failure too.
    if (res.ok) recipes = await res.json();
  } catch {
    res = null;
  } finally {
    button.disabled = false;
  }
  if (!res?.ok || !recipes || typeof recipes !== "object") {
    problem.textContent = res && !res.ok ? await messageOf(res, DOWNLOAD_FAILED) : DOWNLOAD_FAILED;
    return;
  }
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
  const problem = $("delete-problem");
  const button = e.target.querySelector("button");
  problem.textContent = "";
  button.disabled = true;
  let res;
  try {
    res = await fetch("/api/account/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: $("delete-confirm").value }),
    });
  } catch {
    res = null;
  }
  if (!res?.ok) {
    problem.textContent = res ? await messageOf(res, DELETE_FAILED) : DELETE_FAILED;
    button.disabled = false;
    return;
  }
  forgetDevice();
  show("account-deleted");
  document.querySelector("#account-deleted h2").focus();
});
