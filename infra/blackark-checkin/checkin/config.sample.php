<?php
/**
 * Copy this file to config.php (same folder) and fill it in. config.php is denied to the web by
 * .htaccess and is never committed.
 */
return [
    // The status page password, as a hash. Make it on your own computer, never on the server:
    //   php -r 'echo password_hash(readline("Password: "), PASSWORD_DEFAULT), "\n";'
    'admin_password_hash' => '',

    // The admin lock (Amgad, 30 Nov 2026): a second user name and password that the browser asks for
    // before /checkin/admin/ shows anything, even its sign-in form. Use a different password from the
    // one above. Make the hash the same way, on your own computer. Until both are set, the admin page
    // answers nobody (503).
    'admin_lock_user' => '',
    'admin_lock_hash' => '',

    // Where the SQLite file lives. Best outside the web root if one.com lets you write there;
    // otherwise the data/ folder here, which .htaccess denies to the web.
    'data_dir' => __DIR__ . '/data',

    // BlackArk's trial public key(s): the same as shared/trial-public-key.ts in ArkAgent.
    'trial_public_keys' => [
        '+sUZUOflN+rBn01lZ1gTFr/Q2hL/OqhJqJ1XizQ9+9o=',
    ],

    // Refuse check-ins that carry no signed profile. On (v0.1.57): every install sends one since v0.1.38.
    'require_proof' => true,

    // ---- Move 2: passing everything on to the check-in Worker (forward.php; 27 Dec 2026) ----------
    // Empty: answered here. 'pause': 503 while the data moves. The Worker's https address: passed on.
    // 'forward_to' => '',
    // The Worker's FORWARD_SECRET: at least 32 random characters.
    // 'forward_secret' => '',

    // The Worker's emails still leave from here (mail/): its MAIL_SECRET, at least 32 random characters.
    // 'mail_secret' => '',

    // blackark.uk's own emails (codes, low balance) through BlackArk's send-only app at Microsoft 365. All
    // three, or the host's own mail() is tried. from-config.php gives the same three to the Worker.
    // 'mail_tenant_id' => '',
    // 'mail_client_id' => '',
    // 'mail_client_secret' => '',

    // The shortest gap between two check-ins of one install, in seconds.
    'rate_limit_seconds' => 300,

    // The most installs kept. A new install beyond this is refused.
    'max_installs' => 2000,

    // ---- Paid licence keys after Stripe payment (v0.1.44) -------------------------------------
    // From `bun scripts/ark-trial.ts license-keygen` on Amgad's PC: paste the two lines from
    // ~/.arklicense/license-config.php.txt here. The secret never goes anywhere else.
    // ONCE THE LICENCE SIGNER IS LIVE (below; Mon 21 Dec 2026) DELETE license_secret_key: nothing
    // here signs with it any more. KEEP license_public_key for good: licences this server issued with
    // it are still accepted as an install's proof, so an install that comes back holding one is
    // renewed under the new key (Amgad, 17 Dec 2026).
    'license_secret_key' => '',
    'license_public_key' => '',

    // ---- The licence signer (Move 1, from v0.1.77; infra/licence-signer/README.md) --------------
    // With signer_url set, NOTHING here signs a licence, a confirmation or an add-on grant: each is
    // asked of BlackArk's signer, which checks it with Stripe itself. When the signer cannot be
    // reached or refuses, nothing is signed, and the key on file works until its own end.
    // The Worker's address, e.g. 'https://blackark-signer.<account-subdomain>.workers.dev'.
    'signer_url' => '',
    // Moves the end of the change-over from the old key (lib.php, ARK_OLD_KEY_OPEN_UNTIL). Normally
    // left out. Set the signer's OLD_KEY_OPEN_UNTIL (wrangler.toml) to the same moment.
    // 'old_key_open_until' => '2027-01-15T00:00:00Z',
    // The Worker's CALLER_SECRET: at least 32 random characters, made on your own computer.
    'signer_secret' => '',
    // The signer's PUBLIC key (from new-key.ts; the same as LICENSE_SIGNER_PUBLIC_KEY in the app).
    // Every answer from the signer is checked against it before it is kept or sent.
    'signer_public_key' => '',
    // The Worker's ADMIN_TOKEN: for a licence the Control Board grants or extends by hand, and for
    // re-signing a licence Stripe does not stand behind. Each is recorded at the signer.
    'signer_admin_token' => '',
    // Days a key stays valid after the paid period ends.
    'license_grace_days' => 7,
    // Where the app asks daily for the renewed key. Leave as is.
    'license_renew_url' => 'https://blackark.uk/checkin/renew/',
    // The Stripe webhook's signing secret (whsec_…), from the Stripe dashboard. Never post it.
    'stripe_webhook_secret' => '',
    // Which plan each Stripe price is. Price ids are not secret. A plan price is per seat (the
    // quantity is the seats); `max_agents` is Ark Team's tier, signed into the key (v0.1.49).
    //   'price_1Phone…' => ['addon' => 'phone'],   // the phone add-on as its own price
    'stripe_prices' => [
        // Ark Team, 5 digital employees per seat, EUR 100 (prod_Vdzn1itHhHrV91).
        'price_1Ud8FzKhgJyODeua2SX1TNos' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 5],
        // Ark Team, 10 per seat, EUR 140 (prod_VeVI5ma2FGrmPR).
        'price_1UdCIJKhgJyODeuaUPHF4RnX' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 10],
        // Ark Team, 20 per seat, EUR 200 (prod_VeVIT7LAol18o2).
        'price_1UdCIJKhgJyODeuaRpYa1gEb' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 20],
        // The old single EUR 100 price: existing subscribers only, counted as the 5 tier. Not sold
        // on the buy page. Remove only when the README's conditions for retiring it are met.
        'price_1UchnkKhgJyODeuaDGI3UxBg' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 5],
        // Add the phone add-on's monthly price here too: 'price_…' => ['addon' => 'phone'].
        // The annual plan at 20% off (Amgad, 1 Dec 2026, #192): each year's price COO makes in Stripe
        // goes here too, mapped exactly as its monthly one, so the webhook signs the same plan, valid
        // to the end of the paid year plus the grace days. `interval` is only a reminder:
        //   'price_…' => ['plan' => 'agent', 'seats' => 1, 'interval' => 'year'],                  // EUR 480
        //   'price_…' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 5, 'interval' => 'year'],  // EUR 960
        //   'price_…' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 10, 'interval' => 'year'], // EUR 1,344
        //   'price_…' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 20, 'interval' => 'year'], // EUR 1,920
        //   'price_…' => ['addon' => 'phone', 'interval' => 'year'],                                 // EUR 192
    ],

    // ---- The buy page and the prepaid phone balance (v0.1.47) ----------------------------------
    // Where these pages are, for the links Stripe returns to. Leave as is on blackark.uk.
    'public_base_url' => 'https://blackark.uk/checkin',
    'buy_url' => 'https://blackark.uk/checkin/buy/',
    'buy_cancel_url' => 'https://blackark.uk/',
    // Signs buy links (v0.1.57): the buy page opens a checkout for a customer id only with a link
    // that blackark.uk made after checking that install's proof (buy/link/). At least 32 random
    // characters, made on your own computer and never posted:
    //   php -r 'echo bin2hex(random_bytes(32)), "\n";'
    'buy_link_secret' => '',
    // Refuse buy links without that signature (the default). Older apps make unsigned links, so
    // their customers update ArkAgent before buying. If this is ever set false, a licence bought
    // through an unsigned link is held for BlackArk to check (admin page, "Held purchases").
    'buy_requires_token' => true,

    // ---- Self-serve trials (v0.1.58; Amgad, 26 Nov 2026) -----------------------------------------
    // The key blackark.uk signs self-serve trials with: from `bun scripts/ark-trial.ts selfserve-keygen`
    // on your own computer, the line in ~/.arkselfserve/selfserve-config.php.txt. Never post it. Its
    // PUBLIC key goes into ArkAgent (shared/trial-public-key.ts), which trusts it only for a 7-day
    // Ark Team trial. Empty: the app's "Start a free 7-day trial" answers that trials are not open yet.
    'selfserve_trial_secret_key' => '',
    // A RESTRICTED Stripe key (rk_live_…). It needs: Checkout Sessions write; for automatic top-up
    // also Invoices write and Customers read; for sub-profiles and the phone add-on bought in the app,
    // Subscriptions write (subscription items). Nothing else. Never post it.
    'stripe_api_key' => '',
    // The price ids the buy page puts in a checkout: Ark Team's tier the customer picks (monthly, per
    // seat; v0.1.49), the phone add-on (monthly), and one prepaid EUR 23.40 phone block (a one-off price
    // of EUR 23.40). The old single price is not offered here.
    'stripe_buy' => [
        // ArkAgent (Amgad, 4 Dec 2026): one digital employee, EUR 50 a month. Empty: not offered.
        // Its price also goes in stripe_prices above as ['plan' => 'agent', 'seats' => 1].
        'agent' => '',
        'tiers' => [
            5 => 'price_1Ud8FzKhgJyODeua2SX1TNos',
            10 => 'price_1UdCIJKhgJyODeuaUPHF4RnX',
            20 => 'price_1UdCIJKhgJyODeuaRpYa1gEb',
        ],
        'phone' => '',
        'block' => '',
        // One more phone number (Amgad, 4 Dec 2026): its monthly Stripe price. Empty: not sold.
        'number' => '',
        // "Train your agents" (Amgad, 19 Dec 2026): EUR 15, 25, 50 and 100 a month, tax exclusive. Only the
        // check-in Worker sells it (Move 2). Leave all four empty until it opens: the app then shows nothing.
        // 1 employee, up to 5, up to 10, up to 20: price_1UoORVKhgJyODeuaPI5K8Ucr,
        // price_1UoORWKhgJyODeua1Dst0H8P, price_1UoORYKhgJyODeuanQbXaRlT, price_1UoORaKhgJyODeuak6STba59.
        'training' => ['one' => '', 'five' => '', 'ten' => '', 'twenty' => ''],
        // The annual plan at 20% off (Amgad, 1 Dec 2026, #192): yearly recurring prices in EUR, tax
        // exclusive, 12 months less 20%. The buy page offers "Annual (−20%)" only once every tier
        // below has its price (and, for a checkout with the phone, `phone_annual`). No refunds; the
        // service runs to the end of the paid year. The prepaid block above stays one-off. Each id
        // also goes in stripe_prices above. A sub-profile on an annual subscription is found by its
        // lookup key, arkagent_subprofile_annual_eur (EUR 144 a year), never set here.
        'agent_annual' => '',   // ArkAgent, 1 digital employee: EUR 480 a year
        'tiers_annual' => [
            5 => '',            // Ark Team 5, per person: EUR 960 a year
            10 => '',           // Ark Team 10, per person: EUR 1,344 a year
            20 => '',           // Ark Team 20, per person: EUR 1,920 a year
        ],
        'phone_annual' => '',   // the phone add-on: EUR 192 a year
    ],
    // That number's monthly price in cents, excl. VAT, exactly as the Stripe price above; the app shows
    // it before anybody pays. Null: one more number is not sold.
    'phone_number_monthly_cents' => null,
    // The phone answering add-on bought from inside the app (15 Dec 2026) uses `phone` and `block` above.
    // Its monthly price in cents, excl. VAT, exactly as the `phone` Stripe price: the checkout of a
    // customer with a licence subscription says it ("added at €20.00 a month excl. VAT"). Null: the
    // checkout says the add-on is added, without the amount.
    'phone_addon_monthly_cents' => 2000,
    // Phone usage to Stripe's meters (v0.1.49), for the customer to see only; billing stays the
    // prepaid EUR 23.40 blocks. A SECOND RESTRICTED key (rk_live_…) with "Billing meter events: write"
    // and nothing else. Never post it. Empty: the usage waits here and is sent once it is set.
    'stripe_meter_key' => '',
    // Stripe adds VAT on top of every checkout and top-up, and takes an EU business's VAT number for the
    // reverse charge (Amgad, 15 Dec 2026, #240). On unless set to false here. Stripe Tax must stay set up
    // in the dashboard, with BlackArk's Greek registration active.
    'stripe_automatic_tax' => true,
    // Sub-profiles a customer gets free while its trial lasts (Amgad, 2 Dec 2026): no checkout, no charge,
    // until the date; beyond the count only the extra ones are paid for. Empty: none for anybody.
    // Example: 'subprofiles_free' => ['<customer id>' => ['count' => 2, 'until' => '2027-01-01T00:00:00+02:00']],
    'subprofiles_free' => [],

    // The secret the phone relay signs its balance and charge requests with: 32+ random characters,
    // the same as BILLING_SECRET in the relay's .env. Make it with: php -r 'echo bin2hex(random_bytes(32));'
    'relay_secret' => '',
    // The Control Board's management of blackark.uk (Amgad, 4 Dec 2026): 32+ random characters, the
    // same as BOARD_SECRET on the board, and different from every other secret here.
    'board_secret' => '',
    // Prices in mils (1/1000 euro), excl. VAT: Partner Pack v1.3, the only rates (Amgad, 30 Nov 2026).
    // A block is EUR 23.40 of phone time.
    // The balance never goes below zero: calls stop before a minute it cannot pay.
    'phone_rates_mils' => ['incoming' => 129, 'landline' => 140, 'mobile' => 193],
    'phone_block_mils' => 23400,
    // "Low" (the notice, the email, the automatic top-up) is the last hour at the mobile rate.
    'phone_low_mils' => 11580,
    // The one email when the last hour starts. Its text, per language, is in phone-emails.php, as
    // Amgad approved it (the v1.3 top-up sentence on 1 Dec 2026, with his yes to send it).
    'phone_low_email' => true,
    'phone_low_email_from' => 'no-reply@blackark.uk',
    'phone_low_email_reply_to' => 'General@blackark.uk',

    // ---- The Control Board's read-only export (#149) -------------------------------------------
    // The secret the board signs its export requests with, and this server its answers: 32+ random
    // characters, the same as CHECKIN_EXPORT_SECRET on the board. Never the same as relay_secret.
    // Make it with: php -r 'echo bin2hex(random_bytes(32));'   Empty: the export answers 503.
    'export_secret' => '',

    // ---- Help & support from the app (#149) -----------------------------------------------------
    // Where checkin/support/ forwards a checked request: the Control Board's intake, on its Worker
    // (Access, if used, lets this one path through; it is signed instead).
    'intake_url' => 'https://blackark-board.<account>.workers.dev/intake/app',
    // The secret it signs with: 32+ random characters, the same as INTAKE_SECRET on the board.
    // Make it with: php -r 'echo bin2hex(random_bytes(32));'   Empty: Help & support answers 503
    // and the app keeps the request until it is set.
    'intake_secret' => '',
    // The live chat for customers with 24/7 Priority Support (Amgad, 22 Dec 2026). true opens it,
    // only once the support assistant is connected and its conditions are met; false closes it at once.
    'chat_open' => false,

    // ---- The Control Board's audit copy (#149) ---------------------------------------------------
    // The secret the board signs its nightly audit batches with (checkin/audit-copy/), and this
    // server its answers: 32+ random characters, the same as AUDIT_COPY_SECRET on the board, and
    // never the same as the other secrets here. Make it with: php -r 'echo bin2hex(random_bytes(32));'
    // Empty: the audit copy answers 503.
    'audit_copy_secret' => '',
];
