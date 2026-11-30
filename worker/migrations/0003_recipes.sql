-- Members' cookbooks (docs/specs/multi-user-design.md, "What's stored"): one
-- row per recipe, each belonging to one person. The primary key keeps a slug
-- unique within one cookbook (two members may both have "pesto"), and its
-- index, which starts with the user id, is the index on the user id: every
-- read names the user, so it only ever reads that person's rows.
--   recipe      the recipe, as JSON, in the repo's recipe format
--   entry       its index entry (what the recipes page lists), as JSON, made by
--               indexEntry in assets/recipe-checks.js, as recipes/index.json is
--   version     goes up on every save, so a save from an older copy is caught
--   copiedFrom  the public recipe's slug, for a copy made by "Add to my cookbook"
-- No "on delete cascade": a user can't be deleted while they have recipes, so
-- removeUser (worker/src/auth.ts) must delete them itself, in the same batch,
-- and a test notices if it doesn't (security rule 8).

create table "recipe" ("userId" text not null references "user" ("id"), "slug" text not null, "recipe" text not null, "entry" text not null, "version" integer not null default 1, "copiedFrom" text, "createdAt" date not null, "updatedAt" date not null, primary key ("userId", "slug"));
