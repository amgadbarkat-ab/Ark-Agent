# Moving BlackArk's hosting to Cloudflare, in the EU

Written 30 Nov 2026. Amgad's decision the same day (#149): **Cloudflare instead of Azure**, with hosting,
the D1/R2 database and storage, and backups in the EU. Inference stays as it is. The DPA and the
privacy notice are Legal's, and are not changed here.

## What BlackArk hosts today

| Piece | Where | Data in it |
| --- | --- | --- |
| **Check-in** (`blackark.uk/checkin/`): trials, licence keys, buy links, Stripe webhooks, phone balance, Private Server orders, support requests, self-serve trials, the admin page | PHP + SQLite on one.com (EU), about 4,600 lines | Customer ids, install ids, licence and order records, trial emails, phone ledger |
| **Release downloads** (`ARK_RELEASE_BASE_URL`): installers and `update.json` | Files on one.com | None |
| **Control Board** | Cloudflare Workers + D1 `blackark-board` | Support cases, orders, team digests |
| **Staff relay** | Cloudflare Workers + Durable Objects, not yet deployed (Workers Paid on hold) | Hashes and timestamps only |
| **Phone relay** | Its own server (Docker, Caddy), next to Twilio | Live calls; nothing kept |
| Azure | **Nothing.** The October design in `infra/azure` was never deployed. | — |

ArkAgent itself keeps each customer's data on the customer's own computers. None of that moves.

## Where each piece goes

| Piece | On Cloudflare | EU |
| --- | --- | --- |
| Check-in | A Worker, `blackark-checkin`, on the route `blackark.uk/checkin/*`, so every address the app already uses stays the same | Its D1 database is created with `--jurisdiction eu`. |
| Its database | D1 `blackark-checkin` | `wrangler d1 create blackark-checkin --jurisdiction eu` |
| Release downloads | R2 bucket `blackark-releases`, served at the same address | `wrangler r2 bucket create blackark-releases --jurisdiction eu` |
| Backups | D1 Time Travel (point-in-time restore), plus a nightly export of each D1 database to R2 bucket `blackark-backups`, kept 35 days | R2 bucket created with `--jurisdiction eu` |
| Control Board | Stays a Worker | **Its D1 was created without a jurisdiction.** If it is not EU (step 0), recreate it in the EU and copy the data across. |
| Staff relay | Stays a Worker with Durable Objects | Durable Objects with the EU jurisdiction when it is deployed |
| Phone relay | Stays on its server for now: calls need a steady, long connection next to Twilio | Unchanged |
| Secrets (licence, self-serve, Stripe, relay, buy-link and export keys) | Worker secrets, set by COO with `wrangler secret put` | Never in the repository |

Workers code runs in the Cloudflare data centre nearest whoever calls it. The data is **stored** only in
the EU (D1 and R2 jurisdiction). Processing that is guaranteed EU-only would need Cloudflare's Data
Localization Suite (Enterprise); that is for Legal to weigh.

## Steps

**0. Now, at no cost (COO):**
- Confirm the EU location on the account:
  - Dashboard → D1 → `blackark-board` → its location or jurisdiction;
  - or `wrangler d1 info blackark-board`.
  - Report what it says. If it is not EU, the board's database is recreated in step 3.
- Move **blackark.uk's DNS** from one.com to Cloudflare (Free plan). The website itself stays on one.com, behind Cloudflare's proxy. It is the only way to put a Worker on `blackark.uk/checkin/*`. It also makes Cloudflare Access possible for the admin page.
- Before the move, copy every existing record. Mail records first: MX, SPF, DKIM and DMARC.

**1. The port (PE, about a week):**
- The check-in PHP becomes a TypeScript Worker on D1, the way the Control Board is built.
- `test.sh` (255 checks today) runs against the Worker under `wrangler dev`. The port is done when it passes unchanged, apart from how the server is started.
- Signing stays Ed25519 (WebCrypto), with the same keys, so every key and code already issued still verifies.

**2. The cut-over (PE and COO, one evening):**
1. Put the one.com check-in read-only for the window.
2. Copy SQLite to D1 (`sqlite3 .dump`, then `wrangler d1 execute --remote --file`).
3. Point the route, and watch the first check-ins, payments and trials.
4. One.com stays as the fallback for a week, then is retired.

**3. Storage and backups:**
- Release downloads move to R2; the release workflow writes there directly instead of COO uploading.
- The nightly D1 export goes to R2.
- The board's database moves to the EU if step 0 found it elsewhere.

## Cost

- **Workers Paid (USD 5 a month) is not needed yet:** steps 0 and 1 run on the Free plan and locally.
- **It is needed at the cut-over (step 2), and here is why.** The Free plan:
  - stops serving after 100,000 requests a day, so customers would be cut off;
  - allows 10 ms of CPU per request;
  - keeps D1 Time Travel for only 7 days. Workers Paid keeps it for 30.
- **R2 asks for a card on the account,** even within its free allowance (10 GB). Releases and backups will be a few GB.

At BlackArk's size, the expected total is about USD 5–10 a month.

## What does not change

- Every address the app uses (`blackark.uk/checkin/...`), so no app release is needed for the move.
- Stripe, Twilio, inference, and the customer's own computers.
