# Shaken, Stirred & Sautéed

A phone-first recipe site: Jacob's recipes for everyone to read and cook, and, for invited friends and family, a private cookbook of their own.

## People

**Visitor**:
Someone using the site without signing in.
_Avoid_: guest, anonymous user

**Owner**:
Jacob, the one person who signs in with GitHub, changes the public recipes and invites members.
_Avoid_: editor, admin

**Member**:
A signed-in person other than the owner, who has a cookbook.
_Avoid_: user, signed-in person, friend

## Recipes

**Public recipes**:
The owner's recipes, published for everyone to read and cook.
_Avoid_: shared recipes, the library

**Cookbook**:
A member's own recipes, seen only by that member.
_Avoid_: account, collection, my recipes

**Copy**:
A recipe in a member's cookbook made from a public recipe with "Add to my cookbook", and from then on independent of it.
_Avoid_: fork, saved recipe, bookmark

## Access

**Account page**:
Where a member downloads their cookbook or deletes their account, and where the owner keeps the invite list (account.html). An account is who someone signs in as, never their recipes: that's the cookbook.
_Avoid_: profile, settings

**Invite list**:
The email addresses allowed to become members by signing in with Google. The owner keeps it on the Account page; taking an address off deletes everything of the member who signed in with it.
_Avoid_: allowlist, waitlist

**Limit**:
How much one member may use: recipes kept, and saves and web pages got each UTC day. The owner has none.
_Avoid_: quota, rate limit, allowance (Cloudflare's daily allowance is the free plan's, shared by everyone)
