# BlackArk licence signer (`blackark-signer`)

Move 1 of taking BlackArk's paid steps off one.com (Amgad's yes on 16 Dec 2026, #149; built 17 Dec).
A Cloudflare Worker with one SQLite-backed Durable Object. It holds the **new licence key** and is the
only thing that signs ArkAgent licences, renewals, install confirmations and add-on grants from
v0.1.77. blackark.uk's check-in (`infra/blackark-checkin`) asks it for each one and signs nothing
itself once `signer_url` is set.

**NOT DEPLOYED until Amgad's yes. COO deploys.** wrangler is not a dependency of this repository:
run it pinned, from this folder: `npx --yes wrangler@4.20.0 …` (below, `$W`).

## COO: make the key, paste the public key here

```bash
cd infra/licence-signer
W="npx --yes wrangler@4.20.0"
$W deploy                                            # creates the Worker first
bun new-key.ts | $W secret put LICENCE_SIGNING_KEY   # the private key goes straight into the Worker
```

`new-key.ts` writes the **private** key only into the pipe (it refuses to print it on a terminal) and
shows only the **public** key: `Public key (paste into shared/license-public-key.ts): …`.

1. Paste that public key into `shared/license-public-key.ts`, in place of `SIGNER_KEY_PLACEHOLDER`
   (`export const LICENSE_SIGNER_PUBLIC_KEY: string = "<the key>";`), on the v0.1.77 release branch.
   Until it is there, `tests/first-run/release-keys.test.ts` fails the first-run job, so no release
   reaches signing with the placeholder.
2. Post the public key on #149 (it is public: it can only check a signature).
3. The private key is nowhere but the Worker's secrets. If it is ever lost, make a new pair the same
   way: every licence must then be re-signed and a release must trust the new public key.

## What it signs, and what it checks itself

CLAUDE.md, "What customers pay for is decided on BlackArk's side": the paid step runs here, and this
service checks the payment itself before it signs.

| Request (`kind`) | Signed only when |
|---|---|
| `licence` | Stripe (with this Worker's own read-only key) says the subscription is **active** and this customer's (the buy page's `customer_id` in its metadata, or the checkout's `client_reference_id`, or for a purchase with neither, `stripe-<its Stripe customer id>`), for exactly the plan, seats, tier and add-ons asked (from `STRIPE_PRICES`), and its paid period reaches the end asked (one hour's leeway). An add-on on a subscription of its own (the phone add-on bought in the app) is checked the same way (active or retrying). The licence runs to that end plus `GRACE_DAYS`, with `RENEW_URL` in it. |
| `licence` with the admin token | A trial, or a licence BlackArk grants or extends by hand (the Control Board's licence actions), or one Stripe does not stand behind that blackark.uk re-signs under the new key. A known plan (ArkAgent, Ark Team, Enterprise), at most 500 seats, ending at most `ADMIN_MAX_DAYS` (400) ahead, and recorded with who asked (`actor`) and why. At most `LIMIT_ADMIN_PER_DAY` (5) a day for the board's people, and `LIMIT_RESIGN_PER_DAY` (10) for what blackark.uk re-signs by itself. |
| `confirm` | The install's licence is signed by this key or an old one (`LEGACY_PUBLIC_KEYS`), for this customer, and has not ended; and where a Stripe subscription stands behind it (this Worker's own record for a licence it signed, one blackark.uk re-signed by itself included), Stripe says it is active or a payment is being retried. A licence a person granted on the board stands on that. An old key's licence with neither a record here nor a subscription is confirmed only while the change-over runs; after it, blackark.uk re-signs it first. |
| `addons` | Stripe says the subscription that pays for the add-on is active (or retrying) and this customer's. |

Formats are exactly the ones blackark.uk signed and the app reads (`ARK1-<base64url JSON>.<Ed25519>`;
confirmation and add-on grant `<payload>.<signature>`); `signer.test.ts` checks them with the app's
own readers.

Only blackark.uk's check-in can ask: `POST /sign` with `X-Ark-Time`, `X-Ark-Nonce` (each taken once)
and `X-Ark-Signature`, the HMAC-SHA256 of `<time>.<nonce>.<body>` with `CALLER_SECRET`, as the
check-in's export is asked. Every request is rate-limited per customer (`LIMIT_LICENCE_PER_HOUR` 20
licences, `LIMIT_ROUTINE_PER_HOUR` 600 confirmations and grants) and recorded in the `signings` table,
signed or not, with the reason for a refusal.

The Worker checks that signature and its time (`caller.ts`) before the Durable Object is reached, and
answers `/health` itself, so only blackark.uk and the board use the object.

`GET /health` says whether it can sign and its public key (check it equals the pasted one).
`GET /board/signings` (with `BOARD_TOKEN` only) is the Control Board's read-only view.

**Why a Durable Object, not D1:** SQLite-backed Durable Objects come with Workers (Free and Paid
alike) and need no other product; and one object takes one request at a time, so a rate limit is
checked and the request recorded in one step no other request can come between.

## What fails closed

- **The signer unreachable, or refusing:** blackark.uk signs nothing. A paid invoice's new key is not
  written; the key on file stays and works until its own end (the paid period plus 7 days). The
  board's licence actions say "could not sign". renew/ sends no new confirmation (one it already
  had for that install is re-sent for up to an hour); an install's last confirmation keeps counting
  its 3 days. So an outage longer than about 3 days stops licences that renew.
- **Stripe unreachable, or not saying exactly that:** the signer signs nothing (503 or 403), and
  records it.
- **Not set up** (no signing key, Stripe key, caller secret or `STRIPE_PRICES`): it signs nothing (503).
- **An answer that does not check:** blackark.uk keeps only what `signer_public_key` verifies, for
  exactly the customer, plan and seats it asked for.

## Settings

In `wrangler.toml` (the same for every deployment; a test fails an empty value or a placeholder):
`RENEW_URL`, `GRACE_DAYS` (7, as blackark.uk's `license_grace_days`: keep them equal),
`LEGACY_PUBLIC_KEYS` (the old licence key), the limits, `STRIPE_API`.

Secrets, each with `$W secret put NAME` (hidden prompt), never in the repo or a chat:

| Secret | What | Also lives in |
|---|---|---|
| `LICENCE_SIGNING_KEY` | the new private key, from `new-key.ts` (piped) | nowhere else |
| `STRIPE_KEY` | a **restricted** key (`rk_live_…`): Subscriptions **read**, Checkout Sessions **read**, nothing else | Stripe |
| `CALLER_SECRET` | 32+ random characters (`openssl rand -hex 32`) | `signer_secret` in blackark.uk's `config.php` |
| `ADMIN_TOKEN` | 32+ random characters, a different one | `signer_admin_token` in `config.php` |
| `BOARD_TOKEN` | 32+ random characters, a different one; opens only `GET /board/signings` | `SIGNER_BOARD_TOKEN` on the Control Board |
| `STRIPE_PRICES` | not secret: blackark.uk's `stripe_prices` as JSON, e.g. `{"price_…":{"plan":"team","seats":1,"max_agents":5},"price_…":{"addon":"phone"}}`. Every price in `config.php`'s `stripe_prices`, annual ones included. Set as a secret so a deploy never wipes it; set it again whenever `stripe_prices` changes. | `config.php` |

## Monday 21 Dec 2026: the order

1. **Before the release:** deploy, the six secrets, the key (above). `curl https://blackark-signer.<subdomain>.workers.dev/health`
   answers `{"ok":true,"publicKey":"<the pasted key>"}`.
2. **v0.1.77 is released** with the public key pasted (first-run passes; Security Engineer; signing).
   Installs update themselves within 4 hours of running (10 seconds after starting).
3. **Then blackark.uk:** upload the check-in from this commit (`infra/blackark-checkin/package.sh`), and
   in `config.php` set `signer_url` (the Worker's address), `signer_secret` (= `CALLER_SECRET`),
   `signer_public_key` (the pasted public key) and `signer_admin_token` (= `ADMIN_TOKEN`).
4. **Delete `license_secret_key` from `config.php` at once:** nothing signs with the old private key
   after step 3. **Keep `license_public_key`:** old-key licences blackark.uk issued stay accepted as an
   install's proof, for good, so an install that comes back holding one is renewed under the new key.
5. **The Control Board:** `SIGNER_SIGNINGS_URL` in its `wrangler.toml` (`…/board/signings`) and the
   secret `SIGNER_BOARD_TOKEN` (= this Worker's `BOARD_TOKEN`), then deploy it. Its Services page shows
   the signer, every licence signed or refused, and the active installs still on the old key.
6. Check: a renewal on a test install (its licence becomes the new key's, same end), and the
   board's signer row. An install on v0.1.73 ignores the new key's confirmations until it updates
   (within hours); its last old-key confirmation covers 3 days.

Not before step 2: an app older than v0.1.77 does not trust the new key, so switching blackark.uk to
the signer first would leave its confirmations unread.

## How every install moves to the new key, and the old key is retired

- **From step 3**, renew/ re-signs each licence row that blackark.uk signed with the old key: the same
  licence (customer, plan, seats, tier, add-ons, end), new nonce, under the new key; checked with
  Stripe, or by the admin path for one with no Stripe subscription (a licence BlackArk granted on the
  board), recorded at the signer. A licence extended on the board past its paid period is signed again
  by extending it there once more, or by its next paid invoice. The install takes it at its next renewal (every few
  minutes), as a key re-signed for the same period. Each install's held key is noted at check-in and
  renewal; the board counts the active ones still on the old key.
- **Tue 29 Dec 2026, v0.1.78** drops the old public key from `LICENSE_PUBLIC_KEYS` in
  `shared/license-public-key.ts` (keep the `LICENSE_SIGNING_PUBLIC_KEY` constant: this Worker's
  `config.test.ts` reads it). Check the board's count first; it should be 0. An install still holding
  an old-key licence after that is not locked out for good: it proves itself with it and renews onto the
  new key the next time it reaches blackark.uk. That needs a licence row there. **A licence signed on
  a PC has none and does not move by itself:** grant it again on the board before the old key is
  dropped. Before dropping it, also clear every `licenses` row that is active or past due and not yet
  signed by the signer; the board's count covers only installs seen recently.
- The old **private** key is gone from one.com from step 4. Delete any other copy (Amgad's
  `~/.arklicense/`) once v0.1.78 is out.

## Open

- The board's grants and extensions move to a direct link between the board and this Worker with the
  Worker port of the check-in (the next move).
- Self-serve trial codes are still signed on one.com with their own key (`selfserve_trial_secret_key`),
  which the app trusts only for a 7-day Ark Team trial. Not part of this move.

## Updating both (v0.1.78)

Deploy this Worker first, then upload the check-in: the check-in re-signs by the admin path only when
the signer's refusal carries the code `no_subscription` or `no_plan`, which an older signer does not
send. Do both the same day: until the signer is updated, such a row waits and gets no confirmation, and
an install stops 3 days after its last one. Check that `license_grace_days` in `config.php` equals the
Worker's `GRACE_DAYS` (7) first.

## Tests

`bun test` here (the Worker against stand-ins, with throwaway keys), and blackark.uk's
`bash infra/blackark-checkin/test.sh`, which runs this Worker's code (`local.ts`, test only) against the
check-in with the old private key deleted. Neither sends anything off this machine.
