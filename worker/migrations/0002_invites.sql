-- The invite list: the email addresses allowed to become members by signing in
-- with Google (docs/specs/multi-user-design.md, "What's stored"). Kept in lower
-- case, as Better Auth keeps users' emails. Filled by hand until the owner's
-- invite form (step 9):
--   npx wrangler d1 execute shaken-stirred-sauteed-auth --remote --command "insert into invite (email, invitedAt) values (lower('someone@example.com'), datetime('now'))"
-- Whether someone has signed in yet comes from the user table.

create table "invite" ("email" text not null primary key check ("email" = lower("email")), "invitedAt" date not null);
