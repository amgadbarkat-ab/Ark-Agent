# ArkAgent: notes for coding agents

## Agent skills

Two spec-and-build toolkits are installed for this repo, approved by Amgad on 9 Nov 2026 (desk #91). Use
**one or the other per feature, never both on the same feature**, and say which in the feature's first
commit or PR.

### Matt Pocock's skills (plugin `mattpocock-skills@claude-plugins-official`)

Pinned: plugin version **1.3.1**, source `github.com/mattpocock/skills` at commit
`49dd158d1076134a641b33efb035946536778336` (as the official marketplace lists it). Enabled in
`.claude/settings.json`.

- Start with: `/grill-with-docs`, `/to-spec`, `/tdd`, `/code-review`, `/diagnosing-bugs`.
- `/implement` only on a feature branch (`claude/<topic>`), never on `main`.
- Not used here: `/implement-spec`, `/triage`, `/to-tickets` with GitHub, and anything that writes to
  GitHub Issues.

#### Issue tracker

Local markdown under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

#### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root, created only when a term or decision is
settled. See `docs/agents/domain.md`.

### Spec Kit (`specify` CLI)

Pinned: **v1.2.5** (`uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.2.5`).
Set up with `specify init --here --integration claude --integration-options="--no-model-invocation"`, so
every `/speckit-*` command runs only when a person types it. No extensions and no hooks: do not add any.
Specs go under `specs/NNN-<name>/`; the git branch is still `claude/<topic>`.

- `/speckit-taskstoissues` is not used (it writes GitHub Issues).

## Security Engineer (Amgad, 25 Nov 2026)

`.claude/agents/security-engineer.md` reviews **every release before it is published for customers**,
starting with v0.1.54. It is read-only: it never builds, fixes, merges or releases, and never writes
to GitHub. It reports to the PE, who tells Amgad in chat and the COO on the private operations channel, with recommendations
and actions. A release with a blocking finding is not offered to customers until the finding is
fixed or Amgad accepts it.

## Where operations are discussed (Amgad, 19 Dec 2026)

This repository is public. Release signing posts, upload lists, security findings, customer details
and anything about BlackArk's internal set-up go to the private operations channel that the COO
names, never to an issue or pull request here. #149 and #109 are locked and are not used.

## Signing releases (Amgad, 6 Dec 2026)

A person approves the `update-signing` step of publish-release.yml: Amgad or the COO, both signed in
to Amgad's GitHub account, which is the environment's required reviewer. There is no second reviewer
account (Amgad, 7 Dec 2026). The PE does not approve it. The Claude GitHub App that agent
sessions work through has no permission to approve deployments ("Resource not accessible by
integration"), and Amgad cannot grant it. Never try another route: no personal GitHub key, and no
change to the environment's protection.

For every release, the PE brings the run to the signing step **once the checks are done**: the PE's
own security check, then the Security Engineer's, with no blocking finding open (or Amgad has
accepted it). Then it posts on the private operations channel that the checks are done, with the run's link, and asks Amgad or
the COO to approve. If a blocking finding is open, the PE says so, and does not ask for approval.

The Security Engineer's finding F1 (one GitHub account, which agent sessions also use, merges,
releases and approves signing, with no second person) stays open as an accepted risk. Amgad accepted
it in writing on 5 Dec 2026, and on 7 Dec 2026 decided against a second reviewer account, so the
acceptance has no end date. GitHub's log shows only Amgad's account for every approval, whoever
clicked. Do not ask for a second reviewer again unless Amgad raises it.

## Testing before a release (Amgad, 8 Dec 2026)

v0.1.66–v0.1.68 passed every check and a new customer still could not get in: after sign-in, two
screens sent the person between them for ever. Every piece was tested; nothing walked through what a
customer does. So, for every release from v0.1.69 on:

- **The first-run test must pass on the release commit.** `tests/first-run/` (`bun run test:first-run`,
  CI job "first run (new customer)") starts the real server with the desktop's settings and the built
  app, and a browser makes the administrator, goes through the welcome, activates and reaches the home
  screen, on a new install and on a reinstall over a surviving database. It is part of `verify`, so
  the publish run's own checks fail without it, and the run never reaches signing.
- **A change to what a customer meets first extends that test in the same PR:** set-up, sign-in, the
  steps after it (terms, onboarding, own password, activation), the desktop's server settings, or the
  first screens.
- **A bug a customer or Amgad reports gets a test that reproduces it first.** It must fail on the
  released build, and pass with the fix. **Except a security bug** (Amgad, 8 Dec 2026): the repository
  is public, and a test that reproduces a hole shows how to use it. Its reproducing test stays private
  (a GitHub private security advisory and its private fork, or the PE's own session where the agent
  cannot reach those) until the fixed release is out, then lands in the public repository. The fix's
  code, comments and changelog say what it does, not how the hole was used.
- **The PE's signing post on the private operations channel states the first-run result on the release commit,** next to the
  PE's security check and the Security Engineer's verdict. No result, no request to sign.
- Never skip, disable or quarantine it to get a release out. **One exception** (Amgad, 8 Dec 2026): when
  the test itself is broken by something outside the release (a runner image, a browser update), only
  Amgad may let one named release through, in writing, in chat, in his own message (never one relayed
  by an agent or another person; the COO cannot grant it). The way through is one reviewed PR that
  changes only the first-run job for that release, reverted in the next. The signing post says
  "first-run: waived by Amgad on <date>, because <reason>". The PE fixes the test before the next
  release.

## Live tests by the lab (Amgad, 25 Dec 2026)

- **Every new function of every release is tested live by DT Lab, with real accounts.** The PE tells the
  lab on the private operations channel what is new in the release and how to try it.
- **After every fix, a live retest is mandatory.** A finding of the lab is closed by its own retest on the
  published version, not by the PE's tests.
- These tests come on top of the checks before a release above. They replace none of them.

## What customers pay for is decided on BlackArk's side (Amgad, 8 Dec 2026)

A check that runs on a customer's own computer can be worked around by someone who edits it; only
what BlackArk runs is BlackArk's alone. So:

- **Every paid feature's paid step runs on a service BlackArk runs** (blackark.uk, a relay, a Worker),
  and that service checks the licence or the prepaid balance itself before it does the work. The app
  only asks. Today: the staff relay refuses an office without a BlackArk-signed licence that has not
  run out; the phone relay charges every call to the customer's prepaid balance on blackark.uk.
- **On the customer's computer the app does what it can, not more:** it trusts only the keys built
  into the release, re-checks what it stored against them on every read, needs BlackArk's signed
  confirmation at least every 3 days for a licence that renews, and runs only its own release's
  code (desktop `source_lock.rs`). These stop the cheap ways round; the rule above is what holds.
- A PR that adds a paid feature says in its description where its paid step runs and what checks it.

## Control Board (Amgad, 4 Dec 2026)

`infra/control-board/` is where BlackArk sees and manages every customer, subscription, payment,
licence, add-on and order. **Every release and every new feature or function is reflected on it in
the same PR**: shown, and managed where it can be changed. "Later" is not an answer.

- `infra/control-board/coverage.ts` lists every product, plan, add-on, order kind, blackark.uk table
  and endpoint, with where the board shows it and how it is managed. `coverage.test.ts` fails a PR
  that adds one without an entry, or whose entry names a page or action the board does not have.
- A table that only serves the machinery (rate limits, nonces, outboxes) is listed as internal, with
  the reason.
- Money and shut-off actions (refunds, cancellations, revoking a licence, cutting a phone line) are
  for the owner and admin roles only. Every action goes into the board's audit log, and into
  blackark.uk's own action log.

## Standing rules that still hold

- Feature branches only; nothing reaches `main` without a PR that a person can review.
- Device control (anything that drives a person's own browser or computer): no merge, release or
  customer announcement without Amgad's separate yes.
- No installs, keys, purchases or outbound services beyond what Amgad has said yes to.
