// Shared helpers for the home page and recipe page.
window.SSS = (() => {
  const CATEGORIES = {
    baking:    { label: "Baking",    emoji: "🥖" },
    cooking:   { label: "Cooking",   emoji: "🍳" },
    cocktails: { label: "Cocktails", emoji: "🍸" },
  };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));

  // 75 -> "1 hr 15 min"
  function fmtMinutes(m) {
    if (!m && m !== 0) return "";
    m = Math.round(Number(m));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} hr ${r} min` : `${h} hr`;
  }

  function totalMinutes(time) {
    if (!time) return null;
    if (time.total != null) return time.total;
    const parts = [time.prep, time.cook, time.chill, time.rest].filter((x) => x != null);
    return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
  }

  // Pages that live in a subfolder (e.g. style-guide previews) set
  // <html data-root="../../"> so data still loads from the site root.
  const ROOT = document.documentElement.dataset.root || "";

  async function getJSON(url) {
    url = ROOT + url;
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new Error(`${res.status} loading ${url}`);
    return res.json();
  }

  // Offline support once the site is installed / visited.
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  // The footer's "Sign in with Google" and "Owner sign-in" / "Sign out"
  // (docs/specs/recipe-editor-design.md, "Signing in"; multi-user-design.md). The Worker sets a readable `signed-in` cookie on signing in,
  // so pages know without asking the server. The real session is an HttpOnly
  // cookie only the Worker sees; a footer with data-who (the Add recipe page)
  // asks the Worker who's signed in, which also catches a hint that's out of date.
  //
  // Links only for someone signed in ("Add recipe", data-signed-in) are hidden
  // in the page, so visitors never see them, and shown or hidden here with the
  // footer. The hint holds no secret; the editor checks the real sign-in itself.
  const hinted = () => /(?:^|;\s*)signed-in=1(?:;|$)/.test(document.cookie);
  const signedIn = hinted();
  // A member's recipe (in their cookbook, opened at recipe.html?mine=<slug>) is
  // kept on the device by its id, "mine:<slug>": its progress
  // ("sss:progress:mine:<slug>"), the menu's answers about it and its timers.
  // No public recipe's slug has a ":", so the two never share what's kept.
  const MINE = "mine:";
  const cookbookId = (slug) => MINE + slug;
  const isCookbookId = (id) => String(id).startsWith(MINE);
  // The page a recipe's id opens.
  const recipeHref = (id) => (isCookbookId(id) ? `recipe.html?mine=${encodeURIComponent(id.slice(MINE.length))}` : `recipe.html?r=${encodeURIComponent(id)}`);

  // Signing out forgets what was being edited on this device (the editor's
  // drafts and the intake's review), the menu ("sss:lineup"), and everything
  // kept about a member's recipes (their progress, the menu's answers and
  // timers), so the next person on a shared phone doesn't find it. Progress
  // and timers for Jacob's recipes stay, and the prep choice ("sss:prep-first").
  // Then it tells the pages that keep them, in this tab and the others
  // (through a "storage" event), so an open editor doesn't write its draft back.
  const SIGNED_OUT = "sss:signed-out";
  const EDITING = /^sss:(draft:|new:|intake$)/;
  const editingKeys = () => {
    try {
      // Sorted: browsers list localStorage in different orders.
      return Object.keys(localStorage).filter((key) => EDITING.test(key)).sort();
    } catch {
      return [];
    }
  };
  // The titles of what's unsaved, for the question Sign out asks first (the
  // menu isn't asked about: it's forgotten too, but isn't being edited).
  const unsaved = () => [...new Set(editingKeys().map((key) => {
    try {
      const kept = JSON.parse(localStorage.getItem(key));
      return (key === "sss:intake" ? kept?.state?.recipe?.title : kept?.recipe?.title) || "a new recipe";
    } catch {
      return "a new recipe";
    }
  }))];
  const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
  // Also when a page finds the Worker has ended the session (a 401): it may
  // have run out, or the member been taken off the invite list.
  // Then it tells the pages showing the member's things, in this tab and the
  // others, to take them off the screen (onCookbookGone), so an open recipe
  // can't keep its progress on the device again. Their dishes come off the
  // menu, with what's kept about cooking it; Jacob's stay (only Sign out
  // forgets the whole menu, since this runs whenever a page opens signed out).
  const COOKBOOK_GONE = "sss:cookbook-gone";
  // Anything that names a member's recipe (its id, "mine:<slug>") is theirs,
  // wherever it's kept, so no list of what's kept can fall behind (the laws in
  // tests/e2e/forget-laws.spec.mjs plant ids in keys and fields the site
  // doesn't have yet). A key that names one goes; a value that names one keeps
  // the rest (Jacob's dishes, timers and progress), and goes if nothing's left.
  // What's being edited stays until Sign out, which asks about it first.
  const mentions = (v) => JSON.stringify(v).includes(MINE);
  const scrub = (v) => Array.isArray(v) ? v.filter((x) => !mentions(x))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => !k.includes(MINE) && !(typeof x === "string" && x.includes(MINE))).map(([k, x]) => [k, scrub(x)]))
    : v;
  const forgetCookbook = () => {
    try {
      for (const key of Object.keys(localStorage)) {
        const raw = localStorage.getItem(key) ?? "";
        if (EDITING.test(key) || !(key.includes(MINE) || raw.includes(MINE))) continue;
        let kept;
        try { kept = key.includes(MINE) ? undefined : JSON.parse(raw); } catch {}
        // Cooking the menu is replanned from the start, not resumed without them.
        if (key === "sss:lineup" && kept && typeof kept === "object") delete kept.cooking;
        kept = kept === undefined ? undefined : scrub(kept);
        if (kept === undefined || mentions(kept)) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(kept));
      }
      localStorage.setItem(COOKBOOK_GONE, String(Date.now()));
      localStorage.removeItem(COOKBOOK_GONE);
    } catch {}
    window.dispatchEvent(new Event(COOKBOOK_GONE));
  };
  // Runs fn, once, when a page that opened signed in should take a member's
  // things off the screen: Sign out or an ended session, in this tab or
  // another, or the page shown again (Back, or its tab brought forward) after
  // the sign-in cookie has gone, which the back/forward cache never hears.
  const onCookbookGone = (fn) => {
    if (!signedIn) return;
    let gone = false;
    const once = () => { if (!gone) { gone = true; fn(); } };
    const cookieGone = () => { if (!hinted()) once(); };
    window.addEventListener(COOKBOOK_GONE, once);
    window.addEventListener("storage", (e) => { if (e.key === COOKBOOK_GONE && e.newValue) once(); });
    window.addEventListener("pageshow", (e) => { if (e.persisted) cookieGone(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") cookieGone(); });
  };
  // And whenever a page opens signed out: the session and its hint cookie can
  // run out together while the phone is put away, with no page there to get
  // the 401, and nothing of a member's belongs on a signed-out device.
  if (!signedIn) forgetCookbook();
  const forgetEditing = () => {
    // The menu first, so a page told the cookbook's gone draws it empty.
    try { localStorage.removeItem("sss:lineup"); } catch {}
    forgetCookbook();
    try {
      for (const key of editingKeys()) localStorage.removeItem(key);
      localStorage.setItem(SIGNED_OUT, String(Date.now()));
      localStorage.removeItem(SIGNED_OUT);
    } catch {}
    window.dispatchEvent(new Event(SIGNED_OUT));
  };
  // Runs fn when someone signs out, in this tab or another.
  const onSignOut = (fn) => {
    window.addEventListener(SIGNED_OUT, fn);
    window.addEventListener("storage", (e) => { if (e.key === SIGNED_OUT && e.newValue) fn(); });
  };
  // Who's signed in ({ name, role, canEdit }: role "owner" or "member", and
  // canEdit only for the owner), for a page with data-who on its footer; null
  // when nobody is, or it couldn't be found out.
  let me = Promise.resolve(null);
  // After Sign out, or Delete my account (account.html): this device signed
  // out and forgotten, and the footer back to signing in. Returns the footer's
  // first sign-in link, to move focus to, if the page has a footer.
  let showSignedOut = () => null;
  const forgetDevice = () => {
    document.cookie = "signed-in=; Path=/; Max-Age=0";
    forgetEditing();
    return showSignedOut();
  };
  // After the Worker answers 401: the session has ended (run out, or taken off
  // the invite list). What's kept about a member's recipes is forgotten, what's
  // being edited stays, and the footer offers the ways back in. `error` is the
  // Worker's message: only the owner's session can answer that GitHub's sign-in
  // has expired (SIGN_IN_AGAIN in worker/src/github.ts). The owner has no
  // cookbook to forget, so that one changes this page's footer alone, and
  // doesn't close what's cooking in another tab.
  const sessionEnded = (error) => {
    document.cookie = "signed-in=; Path=/; Max-Age=0";
    if (/GitHub/.test(error)) return void showSignedOut("Sign in again");
    forgetCookbook();
    showSignedOut();
  };
  const ownerLinks = (on) => document.querySelectorAll("[data-signed-in]").forEach((a) => { a.hidden = !on; });
  ownerLinks(signedIn);
  const footer = document.querySelector(".site-footer");
  if (footer) {
    const el = (tag, props = {}, text = "") => Object.assign(document.createElement(tag), props, { textContent: text });
    // Signing in comes back to this page. Members sign in with Google; the
    // owner keeps GitHub, the Worker's default (docs/specs/multi-user-design.md).
    const signInLink = (text, provider) => {
      const query = new URLSearchParams(provider ? { provider } : {});
      query.set("return", location.pathname + location.search);
      return el("a", { href: `/api/signin?${query}` }, text);
    };
    const status = el("p", { className: "footer-status", role: "status" });
    // What the site keeps about people (privacy.html), from every page.
    const privacy = () => el("a", { href: "privacy.html" }, "Privacy");

    // Signed out, or a session that has ended (which doesn't say whose it was):
    // both ways in. When it's the owner's GitHub sign-in that has run out, only
    // the owner's, as "Sign in again".
    // Focus on a link that's still there stays on it; from one that's gone
    // (Sign out), it moves to the first way in.
    let out = false;
    showSignedOut = (again) => {
      out = true;
      const focused = footer.contains(document.activeElement) ? document.activeElement.textContent : null;
      ownerLinks(false);
      const links = again
        ? [signInLink(again)]
        : [signInLink("Sign in with Google", "google"), document.createTextNode(" · "), signInLink("Owner sign-in")];
      footer.replaceChildren(...links, privacy(), status);
      if (focused !== null) ([...footer.querySelectorAll("a")].find((a) => a.textContent === focused) ?? links[0]).focus();
      return links[0];
    };
    const showSignedIn = (who = "") => {
      ownerLinks(true);
      const signOut = el("button", { type: "button", className: "link-button" }, "Sign out");
      signOut.addEventListener("click", async () => {
        status.textContent = "";
        const titles = unsaved();
        if (titles.length && !confirm(`Signing out forgets your unsaved changes to ${listed(titles)} on this device. Sign out anyway?`)) return;
        try {
          const res = await fetch("/api/signout", { method: "POST" });
          if (!res.ok) throw new Error(res.status);
        } catch {
          status.textContent = "Couldn't sign out. Check your connection and try again.";
          return;
        }
        forgetDevice().focus();
      });
      // Download my cookbook and Delete my account (account.html).
      const account = el("a", { href: "account.html" }, "Account");
      footer.replaceChildren(...(who ? [el("span", {}, who)] : []), signOut, account, privacy(), status);
    };

    if (!signedIn) showSignedOut();
    else {
      showSignedIn();
      // Signed out, or found to be, in this tab or another. The cookie goes
      // first, so if it's there, someone has signed in again since.
      onCookbookGone(() => { if (!hinted()) showSignedOut(); });
      if ("who" in footer.dataset) {
        me = fetch("/api/me", { cache: "no-store" }).then(async (res) => {
          if (res.status === 401) {
            sessionEnded((await res.json().catch(() => null))?.error);
            return null;
          }
          if (!res.ok) return null;
          const { name, role, canEdit } = await res.json();
          // The session ended while this was on its way.
          if (out) return null;
          showSignedIn(`Signed in as ${name}.${role === "owner" && !canEdit ? " This account can't edit this site." : ""}`);
          return { name, role, canEdit };
        }).catch(() => null);
      }
    }
  }

  // Ingredients, steps and notes may be a flat list of entries, or a list of
  // { "group": "For the sauce", "items": [...] } sections (or a mix).
  function toGroups(list = []) {
    const groups = [];
    for (const entry of list) {
      if (entry && Array.isArray(entry.items)) {
        groups.push({ group: entry.group || "", items: entry.items });
      } else if (entry) {
        if (!groups.length || groups[groups.length - 1].group) groups.push({ group: "", items: [] });
        groups[groups.length - 1].items.push(entry);
      }
    }
    return groups;
  }

  // The order a recipe's steps are shown in, on its page and in cook mode
  // (docs/specs/meal-planner-design.md, "Prep first or as written"):
  // - prep first: the prep that can be done ahead (`prep: true`, and the added
  //   `prepOnly` steps) as a "Prep" stage, then the rest as written, under the
  //   recipe's own group names or "Cooking" ("Baking", "Mixing"). Prep marked
  //   "just before" stays where it's written.
  // - as written: the recipe's own steps, without the added `prepOnly` ones.
  // Returns { steps: [{ i, group }], differs }: i is the step's place in the
  // file, which is what progress is saved by, and `differs` is false when both
  // orders are the same, so a recipe page needs no switch. Then it's as written.
  const STAGE = { baking: "Baking", cocktails: "Mixing" };
  function stepOrder(r, prepFirst) {
    const all = toGroups(r.steps).flatMap((g) => g.items.map((s) => ({ group: g.group, s: typeof s === "string" ? {} : s })))
      .map((x, i) => ({ ...x, i }));
    const written = all.filter((x) => !x.s.prepOnly);
    const early = (x) => x.s.prep === true || x.s.prepOnly;
    const first = [...all.filter(early), ...all.filter((x) => !early(x))];
    const differs = first.map((x) => x.i).join() !== written.map((x) => x.i).join();
    const steps = prepFirst && differs
      ? first.map((x) => ({ i: x.i, group: early(x) ? "Prep" : x.group || STAGE[r.category] || "Cooking" }))
      : written.map((x) => ({ i: x.i, group: x.group }));
    return { steps, differs };
  }

  return { CATEGORIES, esc, fmtMinutes, totalMinutes, getJSON, toGroups, stepOrder, signedIn, me, onSignOut, forgetDevice, onCookbookGone, cookbookId, isCookbookId, recipeHref, forgetCookbook, sessionEnded };
})();
