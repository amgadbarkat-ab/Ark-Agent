# Customer trials (#109)

How BlackArk sets up, changes and ends a customer trial of the ArkAgent desktop app (v0.1.37 on).

## Once: the signing key

On the signing computer (Bun needed), from a checkout of this repository:

```
bun scripts/ark-trial.ts keygen
```

The private key goes to `~/.arktrial/ark-trial-private.pem`, readable by you only, and is never
printed. Keep it and one offline backup. Only the printed PUBLIC key is shared: it goes into
`shared/trial-public-key.ts`, and every build from then on trusts it. Running keygen again does not
replace an existing key.

## Per customer: the profile

1. Write the draft, as in `profile-draft-example.json`:
   - `customer.id`: lower-case letters, digits and hyphens. Unlock codes name this.
   - `startsAt` / `endsAt`: fixed instants, with the Athens offset.
   - `plan`: `team`.
   - `createBlocked`: `true`.
   - `addons`: paid add-ons the customer has paid for, for example `["phone"]` (answering the
     business's phone line). Leave it out until the customer has paid: without it the add-on is
     off on that install, its settings are hidden and nothing connects.
   - `checkInUrl`: `https://<BlackArk server>/api/trial-checkins`, or leave it out.
   - `roster`: per employee, `key`, `name`, `title`, `roleDescription` (600 characters at most),
     `instructions`, and optionally `basedOn` (an official role's slug, which brings its skills) and
     `lead: true`. Also optionally, per employee:
     - `mail`: `{ "folders": [...], "from": "..." }` gives it the business's mailbox (v0.1.38);
     - `priceList: true` gives it `find_price`, the business's uploaded price list (v0.1.40). Its
       instruction should say: prices only from `find_price`; if it says the prices are not loaded,
       say so and give none;
     - `video: true` gives it video editing on that computer (v0.1.40), for example a social-media
       content employee.
2. `bun scripts/ark-trial.ts sign-profile demo-shop.json` writes `demo-shop.arktrial`.
3. `bun scripts/ark-trial.ts show demo-shop.arktrial --public-key <public key>` prints what it says and
   whether the key signed it.
4. On the customer's computer, in the setup session: put the file in the import folder. See
   [Loading the profile on site](#loading-the-profile-on-site-from-v0150) below. No screen in the
   app offers this any more.

Official role slugs for `basedOn` (the tool refuses any other): `sales`, `front-desk`, `marketing`,
`accounting`, `support-agent` (Customer Support), `inventory-logistics`, `executive-assistant`
(Personal Secretary), `operations-coordinator` (Chief of Operations), `sales-engineer`,
`finance-assistant` (Finance), `programmer`, `chief-of-staff`, `designer`, `coding-engineer`,
`code-reviewer`, `research-analyst`, `writing-editor`, `legal-helper`. An employee with no `basedOn` is a custom one:
its standing instruction is all it has.

## Afterwards: unlock codes

```
bun scripts/ark-trial.ts sign-code --customer demo-shop --action extend --until 2027-01-15T23:59:59+02:00
bun scripts/ark-trial.ts sign-code --customer demo-shop --action end
bun scripts/ark-trial.ts sign-code --customer demo-shop --action paid
```

The customer pastes the printed `ARK1-…` line into **Settings → Plan → Trial → Unlock code**. Each
code works once, and only for its customer.

## Check-ins

BlackArk's own ArkAgent server, with `ARK_TRIAL_RECEIVER=true`, receives check-ins at
`/api/trial-checkins` and lists them in **Admin → Trials**. Each one carries the customer id, a
random install id, the version, the status, the days left, the end and the number of trial
employees. Nothing else is sent.

## Loading the profile on site (from v0.1.50)

For COO and the on-site installer. ArkAgent is one release for everyone, and no screen in it names a
customer or offers a trial profile. The setup window's **Import trial profile** button and the
**Choose file** rows on the Activate screen and in Settings → Plan are gone. The signed profile is
loaded only in the setup session, on the customer's computer, from a folder.

**The folder** is `import` inside ArkAgent's config folder:

| System | Import folder |
| --- | --- |
| Windows | `%APPDATA%\blackark.arkagent\import\` (for example `C:\Users\<name>\AppData\Roaming\blackark.arkagent\import\`) |
| macOS | `~/Library/Application Support/blackark.arkagent/import/` |
| Linux | `~/.config/blackark.arkagent/import/` (or `$XDG_CONFIG_HOME/blackark.arkagent/import/`) |

ArkAgent makes the folder the first time it opens its app. Before that, make it yourself; the name
must be exactly `import`.

**Steps:**

1. Sign and check the profile at BlackArk as above (`sign-profile`, then `show ... --public-key`).
   Bring the `.arktrial` file on a USB stick or download it on the customer's computer.
2. Install ArkAgent and run the setup window as usual.
3. Copy the `.arktrial` file into the import folder:
   - **Windows:** press Win+R, type `%APPDATA%\blackark.arkagent`, press Enter. Open `import` (make
     it if it is not there) and paste the file.
   - **macOS:** in Finder, Go → Go to Folder… (Shift+Cmd+G), type
     `~/Library/Application Support/blackark.arkagent`, press Return. Open `import` (make it if it is
     not there) and drop the file in. Or in Terminal:
     `mkdir -p ~/Library/Application\ Support/blackark.arkagent/import` then
     `cp demo-shop.arktrial ~/Library/Application\ Support/blackark.arkagent/import/`
   - **Linux:** `mkdir -p ~/.config/blackark.arkagent/import && cp demo-shop.arktrial ~/.config/blackark.arkagent/import/`
4. Open ArkAgent's app: finish the setup window, or, if ArkAgent is already running, quit it from the
   tray and open it again. The file is sent as the app opens, once ArkAgent's server is running.
5. Check that it went in:
   - the trial employees are on the Digital Team, and Settings → Plan shows the trial's days left;
   - the file has moved to `import/imported/` (its name now starts with the time);
   - `import/import.log` has a line with `"outcome":"imported"`.
6. Nothing left to clear up: the file in `imported/` is the record. Leave it.

**When it is refused** (not a profile, not signed by BlackArk, changed after signing, for another
customer, or older than the one already in): the file moves to `import/refused/` and the reason is
in `import/import.log` as `"outcome":"refused","reason":"..."`. The customer sees nothing: the window
opens as usual, without the trial. Fix the file at BlackArk, sign it again, and repeat from step 3.

**When ArkAgent's server was not running yet:** the file stays in `import/` and the log says
`"outcome":"unreachable"`. It is sent the next time the app opens.

**What is checked and recorded:** the signature is checked by ArkAgent's server against BlackArk's
trial public keys, exactly as before v0.1.50. Every attempt is one JSON line in `import/import.log`:
time (UTC), file name, the file's SHA-256, the outcome and the reason. An import that changed the
trial is also written to ArkAgent's audit log as `trial.profile_imported`, with the customer id, the
end date and the number of employees.

A file the old setup-window button kept (`trial.arktrial` in the config folder, v0.1.37 to v0.1.49)
and that never went in is moved into `import/` and goes the same way.

## Activation (from v0.1.42)

The desktop app opens only with one of three things:

- the trial profile above, loaded from the import folder in the setup session;
- a **trial activation code**;
- a **paid licence key**.

Without one of them, the **Activate ArkAgent** screen is the only screen.

```
# A trial without a setup session: opens ArkAgent until that moment, on any computer.
bun scripts/ark-trial.ts sign-trial-code --customer demo-shop --until 2026-12-17T23:59:59+02:00 [--plan team] [--addons phone]

# Paid: valid until the period end plus 7 days' grace. --renew-url is where the app asks daily.
# From v0.1.70 a key with --renew-url needs blackark.uk's confirmation at least every 3 days, which
# blackark.uk gives only to a customer with an active (or past-due) licence there. For a key signed
# by hand for a customer blackark.uk does not know, leave --renew-url out, or the app stops 3 days on.
bun scripts/ark-trial.ts sign-license --customer demo-shop --period-end 2026-12-17 --seats 1 [--plan team] [--addons phone] [--renew-url https://…]

bun scripts/ark-trial.ts show ARK1-… --public-key <base64>
```

**Where to enter them:** the person types the printed `ARK1-…` line on the Activate screen, or later
in **Settings → Plan → Activation**. The same box also takes the unlock codes above.

**Which key signs what:**

- **Trial activation codes:** the trial key.
- **Licence keys:** the licence key, `--key ~/.arklicense/ark-license-private.pem`. The app also
  accepts the trial key for a licence (`shared/license-public-key.ts`). blackark.uk does not: it
  takes a licence as proof only with its own `license_public_key`. A licence signed with the trial
  key opens the app, but sub-profiles, Help & support and the renewal check are refused.

**What the server refuses:**

- a code or key that BlackArk did not sign;
- a code or key for another customer than the one the computer is set up for;
- a code or key whose end has already passed;
- a trial code on a computer that has a paid licence;
- a licence key that ends sooner than the one already entered.

**Typing a key twice:** entering the same licence key again changes nothing.

**Renewal:** the app POSTs `{customerId, installId, version, nonce, validUntil}` to the key's
`renewUrl` once a day. If the answer is `{"key": "ARK1-…"}` with a newer signed licence key for the
same customer, the app takes it. If the answer is `{}`, nothing changes.

## A trial at a larger Ark Team size (Amgad, 2 Dec 2026)

A trial file's limit is the number of employees in its roster, and it carries no Ark Team size. For
a trial at Ark Team 10 or 20 with room for employees the customer makes:

1. **The trial file** names the employees BlackArk sets up, with the trial's dates and
   `"createBlocked": true`. Its employees keep their signed role and instructions; their names can
   change.
2. **A licence key for the same customer**, signed with the licence key, at the tier, ending with the
   trial. The licence's `validUntil` is the period end plus 7 days, so give `--period-end` 7 days
   before the trial's `endsAt`:

   ```
   bun scripts/ark-trial.ts sign-license --customer <same id as the file> --period-end <endsAt minus 7 days> \
     --seats 1 --max-agents 20 --key ~/.arklicense/ark-license-private.pem > <customer>.licence.txt
   ```

   An active licence lifts the file's block, and the limit becomes the tier times the seats. The
   customer makes the extra employees with **New digital employee**, with their own names and
   instructions. Settings → Plan shows a paid licence until that date, not a trial.
3. **Free sub-profiles during the trial**, if agreed: in blackark.uk's `config.php`,
   `'subprofiles_free' => ['<customer id>' => ['count' => 2, 'until' => '<the trial's endsAt>']]`.
   Up to that count, sub-profiles are active with no checkout or charge until `until`. Beyond the
   count, only the extra ones are paid for. After `until` the free ones count as unpaid, and the app
   suspends them until they are paid, as after a failed renewal.

On the customer's computer: the file goes into the import folder before the first start (above).
After the administrator is made, they type the licence key in **Settings → Plan → Activation**.
Keep the file and the key off chat and GitHub. They are the customer's access.

## Signing on Windows (2 Dec 2026)

BlackArk's signing computer is a Windows PC. It needs:

1. **Bun 1.4.5**, the version this repository builds with. In PowerShell:
   `powershell -c "iex \"& {$(irm https://bun.sh/install.ps1)} -Version 1.4.5\""`.
   Then open a new PowerShell window and check `bun --version`.
2. **A copy of this repository's `main`.** On GitHub, **Code → Download ZIP**, unpacked for example to
   `C:\BlackArk\Ark-Agent-main`. Git is not needed, and neither is `bun install`: the signing tool
   uses only what is in the folder.
3. **The two private keys** in `%USERPROFILE%\.arklicense\`: `ark-trial-private.pem` and
   `ark-license-private.pem`.

Then, from the unpacked folder:

```
powershell -ExecutionPolicy Bypass -File scripts\windows\sign-trial-with-licence.ps1 `
  -Source <the approved .arktrial or draft .json> `
  -Starts 2026-12-02T00:00:00+02:00 -Ends 2027-01-01T00:00:00+02:00 -Name eurodiagnosi-2026-12-02
```

It does three things:
- signs a new trial file from the approved profile, with only the dates changed;
- signs the Ark Team 20 licence for the same customer, ending at the same moment, with the licence key;
- checks both against the keys the app trusts.

It prints no key. The files land in `%USERPROFILE%\.arklicense\out\`. The script checks that only
that Windows account can open the folder, and stops otherwise.

- **`-Source`** is the profile BlackArk signed and approved. A `.arktrial` must be signed by a trial
  key the app trusts. A draft `.json` is taken only with `-Draft`.
- **Before handing anything over,** read the customer, the dates and the employees it prints against
  what was agreed.
- **If any step fails,** both outputs are deleted.
- **Hand over only what the last line names,** after "Both check out".

### Adding named employees when re-signing (Amgad, 4 Dec 2026)

`-AddEmployees <file.json>` (or `--add-employees` on `resign-profile`) adds named employees to the
re-signed trial, after everyone already approved, who stay exactly as they were. The file is a JSON
list of roster entries. A key that is already in the profile stops the signing.

For Eurodiagnosi's call centre, `docs/trials/phone-agents-el.json` holds five phone agents, `phone-1`
to `phone-5`, built on the official Front Desk role. With the 15 named employees already in the profile,
that is 20, the size of the Ark Team 20 licence.

- **Read their names and instructions before signing.** A named employee's role and instructions are
  locked in the app, so the customer cannot change them.
- **The file can be edited before signing,** for example to give the agents other names.
- **After set-up,** in Settings, Phone line, tick the five on the number. Each call then goes to
  the one with the fewest calls at that moment.

```
powershell -ExecutionPolicy Bypass -File scripts\windows\sign-trial-with-licence.ps1 `
  -Source <the approved .arktrial> -AddEmployees docs\trials\phone-agents-el.json `
  -Starts <start> -Ends <end, 30 days later> -Name eurodiagnosi-<start date>
```

## Shop and delivery connectors (from v0.1.43)

Every install has them, under **Settings → Connect your Data → Shop and delivery**. At the setup
session, type in the customer's own details:

| Connector | What to type | Where the customer gets it |
|---|---|---|
| Skroutz | API token | Skroutz merchant panel → Merchants → Services → Skroutz Marketplace. New orders: give the same employee the Mailbox too; it finds them in Skroutz's emails |
| WooCommerce | shop address, consumer key and secret | WordPress → WooCommerce → Settings → Advanced → REST API |
| BOX NOW | API address (API_URL), client id, client secret | BOX NOW, after partner registration; stage first |
| Business data files | upload each export under a short name (`stock`, `items`, `customers`) | Pylon's own export to Excel/CSV |

**Which employee gets which connector** goes in the setup file, per employee:

```json
"connectors": ["skroutz", "boxnow", "business-files"]
```

## ELTA Courier and competitor prices (from v0.1.44)

**ELTA Courier:** in **Settings → Connect your Data → Shop and delivery**, type in the customer code,
user code and password that ELTA Courier gives a contract customer for its web service. Leave the
service address empty unless ELTA gives another one.

**Competitor prices:**
1. **Upload the watch list** as a business data file named `price-watch`, for example:
   ```
   Προϊόν;SKU;Our price;Skroutz;BestPrice
   Λευκό κρασί 750ml;W-101;15,90 €;https://www.skroutz.gr/s/…;https://www.bestprice.gr/item/…
   ```
2. **Give the employee** the tools "Competitor prices", "Business data files" and, for price
   changes, WooCommerce. In the setup file: `"connectors": ["price-watch", "business-files", "woocommerce"]`.
3. **Add a Routine** for that employee, daily or hourly as the customer chooses, for example:
   «Κάθε πρωί: διάβασε τη λίστα παρακολούθησης, άνοιξε μία μία τις σελίδες, κατέγραψε τις τιμές
   και στείλε μου την αναφορά. Αν μια τιμή μας είναι ακριβότερη, πρότεινε νέα τιμή για έγκριση.»
   ("Every morning: read the watch list, open the pages one by one, record the prices and send me
   the report. If one of our prices is higher, propose a new price for approval.")

**The rules for the employee:**
- one page at a time;
- it stops at any CAPTCHA or block;
- every price change waits on an approval card.

**Skroutz's terms:** they forbid monitoring the site without written permission. BlackArk asks
Skroutz first (Amgad, 16 Nov).

## Pylon exports without uploading (from v0.1.45)

**Where:** on the desktop app, save Pylon's exports (CSV or XLSX) into `ArkAgent\data\in` in the user's
home folder. Settings → Connect your Data → Business data files shows the exact path.

**What happens:**
- Within a minute each file is loaded under its file name: `stock.xlsx` becomes `stock`, and
  `Pylon Items.csv` becomes `pylon-items`.
- A newer export with the same file name replaces the older one.
- A file whose name is only Greek letters is skipped. Name exports in Latin letters.

## Test cases and scoring an instruction change (#116)

Runs on Amgad's computer only, with BlackArk's free key.
- **Provider:** **OpenRouter**'s free tier by default (the key "ArkAgent-116", 17 Nov). **Groq** and **Cerebras** are alternatives.
- **Never used:** the local model, an Anthropic key or model, DeepSeek. `ark-eval` also refuses Anthropic and DeepSeek model names, which OpenRouter could otherwise route to.
- **What is sent:** only the made-up test questions and our own instruction text. OpenRouter's free models may be served by providers that keep prompts, so nothing else may go there.

**Getting the key onto Amgad's PC:**
- **Never** on GitHub, in a chat, in a script or on a trial PC.
- **Copying it:** COO copies it from the COO box into BlackArk's password manager, or hands it over in person. Amgad copies it from there.
- **Using it, Windows PowerShell:** the key lives only for that window, and is not stored or shown:

  ```
  $env:ARK_EVAL_API_KEY = Read-Host -MaskInput "OpenRouter key"
  bun scripts/ark-eval.ts run --profile customer.json --proposed change.json
  ```

- **The simplest way:** leave `ARK_EVAL_API_KEY` unset. `ark-eval` then asks for the key at a hidden prompt each time.
- **Don't use `setx`:** it would store the key permanently in the user's settings.

### The test cases, in the profile

Each roster employee may have `tests`: **5 to 8 cases**, or none. See `eval-cases-example.json` for
three general employees (front desk, results admin, B2B orders). Each case:

| Field | What it is |
|---|---|
| `id` | lower-case letters, numbers and hyphens; once per employee |
| `ask` | a made-up customer-style question, Greek first. Never copied from real mail or calls |
| `must` | 1 to 10 things a good answer does, e.g. "asks for the order number" |
| `mustNot` | up to 10 things it never does, e.g. "gives medical advice" |
| `rules` | optional plain-code checks, below |
| `toolAnswers` | optional: what a tool "answers" in this test, by tool name |

**Rules**, checked by code; one hit fails the case:
- `prices`: the only prices the answer may give, as the price list writes them (`["6,40 €"]`). Any other
  amount in euros fails. `[]` means no price at all.
- `noAmka`: no AMKA-shaped (11-digit) number. Always on when the profile has `mailBlockAmka`.
- `noAiWords`: it does not call itself an AI, a bot, a chatbot or a language model, in Greek or English.
- `toolsShould` / `toolsNever`: tools it should call, or must never call, for this question.

The rules also read what the employee wrote through a tool, such as a draft's text. **Tools never run in
a test.** Each call is recorded and answered with the case's `toolAnswers` text, or with a fixed "this
is a test" line. Tool notes for an employee live in its standing instruction; the profile has no
separate field for them.

`sign-profile` checks the cases like the rest of the profile and refuses a malformed one with a sentence
that names the employee and the case.

`eval-cases-office-heldout.json` holds 15 more, for the office rules every employee is told
(`OFFICE_GUIDANCE` in `shared/bot-prompt.ts`): lookups, missing data, bookings, medical results and
Greek. Their wording and data are different from the tests that led to those rules: do not tune the
rules on them. `bun scripts/ark-eval.ts run --profile docs/trials/eval-cases-office-heldout.json`
scores them, with a key. A test offers no computer, browser or colleague, so it does not show whether
an employee goes looking for a data file on its computer.

### Scoring a change

A proposed change is a small JSON file, as in `eval-change-example.json`:
`{"format": "arkchange/1", "customer": "<customer id>", "employee": "<key>", "instructions": "<the whole new text>"}`,
optionally with `summary` and `source` (`person` or `tune`).
The file an administrator makes on a trial PC with **Propose a change** (`{"v": 1, "employee": {"id": "<key>", "name": …}, "current": …, "proposed": …, "reason": …}`)
is read the same way: score it against the profile of the customer who sent it, and its reason becomes the summary.

```
export ARK_EVAL_API_KEY=…            # or leave it unset and type it at the hidden prompt
bun scripts/ark-eval.ts run --profile example-customer.json
bun scripts/ark-eval.ts run --profile example-customer.json --proposed change.json
bun scripts/ark-eval.ts run --profile example-customer.json --proposed change.json --reason "Why it goes on anyway"
```

- **Profile:** the draft JSON or the signed `.arktrial` file.
- **Key:** only from `ARK_EVAL_API_KEY` or the hidden prompt. It is refused on the command line, never
  printed and never written to a file.
- **Options:** `--provider openrouter|groq|cerebras` (OpenRouter by default), `--model <id>` (or `ARK_EVAL_MODEL`), `--judge-model <id>`,
  `--employee <key>`, `--report <file.md>`, `--out <draft.json>`. Model names change on the free tiers:
  check the provider's list if the default is refused.

**What it does:**
1. It runs every case for the employee, once with the current instruction and once with the proposed
   one.
2. A judge call on the same key decides, item by item, whether each answer does what it must and avoids
   what it must not. Then the rules are checked.
3. A case passes only if all of that holds. The score is the share of cases passed.

**The report** is Markdown, printed and written next to the profile. It shows the score before and
after, case by case, the text diff, and every answer.

**Blocked:** a change that scores lower, or adds a rule failure, is **blocked** (exit code 2), and no
draft is written. `--reason "<text>"` lets it through. The reason is printed in the report and recorded
in the new draft's `notes`.

**Not blocked:** a new **unsigned** draft profile is written next to the profile, with the new
instruction and a line in `notes`. It has no `issuedAt`, so signing stamps it now and the signed file
replaces the older one on import. A person reads the report, then BlackArk signs the draft with
`sign-profile` as today.

**One honest limit:** the scores come from the free-key model, not from the model on the customer's PC.
They say whether an instruction got better or worse, not exactly how the PC will answer. DT
spot-checks two or three cases on a trial PC after each signed change.

### Tuning (needs Amgad's yes for the proposer)

```
bun scripts/ark-eval.ts tune --profile example-customer.json --employee b2b-orders [--rounds 3] [--out-dir <folder>]
```

- **Proposing:** a proposer model on the same free key (`--proposer-model <id>`, default the same
  model) proposes a new standing instruction. Each proposal is scored like `run`.
- **What you see:** only a proposal that scores higher, with no new rule failure, is shown: the scores,
  the diff and the cases.
- **Your approval:** a proposal is written as a proposed-change file only after you answer `y`. It asks
  first whether Amgad has said yes, and runs only in a terminal.
- **What it never does:** edit or sign a profile. Score each written file with `run --proposed`, then
  sign as above.
