# Train your agents (v0.1.78)

Toolkit: Matt Pocock `/tdd`. A paid service by BlackArk's development team, asked for by Amgad on 19 Dec 2026, on the Digital Team and Marketplace pages.

## Decided by Amgad

- **Price a month, excl. VAT, the cheapest that covers the number of agents:** 1 = €15, 2 to 5 = €25, 6 to 10 = €50, 11 to 20 = €100 (19 Dec).
- **Billed monthly until cancelled.** The duration the customer sets is the target date, not a stop.
- **What goes to BlackArk:** the chosen agents' set-up, and their chat history only if the customer ticks it, with personal details masked first.
- **Storage** at Cloudflare R2, and the addition to the data processing agreement: confirmed in chat, 22 Dec. Chat-history upload may ship on.
- The Control Board manages every order.

## How it goes

1. **App, Digital Team and Marketplace:** "Train your agents". The administrator ticks agents (1 to 20), writes the goal and the business context, sets the target duration (1 to 12 months), and ticks or leaves "include chat history". The price follows the number.
2. **What will be sent, before paying:** the list, by agent, in plain words, with the masked text itself to read. Nothing has left the computer yet.
3. **Paying:** BlackArk's page, through blackark.uk. Only an install that proves whose it is gets an order. A staff sub-profile cannot order.
4. **After paying:** the app sends the package to blackark.uk with this install's proof. blackark.uk looks at **its own record of the payment** first: no payment, nothing is taken (CLAUDE.md: the paid step runs on BlackArk's side). It checks the SHA-256 and passes the package on, signed, to the Control Board. Sending it twice keeps one.
5. **Storage:** the Control Board puts it in a private bucket. A package is at most 2.5 MB of text, the oldest chats left out first, because one.com's forwarder takes 4 MB. So no customer's computer ever needs the board's address, and there is no upload ticket to steal.
6. **Control Board, Training page:** order, agents, goal, context, target date, payment state, package. Owner and admin download it, set the state (received, in training, delivered, ended), delete it, cancel or refund. Every download is in the audit log.
7. **Cancelling:** in the app and on the board. The package is deleted 1 week after the subscription ends, as the privacy notice says of the rest.

## What is in the package

- For each chosen agent: name, title, instructions, skills, tools allowed (names only) and memories. A colleague's employee goes without the colleague's memories and chats.
- The goal, the business context, the target date.
- With the tick: the agent's own chats, masked.
- **Never:** keys, passwords, connected accounts' tokens, other agents, other people's private chats, call recordings.

## Masking, on the customer's computer, before the preview

AMKA, AFM and identity-card numbers, phone numbers, email addresses, IBANs, card numbers, web addresses with a token in them, keys. Each becomes a label: `[phone]`, `[email]`. Masking finds patterns, so names and what is told about a person can remain. **The screen says so plainly**, and the consent sentence covers it.

A business that handles health data (a clinic, a laboratory) is told to leave chat history off, unless it has checked with its own data protection adviser.

## Not in v0.1.78

- **Taking the trained agents back into the app** (new instructions and skills, shown as changes, accepted agent by agent): v0.1.79. Training takes weeks, so no order needs it before then. Until then BlackArk delivers through a support case.

## Open, before it is switched on

- The wording of the consent sentence and the DPA addition: PE drafts, Amgad approves.
- The Security Engineer's review of the upload, the bucket and the masking.
- COO: the R2 bucket, private, in the EU.
- Who at BlackArk does the training, and how soon after an order.

## Only on the new check-in

The old check-in at one.com retires on 30 December, so it does not get this feature. Until everything is passed on (Move 2, 27 Dec) it answers "not offered", and tells Stripe to send a training payment again later instead of reading it as a licence.

## What the payment is tied to (Security Engineer's review, 22 Dec 2026)

The payment page's address is signed for one package: its SHA-256, its request, the number of employees in it, and the hash of a word that only the ordering app knows. All four go into the payment and into blackark.uk's own record. So blackark.uk takes only that package, only with as many employees as were paid for, and only the ordering app can cancel. A request paid twice is cancelled whole.
