# blackark.uk's check-in on Cloudflare (Move 2)

The check-in, renewals, the buy and key pages, Stripe's webhook, the phone balance, support, team,
servers and trials that blackark.uk ran in PHP on one.com, as a Cloudflare Worker with a D1 database in
the EU. **Not deployed until Amgad's yes. COO deploys.**

- **What stays on one.com:** the domain, DNS, the website and its files; `checkin/brand/`; a forwarder
  (`checkin/forward.php`) that passes every request on; `checkin/mail/`, which sends the Worker's
  emails; and `checkin/audit-copy/`, the Control Board's off-site copy.
- **What installed apps, Stripe, the phone relay and the board notice:** nothing. Every address stays.
- **One setting moves everything, and moves it back:** `forward_to` in one.com's `config.php`.
- **The old staff page (`checkin/admin/`) is retired:** it answers "not set up". The Control Board does
  all it did.

## What proves it

`infra/blackark-checkin/test.sh` runs the same checks three ways, and all must pass:

```sh
bash infra/blackark-checkin/test.sh                           # the PHP
CHECKIN_TARGET=worker  bash infra/blackark-checkin/test.sh    # the Worker
CHECKIN_TARGET=forward bash infra/blackark-checkin/test.sh    # one.com passing on to the Worker
bun test infra/checkin-worker                                 # the data move, settings, deletion
```

## Before the night (COO)

Everything here runs on COO's own computer, from this directory, with
`W="npx --yes wrangler@4.174.0"`. Files with customer data or secrets stay on it and are deleted at the
end. The licence signer of v0.1.78 is deployed first (`infra/licence-signer/README.md`).

1. `$W d1 create blackark-checkin --jurisdiction eu`, and paste the id into `wrangler.toml`. The
   jurisdiction cannot be changed later: check that it says `eu`.
2. `$W d1 migrations apply blackark-checkin --remote`
3. Upload the v0.1.78 check-in to one.com (`infra/blackark-checkin/package.sh`). In its `config.php`
   add `forward_secret` and `mail_secret`, each from its own `openssl rand -hex 32`. Leave `forward_to`
   out. Nothing changes for anybody.
4. `$W deploy`, then the settings, straight from one.com's `config.php` into Cloudflare:
   `php from-config.php /path/to/config.php | $W secret bulk`
   It prints names only. It stops at a secret it does not know.
5. `curl -s -o /dev/null -w '%{http_code}\n' https://blackark-checkin.<account>.workers.dev/checkin/`
   answers `405`.

## The rehearsal

Steps 2 to 5 below on a **copy** of one.com's database, with one.com itself untouched, and then the way
back. Afterwards empty D1 for the real night:
`$W d1 delete blackark-checkin`, then steps 1 and 2 above again.

## The night

Start when no call is running (the board's Phone page) and no release is being published.

1. **Pause.** In one.com's `config.php`: `'forward_to' => 'pause'`. Every address answers 503; apps,
   Stripe, the relay and the board ask again by themselves. Check:
   `curl -s -o /dev/null -w '%{http_code}\n' https://blackark.uk/checkin/` answers `503`.
2. **Download** `checkin/data/checkins.sqlite`. Keep this file: it is the backup.
3. **Make the import:** `bun move.ts to-d1 checkins.sqlite import.sql` must end with "Ready to import."
4. **Import:** `$W d1 execute blackark-checkin --remote --file import.sql`
5. **Check it:** `$W d1 export blackark-checkin --remote --output export.sql`, then
   `bun move.ts compare checkins.sqlite export.sql` must end with "The same."
   **Anything else: stop, and take `forward_to` out again.**
6. **Switch.** `'forward_to' => 'https://blackark-checkin.<account>.workers.dev'`
7. **Look:** `https://blackark.uk/checkin/` answers `405`; the buy page opens; the Control Board's
   refresh works and shows the same customers and balances; a test install checks in and renews; in
   Stripe, "Send test event" on the webhook answers 200; `$W tail` shows no error.

Steps 1 to 6 take about 15 minutes. If they take over an hour, go back. An install's last confirmation
covers 3 days, so no customer's app stops meanwhile.

## The way back

- **Before step 6,** or if nothing has been written since: take `forward_to` out of `config.php`. The
  PHP answers again from its own file.
- **After step 6:** `'forward_to' => 'pause'`; `$W d1 export blackark-checkin --remote --output back.sql`;
  download one.com's `checkin/data/checkins.sqlite` again (its audit copy has gone on);
  `bun move.ts to-php back.sql checkins.sqlite` puts D1's rows into it, leaves the audit copy as it is,
  and must end with "Ready to upload to one.com."; upload it to the same place; take `forward_to` out.

## Closing out (Wed 30 Dec, once it has run clean)

1. In Stripe, add a second webhook address, `https://blackark-checkin.<account>.workers.dev/checkin/stripe/`,
   for the same events. Put its signing secret in `STRIPE_WEBHOOK_SECRET`, then switch the old one off.
   An event that comes both ways counts once.
2. In one.com's `config.php` keep only `forward_to`, `forward_secret`, `mail_secret`,
   `audit_copy_secret`, `data_dir`, `phone_low_email_from`, `phone_low_email_reply_to` and
   `public_base_url`. Every other secret goes.
3. Delete the customer data from one.com's `data/checkins.sqlite`, keeping the audit copy, and ask
   one.com to clear its backups.
4. Delete `import.sql`, `export.sql` and the downloaded copies once the backup is stored safely.

**Forwarding stays for good:** the renewal address is signed into licences that last up to 400 days.

## Limits worth knowing

- **Cloudflare's free plan** allows 50 database queries and 10 ms of processor time a request, and
  100,000 requests a day. The busiest request here (Stripe's webhook, the team's seats) makes 25
  queries. Processor time is only known once deployed: look at it in the rehearsal (`$W tail`). The
  paid plan is the safe choice.
- **Nothing is swept after a check-in here:** the nightly job (03:17 UTC) deletes what is a week past a
  service's end (`retention.ts`).
