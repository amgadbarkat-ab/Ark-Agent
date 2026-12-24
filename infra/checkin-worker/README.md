# blackark.uk's check-in on Cloudflare (Move 2)

The check-in, renewals, the buy and key pages, Stripe's webhook, the phone balance, support, team,
servers and trials that blackark.uk ran in PHP on one.com, as a Cloudflare Worker with a D1 database in
the EU. **Not deployed until Amgad's yes. COO deploys.**

- **What stays on one.com:** the domain, DNS, the website and its files; `checkin/brand/`; a forwarder
  (`checkin/forward.php`) that passes every request on; `checkin/mail/`, which sends the Worker's
  emails until the Worker sends them itself (below); and `checkin/audit-copy/`, the Control Board's off-site copy.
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
bun test infra/checkin-worker                                 # the data move, settings, deletion, interruptions
```

## Moving there and back

`migrations/` is the schema, `from-config.php` turns one.com's settings into the Worker's, and `move.ts`
moves the data: `to-d1` writes the import and checks it, `compare` checks what arrived, and `to-php` puts
everything back into one.com's own file. The steps, who does them and when are in BlackArk's private
operations notes, not here.

**Forwarding stays for good:** the renewal address is signed into licences that last up to 400 days.

## Emails

`mail.ts` sends blackark.uk's own emails (trial codes, password codes, low phone balance):

- **Through Microsoft Graph,** when `MAIL_TENANT_ID`, `MAIL_CLIENT_ID` and `MAIL_CLIENT_SECRET` are all set
  (`wrangler secret put`). They go from `MAIL_SENDER` (default `no-reply@blackark.uk`), with no copy kept.
  The app behind them may send as that one mailbox and read nothing; it is not the Control Board's app.
- **Through one.com's `checkin/mail/`,** while any of the three is missing. Deleting one is the way back.
- **Never twice.** An email with no clear answer (a timeout, a 5xx) counts as sent. One that was
  certainly not sent is answered 502, the same whoever it was for, and does not count against the day's
  limits; the hourly ones still count the request.
- **At most 20 a minute, 300 an hour and 1,500 a day** through Microsoft, for every kind of email together,
  and free trials at most half of each. Each email takes its place in `mail_sends` before it is handed over,
  and a try that failed keeps it. Over that, the answer is the same 502. Migration 0006 makes both tables:
  without it, nothing is sent.
- **The Control Board warns** when emails were not sent, had no clear answer, or were over that total in the
  last 24 hours. Those refused for their address (HTTP 400) are counted apart, without a warning
  (`mail_failures`: which kind and when; never the address, and nothing of the email in the log).

## Limits worth knowing

- **It needs Cloudflare's paid plan.** The free one allows 50 database queries and 10 ms of processor time
  a request; after a charge, up to 50 waiting phone meter events are sent in one go, with a query for each.
- **Nothing is swept after a check-in here:** the nightly job (03:17 UTC) deletes what is a week past a
  service's end (`retention.ts`).
- **An answer can come before the work is done:** after a phone charge the relay hears the balance first,
  and the meter, the low-balance email and the automatic top-up follow (`ctx.afterwards`).
