# Data protection (GDPR)

Written 2026-10-08, by engineering, from the code as it stands. It is the record of **what Ark holds,
where, why, for how long, who else sees it, and how a person exercises their rights**. It is not legal
advice: the privacy notice, the data processing agreements and the choice of lawful basis need a
lawyer's review before the first customer. Items only the owner can supply are marked **[owner]**.

## Who is responsible for what

- **Ark is the controller** of the data of the people who sign up: their account, their sign-in, their
  plan, what they tell their coworkers and what the coworkers do for them.
- On **Ark Team** and **Ark Team Enterprise**, a company's staff put the company's information into
  Ark. For that content Ark is the company's **processor**, and the company is the controller. Ark
  therefore needs a **data processing agreement** to offer those customers. **[owner]** (the standard
  clauses are short; the substance is this page.)
- **The legal entity is Value Data IKE**, a Greek private company (ΙΚΕ) that trades as **BlackArk** (named
  by the owner, 2026-10-09; earlier called "Black Ark"). Still to supply **[owner]**: the ΓΕΜΗ registration
  number, the registered address, the mailbox that answers privacy
  requests, and the country of establishment, which decides which data-protection authority supervises. Whether a Data Protection
  Officer is required depends on scale and should be asked of the lawyer.

## What Ark holds, and where

Everything lives in one PostgreSQL server in **West Europe** (two databases: `openbot`, the
application; `hub`, the conversations). There is no other store of customer data.

| Data | Where | What it is for | Kept |
| --- | --- | --- | --- |
| **Identity**: name, address, picture, when they signed in, how (Google, Microsoft, Okta), session records | `openbot`: `users`, `accounts`, `sessions` | Signing in; telling people apart | While the account exists. Sessions expire. |
| **Role** (administrator or not) | `user_roles` | Deciding who may reach the admin screens | While the account exists |
| **Account and plan**: which plan, status, the payment provider's customer and subscription ids, every billing event | `tenants`, `tenant_memberships`, `subscriptions`, `billing_events` | Selling and enforcing the plan | While the account exists. Not card or bank details: those never reach us. |
| **Terms accepted**: which version of the terms of service, and when | `terms_acceptances` | Showing what they agreed to | While the account exists. Included in the data export. Deleted with the account. |
| **Cloud running**, if they use Ark's cloud: whether it is on, their monthly limit, the prices they agreed to and when (each set of prices, with the dates it applied); the months charged, with the hours used and the amount; and a record of when each coworker's runs, computer and storage were in use (the runs are kept in every installation, and shown on the coworker's own page as a count and a time) | `cloud_accounts`, `cloud_charges`, `cloud_intervals` | Charging for what they chose to use, at the prices they agreed to; keeping them to their limit; explaining a charge; showing the people who may see a coworker how much it has worked | While the account exists. Included in the data export (without the payment service's reference or our notes). Deleted with the account. Staff's one row of prices (`cloud_rates`) holds no personal data. |
| **Coworkers** (bots) they created: name, instructions, the model they use, which tools they may use | `agent_profiles`, `agents`, `plugin_grants`, `bot_model_choices` | Doing the work | Until the coworker is deleted or the person is erased |
| **Conversations**: everything said to and by a coworker | `hub` database (threads and their event log); the application keeps only an index | Showing the conversation back; the coworker's memory of it | Until deleted or the person is erased |
| **Files** they attached to a conversation | `openbot`: `attachments` (the bytes are in the database) | Giving the coworker the file | Same |
| **Voice**: the transcript and length of a voice session | `voice_sessions` | Showing it back | Same. Audio itself is never stored (the provider's own retention applies). |
| **Their instructions and preferences**, skills and routines | `user_instructions`, `skills`, `routines`, `users.preferences` | Behaving as they asked | Same |
| **Model connections**: which provider and model, and **the key, encrypted** | `model_connections` | Using their own model account | Same. The key is never shown again, never exported and never sent to the browser. |
| **Connected apps** (Gmail and the like): that a connection exists; the vendor holds the token | `composio_connections`, `mcp_user_credentials` (encrypted) | Letting a coworker act in their app | Same. See the integration vendor below. |
| **Marketplace**: a publisher name, and any coworker they chose to share (an inert, secret-stripped snapshot), their installs from Ark's catalogue, and reports they made | `marketplace_publishers`, `marketplace_listings`, `marketplace_installs`, `marketplace_reports` | Sharing, if they chose to | Publisher and listings belong to the **account**: until taken down, or the account is erased. Installs and the link to a report go with the person. |
| **Audit trail**: who did what, when (sign-ins, role changes, billing changes, exports, erasures) | `audit_events`; and, with `AUDIT_SHIPPING=log`, a second copy of each event in the server log (Log Analytics) so the table can be checked against it | Security, accountability, dispute | **365 days in the hosted deployment** (`AUDIT_RETENTION_DAYS`), then removed. The log copy is kept as long as the log (**90 days** in `prod`). See "What is kept" below. |
| **Run slots**: which coworker is running now | `run_slots` | Enforcing the plan's limit | Seconds to minutes; removed with the person |
| **Server logs** | Log Analytics | Operating the service. A request line is the method, route pattern, status, time and a random request id: no path values, query, header, body, address, user id or error message (docs/ark/13, "What to watch") | **90 days** in `prod` |
| **Backups** | Azure | Recovery | **35 days** (point-in-time), copied to the paired region |

Nothing here is used for advertising, sold, or used to train a model.

## Who else sees it (sub-processors and other recipients)

| Who | What they receive | Why | Notes |
| --- | --- | --- | --- |
| **Microsoft Azure** (West Europe) | Everything, as the host | Hosting, backups, logs; and **Entra ID** for staff sign-in | Processor. Microsoft's data protection addendum applies to the subscription **[owner: confirm it is in force]**. Backups are geo-copied to the paired region (Europe). |
| **Stripe** (desktop app, bought on blackark.uk) | Name, email address, billing address, VAT number if a business gives one, what was bought, and the payment | Taking payment for plans and add-ons; working out VAT (Stripe Tax), invoices, refunds | **BlackArk is the seller.** Stripe is a processor for checkout and tax calculation, and holds card data under its own terms; we never see card numbers. VAT is added on top of the prices, and an EU business's VAT number gets the reverse charge (from 15 Dec 2026). BlackArk keeps the sale and tax records as tax law requires. |
| **Paddle** (hosted service only) | Name, address, country, what was bought, and the payment | Selling the hosted plan, tax and VAT, invoices, refunds | Paddle is the **seller (merchant of record)** for the hosted service and holds payment data under its own terms. It is an independent controller for that. We never see card numbers. |
| **The model provider the person chooses** (Anthropic, OpenAI, Google, xAI, NVIDIA or others they connect, or a local model) | The text, files and tool results of the conversation the coworker is having | Producing the answers | The person connects their own account, so the data goes where they instructed. With a local model it goes nowhere. The provider may keep copies of requests and answers under its own terms; for OpenAI's newer models ArkAgent uses its Responses API and does not ask it not to store them (Amgad, 15 Dec 2026). Providers are outside the EU in some cases; the transfer is under that provider's standard contractual clauses **[owner/lawyer]**. If Ark later provides its own managed model access, Ark's agreement with that provider is added here and the notice updated. |
| **Composio** (integration broker) | The connection to the apps the person links, and the calls a coworker makes through them | Letting a coworker use Gmail, Calendar, etc. | Processor. Erasure asks Composio to revoke the connection; if it does not answer, the person is told and staff are told **to follow up** (below). |
| **Cloudflare** (BlackArk's phone service, the relay) | A phone line's name, number and fallback number; each call's reference, minutes and time; the call audio while the call lasts | Connecting calls to the company's ArkAgent, and charging them | Processor. It does not keep the audio or a caller's number (a number dialled out is used to dial and not kept). US company; the transfer is under its standard contractual clauses (accepted by Amgad, 16 Dec 2026). |
| **Cloudflare** (blackark.uk's check-in and records, once the check-in has moved there) | Each installation's customer id, version and status; licences and what was bought; the email address given for a purchase, trial or support case; the team list and orders; the phone balance and its ledger. On the support board: support cases, and what a customer writes in Chat with BlackArk (from v0.1.78), until 1 week after the chat is closed | Licences, renewals, orders, support and the prepaid phone balance | Processor. The database is created in the European Union. Cloudflare keeps the database's history for up to 30 days, so a deleted record is gone from there up to 30 days after its deletion. The service's own log lines, which can name a customer id, are kept for up to 7 days; requests and internet addresses are not logged. US company; the transfer is under its standard contractual clauses **[owner: confirm for this use before it is switched on]**. The website, email and domain stay with one.com. |
| **The AI support assistant's service** (NOT IN USE YET; Chat with BlackArk stays closed until it is) | What a customer with 24/7 Priority Support writes in Chat with BlackArk, the answers, the language, the app version and whether it is a trial or a paid plan. Never the customer id. It is told of one chat at a time, and can open only that one, for an hour | Answering first, at any hour; people answer where it cannot | **[owner: the chat is opened only with a data processing agreement with the company that runs it and its model provider, and both named here and in the privacy notice. Amgad approved an AI assistant that reads and answers customers' messages, for 24/7 Priority Support only, on 22 Dec 2026]** |
| **Cloudflare** ("Train your agents", from v0.1.78, only when a customer orders it; storage confirmed by Amgad, 22 Dec 2026) | What the customer's administrator read and agreed to send: chosen digital employees' set-up and memories, the goal, the business context and, if ticked, that administrator's own chats, with personal details that have a pattern covered on their computer first | BlackArk's staff train those digital employees | Processor of ours; for the customer's staff and customers we are the processor and it is a sub-processor (DPA, Annex IV, draft). A private bucket in the European Union, deleted 1 week after the subscription ends. **[owner: the DPA annex and the agreement's wording need Amgad's approval before it is switched on]** |
| **The phone carrier of the line**: Twilio, SignalWire, Telnyx, Plivo or Vonage, whichever the line is on (#109, Dec 2026) | The caller's and the called number, the call audio while the call lasts, and the carrier's own call records | Carrying the calls to and from the phone network | Processor. Only the line's own carrier sees its calls. Each is a US company; the transfer is under its standard contractual clauses (accepted by Amgad, 16 Dec 2026). A customer's line moves to another carrier only after the 30 days' notice in the data processing agreement (clause 4.2) and once that carrier's real-call tests have passed. The privacy notice says "the communications provider that carries the calls", which covers each of them. |
| **Google** | That the person signed in | Sign-in with Google | Independent controller for its own sign-in. |
| **A transcription provider**, if the deployment enables dictation | The audio of a dictation | Turning speech into text | Optional; off unless configured **[owner: decide before launch]**. |
| **Let's Encrypt** | The site's domain name | Certificates | No personal data. |
| **OpenFreeMap** (free open map tiles, OpenStreetMap data) | When a digital employee makes a 3D map for a video: the map tiles of an area of about 6 km around the property, the computer's internet address, and that the request comes from ArkAgent | Drawing the map intro on the business's own computer | Independent; no account or key. The area can be a private seller's home, so the person approves each map on a card that says what is sent. Desktop app only. |

There are **no analytics, advertising or tracking services** in the product. CopilotKit's telemetry
and its hosted service, which the original code called, have been removed and replaced (docs/ark/05).
Email: BlackArk's support mail (General@ and support@blackark.uk, Microsoft 365) sends case replies and new-case notices; blackark.uk sends trial codes, codes to reset a password (from v0.1.80) and low-balance emails from its own host, or, once the check-in has moved to Cloudflare and this is switched on (v0.1.80), through BlackArk's Microsoft 365, from a mailbox of its own that keeps no copy of them. When an email cannot be delivered, the notice of that comes back to this mailbox, and can repeat the address and part of the email; nobody signs in to the mailbox. BlackArk counts the emails it hands over (free trial or other, and when) and those that could not be sent, for a day, without the address. The privacy notice says which emails are sent and with what (the free trial, the reset of a password, the phone line and support), and that BlackArk uses service providers for communications, without naming one; it does not mention these delivery notices.

Support, when an administrator is locked out (from v0.1.80): the administrator resets the password in the ArkAgent window on the main computer, with the code sent to the registered email. When that page does not send a code, support first checks who is asking, through the contact details BlackArk has on file and never through those in the request; then it helps them start ArkAgent again on the main computer, so that its own window opens. If the registered mailbox is lost too, ArkAgent has no way round the code today, and the case goes to BlackArk's engineers. Support never sets, asks for or receives a password or a code.

## Lawful basis (for the lawyer to confirm)

- Running the service the person signed up for, and charging for it: **contract**.
- Security logging, abuse handling, the audit trail: **legitimate interest** (and a legal duty where
  a regulator or court requires it).
- Tax and accounting records: **legal obligation**, held by BlackArk as the seller for desktop sales (Stripe), and by Paddle as the seller for the hosted service.
- Anything marketing or non-essential: **consent**, asked separately. None exists today.

## People's rights, and how each is met

Everything marked *self-serve* is done by the person themselves, signed in, at **Settings → Your data**.
The month the law allows to answer starts when we receive the request; the screens answer at once.

| Right | How |
| --- | --- |
| **Access and portability** (Art. 15, 20) | *Self-serve.* **Download your data** gives one JSON file: account, plan, coworkers, instructions, skills, routines, connections (without the keys), conversations, voice transcripts, file names, marketplace items and the audit entries about them. Staff can produce the same for somebody who wrote to us (Admin → People → Export). Every export is on the audit trail. |
| **Erasure** (Art. 17) | *Self-serve.* **Delete my account** (the person types their own address to confirm). Staff can do it for someone who wrote to us (Admin → People → Erase…, typing that person's address). What happens, in this order, so a failure leaves them exactly as they were and the request can simply be repeated: (1) their subscription is stopped at Paddle (if that fails, nothing else happens and they are told why); (2) their conversations are removed from the hub; (3) each connected app is revoked at the vendor; (4) in **one transaction**, their coworkers, files, voice transcripts, skills, routines, instructions, model and app credentials, sessions and sign-in links, marketplace items, and then the person; (5) if they were the only member of a hosted account, the account and its plan go too. |
| **Rectification** (Art. 16) | Their name and details come from the sign-in provider and can be corrected there or by writing to us. Their coworkers and instructions they edit themselves. |
| **Restriction and objection** (Art. 18, 21) | By writing to us. Staff can remove access immediately (Admin → People) without erasing, which holds the data without using it. |
| **Complaint** | To the supervisory authority; stated in the privacy notice. |

**Refusals, on purpose.** An administrator cannot erase their own account from the self-serve screen
(another administrator does it), and the **last** administrator cannot be erased at all: the role has
no way back in. A shared company account's other members are never removed by one member's request.

### What is kept after erasure, and why

1. **The audit trail**, until its retention period ends (365 days). It records that an action happened
   and which account id did it, not the contents of anything. It is append-only by design, because a
   record that can be edited is not evidence. An erasure is itself recorded there (the id, not the
   address). Its retention is the compromise between the duty to be able to show what happened and the
   duty not to keep what is not needed; **the lawyer should confirm 365 days**.
2. **The sale and tax records**, because tax law makes the seller keep them: BlackArk's for a desktop purchase (Stripe), Paddle's for the hosted service. We hold no copy of
   payment details; a person who wants Paddle's records erased or exported asks Paddle.
3. **Backups**, which fall out of the 35-day window by themselves. They are not queried or restored
   except in a disaster, and after a restore every erasure made since the restore point is **done
   again** (docs/ark/13-azure-hosting.md). A person erased today is therefore fully gone from the
   systems within 35 days.
4. **On a shared Team or Enterprise account, what belongs to the account stays.** One member's erasure
   removes that member and everything of theirs (their coworkers, files, conversations, keys,
   sign-ins). It does not remove the account, its plan, or the publisher name and shared listings the
   account owns: those are the company's, and they go when the company's account is erased. Nobody can
   have installed a shared listing (they are view-only), so nothing of anyone else's depends on it.

5. **On Windows, the copy a repair of the set-up kept** (from v0.1.80), if there is one: a file
   `podman-openbot-<number>.tar` in the folder **`ArkAgent-copies`**, beside the `ArkAgent` folder on the
   person's own computer. It is not protected, may hold chats and sign-ins from before the repair, and
   never reaches us. Neither erasing an account nor removing ArkAgent deletes it. The set-up window
   deletes it (**Delete this copy**), or the person deletes the folder. A copy that was cut off half-way
   (`podman-openbot-<number>.tar.part`) may hold the same, and the window does not show it: only
   deleting the folder is sure to remove both. Whoever answers an erasure request from a desktop
   customer tells them so.

The erasure result lists anything that could not be done automatically (for example an integration
vendor that did not answer) so staff can chase it. That list goes into the audit entry.

## Security measures (the short version; detail in 15-security-review.md)

- Keys, tokens and passwords are **encrypted at rest** with a key that is not in the database or the
  repository, are write-only in the product and never leave the server (not to the browser, not in an
  export).
- Everything is encrypted in transit: HTTPS to the browser, TLS to the database.
- The database is **not on the internet**. Staff reach the cluster only through Entra ID.
- Customers' data is separated by account inside the application (one rule shared by every place
  that reads it) and tested across two customers. It is **not** separated by row-level rules in the
  database; see the open items in 15-security-review.md.
- Access to production secrets is logged by Key Vault; the pipeline never reads them.
- Staff administrator rights come only from a sign-in that can prove the address is theirs.
- Sharing a coworker publicly refuses secrets and private data before anything is published.

## If something goes wrong: a personal-data breach

Within **72 hours of becoming aware** the supervisory authority must be told, unless the breach is
unlikely to put people at risk; if the risk is high the people affected must be told without undue
delay. So:

1. **Contain**: revoke the access that was used; roll back or take the affected service down; rotate
   every secret that could have been read (13-azure-hosting.md, "Secrets and rotation"; Key Vault's
   access log says what was read).
2. **Record**, in a dated note kept outside the product: what happened, when it was noticed, what
   data and how many people, what was done.
3. **Decide** (owner, with the lawyer) whether the authority and the people must be told, within the
   72 hours. If unsure, report: reporting that proved unnecessary costs little.
4. **Tell**: the authority through its online form; the people affected in plain words (what, what it
   means for them, what to do, who to contact). Customers on Team plans are told too, since they are
   the controller of their staff's content (the DPA sets the time).
5. **Learn**: fix the cause and add a test or a check.

## The legal drafts

Written from this page, for a lawyer to review: [the privacy notice](../legal/privacy-notice.md) (shown in
the app at `/privacy`, which is also the address Google's sign-in consent screen asks for) and a
[data processing agreement template](../legal/data-processing-agreement.md) for Team and Enterprise
customers, and [the terms of service](../legal/terms-of-service.md) (shown at `/terms`; the sign-in
screen links to it, and `TERMS_ACCEPTANCE=required` makes a customer accept the version in force before
anything else, recording which version and when; staff are never asked). The terms are a draft with
bracketed items for Value Data IKE and clauses (liability, governing law, consumer rights) marked for the
lawyer. Acceptance is not asked while the setting is `off`, which is the default, because recording
agreement to a draft records agreement to nothing: **switch it on when the text is final**, and bump
the `**Version:**` line (then run `bun scripts/generate-app-config.ts`) whenever a change must be
accepted again. Acceptance is enforced by the app, not the server: a script that talks to the API
directly is not stopped, and the record shows who did accept.

**Statements in those drafts that must be true on the day they are published.** Each is a promise to
customers, so check each one rather than assume it:

- [ ] Staff sign in with multi-factor authentication (an Entra conditional-access policy; security
      review O9).
- [ ] The audit trail is kept 365 days (`AUDIT_RETENTION_DAYS`, set in `values-azure.yaml`).
- [ ] Server logs are kept 90 days and backups 35 days (the `prod` sizing).
- [ ] A restore has been rehearsed (13-azure-hosting.md).
- [ ] Composio's location and terms are known and a data processing agreement is in place.
- [ ] The Azure contracting entity named in the sub-processor table matches the agreement.
- [ ] If the breach-notice time in the agreement template is changed from 48 hours, the breach
      procedure above agrees with it.

## Before the first customer

- [ ] Privacy notice, terms of service and data processing agreement reviewed by a lawyer; their
      [bracketed] items filled in; `TERMS_ACCEPTANCE=required` set in the deployment.
- [ ] Microsoft's data protection addendum, Paddle's terms, Composio's DPA and each default model
      provider's DPA in place; standard contractual clauses for any transfer outside the EEA.
- [ ] A named person and mailbox who answers privacy requests within the month.
- [ ] Audit retention (365 days) confirmed.
- [ ] A rehearsal: sign up a test account, fill it, export it, erase it, and check with the checklist
      above that nothing is left, in a `dev` deployment with the real hub and Paddle's sandbox.
      (The automated tests do this against a database with fakes for the hub and the payment service;
      the rehearsal is the real thing.)
- [ ] The Composio and Paddle steps of erasure rehearsed against the real services, since only fakes
      stood in for them in testing.
