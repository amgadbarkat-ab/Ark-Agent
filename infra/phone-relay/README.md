# BlackArk phone relay (#109)

Carries phone calls between a phone provider and the ArkAgent install that answers the line.

- **Providers:** the Workers relay (`worker/`) supports Twilio, SignalWire, Telnyx, Plivo and Vonage, one provider per line (`cli.ts add-line … --provider <name>`; none is Twilio). See [SignalWire](#signalwire-16-dec-2026), [Telnyx](#telnyx-16-dec-2026), [Plivo](#plivo-16-dec-2026-workers-relay-only) and [Vonage](#vonage-16-dec-2026). The Bun relay (`relay.ts`) supports Twilio only.

- **Why it is needed:** the install sits behind the customer's router, so the phone network cannot call into it.
- **How it connects:** the install keeps one outgoing WebSocket open to this relay.

```
caller ── customer's line, forwarded ──▶ Twilio number
Twilio ── POST /twilio/voice (signed) ──▶ relay ── TwiML <Connect><Stream>
Twilio ◀── wss /twilio/media (μ-law 8 kHz) ──▶ relay ◀── wss /line ──▶ ArkAgent install
                                                       (outgoing from the install)
install ◀──▶ speech service (customer's own key; the relay never sees it)
```

**Two ways to run it, with the same behaviour and the same shared logic (`core.ts`):**

- **On Cloudflare Workers + Durable Objects, Free plan** (`worker/`): no server to keep.
  See [On Cloudflare Workers](#on-cloudflare-workers-free-plan). The address is
  `https://blackark-phone.blackark.workers.dev`.
- **On a Linux VPS with Docker** (`relay.ts`, Bun, behind Caddy). See [Deploy](#deploy).

## What it keeps

- **No audio, no transcripts and no speech keys.**
- **In memory only:** which install is connected for which line, and the live calls.
- **Logs:** the call id, the line name and the duration. Never a caller's number.
- **`data/lines.json`:** each line's name, Twilio number, the **SHA-256** of its line token, and the fallback number.
- **`.env`:** the Twilio Account SID and auth token, in a file with mode 600.

## What it trusts

| From | Checked by |
|---|---|
| Twilio webhooks | `X-Twilio-Signature` (HMAC-SHA1 with the auth token), and the Account SID must match |
| SignalWire webhooks (Workers relay) | `X-SignalWire-Signature` (HMAC-SHA1 with the project's Signing Key), and the Project ID must match. See [SignalWire](#signalwire-16-dec-2026) |
| Telnyx webhooks (Workers relay) | `telnyx-signature-ed25519` with `TELNYX_PUBLIC_KEY`, within 5 minutes, for BlackArk's Call Control app. See [Telnyx](#telnyx-16-dec-2026) |
| Plivo webhooks (Workers relay) | `X-Plivo-Signature-V3` with its nonce (HMAC-SHA256 with the auth token). See [Plivo](#plivo-16-dec-2026-workers-relay-only) |
| Vonage webhooks (Workers relay, [Vonage](#vonage-16-dec-2026)) | a JWT HS256 with the account's signature secret, over the body's SHA-256, for our API key and application, issued within 5 minutes |
| Twilio's media socket | the one-time key the signed webhook handed out for that call (30 s, single use) |
| An install | its line token (SHA-256 compared to `lines.json`); it can only act on calls on its own line |
| The hand-over number | `lines.json` only; the install cannot choose a number |

If the install is not connected, or drops mid-call, the caller goes to the line's fallback number. With no fallback, the caller hears a short Greek message.

## Requirements

- **A Linux VPS in the EU with Docker and the compose plugin.** 1 vCPU, 512 MB RAM and 1 GB disk are enough for a few calls at once. One.com shared hosting cannot run it: it can't hold WebSockets open.
- **A public IPv4 address and a DNS name** pointing at it, for example an A record `phone.blackark.uk`.
- **Ports 80 and 443 open.** Caddy gets the Let's Encrypt certificate on its own, because Twilio needs `https://` and `wss://` with a real certificate.
- **Outbound HTTPS to `api.twilio.com`**, used only for hand-overs and hang-ups.
- **With billing (v0.1.47):**
  - outbound HTTPS to `blackark.uk`, for the balance and the charges;
  - outbound SMTP over TLS to `send.one.com:465`, only for BlackArk's internal alert.
- **Images:** `oven/bun:1.3.14-slim` and `caddy:2.10.2-alpine`. Nothing else is installed: there is no Twilio SDK, and signatures are checked with Bun's built-in crypto.
- **Only one copy per set of lines.** The relay is a single process.

### Environment (`.env`, written by `setup`)

| Variable | Example | Secret |
|---|---|---|
| `RELAY_DOMAIN` | `phone.blackark.uk` | no |
| `PUBLIC_BASE_URL` | `https://phone.blackark.uk` | no; it must be exactly the URL Twilio is given |
| `TWILIO_ACCOUNT_SID` | `AC…` | no |
| `TWILIO_AUTH_TOKEN` | | **yes**: type it at the hidden prompt and never post it |
| `RELAY_LINES_FILE` | `/data/lines.json` (default) | no |
| `PORT` | `8080` (default, behind Caddy) | no |
| `BILLING_URL` | `https://blackark.uk/checkin/phone/` (written by `./deploy.sh billing`) | no |
| `BILLING_SECRET` | | **yes**: the same as `relay_secret` on blackark.uk; typed at a hidden prompt |
| `ALERT_SMTP_HOST`, `ALERT_SMTP_PORT` | `send.one.com`, `465` (written by `./deploy.sh alerts`) | no |
| `ALERT_SMTP_USER`, `ALERT_FROM` | the BlackArk mailbox alerts are sent from | no |
| `ALERT_SMTP_PASSWORD` | | **yes**: that mailbox's password, typed at a hidden prompt |
| `ALERT_TO` | BlackArk's own addresses, comma-separated | no |

### Endpoints

| Who | Endpoint |
|---|---|
| Twilio → relay | `POST /twilio/voice`: the "A call comes in" webhook, HTTP POST |
| Twilio → relay | `POST /twilio/status`: the call status callback |
| Twilio → relay | `POST /twilio/dialed`: where a billed line's forwarded leg reports its minutes (set by the relay itself in the `<Dial>`; nothing to configure in Twilio) |
| Twilio ↔ relay | `wss /twilio/media`: Media Streams, bidirectional, `audio/x-mulaw` 8000 Hz |
| install ↔ relay | `wss /line` with `Authorization: Bearer <line token>` |
| anyone | `GET /health` → `ok` |

## Deploy

```bash
# On the VPS, as a user who can run docker:
git clone --depth 1 https://github.com/amgadbarkat-ab/Ark-Agent.git && cd Ark-Agent/infra/phone-relay
./deploy.sh setup        # asks for the domain, the Account SID and (hidden) the auth token
./deploy.sh add-line demo-shop +30XXXXXXXXXX +30YYYYYYYYYY   # Twilio number, fallback person
#   → prints the line token ONCE: the on-site installer types it into the install's masked field
curl -fsS https://phone.blackark.uk/health   # ok
```

Then, in the Twilio console, for each number:

1. **A call comes in:** Webhook, `https://phone.blackark.uk/twilio/voice`, HTTP POST.
2. **Call status changes:** `https://phone.blackark.uk/twilio/status`.

**Twilio spend cap:** use a prepaid balance with **auto-recharge off**. That is the hard cap. Usage Triggers on top give early warnings.

**Other commands:** `./deploy.sh lines | remove-line <name> | status | logs | restart | update`.

## Test (on any machine with Bun, no Twilio)

```bash
bun test infra/phone-relay/relay.test.ts
```

The test checks that:

- an unsigned webhook, or one for a different account, is refused;
- with no install, the call goes to the fallback number;
- an unknown line token is refused;
- a media socket with a made-up key is closed;
- audio goes both ways;
- the hand-over uses the fallback from `lines.json`, not a number sent by the install;
- no caller number appears in the logs.

## Prepaid phone balance (v0.1.47)

**Which lines:** a line with a `customerId` (`./deploy.sh bill-line <line> <customer-id>`) is paid from that customer's prepaid balance on blackark.uk. See `infra/blackark-checkin/README.md`. **The balance never goes below zero.**

**When a call comes in**, the relay asks blackark.uk for the balance and the rates:
- **If it can't pay a first minute:** the call is not answered (`<Reject reason="busy"/>`). Twilio does not bill a rejected call.
- **If there is no install connected:** that first minute includes the forwarded leg to the fallback number.
- **If blackark.uk can't be reached** (Amgad, 17 Nov):
  1. **ONE call per customer** is answered on the last balance the relay knew. It is still held to that balance minute by minute, so it can never go below it.
  2. **Further calls** hear busy until blackark.uk answers again.
  3. **The cost:** anything that one call costs beyond what is later booked is BlackArk's, never the customer's. blackark.uk writes it off.
  4. **The alert:** BlackArk gets **one internal email** (`./deploy.sh alerts` sets the mailbox and the addresses) when an outage starts.
     - Not again for that outage, and not again for a new outage within the hour.
     - The relay logs when blackark.uk answers again.
     - The email says what is happening, and nothing about any customer or caller.
  5. **No relay mailbox set up:** the alert is only logged.

**During a call:**
- **Shortly before each minute ends** (12 seconds), the relay sets the next minute aside, out of what this customer's other live calls and any unsent charges have not already taken. The next minute is the incoming rate, plus the forwarded leg's rate once the caller is put through.
- **If it can't:**
  1. The install is told (`call.ending`).
  2. The caller hears «Ο διαθέσιμος χρόνος της γραμμής τελείωσε. Παρακαλούμε καλέστε ξανά αργότερα.» ("The line's available time has run out. Please call again later.")
  3. The call ends before the unpaid minute starts.
- **Putting a caller through** sets the forwarded leg's first minute aside first. If that can't be paid, the call ends the same way.

**When a call ends**, the relay reports it:
- **What is sent:** the call id, each part (incoming, or forwarded to a landline or a mobile) and its seconds. **Never the caller's number.**
- **If it fails:** a report blackark.uk did not take is held against the balance and sent again every minute, for a day.
- **The install:** gets the new balance on its line connection, and the app shows it under Settings → Phone line, with **Add €23.40 of phone time** in the last hour.

## Outgoing calls (v0.1.72)

Approved by Amgad on 15 Dec 2026. Both relays (Bun and Workers) do the same.

**Who asks:** a connected install, over its own `/line` socket (`{"type":"dial","requestId":"…","to":"+30…"}`). The app sends it only after a person approved that one call, and only while an administrator allows outgoing calls.

**What the relay checks itself, before dialling:**
- **The number:** only Greek landlines (`+302…`, landline rate) and Greek mobiles (`+3069…`, mobile rate). Premium-rate (90x), shared-cost (80x), personal (70x), short codes, numbers abroad and anything not E.164 are refused.
- **The line is billed** (has a `customerId`). A trial or demo line dials nothing.
- **blackark.uk answers.** There is no "one call while it is down" for outgoing calls.
- **The balance pays the first minute.** It is set aside before Twilio is asked to dial; each next minute is set aside before it starts; a call that cannot pay its next minute hears «Η κλήση τελειώνει τώρα. Ευχαριστούμε.» and ends.
- **Limits:** at most 2 outgoing calls of one customer at once, and 50 in any 24 hours.

**How it dials:** Twilio's `Calls.json` from the line's own number, rings for 30 seconds, at most 15 minutes, with the call's audio streamed to the install as for an incoming call. An outgoing call is never put through to the fallback: a hand-over request hangs it up.

**What it keeps:** the call's reference, its rate kind and when it was placed (for the limits), never the number dialled. Charges go to blackark.uk as `landline` or `mobile` parts: **no blackark.uk change**.

**Deploy (COO):** redeploy the relay (Workers: `wrangler deploy` from `worker/`; Bun: `./deploy.sh update`). No new secret or setting. The Twilio account must allow outgoing calls to Greece (Voice geographic permissions: Greece on, nothing else needed).

## A number at a SIP provider, through a Twilio SIP Domain (16 Dec 2026)

Ordered by Amgad on 16 Dec 2026 (#109), so ArkAgent Phone is not tied to a Twilio phone number. Both relays do the same.

**The route:** a Greek number at a SIP provider sends its calls to a Twilio SIP Domain, and the SIP Domain calls this relay like any Twilio call. No Twilio phone number is needed. The same route works for:
- Zadarma, Yuboto, didlogic and DIDWW numbers;
- a Cosmote, Vodafone or Nova SIP trunk;
- a customer's own phone system that can send a call to a SIP address.

**What the relay does with it:**
- **Finding the line:** a line takes SIP calls only on **its own SIP address**: an unguessable `l…@<domain>` that `cli.ts sip-line` makes and binds to it. A SIP call to any other address is refused with the Greek sorry. That includes one that writes a line's phone number in the address, and any call to a line with no SIP address bound.
  - **Why** (Security Engineer, PR 250): the SIP Domain lets in a whole provider by its servers' addresses, so anybody at that provider could otherwise call, and charge, any BlackArk line by writing its number.
- **The caller's number:** the install is given the number from the caller's SIP address.
- **Passing to a person:** Twilio refuses a SIP address as the caller ID of an ordinary call. So a call that came in over SIP is put through with the line's own number as caller ID. Ordinary calls keep the caller's own number, as before.
- **Billing:** a SIP call is charged exactly like any other, from the line's prepaid balance.

**Set-up (COO):**
1. **Twilio console:** Voice → SIP Domains → create one (for example `blackark.sip.twilio.com`).
   - **A call comes in:** Webhook, `https://blackark-phone.blackark.workers.dev/twilio/voice`, **HTTP POST**.
   - **Call status changes:** `…/twilio/status`, **HTTP POST**.
   - Allow the provider's addresses under the domain's **IP Access Control List** (from the provider's documentation), or set **credentials** that the provider uses.
2. **The line:** `cli.ts add-line <name> +30XXXXXXXXXX <fallback>`, with the provider's number as the line's number, exactly as today.
3. **Its SIP address:** `cli.ts sip-line <name> blackark.sip.twilio.com`. It prints `sip:l…@blackark.sip.twilio.com`.
   - Keep it in the password manager like a line token: whoever has it can ring the line.
   - `cli.ts sip-line <name> none` removes it, and running the command again makes a new one.
   - On the Bun relay, put the same `"sip": "l…@blackark.sip.twilio.com"` on the line in `lines.json`.
4. **At the provider:** point the number's incoming calls (SIP URI forwarding) at exactly that address.
5. **For passing calls to a person, and for outgoing calls:** Phone Numbers → Verified Caller IDs → verify the provider's number. Until it is verified, answering works, but Twilio refuses those two.

**Test after set-up:**
- one call to the number: answered in Greek, it shows in the app's call log with the caller's number, and the board's ledger has an incoming row;
- one call with the install closed: it rings the fallback, which shows the line's number.

## SignalWire (16 Dec 2026)

Ordered by Amgad on 16 Dec 2026 (#109): ArkAgent Phone is not limited to Twilio. A line can have its number at **SignalWire** instead.

**Not yet tried on a real call.** Built from SignalWire's public documentation (read on 16 Dec 2026) and tested against stand-ins only. COO's first test calls are the first real ones.

**Workers relay only** (`worker/`). The Bun relay (`relay.ts`) is unchanged and serves Twilio lines only: a `provider` on a line in `lines.json` is not read there.

**What is the same as Twilio:** SignalWire's Compatibility API (cXML) speaks Twilio's contract. A SignalWire call goes through the same code as a Twilio one:
- the same admission, prepaid balance, busy at zero, one call while blackark.uk is down, Greek sorry, fallback, hand-over, per-minute set-aside, time-up sentence, charges at the end and for the forwarded leg;
- outgoing calls with the same checks: Greek landlines and mobiles only, a billed line, blackark.uk answering, the first minute paid, 2 at once, 50 a day, one call per request id;
- the same messages to the install over `/line`: nothing changes for the app.

**What differs, and what the relay does about it:**

| | Twilio | SignalWire |
|---|---|---|
| Routes | `/twilio/voice`, `/status`, `/dialed`, `/media/<line>` | `/signalwire/voice`, `/status`, `/dialed`, `/media/<line>`, and `/signalwire/next/<line>` |
| Webhook signature | `X-Twilio-Signature`, HMAC-SHA1 with the auth token | `X-SignalWire-Signature` (or its `X-Twilio-Signature` alias), HMAC-SHA1 with the project's **Signing Key**: Twilio's base64 over the URL and sorted fields, or hex over the URL and raw body, with or without `:443`. Unsigned or other-keyed: 403 |
| Account check | `AccountSid` is the Account SID | `AccountSid` is the **Project ID** (a UUID) |
| Call ids | `CA` + 32 hex | UUIDs, taken in upper or lower case and kept in lower case. blackark.uk is sent `CA` + the first 32 hex of SHA-256(`signalwire:` + the lower-case id): the same every time, so a resent charge is booked once |
| REST | `api.twilio.com`, Account SID + auth token | `https://<space>.signalwire.com/api/laml/2010-04-01/Accounts/<project>/…`, Project ID + API token. Never follows a redirect: a 3xx counts as a failure |
| New cXML for a live call, and an outgoing call's cXML | sent inline (`Twiml`) | SignalWire documents no inline cXML, so the relay sends a `Url`: `/signalwire/next/<line>?k=…`, single use, for that call only, signed like any webhook, 60 s. Anything else gets `<Hangup/>` |
| An outgoing call's 15 minutes | Twilio's `TimeLimit` | not documented at SignalWire: **the relay ends the call itself**, at the 15th minute's set-aside (about 12 s before 15:00), with the Greek sentence. The relay's cut is the only limit on an outgoing call and on a forwarded leg |
| Ending a call (the app's hang-up; the time-up or 15-minute cut once its sentence has had 9 s) | new TwiML with `<Hangup/>` | REST "Update a Call" with `Status=completed`, which needs no cXML fetch. If the sentence's redirect fails, `Status=completed` is sent at once. One that fails is sent again at the next alarm (every 5 s, at most 10 minutes) until SignalWire's status callback says the call ended |

**Which routes a line answers:** a line answers only its own provider's routes, each checked with that provider's key before anything else is read.
- **Why separate routes:** the key that checks a webhook is known from the address before the line is looked up. A webhook signed by one provider can never reach the other's line, and Twilio's routes are byte-for-byte as before.
- **The Greek sentences:** SignalWire's documentation does not list Greek for `<Say>` without a voice. If the first test call is silent or not in Greek, COO sets `SIGNALWIRE_SAY_VOICE` to a Greek voice from SignalWire's text-to-speech list (for example a Google `gcloud.el-GR-…` voice). It is added to every Greek `<Say>` on SignalWire lines only.

**Set-up (COO, after Amgad's yes; never with a real key in a file, a commit or a chat):**
1. **SignalWire Dashboard:**
   - the space's address (`<space>.signalwire.com`);
   - the **Project ID**;
   - **API Credentials → Signing Key**;
   - a new **API token** with the **Voice** scope.
   - Use a prepaid balance with auto-recharge off, as for Twilio.
2. **`$W secret put SIGNALWIRE_SPACE`** and **`$W secret put SIGNALWIRE_PROJECT_ID`** (not secrets, but never in `wrangler.toml`, where a deploy would overwrite them; optional `SIGNALWIRE_SAY_VOICE` the same way).
3. **The secrets,** at wrangler's hidden prompt:
   ```bash
   $W secret put SIGNALWIRE_API_TOKEN     # the API token (Voice scope)
   $W secret put SIGNALWIRE_SIGNING_KEY   # API Credentials → Signing Key
   ```
   Until all four are set, `/signalwire/*` answers 503 and Twilio lines work as before.
4. **The line:**
   - a new one: `bun cli.ts add-line <name> +30XXXXXXXXXX <fallback> --provider signalwire`;
   - an existing one: `bun cli.ts provider-line <name> signalwire`, which keeps its token;
   - `bun cli.ts lines` shows `on SignalWire`. Billing is as before (`bill-line`).
5. **The number in SignalWire** (Phone Numbers → the number → Voice settings), handled as **cXML/LaML webhooks**:
   - **When a call comes in:** `https://blackark-phone.blackark.workers.dev/signalwire/voice`, **POST**;
   - **Status change callback:** `https://blackark-phone.blackark.workers.dev/signalwire/status`, **POST**.
   - Nothing else: `/signalwire/dialed` and `/signalwire/next/…` are given to SignalWire by the relay itself.
6. **Outgoing calls:** the SignalWire project must be allowed to call Greece.

**Test after set-up** (real calls; COO, with `$W tail` open):
- one call to the number: answered in Greek, shown in the app's call log with the caller's number, and the board's ledger has an incoming row;
- one call with the install closed: it rings the fallback;
- **a forwarded call:** one call with the install closed, answered at the fallback and kept for over a minute. The ledger has a row for the forwarded leg (mobile or landline rate) with about the seconds the fallback was on the call, and an incoming row for the whole call;
- one outgoing call from the app: it rings, and the ledger has a landline or mobile row;
- **a hang-up from the app:** one outgoing call, hung up from the app after about 30 s. The call ends at once on both phones, and `$W tail` shows no `HANG-UP FAILED` or `REFUSED`;
- **the 15-minute cut:** one outgoing call left running. At about 14:48 the Greek sentence plays and the call ends within about 10 s. The ledger has a row of no more than 900 seconds. If it is still going after 15:00, end it by hand and tell the PE: SignalWire took neither the cXML nor `Status=completed`;
- **does `CallDuration` include ringing?** On the outgoing call above, time the ringing (say 10 s) and the talk (say 60 s) with a stopwatch, and compare with the ledger row's seconds (`CallDuration` from SignalWire's status callback):
  - about 60: `CallDuration` counts from the answer, as Twilio's. Nothing to change;
  - about 70: it includes ringing, and customers are charged for ringing. Tell the PE: the relay must then charge from its own answer time (the stream's start), not from `CallDuration`, before SignalWire is offered to customers;
- `$W tail`: no `403` on `/signalwire/…`.
  - **A 403 means** the signature did not match: check `PUBLIC_BASE_URL` is exactly the address given to SignalWire, and that the Signing Key, not the API token, is the secret.
- **Which signature form to keep:** the relay takes both forms SignalWire documents (Twilio's base64 over the URL and sorted fields, and hex over the URL and raw body). Each webhook's form is logged: `$W tail` shows `signalwire: /signalwire/… signed in the fields form` (Twilio's) or `… in the raw-body form`. After the first live calls, COO sends the PE those lines; the PE keeps the form SignalWire used and removes the other in a reviewed PR, so only one form is accepted.

## Telnyx (16 Dec 2026)

Ordered by Amgad on 16 Dec 2026 (#109): ArkAgent Phone is not limited to Twilio.

**NOT TRIED ON A REAL CALL.** Everything below is built from Telnyx's public documentation and tested only against stand-ins (a fake Telnyx API, and webhooks signed with a key pair made in the test). The first real calls are COO's test calls below.

**Where:** the Workers relay only (`worker/telnyx.ts`). The Bun relay (`relay.ts`) stays Twilio only.

**What a Telnyx line does:** the same as a Twilio line, and the install cannot tell them apart. It gets the same `CA…` call ids, the same `call.start` / `call.status` / `call.end` messages, and the same base64 μ-law 8 kHz audio frames. Nothing changes on `/line`.
- **Billing:** the same balance rules. Busy when the first minute can't be paid. Each next minute set aside before it starts, and the Greek time-up sentence when it can't be. The forwarded leg charged at its own rate. The charge sent when the call ends.
- **Fallback:** the same. With no install, or the install drops, or it asks for a hand-over, the caller goes to the line's own fallback. With none, the caller hears the Greek sorry.
- **Outgoing calls (v0.1.72):** the same checks. Greek numbers only, the limits, the balance, and one call per request id. Telnyx places the call from the line's own number.

**How, and why Call Control rather than TeXML:**
- Each step the relay takes mid-call is one documented Call Control command on the call: stop the stream, put the caller through, say one sentence, hang up.
- The webhooks are JSON with one Ed25519 signature scheme.
- Bidirectional μ-law streaming is a parameter of `answer` and `dial`.
- The line object still decides in TwiML, exactly as for Twilio. `telnyx.ts` carries out those few TwiML answers (Reject, Say, Dial to the fallback, Connect/Stream, Hangup) as Telnyx commands. Anything else is hung up.

**What it trusts:**

| From | Checked by |
|---|---|
| Telnyx webhooks (`POST /telnyx/webhook`) | `telnyx-signature-ed25519` over `{telnyx-timestamp}\|{body}`, with `TELNYX_PUBLIC_KEY`; the timestamp within 5 minutes of now; `connection_id` must be `TELNYX_CONNECTION_ID`. Anything unsigned is refused (403) |
| A new incoming call | found by the number called (E.164), and only on a line marked Telnyx. Any other number hears the Greek sorry |
| Later webhooks of a call | the line named in the `client_state` the relay itself set, and only for a call that line object knows. A forwarded leg must name a call of that line |
| Telnyx's media socket (`wss /telnyx/media/<line>`) | the one-time key from the signed `answer`, as for Twilio (SHA-256 only, 30 s, single use). Telnyx's signature on the upgrade is checked whenever it is sent. With `TELNYX_REQUIRE_MEDIA_SIGNATURE = "true"`, an upgrade without a valid signature is refused (403) |
| A repeated webhook (Telnyx retries) | dropped by its event id, so nothing is charged twice. An event id counts as handled only once its handling has finished, so a webhook whose handling stopped half-way is taken again |
| Telnyx's API | the relay's requests carry `TELNYX_API_KEY` and never follow a redirect: a 3xx answer counts as a failure |

**Call ids:** a Telnyx call is `CA` plus the first 32 hex characters of SHA-256 of `telnyx:` + its `call_control_id`.
- The same call always gets the same id, so blackark.uk takes its charge once.
- A Telnyx id practically never equals a Twilio CallSid (that would take a 128-bit SHA-256 collision), so it cannot replay one.
- **No blackark.uk change is needed.**

**What differs from Twilio (the closest safe behaviour):**
- **Speaking waits for the answer.** Telnyx speaks, and puts a call through, only once the call is answered. So for the sorry and the fallback, the relay answers first, then acts when Telnyx's signed `call.answered` comes. The caller may hear a moment of silence first.
- **The fallback shows the line's own number,** never the caller's. Telnyx takes a number on the account, and the Workers relay keeps no caller's number to show.
- **Time-up:** the call is hung up 9 s after the Greek sentence starts, even if Telnyx never reports that the sentence ended. That is before the unpaid minute. The hang-up is then sent again every 5 s until Telnyx's `call.hangup` arrives (at most 10 minutes). The sorry for a number that is no line has the same backstop.
- **Seconds charged:** from Telnyx's `call.answered` time to its `call.hangup` time.
  - If `call.answered` is lost, an incoming call counts from the relay's own answer, and an outgoing call from the moment its stream starts with its one-time key (Telnyx's documentation starts an outgoing call's stream once it is answered; COO's first outgoing test call confirms that the ledger seconds match the call).
  - If `call.answered` arrives after `call.hangup` (late or out of order), the call is charged when it arrives. If either arrives while the relay is still waiting for Telnyx to take an outgoing call, it is kept and applied as soon as the call is stored.
  - blackark.uk books each call's charge once, so a late charge is never a second one.
- **The forwarded leg** (the caller put through to the fallback) is charged at its number's rate from its answer to its end. Its answer is the leg's own `call.answered`, or Telnyx's `call.bridged` on the leg or on the caller's call, whichever is earliest. If the leg's end comes first, it is charged when an answer of it arrives. A leg for which none of the three arrives is not charged: that cost is BlackArk's. When the leg ends, the caller's call is hung up, as Twilio's `<Dial>` does.
- **The Greek voice:** Telnyx's `speak` with Azure's Greek voice (`Azure.el-GR-AthinaNeural`), not Twilio's `<Say language="el-GR">`.
- **A stream that is not μ-law 8 kHz** is closed. The call then goes on as after any stream: hung up on a billed line, put through to the fallback otherwise.
- **SIP addresses** (the Twilio SIP Domain route above) are Twilio only. A Telnyx call must come in on a number.

**Set-up (COO).** Nothing is bought here: the Telnyx account, numbers and prepaid balance are Amgad's decision.
1. **Telnyx portal:**
   - Create a **Call Control** application (Voice API).
   - Set its webhook URL to `https://blackark-phone.blackark.workers.dev/telnyx/webhook`, API v2, HTTP POST.
   - Assign the line's number to it.
   - **Outbound Voice Profile** (for outgoing calls and for the fallback):
     - allow calls to **Greece only**. The fallback is always a Greek number; a line whose fallback is abroad has its forwarded calls refused by Telnyx;
     - set a **daily spend limit**;
     - set a **maximum rate per minute** that covers Greek landlines and mobiles and nothing dearer.
2. **The two plain settings, with `$W secret put`** (not secrets, but never in `wrangler.toml`, where a deploy would overwrite them):
   - `TELNYX_PUBLIC_KEY`: the account's public key, base64, from the portal's API Keys → Public Key page.
   - `TELNYX_CONNECTION_ID`: the Call Control app's id.
   - `TELNYX_REQUIRE_MEDIA_SIGNATURE` stays `"false"` in `wrangler.toml` until the first test call (below).
3. **The secret,** at wrangler's hidden prompt, never in a file or a chat: `$W secret put TELNYX_API_KEY`, a Telnyx API key (portal → API Keys).
   - Until all three are set, only `/telnyx/…` answers 503. Twilio lines are unaffected.
4. **Redeploy:** `$W deploy` from `worker/`.
5. **The line:** `bun cli.ts add-line <name> +30XXXXXXXXXX <fallback> --provider telnyx`.
   - Or, for a line that already exists: `bun cli.ts provider-line <name> telnyx`. Its token stays the same.
   - `bill-line` works as for any line.
   - `bun cli.ts lines` shows `on Telnyx`.

**Test calls after set-up:**
- one call with the install connected: answered in Greek; it shows in the app's call log with the caller's number; the board's ledger has an incoming row with the right seconds;
- one call with the install closed: after a moment it rings the fallback, which shows the line's number; the ledger has the forwarded row;
- one call to a billed line at zero balance: busy, not answered, nothing charged;
- one approved outgoing call to a Greek landline: it rings from the line's number; the ledger has a landline row;
- in `$W tail`: no refused webhooks (403) during the calls. If the webhooks are refused, check `TELNYX_PUBLIC_KEY` and `TELNYX_CONNECTION_ID`.
- **After the first test call, turn on the media signature:** if that call's audio reached the app and `$W tail` shows no 403 on `/telnyx/media/…`, set `TELNYX_REQUIRE_MEDIA_SIGNATURE = "true"` in `worker/wrangler.toml`, `$W deploy`, and make one more call. If that call has no audio (403 on `/telnyx/media/…`), Telnyx does not sign the upgrade: set it back to `"false"`, deploy, and tell the PE.

**Tests:** `bun test infra/phone-relay/worker/telnyx.test.ts`:
- unsigned, badly signed, stale, future-dated and other-app webhooks refused;
- 503 until set up;
- the call id rule;
- the sorry, then the hang-up;
- the fallback with no install;
- answered with a μ-law stream; audio, DTMF, clear and mark both ways; the media key working once; a forged upgrade signature refused;
- a non-μ-law stream;
- the install dropping;
- the hand-over and the hang-up;
- busy;
- charged at the end, and not again for a repeated webhook;
- the lost `call.answered` (incoming, outgoing, forwarded leg), a hang-up before the answer, and an answer or hang-up arriving while the call is being placed: each charged exactly once;
- `TELNYX_REQUIRE_MEDIA_SIGNATURE` off and on;
- the hang-up sent again until `call.hangup`, after the time-up and after the sorry;
- no redirect followed on Telnyx's API;
- an unanswered call not charged;
- the forwarded leg charged, then the call ended;
- a leg naming another line's call ignored;
- the time-up with its hang-up backstop;
- outgoing calls: placed, streamed and charged; ended with their stream; the refusals;
- the CLI.

## Plivo (16 Dec 2026, Workers relay only)

Ordered by Amgad on 16 Dec 2026 (#109): ArkAgent Phone is not limited to Twilio. A line can be **Plivo's** instead: its number is at Plivo, Plivo's webhooks ring it, and Plivo carries its audio and its outgoing calls.

**NOT YET TRIED ON A REAL CALL.** Built from Plivo's public documentation and tested only against stand-ins (`worker/plivo.test.ts`). The first test calls below are the first time it meets Plivo.

**Only on the Workers relay** (`worker/`). The Bun relay (`relay.ts`) is unchanged and takes Twilio only.

**What is the same as a Twilio line:**
- the install's side: the same `/line` socket, the same messages (`call.start`, `media` as base64 μ-law 8 kHz, `dtmf`, `mark`, `call.end`, `call.status`, `dial.result`, `phone.balance`); the install cannot tell the two apart;
- the prepaid balance: the same admission, a first minute set aside, each next minute before it starts, the time-up, ONE call while blackark.uk is down, the charges per part, unsent charges retried;
- the hand-over: only to the line's own fallback, its minute set aside first;
- outgoing calls (v0.1.72): the same checks (Greek numbers only, a billed line, blackark.uk answering, the first minute paid, 2 at once and 50 a day, one call per request id), 30 s ringing, 15 minutes at most.

**What it trusts:**

| From | Checked by |
|---|---|
| Plivo's webhooks (answer, hang-up, next XML, the forwarded leg's report) | `X-Plivo-Signature-V3` with `X-Plivo-Signature-V3-Nonce`: Base64 HMAC-SHA256, keyed by the auth token, of the exact URL, `?`, the fields sorted by name as name+value, `.`, the nonce. Unsigned, badly signed, nonce-less, or a field given twice: **403**, nothing reaches a line. Each nonce is taken **once**: the line keeps every nonce it took for two days and refuses a repeat with **403** (a request whose handling fails gives its nonce back, for Plivo's retry) |
| Plivo's stream WebSocket | the same signature of the stream URL and the same once-only nonce, only for a Plivo line (any other: **404**), then the one-time key (hex, 30 s, single use, SHA-256 only in storage) |
| A line | only a Plivo line answers Plivo's webhooks, and only a Twilio line answers Twilio's |

**What differs from Twilio, and why:**
- **The call id** the install and blackark.uk see is `CA` + the first 32 hex of SHA-256("plivo:" + Plivo's call UUID), the form blackark.uk's charge takes; the same for a call every time. An outgoing call's is made from Plivo's request UUID, which is all Plivo returns when it queues the call.
- **The Greek sentences:** Plivo's `<Speak>` has no Greek. The relay plays recordings from `PLIVO_AUDIO_URL` (`sorry.mp3`, `time-up.mp3`, `out-time-up.mp3`). Until they are set:
  - a call to a number that is no line here, or with no fallback, is **rejected unanswered** (not billed) instead of hearing the sorry;
  - a call whose time is up **ends without the sentence**, still before the unpaid minute.
- **The time-up never outlasts the paid minute,** whatever the recording's length: the relay answers `<Hangup schedule="N"/><Play>…time-up.mp3</Play><Hangup/>`, and Plivo ends the call N seconds on while the sentence plays (its XML reference: `schedule` "schedules a hangup while continuing to execute subsequent elements"). N is what is left of the paid minute less one second; with no whole second left, the call just ends. Once a call's time is up, a hand-over Plivo fetches late (`/plivo/next/forward`) gets a hang-up, never the fallback.
- **Busy:** `<Hangup reason="busy"/>` instead of `<Reject>`; Plivo does not bill it.
- **Hand-over and time-up:** Plivo's Transfer API tells Plivo to fetch the next XML from `/plivo/next/<forward|time-up|out-time-up>/<line>` (signed like any webhook), instead of TwiML sent inline.
- **The forwarded leg's seconds** come from the `<Dial>`'s `callbackUrl` (`/plivo/dialed/<line>`, its `hangup` event).
- **Repeated callbacks:** Plivo may send a hang-up or a Dial report twice; each is acted on once (kept a day): a hang-up per call, a Dial report per forwarded leg (`DialBLegUUID`). It is marked done only after its charge is taken or queued, so a failure before then lets Plivo's retry through. A second answer for a call the line has already answered is hung up, and neither resets nor re-admits it.
- **An outgoing call's request id** is read from `RequestUUID` (the Call API's callbacks) or `ALegRequestUUID` (Plivo's XML reference), whichever comes. An answer the relay refuses gives back the call's place and its first minute at once.
- **Plivo's API** (transfer, hang-up, new call) is called with `redirect: "manual"`, as the auth token goes with it: a 3xx is a failure, never followed.
- **Not supported:** calls through a Plivo SIP endpoint, and Plivo subaccounts (`X-Plivo-Signature-Ma-V3` is not read). Use the main account.
- **The caller's number** reaches the install through the stream's `extraHeaders` (digits only, as Plivo allows), and is not kept, as on Twilio.

**Endpoints (Plivo → relay):**

| Endpoint | What |
|---|---|
| `POST /plivo/answer` | the application's Answer URL; also the Answer URL of the relay's outgoing calls |
| `POST /plivo/hangup` | the application's Hangup URL; also for outgoing calls |
| `POST /plivo/next/<kind>/<line>` | set by the relay itself in a transfer; nothing to configure |
| `POST /plivo/dialed/<line>` | set by the relay itself in the `<Dial>`; nothing to configure |
| `wss /plivo/media/<line>` | the bidirectional `<Stream>`, `audio/x-mulaw;rate=8000`; set by the relay's XML |

### Set-up (COO)

1. **Plivo console** (main account, no subaccount):
   - **Voice → Applications → New:** Answer URL `https://blackark-phone.blackark.workers.dev/plivo/answer`, **POST**; Hangup URL `https://blackark-phone.blackark.workers.dev/plivo/hangup`, **POST**. Exactly these addresses, no trailing `/`: Plivo signs the address it calls.
   - **Phone Numbers:** attach the Greek number to that application. For outgoing calls, the account's voice geo permissions must allow Greece.
   - **Spend cap:** prepaid credit with auto-recharge off, as for Twilio.
2. **The relay** (`worker/`, the same terminal as in "Deploy"):
   - `$W secret put PLIVO_AUTH_ID`: the account's Auth ID (`MA…`; not a secret, but never in `wrangler.toml`, where a deploy would overwrite it);
   - `$W secret put PLIVO_AUTH_TOKEN` (the Auth Token, at the hidden prompt; never in a file or a chat);
   - optional, the same way: `$W secret put PLIVO_AUDIO_URL`, an `https://` folder holding `sorry.mp3`, `time-up.mp3` and `out-time-up.mp3`, the three Greek sentences of the Twilio relay, recorded;
   - `$W deploy`.
3. **The line:** `bun cli.ts add-line <name> +30XXXXXXXXXX +30YYYYYYYYYY --provider plivo` (prints the token once), then `bun cli.ts bill-line <name> <customer-id>` as for Twilio. `bun cli.ts provider-line <name> <twilio|plivo>` moves an existing line; `bun cli.ts lines` shows "on Plivo".

**The test calls, after set-up:**
- a call with the install open: answered, both hear each other, the app's call log has it, the board's ledger an incoming row;
- the same call put through to a person: the fallback rings; the ledger has the forwarded part;
- a call with the install closed: the fallback rings;
- an approved outgoing call to a Greek landline: it rings, it is carried, the ledger has a landline row;
- **the outgoing call's id field:** during that call, `$W tail` shows the call placed and then carried (`call.start` reaches the app). If Plivo's answer is hung up at once with "outgoing answer refused" or the call never reaches the app, Plivo names the request in a field the relay does not read (it reads `RequestUUID` and `ALegRequestUUID`): stop, outgoing calls need a fix;
- **the stream's extra headers:** on the first call the app shows the caller's number. If it shows none, or the stream is closed as "unknown call", Plivo hands `extraHeaders` back in another form than `key=…;from=…` (with or without `X-PH-`): stop, the relay needs a fix;
- **time-up:** a test customer with a balance for one minute (`blackark.uk` board, a top-up of one minute's rate) calls in and stays on: about 12 s before the minute ends the caller hears the time-up sentence (or nothing, without `PLIVO_AUDIO_URL`), and the call ends **before** 60 s: Plivo's call log shows a duration under 60 s, the ledger one minute. Then the same with a recording longer than 15 s: it is cut off, the call still ends before 60 s;
- **balance running out:** a balance for two minutes, the call put through to the fallback in the first: the forwarded minute is set aside, and the call ends before a minute nobody can pay; the ledger has an incoming and a forwarded row, and the balance is never below zero. While it ends, the app's "transfer" gets no fallback ringing;
- `$W tail` during them: no `plivo media: signature refused` line, and no `Plivo request refused, its nonce was used` line (Plivo sending the same nonce twice for its own retries would show here: stop, the relay needs a fix). If there is one, Plivo signs the stream differently from its documentation: calls are refused (fail closed), and the relay needs a fix before Plivo lines go live.

## Vonage (16 Dec 2026)

Ordered by Amgad on 16 Dec 2026 (#109): ArkAgent Phone is not limited to Twilio.

> **NOT tried on a real call.** Built from Vonage's public documentation and tested only against stand-ins
> (`worker/vonage.test.ts`). Nobody has called a Vonage number through it yet. The test calls below are
> the first proof.

**Where:** the **Workers relay only** (`worker/`). The Bun relay (`relay.ts`) stays Twilio's and is not
changed. A line is on Twilio unless it is set to Vonage, and **takes webhooks only from its own
provider**: a Twilio webhook for a Vonage line, or the other way round, hears the Greek sorry.

```
caller ── Vonage number (linked to BlackArk's Vonage application)
Vonage ── POST /vonage/answer (signed JWT) ──▶ relay ── NCCO: connect websocket
Vonage ◀── wss /vonage/media/<line> (16-bit PCM 8 kHz) ──▶ relay ◀── wss /line (μ-law, as for Twilio) ──▶ install
Vonage ── POST /vonage/event, /vonage/dialed/<key> (signed JWT) ──▶ relay ── charges to blackark.uk
relay ── PUT/POST api.nexmo.com (or the call's api-<region>.vonage.com) /v1/calls (JWT RS256) ──▶ Vonage
```

**The same as Twilio:**
- **The install sees no difference.** Same `/line` protocol, same messages (`call.start`, `media` as
  base64 μ-law 8 kHz, `mark`, `dtmf`, `call.status`, `call.end`), same `transfer`/`hangup`/`dial`.
  The relay converts Vonage's 16-bit linear PCM to and from μ-law, in 20 ms frames, in pure TypeScript
  (`worker/vonage-audio.ts`, no dependency).
- **Who may call:** a webhook is taken only with Vonage's signature: a JWT in `Authorization`, HS256 with
  the account's **signature secret**, `iss` Vonage, our `api_key` and `application_id`, issued within 5
  minutes, `payload_hash` equal to the SHA-256 of the exact body, and a token id (`jti`) the line has
  not seen in the last 10 minutes. A request with no `Authorization` header at all gets 503, so Vonage
  tries again; one signed wrongly, or a token used twice, gets 403.
- **The relay's own calls to Vonage:** signed RS256 by the application's private key, 5 minutes, with an
  `acl` that reaches only `/v1/calls/**`. They go to `api.nexmo.com`, or to the region the call's answer
  webhook named in `region_url`, and only if that is exactly `https://api-<region>.vonage.com`;
  anything else is ignored and `api.nexmo.com` is used. Redirects are never followed: a 3xx is a failure.
- **The media socket:** the same one-time key (30 s, single use, stored only as SHA-256), carried in the
  websocket's headers, which Vonage sends back in the socket's first message. The NCCO's `connect` has a
  `limit` (Vonage ends the socket after it): 7200 s, Vonage's maximum and under the relay's longest call
  (4 h); an outgoing call's is its own 15 minutes. Once Vonage accepts a hand-over, a time-up or a
  hang-up, the relay closes the call's media socket itself and the install hears `call.end`, as after
  Twilio's "stop".
- **Balance and limits:** the same `admit`, per-minute set-asides, Greek time-up sentence, hand-over,
  forwarded-leg charge, end-of-call charge, outgoing checks (Greek numbers only, 2 at once, 50 a day,
  first minute set aside, one call per request id). No blackark.uk change.
- **Call ids:** blackark.uk and the install take `CA` + 32 hex. A Vonage call is known by `CA` + the
  first 32 hex of SHA-256("vonage:" + its uuid): stable, never the uuid's own hex. The line's object
  keeps the uuid beside it for a day, to change the call at Vonage.

**What differs from Twilio** (the closest safe behaviour, fail closed):

| Twilio | Vonage on this relay | Why |
|---|---|---|
| `<Reject reason="busy"/>`: not answered, Twilio does not bill it | an **empty NCCO**: the call ends at once, nothing is connected | Vonage has no reject action. Vonage may bill BlackArk a few seconds of it. The relay does not keep a refused call, so whatever Vonage reports about it later (even "completed" with a duration) charges the customer **nothing**. Check BlackArk's own cost on the first test |
| a forwarded call shows the **caller's** number | it shows the **line's own** number | Vonage connects only from one of its own numbers |
| the status callback reports only the end | Vonage reports every state; only the end (completed, busy, failed, no-answer, canceled) is used | the same charges |
| the forwarded leg reports to `<Dial action>` | it reports to the connect's `eventUrl`, `/vonage/dialed/<key>`, a one-time key made for that call's hand-over (only its SHA-256 is kept). The relay ties the leg to its call by that key and the line's fallback, and charges its end **once** | Vonage legs have their own uuids, and a hand-over mid-call moves the caller's leg into a **new conversation** (Vonage's `transfer` event), so the conversation cannot be used. The `transfer` event names no number, so it reaches no line and is not needed |
| `<Dial timeLimit>` ends the forwarded leg with the call | at time-up or a hang-up, the relay also hangs up the forwarded leg (its uuid is recorded from its first event; a leg that reports after its call ended is hung up then) | a transferred leg would otherwise stay up on its own |
| an outgoing call's failure reported before Twilio's answer is read | kept for a minute and applied once the relay has stored the call, so its place and first minute are given back | Vonage can report it before its API answer is read |
| `<Hangup/>` after the stream | the NCCO ends, so the call ends | same effect |
| the install's audio goes to Twilio as it comes | it goes in whole 20 ms frames; a partial frame waits for the next audio, and a `mark` sends it padded with silence, then Vonage's `notify` | Vonage plays 20 ms PCM frames |
| SIP addresses (PR 250) | **not** on Vonage lines | Vonage's own numbers only |
| the Bun relay | **not** on the Bun relay | Workers only |

**Assumptions to check on the first test calls** (documentation, not yet seen live):
1. The answer webhook is **POST** with a JSON body (set "HTTP POST" for the Answer URL), and it is signed
   like the event webhook. If the answer is refused (403 in `wrangler tail`), check that "Use signed
   webhooks" is on and the signature secret is right.
2. `payload_hash` is the SHA-256 (hex) of the body exactly as sent.
3. The websocket's headers come back as top-level fields of the first message (`websocket:connected`),
   as in Vonage's example.
4. An empty NCCO ends a call without connecting it.
5. A hand-over mid-call (`transfer`) moves the caller's leg into a new conversation, and the forwarded
   leg reports to the `eventUrl` the relay gave its `connect` (test call 3 checks it in the ledger).
6. The answer webhook carries `region_url` as `https://api-<region>.vonage.com`; if `wrangler tail`
   shows calls changed at `api.nexmo.com` only, Vonage sent none or another form (still safe).

### Set-up (COO, after Amgad's yes)

Nothing is bought here. Buying a Vonage number or account is Amgad's decision.

**1. Vonage dashboard** (dashboard.nexmo.com):
- **API settings:** note the **API key** (not a secret). Under **Signed webhooks**, **replace the
  signature secret** with a long random one: at least 32 characters, made by the password manager's
  generator, kept only there. Anyone who has it can sign webhooks the relay believes come from Vonage.
- **Spend cap:** prepaid credit with **auto-recharge off**, as for Twilio. That is the hard cap if the
  private key ever leaked. Under the account's voice settings, allow outgoing calls to **Greece only**.
- **Applications → Create a new application**, name `BlackArk phone`:
  - **Generate public and private key.** The browser downloads `private.key`: keep it in BlackArk's
    password manager, never in a chat, a commit or a shared folder.
  - **Voice** on:
    - **Answer URL:** `https://blackark-phone.blackark.workers.dev/vonage/answer`, **HTTP POST**.
    - **Event URL:** `https://blackark-phone.blackark.workers.dev/vonage/event`, **HTTP POST**.
    - **Use signed webhooks:** on.
  - Save, and note the **Application ID** (not a secret).
- **Numbers:** link the Greek number to that application.
- **For outgoing calls:** allow calls to Greece in the account's voice settings, if asked.

**2. The relay's settings**, with `$W secret put` (not secrets, but never in `wrangler.toml`, where a
deploy would overwrite them): `VONAGE_API_KEY`, `VONAGE_APPLICATION_ID`. Until all four Vonage settings are set, `/vonage/…` answers 503 and Twilio lines
work as before.

**3. The secrets**, from `infra/phone-relay/worker`:

```bash
$W deploy
$W secret put VONAGE_SIGNATURE_SECRET          # typed at the hidden prompt
$W secret put VONAGE_PRIVATE_KEY < private.key # read from the file; it never appears on screen
```

**4. The line:**

```bash
bun cli.ts add-line <name> +30XXXXXXXXXX +30YYYYYYYYYY --provider vonage   # a new line
bun cli.ts provider-line <name> vonage                                    # or move an existing one
bun cli.ts bill-line <name> <customer-id>
bun cli.ts lines                                                          # shows "on Vonage" on it
```

`provider-line <name> twilio` moves it back. The install needs nothing new.

**Test calls, in this order:**
1. **Install closed:** call the number. The fallback rings and shows the **line's** number. Then the
   board's ledger has a forwarded (landline or mobile) row and an incoming row.
2. **Install open:** call it. ArkAgent answers in Greek, both sides hear each other clearly, and the app's
   call log shows the caller's number. The ledger has an incoming row.
3. **Hand-over mid-call:** during a call, pass it to a person; the fallback rings and answers. Talk a
   little over a minute, then hang up. The board's ledger has **one** forwarded (mobile or landline) row
   for that call, with the forwarded leg's seconds, and one incoming row. No row twice.
4. **Time-up on a forwarded call:** with a customer at about two minutes' balance, call, pass it to a
   person and keep talking. When the balance cannot pay the next minute, the caller hears the Greek
   sentence **and the fallback's phone is hung up too** (it does not stay connected to nobody). The
   ledger has the forwarded and incoming rows, and the balance does not go below zero.
5. **Outgoing:** from the app, call a Greek landline. It rings from the line's number. The ledger has a
   landline row.
6. **Low-balance refusal:** with a customer at under a minute's balance, a call is ended without being
   connected. The ledger has **no** row for it and the customer's balance does not move, even if Vonage's
   call log shows a few seconds (what Vonage billed BlackArk).
7. During all of it, `$W tail` shows no `refused` line and no 403.

## On Cloudflare Workers (Free plan)

Ordered by Amgad on 19 Nov 2026. **Not deployed:** COO deploys it.

**The address:** `https://blackark-phone.blackark.workers.dev`. The Worker is `blackark-phone`, on account subdomain `blackark`.

**Same as the Bun relay:**
- the same endpoints, TwiML and messages to the install;
- the same prepaid-balance rules, including the v0.1.49 top-up fix;
- the same logic, from `core.ts`.

**What differs is where state lives:**

| Part | Bun (`relay.ts`) | Workers (`worker/`) |
|---|---|---|
| The install's `/line` socket | `Bun.serve`, in memory | one **line** Durable Object per line, socket held with the **Hibernation API** |
| A call's media socket | `wss /twilio/media` | `wss /twilio/media/<line>`: the same line object, Hibernation API. Twilio gets this URL from the relay's TwiML; nothing to configure |
| The one-time media key | memory, 30 s | the line object's SQLite, **SHA-256 only**, 30 s, single use |
| The caller's number | memory, for the 30 s of the key | **not kept at all**: Twilio hands it back in the stream's own `<Parameter>`, and it goes straight to the install |
| Lines (number, token SHA-256, fallback, customer) | `data/lines.json` | the **directory** Durable Object's SQLite, changed with `worker/cli.ts` |
| Set-asides, unsent charges, last balance | memory | the line object's SQLite: survives eviction and restarts |
| Minute timing, retries, 5-minute re-ask | `setTimeout` / `setInterval` | the line object's **alarm**, set to the earliest of these |
| blackark.uk outage, one alert per outage | memory | the directory object (one state for all lines), alerts recorded in SQLite |
| The alert email | `Bun.connect`, TLS, port 465 | `connect()` from `cloudflare:sockets`, `secureTransport: "on"`, port 465 |
| Heartbeat | Bun's own pings | protocol pings are answered by the runtime. `{"type":"ping"}` is auto-answered `{"type":"pong"}` without waking the object (the install sends neither today) |
| Twilio's signature, SHA-256, billing HMAC | `node:crypto` | WebCrypto, checked against `node:crypto` in `core.test.ts` |

**Nothing new is installed in the repository:**
- no `wrangler` and no `@cloudflare/workers-types`;
- `worker/types.ts` declares the few types used;
- `worker/wrangler.toml` is written by hand;
- the bundle is about 43 KB, with no Node built-ins.

### What the Free plan carries

**The limits,** from Cloudflare's pricing and limits pages, read on 19 Nov 2026:

| Limit | Free plan |
|---|---|
| Workers requests | 100,000 a day, 10 ms CPU each |
| Durable Objects requests | 100,000 a day. Incoming WebSocket messages count **20 to 1**; outgoing messages, protocol pings and auto-responses are not counted |
| Durable Objects duration | 13,000 GB-s a day (128 MB per awake object) |
| SQLite | 5 million rows read and 100,000 written a day |

- **Over a limit:** that kind of operation **fails** until 00:00 UTC. That is an outage, not a bill.
- **CPU for an object:** 30 s, reset by each incoming message.

**What one call uses:**

- **Twilio's audio to the relay:** 50 messages a second, sent all through the call (silence included). That is 3,000 a minute, which counts as **150 requests a minute**.
- **The install's audio to the relay:** the speech service's deltas, sent as they come, each a few hundred milliseconds of audio, and only while the employee speaks. That is about 300 a minute (**15 requests**).
  - **Worst case:** the same 50 a second as Twilio (**150 requests a minute**).
- **Other per-minute costs:** the alarm, about 1 request a minute.
- **Once per call:** about 4 Worker requests (the voice webhook, the media socket, the status callback, the forwarded leg's report) and about 8 Durable Object requests.
- **Not requests:** the relay's calls to blackark.uk and to Twilio's API are subrequests.

| Per call-minute | Durable Object requests | How many call-minutes a day Free carries |
|---|---|---|
| Typical (Twilio 50/s, install about 5/s) | about 166 | **about 600 (10 hours)** |
| Worst case (both 50/s) | about 301 | **about 330 (5.5 hours)** |

**So plan on about 300 to 600 call-minutes a day,** roughly 100 to 200 calls of 3 minutes. Durable Object requests are the limit that binds first.

**The other limits come nowhere near:**
- **Workers requests:** about 25,000 calls a day.
- **Duration:** about 1,700 call-minutes. An idle line, with its install connected, hibernates and costs nothing.
- **SQLite writes:** a few per call-minute.

**CPU per message is not a problem.** Measured with the stand-ins (`bun test infra/phone-relay/worker/cpu.test.ts`, Bun's engine, stand-in overhead included): **about 3 µs per media message** each way. That is thousands of times under any limit. On Cloudflare's V8 the figure differs, but not by orders of magnitude.

**One assumption to check after the first test calls:**
- **The assumption:** that the Free plan's 100,000-a-day limit counts WebSocket messages at the same **20 to 1** as the pricing page.
- **If it does not:** each message would count as a request, and Free would carry only **about 30 call-minutes a day**. Workers Paid (USD 5 a month) would then be needed. Paid needs Amgad's yes.
- **How COO checks:** look at the Durable Objects request graph in the dashboard after a few test calls.

### What is different, or only in the Bun relay

- **SignalWire, Telnyx, Plivo and Vonage lines are on Workers only.** The Bun relay takes Twilio only; see each provider's section above.
- **One billed line per customer on Workers.**
  - **The rule:** `cli.ts bill-line` refuses a second line for a customer who already pays for one.
  - **Why:** each line object holds its own set-asides, so two objects could together spend a balance twice, below zero. The Bun relay shares one balance across a customer's lines.
  - **If it is needed:** a wallet object per customer can be added later.
- **The alert email:**
  - **What is known:** Cloudflare blocks only port 25 for `connect()`, and the board's IMAP already uses the same `connect()` with TLS (port 993).
  - **What is tested:** the SMTP conversation runs against a stand-in mail server.
  - **What is not:** it has not yet been sent from a real Worker.
  - **Either way:** every alert is recorded (`cli.ts alerts` shows the last 20, with "sent", "NOT SENT (why)" or "recorded only").
- **A deploy drops every socket.** Installs reconnect on their own within a second. A call in progress when COO deploys is cut: deploy outside business hours.
- **Changing lines:** a line's changes are seen at the next call; there is no caching. Removing a line closes its install's socket at once.
- **Moving from a VPS:** lines are not copied. Each line gets a new token, and its install needs it typed in again.

### Deploy (COO, after Amgad's yes)

**1. The API token.**
- **Account and scopes:** the same Cloudflare account and the same token scopes as the board: **Workers Scripts: Edit** and **Account Settings: Read**.
  - No D1, R2 or KV is used.
  - Durable Objects need nothing extra on Free: Workers Scripts Edit covers them, and SQLite-backed objects are allowed on Free.
- **Where it lives:** only in COO's own terminal.

```bash
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
export CLOUDFLARE_ACCOUNT_ID=<the account id; not a secret>
cd infra/phone-relay/worker
W="npx --yes wrangler@4.20.0"   # the same pin as the board
```

**2. The account's own settings, with `$W secret put`.** They are not secrets, but they are never written in `wrangler.toml`: a deploy replaces every value in that file, so a placeholder there overwrites the live setting (17 Dec 2026: Twilio's routes answered 503 for a minute). Set once, they survive every deploy. `worker/config.test.ts` fails a `wrangler.toml` that holds one.
- `$W secret put TWILIO_ACCOUNT_SID`: from the Twilio console (`AC…`). It can be set later: until it is, lines can be added and installs connect, and only Twilio's routes (`/twilio/…`) answer 503.
- `$W secret put ALERT_SMTP_USER`, `ALERT_FROM`, `ALERT_TO`: BlackArk's own mailbox and addresses. Unset, alerts are only recorded.
- `PUBLIC_BASE_URL` is already `https://blackark-phone.blackark.workers.dev` in `wrangler.toml`. Twilio signs this exact address.

**3. Deploy, then the secrets.** Each secret is typed at wrangler's hidden prompt. Never put one in a file, a commit or a chat.

```bash
$W deploy
$W secret put TWILIO_AUTH_TOKEN      # Twilio console → Account info → Auth Token
$W secret put RELAY_SECRET           # the same as relay_secret in blackark.uk's checkin/config.php
$W secret put ADMIN_TOKEN            # 32+ random characters (openssl rand -hex 32); keep it in BlackArk's password manager
$W secret put ALERT_SMTP_PASSWORD    # the alert mailbox's password; optional
$W secret put BOARD_TOKEN            # optional: the Control Board's read-only token (openssl rand -hex 32); never the ADMIN_TOKEN
curl -fsS https://blackark-phone.blackark.workers.dev/health   # ok
```

**The Control Board's view of the lines (`GET /board/lines`).**
- **What it is:** a read-only list for BlackArk's Control Board (`infra/control-board`, the Phone numbers page): each line's name, number, carrier (`provider`, Twilio when unset), the domain of its SIP address, the customer it is billed to, and whether a fallback is set.
- **What it never tells:** the SIP address's user part (it is what lets a call in), the fallback number, or any token.
- **The token:** `BOARD_TOKEN`, a Worker secret of its own, sent as `Authorization: Bearer …`. It opens nothing else: every `/admin/*` refuses it, `/board/lines` refuses ADMIN_TOKEN, and a BOARD_TOKEN set to the admin token is refused. Unset, wrong or missing: 404.
- **On the board:** the same value goes into the board's `RELAY_BOARD_TOKEN` secret, and `RELAY_LINES_URL` is `https://blackark-phone.blackark.workers.dev/board/lines` (see the board's README).
- **Changing a line** (its carrier, its customer, its SIP address) stays `cli.ts` with ADMIN_TOKEN: the relay refuses a carrier change during a live call.

**4. The lines.** Run from COO's terminal in `infra/phone-relay/worker`.

```bash
read -rs PHONE_ADMIN_TOKEN && export PHONE_ADMIN_TOKEN    # the ADMIN_TOKEN, typed hidden
bun cli.ts add-line demo-shop +30XXXXXXXXXX +30YYYYYYYYYY # Twilio number, fallback person
#   → prints the line token ONCE, on the terminal: the on-site installer types it into the install's masked field
bun cli.ts bill-line demo-shop <customer-id>               # pays its calls from that prepaid balance
bun cli.ts lines | bun cli.ts remove-line <name> | bun cli.ts alerts
```

**5. Twilio console, for each number** (Phone Numbers → the number → Voice configuration):
- **A call comes in:** Webhook, `https://blackark-phone.blackark.workers.dev/twilio/voice`, **HTTP POST**.
- **Call status changes:** `https://blackark-phone.blackark.workers.dev/twilio/status`, **HTTP POST**.

**6. The install:** Settings → Phone line.
- **Relay address:** `https://blackark-phone.blackark.workers.dev`.
- **Line token:** the token from step 4.

**Logs:** `$W tail` shows the relay's own lines live. They carry call ids, line names and durations, never a caller's number. Cloudflare's stored request logs are off (`[observability] enabled = false`), because they would hold Twilio's form fields.

### Test (no Cloudflare, no Twilio)

```bash
bun test infra/phone-relay        # the Bun relay, the shared core, the Workers relay and its CLI
```

**What the Workers tests cover,** over stand-ins for the runtime (`worker/stand-ins.ts`), blackark.uk, Twilio's API and a mail server (`worker/harness.ts`), and each other provider's API and signed webhooks (`worker/signalwire.test.ts`, `worker/telnyx-harness.ts`, `worker/plivo-harness.ts`, `worker/vonage-harness.ts` and their tests):
- **Webhooks:** a signed and an unsigned webhook, and one for another account.
- **No install:** the call goes to the fallback.
- **Tokens:** an unknown line token.
- **Carrying a call:**
  - audio both ways;
  - the one-time key, which a second stream cannot reuse;
  - the hand-over to the line's own fallback;
  - eviction (hibernation) mid-call;
  - the install dropping mid-call;
  - a newer install replacing an older one;
  - the auto-answered heartbeat.
- **Billing:**
  - busy at zero, and the forwarded leg in the first minute;
  - the balance pushed on every incoming call;
  - a call charged per part (forwarded leg, then incoming);
  - an unanswered call not charged;
  - the next minute set aside, and the cut with the Greek sentence;
  - the 5-minute re-ask by alarm;
  - one call while blackark.uk is down, busy after it, and one alert per outage, sent over the `connect()` stand-in on port 465 with TLS;
  - an unsent charge held and retried;
  - the second billed line refused.
- **Admin:** the admin door, and a removed line's install let go.
- **Plivo** (`worker/plivo.test.ts`, stand-in Plivo API and signed webhooks): unsigned, badly signed, nonce-less and doubled-field webhooks refused; the stream's signature; the call id; a call carried both ways with the one-time key; the hand-over; fallback with no install; busy; charged at the end, once; the forwarded leg; the time-up; one call while blackark.uk is down; outgoing calls and their refusals; the CLI and the directory's new column. The Security Engineer's findings: the time-up's scheduled hang-up inside the paid minute, and no hand-over after it; a replayed nonce refused on a webhook and on the stream; no second answer for a call; the stream only for a Plivo line; a retry after a failed hang-up charged once; Dial reports per B leg; both request-id fields; a refused answer's place and minute given back; `redirect: "manual"`.
- **The CLI:** the token printed once, on stderr only.
- **A SignalWire line** (`worker/signalwire.test.ts`): unsigned, badly signed, other-keyed and other-project webhooks refused; each provider's line only on its own routes; carried both ways; hand-over and time-up through SignalWire's API and the single-use cXML address; fallback with no install; busy; charged per part under its Twilio-form id; outgoing dial to the space with the project's credentials and the same checks; the 15-minute cap; the CLI's `--provider` and `provider-line`.
- **Vonage:** μ-law and resampling, the signed-webhook check (unsigned, another secret, `alg` none, another account, old, another body), the call id, the provider from `cli.ts`, each provider's webhooks reaching only its lines, a call carried both ways with the audio converted, the fallback, busy, the time-up sentence, charges at the end and for the forwarded leg, and outgoing calls with their refusals.
- **All five providers on one relay** (`worker/providers.test.ts`): a line of each provider, called on every provider's route with that route's own signature, is put through only on its own; on every other the caller hears the Greek sorry (Plivo, with no recordings, rejects it unanswered).
- **Logs:** after every test, no log line holds a caller's number.
