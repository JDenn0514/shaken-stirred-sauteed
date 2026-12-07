-- Each member's use of the things with a daily limit (docs/specs/multi-user-design.md,
-- "Limits"; worker/src/limits.ts): one row per person per kind per UTC day.
--   day    the UTC day, as 2026-12-07, matching Cloudflare's own reset
--   kind   "save" (saves and deletes) or "fetch" (web pages got for the intake)
-- The daily clean-up (scheduled in index.ts) removes the days before today.
-- No "on delete cascade", as for recipes: removeUser (worker/src/auth.ts)
-- deletes a person's rows itself, in the same batch (security rule 8).

create table "usage" ("userId" text not null references "user" ("id"), "day" text not null, "kind" text not null, "count" integer not null, primary key ("userId", "day", "kind"));
