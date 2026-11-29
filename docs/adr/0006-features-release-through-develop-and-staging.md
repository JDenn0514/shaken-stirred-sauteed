# New features go live only through `develop` and staging

Cloudflare deploys `main` straight to the live site, so a feature built over several PRs used to go live one piece at a time. Each piece's code, `/api/` routes included, was reachable before the whole feature had been tried or audited. So now site code reaches `main` only through a release:

- A feature of one PR merges into `develop`. A bigger one is built on `feature/<name>`, and that branch merges into `develop` only once the feature is complete.
- `develop` deploys to staging (`staging.shaken-stirred-sauteed.com`). Staging is behind Cloudflare Access, so only the people listed there can load it. It has its own D1 database, secrets and sign-in apps, its GitHub App is read-only, and its Save refuses to publish.
- A release PR from `develop` to `main` merges only when all of these hold:
  - CI passes.
  - The owner has tried the feature on staging.
  - The security check is done. A release that touches the Worker, sign-in, the database or people's data gets a full `security-audit`, repeated until it finds nothing new. A page-only release gets a `REVIEW.md` review of the whole release diff.
    The audit starts from the release's security surface: a report generated from the diff, plus each PR's "Security surface" section.
  - The README is up to date.

  The owner merges it, or Claude does when the owner asks.

Recipe saves, docs and `hotfix`-labelled fixes still go straight to `main`, and `main` is merged into `develop` automatically after each push.

## Considered options

- **Every PR straight to `main`.** This was the old way. The invite list hid unfinished multi-user features, but it didn't hide their routes, and features for every visitor (recipe scaling, a settings page) would have gone live on merge.
- **Feature flags on `main`.** A flag that hides a button still leaves the code behind it deployed and reachable. That's too weak when the point is to audit before anything is live.

## Consequences

- A CI check fails a PR into `main` that changes site code unless it comes from `develop` or carries the `hotfix` label.
- When the automatic merge of `main` into `develop` hits a conflict, it opens a PR instead of forcing it.
- The release gate can't protect secrets, because the repo is public and every branch is public as soon as it's pushed. Checks for secrets, files that must never be committed, and files published by mistake run on every commit, push and CI run, not at release.
- Branch previews still can't sign in. Staging is the only place to try sign-in and the database before release.
