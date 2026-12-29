<?php
/**
 * BlackArk trial check-in receiver (#109): shared code for the receiver and the status page.
 *
 * Runs on plain PHP + Apache shared hosting (one.com). PHP 7.4 or newer, with PDO SQLite and mbstring. The
 * sodium extension, when present, checks that a check-in carries a BlackArk-signed trial profile.
 *
 * Nothing here stores anything a customer wrote: a check-in is the customer id, a random install
 * id, the app version, the trial status, the days left, the end date and the number of trial
 * employees. No IP address is stored.
 */

declare(strict_types=1);

// Never show a PHP error or a database message to a visitor (Security Engineer, 5 Dec 2026, L2).
ini_set('display_errors', '0');

if (!headers_sent()) {
    header_remove('X-Powered-By');
}

if (!defined('ARK_CHECKIN')) {
    http_response_code(404);
    exit;
}

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    http_response_code(503);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Not configured: copy config.sample.php to config.php.\n";
    exit;
}
$CONFIG = require $configFile;

/** Ark Team's tiers (v0.1.49): digital employees per seat, as shared/plans.ts has them. */
const ARK_AGENT_TIERS = [5, 10, 20];

function ark_config(string $key, $default = null)
{
    global $CONFIG;
    return array_key_exists($key, $CONFIG) ? $CONFIG[$key] : $default;
}

// Move 2 (27 Dec 2026): with `forward_to` set, the answer is the Cloudflare Worker's (forward.php).
if ((string) ark_config('forward_to', '') !== '' && !defined('ARK_STAYS_HERE')) {
    require __DIR__ . '/forward.php';
    ark_forward((string) ark_config('forward_to'), (string) ark_config('forward_secret', ''));
}

function ark_db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $dir = rtrim((string) ark_config('data_dir', __DIR__ . '/data'), '/');
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('The data folder cannot be created.');
    }
    $pdo = new PDO('sqlite:' . $dir . '/checkins.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec('CREATE TABLE IF NOT EXISTS installs (
        install_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        version TEXT NOT NULL,
        status TEXT NOT NULL,
        days_left INTEGER NOT NULL,
        ends_at TEXT,
        employees INTEGER,
        verified INTEGER NOT NULL DEFAULT 0,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        checkins INTEGER NOT NULL DEFAULT 1
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS installs_customer ON installs (customer_id)');
    // Counts from v0.1.49 (#149): added to an existing file once, empty for older installs.
    $columns = array_column($pdo->query('PRAGMA table_info(installs)')->fetchAll(), 'name');
    // `licence_key` (17 Dec 2026): which key signed the licence the install last proved itself with,
    // 'old' (blackark.uk's, from v0.1.46) or 'new' (the licence signer's), so the board counts the
    // installs still on the old key before an app release stops trusting it.
    foreach (['people' => 'INTEGER', 'active_people_7d' => 'INTEGER', 'conversations_7d' => 'INTEGER', 'phone_line' => 'INTEGER', 'os' => 'TEXT', 'licence_key' => 'TEXT'] as $column => $type) {
        if (!in_array($column, $columns, true)) {
            $pdo->exec("ALTER TABLE installs ADD COLUMN $column $type");
        }
    }
    $pdo->exec('CREATE TABLE IF NOT EXISTS login_failures (at INTEGER NOT NULL)');
    // Per address (security assessment of 26 Nov 2026), so nobody can lock BlackArk out of its own page.
    if (!in_array('address', array_column($pdo->query('PRAGMA table_info(login_failures)')->fetchAll(), 'name'), true)) {
        $pdo->exec("ALTER TABLE login_failures ADD COLUMN address TEXT NOT NULL DEFAULT ''");
    }
    // Paid licence keys from Stripe (v0.1.44): one row per subscription, its latest signed key.
    $pdo->exec('CREATE TABLE IF NOT EXISTS licenses (
        subscription_id TEXT PRIMARY KEY,
        customer_id TEXT,
        session_id TEXT,
        plan TEXT,
        seats INTEGER,
        addons TEXT,
        period_end INTEGER,
        status TEXT NOT NULL DEFAULT \'active\',
        license_key TEXT,
        valid_until TEXT,
        updated_at TEXT NOT NULL
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS licenses_session ON licenses (session_id)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS licenses_customer ON licenses (customer_id)');
    // Every key ever issued, by customer (v0.1.49), so an older install's key number still proves it
    // after a newer key replaced its own in `licenses`. Filled by the database itself, whatever
    // writes the key, and once from the keys already on file.
    $pdo->exec('CREATE TABLE IF NOT EXISTS licenses_issued (
        license_key TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS licenses_issued_customer ON licenses_issued (customer_id)');
    $pdo->exec("CREATE TRIGGER IF NOT EXISTS licenses_issued_keep AFTER UPDATE OF license_key ON licenses
        WHEN NEW.license_key IS NOT NULL AND NEW.customer_id IS NOT NULL
        BEGIN INSERT OR IGNORE INTO licenses_issued (license_key, customer_id) VALUES (NEW.license_key, NEW.customer_id); END");
    $pdo->exec('INSERT OR IGNORE INTO licenses_issued (license_key, customer_id)
        SELECT license_key, customer_id FROM licenses WHERE license_key IS NOT NULL AND customer_id IS NOT NULL');
    // Ark Team's tier (v0.1.49), and the buyer's Stripe customer (cus_…) for the usage meters:
    // added to an existing file once, empty for older rows.
    $licenceColumns = array_column($pdo->query('PRAGMA table_info(licenses)')->fetchAll(), 'name');
    // `held` (security assessment of 26 Nov 2026): 1 when a purchase names a customer id that another
    // Stripe customer already pays for; no key is signed until BlackArk releases it (admin page).
    // `session_at` (v0.1.57): when Stripe said the checkout was paid, so the key page stops showing
    // the key after ARK_KEY_PAGE_SECONDS; the app fetches its key itself.
    // `signer` (17 Dec 2026): 'worker' once the licence signer signed the row's key, empty for a key
    // signed here before it; `signer_retry_at`: when renew/ may next ask the signer to re-sign it.
    foreach (['max_agents' => 'INTEGER', 'stripe_customer' => 'TEXT', 'held' => 'INTEGER NOT NULL DEFAULT 0', 'session_at' => 'INTEGER', 'signer' => 'TEXT', 'signer_retry_at' => 'INTEGER'] as $column => $type) {
        if (!in_array($column, $licenceColumns, true)) {
            $pdo->exec("ALTER TABLE licenses ADD COLUMN $column $type");
        }
    }
    $pdo->exec('CREATE TABLE IF NOT EXISTS stripe_events (event_id TEXT PRIMARY KEY, received_at TEXT NOT NULL)');
    // Prepaid phone balance (v0.1.47): one account per customer, in mils (1/1000 euro, excl. VAT),
    // and every credit and charge, each under a reference that can be taken only once.
    $pdo->exec('CREATE TABLE IF NOT EXISTS phone_accounts (
        customer_id TEXT PRIMARY KEY,
        balance_mils INTEGER NOT NULL DEFAULT 0,
        email TEXT,
        country TEXT,
        low_notified_at TEXT,
        auto_topup INTEGER NOT NULL DEFAULT 0,
        stripe_customer TEXT,
        auto_topup_at TEXT,
        updated_at TEXT NOT NULL
    )');
    // When the automatic top-up last failed and why (Security Engineer v0.1.71, F2c), for the board.
    $phoneColumns = array_column($pdo->query('PRAGMA table_info(phone_accounts)')->fetchAll(), 'name');
    foreach (['auto_topup_failed_at' => 'TEXT', 'auto_topup_failure' => 'TEXT'] as $column => $type) {
        if (!in_array($column, $phoneColumns, true)) {
            $pdo->exec("ALTER TABLE phone_accounts ADD COLUMN $column $type");
        }
    }
    $pdo->exec('CREATE TABLE IF NOT EXISTS phone_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id TEXT NOT NULL,
        ref TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        minutes INTEGER NOT NULL DEFAULT 0,
        mils INTEGER NOT NULL,
        written_off_mils INTEGER NOT NULL DEFAULT 0,
        at TEXT NOT NULL
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS phone_ledger_customer ON phone_ledger (customer_id, id)');
    // Phone usage for Stripe's meters (v0.1.49): one row per part of a call, sent once, kept to retry.
    $pdo->exec('CREATE TABLE IF NOT EXISTS meter_events (
        identifier TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        sent_at TEXT
    )');
    $pdo->exec('CREATE INDEX IF NOT EXISTS meter_events_waiting ON meter_events (sent_at, at)');
    return $pdo;
}

function ark_now(): string
{
    return gmdate('Y-m-d\TH:i:s\Z');
}

function ark_base64url_decode(string $text)
{
    if ($text === '' || preg_match('/^[A-Za-z0-9_-]+$/', $text) !== 1) {
        return false;
    }
    $padded = strtr($text, '-_', '+/');
    $padded .= str_repeat('=', (4 - strlen($padded) % 4) % 4);
    return base64_decode($padded, true);
}

/**
 * Whether `proof` is a trial profile signed with a BlackArk key and made for this customer.
 * True: signed and for this customer. False: present but wrong. Null: cannot be checked here.
 */
function ark_proof_ok($proof, string $customerId): ?bool
{
    if (!is_array($proof) || !is_string($proof['profile'] ?? null) || !is_string($proof['signature'] ?? null)) {
        return false;
    }
    if (!function_exists('sodium_crypto_sign_verify_detached')) {
        return null;
    }
    $signature = ark_base64url_decode($proof['signature']);
    if ($signature === false || strlen($signature) !== 64) {
        return false;
    }
    $signedBy = false;
    foreach ((array) ark_config('trial_public_keys', []) as $encoded) {
        $key = base64_decode((string) $encoded, true);
        if ($key === false || strlen($key) !== 32) {
            continue;
        }
        if (sodium_crypto_sign_verify_detached($signature, $proof['profile'], $key)) {
            $signedBy = true;
            break;
        }
    }
    if (!$signedBy) {
        return false;
    }
    $json = ark_base64url_decode($proof['profile']);
    $profile = $json === false ? null : json_decode($json, true);
    return is_array($profile) && (($profile['customer']['id'] ?? null) === $customerId);
}

/**
 * Whether `proof` is an `ARK1-` code (its base64url payload and signature) made for this customer: a
 * licence key checked against the licence public key, a trial activation code against the trial keys.
 * True, false, or null when this server cannot check signatures.
 */
function ark_code_ok($proof, string $customerId): ?bool
{
    if (!is_array($proof) || !is_string($proof['payload'] ?? null) || !is_string($proof['signature'] ?? null)) {
        return false;
    }
    if (!function_exists('sodium_crypto_sign_verify_detached')) {
        return null;
    }
    $json = ark_base64url_decode($proof['payload']);
    $code = $json === false ? null : json_decode($json, true);
    if (!is_array($code) || ($code['customer'] ?? null) !== $customerId) {
        return false;
    }
    $signature = ark_base64url_decode($proof['signature']);
    if ($signature === false || strlen($signature) !== 64) {
        return false;
    }
    // Only an activation code or a licence key is proof. A trial unlock code is signed with the same
    // key, but it is a one-off message to an install, not who the install is (v0.1.57).
    $action = $code['action'] ?? '';
    if ($action !== 'license' && $action !== 'trial') {
        return false;
    }
    // A licence key: the signer's, or an old one's that blackark.uk itself issued, both for good
    // (Amgad, 17 Dec 2026; ark_old_licence_ok).
    $keys = $action === 'license' ? ark_licence_public_keys() : (array) ark_config('trial_public_keys', []);
    foreach ($keys as $encoded) {
        $key = base64_decode((string) $encoded, true);
        if ($key !== false && strlen($key) === 32 && sodium_crypto_sign_verify_detached($signature, $proof['payload'], $key)) {
            return $action !== 'license' || (string) $encoded === (string) ark_config('signer_public_key', '')
                || ark_old_licence_ok($proof['payload'] . '.' . $proof['signature'], $customerId);
        }
    }
    // A self-serve trial (v0.1.58): signed by this server's own trial key, and only ever a short Ark
    // Team trial without add-ons, so that key can never stand for anything more.
    $self = ark_selfserve_public();
    return $action === 'trial' && $self !== null
        && sodium_crypto_sign_verify_detached($signature, $proof['payload'], $self)
        && ark_selfserve_shape_ok($code);
}

/**
 * Whether an old key's licence is proof (v0.1.78). Always, when it is one blackark.uk issued to this
 * customer (`licenses_issued` keeps every one); otherwise until the change-over to the signer's key
 * is settled (`old_key_open_until` in config.php moves that moment). Without the signer, the old key
 * is still the only one.
 */
const ARK_OLD_KEY_OPEN_UNTIL = '2027-01-15T00:00:00Z';

function ark_old_licence_ok(string $signed, string $customerId): bool
{
    if (!ark_signer_on()) {
        return true;
    }
    $until = strtotime((string) ark_config('old_key_open_until', ARK_OLD_KEY_OPEN_UNTIL));
    if ($until !== false && time() < $until) {
        return true;
    }
    $issued = ark_db()->prepare('SELECT 1 FROM licenses_issued WHERE license_key = ? AND customer_id = ?');
    $issued->execute(['ARK1-' . $signed, $customerId]);
    return (bool) $issued->fetchColumn();
}

/**
 * Self-serve trials (Amgad, 26 Nov 2026: "the full journey must be automated"). blackark.uk signs
 * them itself with `selfserve_trial_secret_key` (config.php only; made by
 * `bun scripts/ark-trial.ts selfserve-keygen`). A separate key from BlackArk's own trial key, and
 * trusted, here and in the app, only for this: an Ark Team trial of ARK_SELFSERVE_DAYS, no add-ons.
 */
const ARK_SELFSERVE_DAYS = 7;

function ark_selfserve_secret(): ?string
{
    $secret = base64_decode((string) ark_config('selfserve_trial_secret_key', ''), true);
    return $secret !== false && strlen($secret) === 64 ? $secret : null;
}

function ark_selfserve_public(): ?string
{
    $secret = ark_selfserve_secret();
    return $secret === null || !function_exists('sodium_crypto_sign_publickey_from_secretkey')
        ? null
        : sodium_crypto_sign_publickey_from_secretkey($secret);
}

/**
 * Whether a trial code is what a self-serve key may sign: team, no add-ons, at most 7 days (+1 day),
 * and dated now (the Security Engineer's review of v0.1.58, M1): issued no later than 5 minutes from
 * now and ending no later than 8 days from now, so a leaked key cannot sign a trial for years ahead.
 */
function ark_selfserve_shape_ok(array $code, ?int $now = null): bool
{
    $at = $now ?? time();
    $issued = is_string($code['issuedAt'] ?? null) ? strtotime($code['issuedAt']) : false;
    $until = is_string($code['until'] ?? null) ? strtotime($code['until']) : false;
    $limit = (ARK_SELFSERVE_DAYS + 1) * 86400;
    return ($code['action'] ?? '') === 'trial'
        && ($code['plan'] ?? '') === 'team'
        && empty($code['addons'])
        && $issued !== false && $until !== false
        && $until > $issued && $until - $issued <= $limit
        && $issued <= $at + 300 && $until <= $at + $limit;
}

/** The self-serve trial tables (v0.1.58), for trial/ and the admin page. */
function ark_selfserve_tables(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS selfserve_trials (
        email_key TEXT PRIMARY KEY, email TEXT NOT NULL, install_id TEXT NOT NULL, domain TEXT, customer_id TEXT NOT NULL,
        name TEXT NOT NULL, company TEXT NOT NULL, code TEXT NOT NULL, issued_at INTEGER NOT NULL, until INTEGER NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS selfserve_trials_install ON selfserve_trials (install_id)');
    $db->exec('CREATE INDEX IF NOT EXISTS selfserve_trials_domain ON selfserve_trials (domain)');
    $db->exec('CREATE TABLE IF NOT EXISTS selfserve_pending (
        email_key TEXT PRIMARY KEY, install_id TEXT NOT NULL, name TEXT NOT NULL, company TEXT NOT NULL,
        code_hash TEXT NOT NULL, sent_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
        codes INTEGER NOT NULL DEFAULT 0, day_from INTEGER NOT NULL)');
}

/** A self-serve trial activation code for this customer, as the app reads it: `ARK1-<payload>.<sig>`. */
function ark_sign_selfserve_trial(string $customerId, ?int $now = null): ?array
{
    $secret = ark_selfserve_secret();
    if ($secret === null || !function_exists('sodium_crypto_sign_detached')) {
        return null;
    }
    $at = $now ?? time();
    $until = $at + ARK_SELFSERVE_DAYS * 86400;
    $payload = ark_base64url(json_encode([
        'v' => 1,
        'action' => 'trial',
        'customer' => $customerId,
        'nonce' => ark_base64url(random_bytes(16)),
        'issuedAt' => gmdate('Y-m-d\TH:i:s\Z', $at),
        'until' => gmdate('Y-m-d\TH:i:s\Z', $until),
        'plan' => 'team',
    ], JSON_UNESCAPED_SLASHES));
    $signature = ark_base64url(sodium_crypto_sign_detached($payload, $secret));
    return ['code' => 'ARK1-' . $payload . '.' . $signature, 'until' => gmdate('c', $until)];
}

/**
 * An install's proof that it is a real install of this customer (#149 Help & support, v0.1.49
 * renewal): `{"kind":"profile", profile, signature}`, its BlackArk-signed trial profile, or
 * `{"kind":"code", payload, signature}`, its signed activation code or licence key. True, false, or
 * null when this server cannot check signatures.
 */
function ark_install_proof_ok($proof, string $customerId, ?int $endedDays = null): ?bool
{
    $kind = is_array($proof) ? ($proof['kind'] ?? '') : '';
    if ($kind === 'profile') {
        $ok = ark_proof_ok($proof, $customerId);
    } else {
        $ok = $kind === 'code' ? ark_code_ok($proof, $customerId) : false;
    }
    if ($ok !== true || $endedDays === null) {
        return $ok;
    }
    $end = ark_proof_end($proof);
    return $end !== null && $end + $endedDays * 86400 >= time();
}

/**
 * How many days after its end a proof still opens what costs money or changes it (v0.1.57; the
 * independent assessment): Ark Private Server, 24/7 support and sub-profiles. A customer who pays
 * is let in by their licence row instead (`ark_paid_or_recent`).
 */
const ARK_PROOF_ENDED_DAYS = 30;

/**
 * When a proof (already checked) stops: a licence key's validUntil, a trial code's until, a trial
 * profile's endsAt. Null when it names none.
 */
function ark_proof_end($proof): ?int
{
    $kind = is_array($proof) ? ($proof['kind'] ?? '') : '';
    $json = ark_base64url_decode((string) ($kind === 'profile' ? ($proof['profile'] ?? '') : ($proof['payload'] ?? '')));
    $data = $json === false ? null : json_decode($json, true);
    if (!is_array($data)) {
        return null;
    }
    $when = $kind === 'profile'
        ? ($data['endsAt'] ?? null)
        : (($data['action'] ?? '') === 'license' ? ($data['validUntil'] ?? null) : ($data['until'] ?? null));
    $at = is_string($when) ? strtotime($when) : false;
    return $at === false ? null : $at;
}

/**
 * The install's proof for something that costs money or changes it: signed for this customer, and
 * either not ended more than ARK_PROOF_ENDED_DAYS ago or the customer has an active licence here.
 * True, false, or null when this server cannot check signatures.
 */
function ark_paid_or_recent(PDO $db, $proof, string $customerId): ?bool
{
    $ok = ark_install_proof_ok($proof, $customerId);
    if ($ok !== true) {
        return $ok;
    }
    if (ark_install_proof_ok($proof, $customerId, ARK_PROOF_ENDED_DAYS) === true) {
        return true;
    }
    // A licence, not a sub-profile checkout's planless row (Security Engineer, 5 Dec 2026, M2).
    $paid = $db->prepare("SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1");
    $paid->execute([$customerId, ark_now()]);
    return (bool) $paid->fetchColumn();
}

/**
 * Whether the customer has a licence that runs now: the install's own (its proof, already checked), or
 * one on file here. A trial, and a licence that ended, are not.
 */
function ark_paid_now(PDO $db, $proof, string $customerId): bool
{
    if (is_array($proof) && ($proof['kind'] ?? '') === 'code') {
        $data = json_decode((string) ark_base64url_decode((string) ($proof['payload'] ?? '')), true);
        $end = ark_proof_end($proof);
        if (is_array($data) && ($data['action'] ?? '') === 'license' && ($end === null || $end >= time())) {
            return true;
        }
    }
    $paid = $db->prepare("SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1");
    $paid->execute([$customerId, ark_now()]);
    return (bool) $paid->fetchColumn();
}

/** The most emails with a password code blackark.uk sends in a day, to everybody together. */
const ARK_PASSWORD_MAILS_PER_DAY = 500;
/** The last of them, sent only for customers who pay: not for a trial, or a licence that ended. */
const ARK_PASSWORD_MAILS_KEPT_FOR_PAYING = 200;

/** The emails with a password code sent in the last day (password/), for their limits and the board. */
function ark_password_mails_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS password_mails (customer_id TEXT NOT NULL, install_id TEXT NOT NULL, email_hash TEXT NOT NULL, at INTEGER NOT NULL)');
    $db->prepare('DELETE FROM password_mails WHERE at < ?')->execute([time() - 86400]);
}

/** What the person who asked for an email reads when it was not sent: the same whoever it was for. */
const ARK_MAIL_NOT_SENT = 'The email could not be sent. Try again in a few minutes, or contact BlackArk.';

/** Emails that were not sent, for the Control Board's count: when, for a day. Never whom it was for. */
function ark_mail_failures_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS mail_failures (kind TEXT NOT NULL, at INTEGER NOT NULL)');
    $db->prepare('DELETE FROM mail_failures WHERE at < ?')->execute([time() - 86400]);
}

/**
 * A per-hour limit on one kind of request, by install id and by address (v0.1.57; the independent
 * assessment's per-address finding): the install id is whatever the caller says, so a limit on it
 * alone is no limit for somebody who makes up a new one each time. Records the request when allowed.
 */
function ark_request_allowed(PDO $db, string $kind, string $install, int $perInstall, int $perAddress): bool
{
    $db->exec('CREATE TABLE IF NOT EXISTS request_log (kind TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS request_log_who ON request_log (kind, who, at)');
    $db->prepare('DELETE FROM request_log WHERE at < ?')->execute([time() - 3600]);
    $address = ark_address_key();
    $count = $db->prepare('SELECT COUNT(*) FROM request_log WHERE kind = ? AND who = ?');
    $count->execute([$kind, 'install:' . $install]);
    if ((int) $count->fetchColumn() >= $perInstall) {
        return false;
    }
    $count->execute([$kind, $address]);
    if ((int) $count->fetchColumn() >= $perAddress) {
        return false;
    }
    $db->prepare('INSERT INTO request_log (kind, who, at) VALUES (?, ?, ?), (?, ?, ?)')
        ->execute([$kind, 'install:' . $install, time(), $kind, $address, time()]);
    return true;
}

/**
 * What a limit per address counts by: an IPv4 address as it is, and an IPv6 address by its network (its
 * first 64 bits), since one line has a whole network of them.
 */
function ark_address_net(string $address): string
{
    $bytes = @inet_pton($address);
    if ($bytes === false || strlen($bytes) !== 16) {
        return $address;
    }
    if (str_starts_with($bytes, str_repeat("\0", 10) . "\xff\xff")) {
        return (string) inet_ntop(substr($bytes, 12));
    }
    return bin2hex(substr($bytes, 0, 8)) . '/64';
}

/**
 * The caller's internet address as it is kept for a limit (v0.1.57): a keyed hash, never the address
 * itself, and only for as long as the limit counts.
 */
function ark_address_key(): string
{
    return 'ip:' . hash_hmac('sha256', ark_address_net((string) ($_SERVER['REMOTE_ADDR'] ?? '')), ark_limit_key());
}

/** The key that what a limit counts by is hashed with. */
function ark_limit_key(): string
{
    return (string) (ark_config('buy_link_secret', '') ?: ark_config('relay_secret', '') ?: ark_config('admin_password_hash', ''));
}

/** An email address as a limit compares it: without a +tag, and without dots for Gmail. */
function ark_email_key(string $email): string
{
    [$local, $domain] = explode('@', $email, 2);
    $local = explode('+', $local, 2)[0];
    if ($domain === 'gmail.com' || $domain === 'googlemail.com') {
        $local = str_replace('.', '', $local);
        $domain = 'gmail.com';
    }
    return $local . '@' . $domain;
}

/**
 * The admin lock (Amgad, 30 Nov 2026): a second user name and password in front of /checkin/admin/,
 * asked by the browser itself (HTTP basic auth) before the page's own sign-in. blackark.uk's DNS is at
 * one.com, so Cloudflare Access cannot stand in front of it. Kept in PHP rather than in .htaccess so it
 * works however one.com runs PHP, and so it fails closed: without `admin_lock_user` and
 * `admin_lock_hash` in config.php the admin page answers nobody. Wrong answers count with the sign-in's
 * own (10 an address, 200 in all, per 15 minutes). Returns only when the lock is open.
 */
function ark_admin_lock(PDO $db): void
{
    // Never over plain http (Security Engineer, 30 Nov 2026): the browser sends the lock password with
    // every request, so it is asked for only over https. A page is sent to the configured https
    // address (never one the request names); anything else is refused. `admin_allow_http` is for tests.
    $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    if (!$secure && ark_config('admin_allow_http', false) !== true) {
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
            $base = rtrim((string) ark_config('public_base_url', 'https://blackark.uk/checkin'), '/');
            header('Location: ' . (strpos($base, 'https://') === 0 ? $base : 'https://blackark.uk/checkin') . '/admin/', true, 301);
            exit;
        }
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        exit("Use https.\n");
    }
    $user = (string) ark_config('admin_lock_user', '');
    $hash = (string) ark_config('admin_lock_hash', '');
    if ($user === '' || $hash === '') {
        http_response_code(503);
        header('Content-Type: text/plain; charset=utf-8');
        exit("The admin lock is not set up. Set admin_lock_user and admin_lock_hash in config.php.\n");
    }
    [$givenUser, $givenPassword] = ark_basic_credentials();
    $window = time() - 900;
    $address = ark_address_key();
    $db->prepare('DELETE FROM login_failures WHERE at < ?')->execute([$window]);
    $mine = $db->prepare('SELECT COUNT(*) FROM login_failures WHERE address = ?');
    $mine->execute([$address]);
    $locked = (int) $mine->fetchColumn() >= 10 || (int) $db->query('SELECT COUNT(*) FROM login_failures')->fetchColumn() >= 200;
    // Both checks always run, so a right user name is not told apart from a wrong one by timing.
    $userOk = hash_equals($user, $givenUser);
    $passwordOk = password_verify($givenPassword, $hash);
    if (!$locked && $userOk && $passwordOk) {
        return;
    }
    if (!$locked && ($givenUser !== '' || $givenPassword !== '')) {
        $db->prepare('INSERT INTO login_failures (at, address) VALUES (?, ?)')->execute([time(), $address]);
        sleep(1);
    }
    http_response_code(401);
    header('WWW-Authenticate: Basic realm="BlackArk admin", charset="UTF-8"');
    header('Content-Type: text/plain; charset=utf-8');
    exit($locked ? "Too many wrong passwords. Try again in 15 minutes.\n" : "The admin page is locked.\n");
}

/** The user name and password the browser sent with basic auth, or two empty strings. */
function ark_basic_credentials(): array
{
    if (isset($_SERVER['PHP_AUTH_USER'])) {
        return [(string) $_SERVER['PHP_AUTH_USER'], (string) ($_SERVER['PHP_AUTH_PW'] ?? '')];
    }
    // Under CGI or FPM, PHP gets only the header, passed on by admin/.htaccess.
    $header = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if (preg_match('/^Basic\s+([A-Za-z0-9+\/=]{1,1024})$/i', trim($header), $match) !== 1) {
        return ['', ''];
    }
    $pair = base64_decode($match[1], true);
    if ($pair === false || strpos($pair, ':') === false) {
        return ['', ''];
    }
    [$name, $password] = explode(':', $pair, 2);
    return [$name, $password];
}

/** The per-address half alone, for an endpoint that already limits each install its own way. */
function ark_address_allowed(PDO $db, string $kind, int $perAddress): bool
{
    return ark_request_allowed($db, $kind, '-', PHP_INT_MAX, $perAddress);
}

/**
 * A buy link that blackark.uk signs only after it has checked an install's proof (v0.1.57; the
 * independent assessment of 26 Nov, F1). The buy page carries the customer id to Stripe as
 * client_reference_id, and the licence key is made for that id; so only an install that proves it is
 * that customer may open a checkout for it. `e` is when the link stops working, `t` an HMAC-SHA256
 * of "buy|<customer>|<e>" with `buy_link_secret` (config.php only). Null when no secret is set.
 */
const ARK_BUY_LINK_SECONDS = 6 * 3600;

/** How long the key page shows a paid checkout's key (v0.1.57): two days. */
const ARK_KEY_PAGE_SECONDS = 2 * 86400;

function ark_buy_link_secret(): ?string
{
    $secret = (string) ark_config('buy_link_secret', '');
    return strlen($secret) >= 32 ? $secret : null;
}

function ark_buy_token(string $customerId, int $expires): ?string
{
    $secret = ark_buy_link_secret();
    return $secret === null ? null : ark_base64url(hash_hmac('sha256', 'buy|' . $customerId . '|' . $expires, $secret, true));
}

/** The query that proves a buy link: "customer=…&e=…&t=…", or "customer=…" when no secret is set. */
function ark_buy_query(string $customerId, ?int $now = null): string
{
    $expires = ($now ?? time()) + ARK_BUY_LINK_SECONDS;
    $token = ark_buy_token($customerId, $expires);
    $query = 'customer=' . rawurlencode($customerId);
    return $token === null ? $query : $query . '&e=' . $expires . '&t=' . $token;
}

/** The buy page for this customer, signed, with `extra` (already encoded) after it. */
function ark_buy_url(string $customerId, string $extra = ''): string
{
    $base = rtrim((string) ark_config('public_base_url', 'https://blackark.uk/checkin'), '/');
    return $base . '/buy/?' . ark_buy_query($customerId) . $extra;
}

/** Whether `e` and `t` are a signed buy link for this customer that has not run out. */
function ark_buy_token_ok(string $customerId, $expires, $token): bool
{
    if (!is_string($expires) || !is_string($token) || preg_match('/^[0-9]{1,12}$/', $expires) !== 1) {
        return false;
    }
    $at = (int) $expires;
    if ($at < time() || $at > time() + ARK_BUY_LINK_SECONDS + 300) {
        return false;
    }
    $want = ark_buy_token($customerId, $at);
    return $want !== null && hash_equals($want, $token);
}

/**
 * Whether `nonce` is the number of a licence key this server issued to this customer (v0.1.49). An
 * install from v0.1.44 to v0.1.48 sends its key's number, not the key, when it asks for a renewal;
 * only the key's holder knows it, so it is that install's proof.
 */
function ark_issued_nonce_ok(PDO $db, string $customerId, string $nonce): bool
{
    if (preg_match('/^[A-Za-z0-9_-]{8,64}$/', $nonce) !== 1) {
        return false;
    }
    $find = $db->prepare('SELECT license_key FROM licenses_issued WHERE customer_id = ?');
    $find->execute([$customerId]);
    foreach ($find->fetchAll(PDO::FETCH_COLUMN) as $key) {
        $payload = explode('.', substr((string) $key, 5))[0];
        $json = ark_base64url_decode($payload);
        $code = $json === false ? null : json_decode($json, true);
        if (is_array($code) && is_string($code['nonce'] ?? null) && hash_equals($code['nonce'], $nonce)) {
            return true;
        }
    }
    return false;
}

function ark_send_security_headers(): void
{
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Frame-Options: DENY');
    // Styles, fonts and icons from this site only (brand/): the BlackArk look with nothing from elsewhere.
    header("Content-Security-Policy: default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'");
}

/** The company's tile, as blackark.uk draws it in its header (brand/mark.svg), inline: no request. */
const ARK_MARK = '<svg viewBox="0 0 160 160" aria-hidden="true"><rect width="160" height="160" rx="28" fill="#FF7A1A"/>'
    . '<rect x="34" y="88" width="26" height="42" rx="6" fill="#1A0B03"/><rect x="67" y="64" width="26" height="66" rx="6" fill="#1A0B03"/>'
    . '<rect x="100" y="34" width="26" height="96" rx="6" fill="#1A0B03"/></svg>';

/**
 * The start of every page a customer sees here, in BlackArk's look (Amgad, 19 Nov 2026: one unified
 * look on every customer-facing page): blackark.uk's colours, Geist, the company's tile and favicons,
 * all from brand/ on this site. `$title` is plain text; `$head` is extra markup for <head>, already safe.
 * The pages are one folder down (buy/, key/), so brand/ is one level up.
 */
function ark_page_open(string $title, string $lang = 'el', string $head = ''): string
{
    $t = htmlspecialchars($title, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    return '<!doctype html><html lang="' . htmlspecialchars($lang, ENT_QUOTES, 'UTF-8') . '"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">'
        . '<meta name="theme-color" content="#070504">'
        . '<title>' . $t . '</title>'
        . '<link rel="icon" href="../brand/favicon.ico" sizes="any">'
        . '<link rel="icon" type="image/png" sizes="32x32" href="../brand/favicon-32.png">'
        . '<link rel="icon" type="image/png" sizes="192x192" href="../brand/favicon-192.png">'
        . '<link rel="apple-touch-icon" href="../brand/apple-touch-icon.png">'
        . '<link rel="stylesheet" href="../brand/brand.css">' . $head
        . '</head><body><header class="site"><div class="bar">' . ARK_MARK . '<span>BlackArk</span></div></header><main>';
}

/** The end of a page opened with ark_page_open. */
function ark_page_close(): string
{
    return '</main><footer class="site">BlackArk · <a href="https://blackark.uk/">blackark.uk</a></footer></body></html>';
}

function ark_base64url(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

// ---- The licence signer (Move 1; Amgad's yes on 16 Dec 2026, #149) ---------------------------------
//
// From v0.1.77 licences are signed by BlackArk's licence signer, a Cloudflare Worker
// (infra/licence-signer) that holds the new licence key and checks every licence with Stripe itself.
// With `signer_url` set, nothing here signs: each licence, re-signing, confirmation and add-on grant
// is asked of the signer. When the signer cannot be reached or refuses, NOTHING IS SIGNED (fail
// closed): the key already on file stays as it is and works until its own end, and an install's
// last confirmation keeps counting its 3 days. Without `signer_url`, this server signs with
// `license_secret_key` as before (until the signer is live; then that key is deleted from config.php).
//
// Licences blackark.uk issued with the old key are accepted as proof here for good, so an
// install that comes back holding one, even after the app stops trusting that key, is renewed under
// the new key (Amgad, 17 Dec 2026).

/** How long renew/ re-sends one install's confirmation from the signer before asking again. */
const ARK_SIGNER_CONFIRM_KEEP = 3600;
/** An add-on grant must be at most 10 minutes old when the app reads it: asked again after 5. */
const ARK_SIGNER_ADDONS_KEEP = 300;

function ark_signer_on(): bool
{
    return trim((string) ark_config('signer_url', '')) !== '';
}

/**
 * The public keys a BlackArk licence key may be signed with: blackark.uk's own from v0.1.46
 * (`license_public_key`), the signer's (`signer_public_key`), and any in `license_public_keys`.
 */
function ark_licence_public_keys(): array
{
    $keys = [(string) ark_config('license_public_key', ''), (string) ark_config('signer_public_key', '')];
    foreach ((array) ark_config('license_public_keys', []) as $key) {
        $keys[] = (string) $key;
    }
    return array_values(array_unique(array_filter($keys, fn ($key) => $key !== '')));
}

/** Which key signed this text: 'new' (the signer's), 'old' (another licence key), or null (none). */
function ark_licence_key_kind(string $payload, string $signature): ?string
{
    if (!function_exists('sodium_crypto_sign_verify_detached')) {
        return null;
    }
    $bytes = ark_base64url_decode($signature);
    if ($bytes === false || strlen($bytes) !== 64) {
        return null;
    }
    $signer = (string) ark_config('signer_public_key', '');
    foreach (ark_licence_public_keys() as $encoded) {
        $key = base64_decode($encoded, true);
        if ($key !== false && strlen($key) === 32 && sodium_crypto_sign_verify_detached($bytes, $payload, $key)) {
            return $encoded === $signer ? 'new' : 'old';
        }
    }
    return null;
}

/** The decoded payload of "<payload>.<signature>" when the signer's key signed it; null otherwise. */
function ark_signer_signed(string $text): ?array
{
    $parts = explode('.', $text);
    if (count($parts) !== 2 || ark_licence_key_kind($parts[0], $parts[1]) !== 'new') {
        return null;
    }
    $json = ark_base64url_decode($parts[0]);
    $data = $json === false ? null : json_decode($json, true);
    return is_array($data) ? $data : null;
}

/**
 * Asks the signer (POST <signer_url>/sign), signed as the export is: HMAC-SHA256 of
 * "<time>.<nonce>.<body>" with `signer_secret`. With `$admin`, also the admin token, for a licence
 * no Stripe payment stands behind. Its JSON answer on 200; null on anything else, logged, with the
 * signer's own code for the refusal in `$code` when it gave one.
 */
function ark_signer_call(string $kind, array $request, bool $admin = false, ?string &$code = null): ?array
{
    $code = null;
    $request = ['kind' => $kind] + $request;
    $url = rtrim(trim((string) ark_config('signer_url', '')), '/');
    $secret = (string) ark_config('signer_secret', '');
    if ($url === '' || strlen($secret) < 32 || (string) ark_config('signer_public_key', '') === '') {
        error_log('ark-signer: signer_url is set but signer_secret or signer_public_key is not: nothing is signed.');
        return null;
    }
    $body = (string) json_encode($request, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $time = (string) time();
    $nonce = ark_base64url(random_bytes(18));
    $headers = "Content-Type: application/json\r\nX-Ark-Time: $time\r\nX-Ark-Nonce: $nonce\r\n"
        . 'X-Ark-Signature: ' . hash_hmac('sha256', "$time.$nonce.$body", $secret) . "\r\n";
    if ($admin) {
        $token = (string) ark_config('signer_admin_token', '');
        if (strlen($token) < 32) {
            error_log('ark-signer: no signer_admin_token, so a licence signed by hand cannot be asked for.');
            return null;
        }
        $headers .= "Authorization: Bearer $token\r\n";
    }
    $context = stream_context_create(['http' => [
        'method' => 'POST',
        'header' => $headers,
        'content' => $body,
        'timeout' => 10,
        'ignore_errors' => true,
        'follow_location' => 0,
    ]]);
    $raw = @file_get_contents($url . '/sign', false, $context);
    $status = 0;
    foreach ($http_response_header ?? [] as $line) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $match) === 1) {
            $status = (int) $match[1];
        }
    }
    $answer = is_string($raw) ? json_decode($raw, true) : null;
    if ($status !== 200 || !is_array($answer)) {
        $why = is_array($answer) && is_string($answer['error'] ?? null) ? $answer['error'] : 'no answer';
        $code = is_array($answer) && is_string($answer['code'] ?? null) ? $answer['code'] : null;
        error_log('ark-signer: ' . ($request['kind'] ?? '?') . ' for ' . ($request['customer'] ?? '?') . " not signed ($status): $why");
        return null;
    }
    return $answer;
}

/**
 * What the signer needs to check a licence row itself: its Stripe subscription and checkout, and the
 * phone add-on's own subscription when the key carries the add-on bought in the app. A row with no
 * Stripe subscription (one the board granted), or `$actor` set (an action on the board), goes by the
 * admin path, recorded at the signer with who asked and why.
 */
function ark_licence_evidence(PDO $db, array $row, ?string $actor = null, string $reason = ''): array
{
    $subscription = (string) ($row['subscription_id'] ?? '');
    if ($actor !== null || strpos($subscription, 'sub_') !== 0) {
        return ['subscriptionId' => $subscription, 'admin' => [
            'actor' => $actor ?? 'blackark.uk',
            'reason' => $reason !== '' ? $reason : 'A licence BlackArk granted without a Stripe payment.',
        ]];
    }
    $evidence = ['subscriptionId' => $subscription];
    if (is_string($row['session_id'] ?? null) && $row['session_id'] !== '') {
        $evidence['sessionId'] = $row['session_id'];
    }
    ark_phone_addons_table($db);
    $other = $db->prepare('SELECT subscription_id FROM phone_addons WHERE customer_id = ? AND subscription_id IS NOT NULL AND subscription_id != ?');
    $other->execute([(string) ($row['customer_id'] ?? ''), $subscription]);
    $more = array_values(array_filter($other->fetchAll(PDO::FETCH_COLUMN), 'is_string'));
    if ($more) {
        $evidence['addonSubscriptions'] = $more;
    }
    return $evidence;
}

/**
 * A paid licence key (v0.1.44), the same `ARK1-` format the app reads (shared/activation.ts):
 * base64url JSON, a dot, and the Ed25519 signature over exactly that base64url text. Signed by the
 * licence signer when `signer_url` is set (with `$evidence` from ark_licence_evidence), otherwise
 * here with `license_secret_key`. ['key', 'valid_until', 'signer'] ('worker' or null), or null when
 * nothing could be signed: the caller then keeps the key it has.
 */
function ark_sign_license(string $customerId, string $plan, int $seats, array $addons, int $periodEnd, ?int $maxAgents = null, array $evidence = [], ?string &$refusal = null): ?array
{
    // Ark Team's tier (v0.1.49): 5, 10 or 20 digital employees per seat, signed with the rest. Any
    // other number is left out, and the app then counts the key as 5.
    $maxAgents = in_array($maxAgents, ARK_AGENT_TIERS, true) ? $maxAgents : null;
    if (ark_signer_on()) {
        $request = [
            'customer' => $customerId,
            'plan' => $plan,
            'seats' => $seats,
            'maxAgents' => $maxAgents,
            'addons' => array_values(array_unique($addons)),
            'periodEnd' => $periodEnd,
        ];
        foreach (['subscriptionId', 'sessionId', 'addonSubscriptions', 'admin'] as $field) {
            if (isset($evidence[$field])) {
                $request[$field] = $evidence[$field];
            }
        }
        $answer = ark_signer_call('licence', $request, isset($evidence['admin']), $refusal);
        $key = is_array($answer) && is_string($answer['key'] ?? null) ? $answer['key'] : '';
        $payload = strpos($key, 'ARK1-') === 0 ? ark_signer_signed(substr($key, 5)) : null;
        // Only a key the signer's own key signed, for exactly what was asked: the same tier and
        // add-ons, and no later an end than the period, the grace and a day.
        $got = is_array($payload['addons'] ?? null) ? array_values($payload['addons']) : [];
        $asked = $request['addons'];
        sort($got);
        sort($asked);
        if ($payload === null || ($payload['action'] ?? '') !== 'license' || ($payload['customer'] ?? '') !== $customerId
            || ($payload['plan'] ?? '') !== $plan || ($payload['seats'] ?? 0) !== $seats || !is_string($payload['validUntil'] ?? null)
            || ($payload['maxAgents'] ?? null) !== $maxAgents || $got !== $asked
            || strtotime($payload['validUntil']) > $periodEnd + 86400 * ((int) ark_config('license_grace_days', 7) + 1)) {
            error_log("ark-signer: the licence it returned for $customerId is not what was asked, so it is not kept.");
            return null;
        }
        return ['key' => $key, 'valid_until' => $payload['validUntil'], 'signer' => 'worker'];
    }
    $secret = base64_decode((string) ark_config('license_secret_key', ''), true);
    if ($secret === false || strlen($secret) !== 64 || !function_exists('sodium_crypto_sign_detached')) {
        return null;
    }
    $validUntil = gmdate('Y-m-d\TH:i:s\Z', $periodEnd + 86400 * (int) ark_config('license_grace_days', 7));
    $payload = [
        'v' => 1,
        'action' => 'license',
        'customer' => $customerId,
        'nonce' => ark_base64url(random_bytes(12)),
        'issuedAt' => ark_now(),
        'plan' => $plan,
        'seats' => $seats,
        'validUntil' => $validUntil,
    ];
    if ($maxAgents !== null) {
        $payload['maxAgents'] = $maxAgents;
    }
    if ($addons) {
        $payload['addons'] = array_values($addons);
    }
    $renew = (string) ark_config('license_renew_url', '');
    if ($renew !== '') {
        $payload['renewUrl'] = $renew;
    }
    $encoded = ark_base64url(json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    $signature = ark_base64url(sodium_crypto_sign_detached($encoded, $secret));
    return ['key' => 'ARK1-' . $encoded . '.' . $signature, 'valid_until' => $validUntil, 'signer' => null];
}

/**
 * Re-signs a licence row's key under the signer's key, from what the row says: same customer, plan,
 * seats, tier, add-ons and end, so it grants nothing new (17 Dec 2026). renew/ does this for a row
 * whose key blackark.uk signed before the signer, so every install renews onto the new key before
 * the app stops trusting the old one. Checked with Stripe where a subscription stands behind it. Only
 * when Stripe has no such subscription, or it pays for no plan in the price table, does the row go by
 * the admin path, recorded at the signer; a subscription that has ended is not signed again. A row
 * Stripe refuses for another reason (one BlackArk extended by hand past its paid period, say) keeps
 * its old key and its confirmations until it is extended again on the board or its next paid invoice. When neither signs, asked again an hour later. Returns the row as it now is.
 */
function ark_signer_resign(PDO $db, array $row): array
{
    if (!ark_signer_on() || ($row['signer'] ?? null) === 'worker' || !is_string($row['license_key'] ?? null)
        || ($row['status'] ?? '') !== 'active' || !$row['plan'] || !$row['period_end']
        || (int) ($row['signer_retry_at'] ?? 0) > time()) {
        return $row;
    }
    $addons = $row['addons'] ? explode(',', (string) $row['addons']) : [];
    $maxAgents = $row['max_agents'] === null ? null : (int) $row['max_agents'];
    $refusal = null;
    $sign = function (array $evidence) use ($row, $addons, $maxAgents, &$refusal): ?array {
        return ark_sign_license((string) $row['customer_id'], (string) $row['plan'], (int) $row['seats'], $addons, (int) $row['period_end'], $maxAgents, $evidence, $refusal);
    };
    $signed = $sign(ark_licence_evidence($db, $row));
    if ($signed === null && in_array($refusal, ['no_subscription', 'no_plan'], true)) {
        $signed = $sign(ark_licence_evidence($db, $row, 'blackark.uk renew/', 'Re-signed under the new key: the same licence blackark.uk signed before.'));
    }
    if ($signed === null) {
        $db->prepare('UPDATE licenses SET signer_retry_at = ? WHERE subscription_id = ?')->execute([time() + 3600, $row['subscription_id']]);
        return $row;
    }
    $db->prepare("UPDATE licenses SET license_key = ?, valid_until = ?, signer = 'worker', signer_retry_at = NULL, updated_at = ? WHERE subscription_id = ?")
        ->execute([$signed['key'], $signed['valid_until'], ark_now(), $row['subscription_id']]);
    return ['license_key' => $signed['key'], 'valid_until' => $signed['valid_until'], 'signer' => 'worker'] + $row;
}

/**
 * One install's confirmation or add-on grant from the signer, re-sent for `$keep` seconds before it
 * is asked for again (kept in signer_grants), so the app's asking every few minutes does not reach
 * the signer each time. Only a text the signer's key signed for this customer and install is kept.
 */
function ark_signer_grant(string $installId, string $kind, string $customerId, int $keep, array $request): ?string
{
    $db = ark_db();
    $db->exec('CREATE TABLE IF NOT EXISTS signer_grants (
        install_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        signed TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (install_id, kind)
    )');
    $find = $db->prepare('SELECT signed FROM signer_grants WHERE install_id = ? AND kind = ? AND customer_id = ? AND at > ?');
    $find->execute([$installId, $kind, $customerId, time() - $keep]);
    $kept = $find->fetchColumn();
    if (is_string($kept)) {
        return $kept;
    }
    $answer = ark_signer_call($kind, $request);
    $text = is_array($answer) && is_string($answer['signed'] ?? null) ? $answer['signed'] : '';
    $payload = ark_signer_signed($text);
    if ($payload === null || ($payload['action'] ?? '') !== $kind || ($payload['customer'] ?? '') !== $customerId
        || ($payload['installId'] ?? '') !== $installId) {
        return null;
    }
    $db->prepare('INSERT INTO signer_grants (install_id, kind, customer_id, signed, at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (install_id, kind) DO UPDATE SET customer_id = excluded.customer_id, signed = excluded.signed, at = excluded.at')
        ->execute([$installId, $kind, $customerId, $text, time()]);
    return $text;
}

/**
 * BlackArk's confirmation that a customer's licence is current, for one install, now (Amgad, 8 Dec
 * 2026). The app counts a licence that renews as paid only within 3 days of the latest one, so an
 * install that stops reaching blackark.uk, or whose subscription ended, stops within 3 days.
 * From the signer when `signer_url` is set, for the licence row `$licence` (its key, subscription and
 * checkout, which the signer checks); otherwise signed here with the licence key. Null when nothing
 * could be signed.
 */
function ark_sign_confirmation(string $customerId, string $installId, ?array $licence = null): ?string
{
    if (ark_signer_on()) {
        if (!is_array($licence) || !is_string($licence['license_key'] ?? null)) {
            return null;
        }
        $request = ['customer' => $customerId, 'installId' => $installId, 'licence' => $licence['license_key']];
        if (strpos((string) ($licence['subscription_id'] ?? ''), 'sub_') === 0) {
            $request['subscriptionId'] = $licence['subscription_id'];
        }
        if (is_string($licence['session_id'] ?? null) && $licence['session_id'] !== '') {
            $request['sessionId'] = $licence['session_id'];
        }
        return ark_signer_grant($installId, 'confirm', $customerId, ARK_SIGNER_CONFIRM_KEEP, $request);
    }
    $secret = base64_decode((string) ark_config('license_secret_key', ''), true);
    if ($secret === false || strlen($secret) !== 64 || !function_exists('sodium_crypto_sign_detached')) {
        return null;
    }
    $payload = [
        'v' => 1,
        'action' => 'confirm',
        'customer' => $customerId,
        'installId' => $installId,
        'at' => ark_now(),
    ];
    $encoded = ark_base64url(json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return $encoded . '.' . ark_base64url(sodium_crypto_sign_detached($encoded, $secret));
}

// ---- Prepaid phone balance (v0.1.47; Amgad 17 Nov) ------------------------------------------------
//
// A money balance in mils (1/1000 euro, excl. VAT). A prepaid block is EUR 23.40 of phone time
// (Amgad, 30 Nov 2026: Partner Pack v1.3), credited as money; each part of a call takes off its whole minutes at its own rate.
// Every credit and charge has a reference (a Stripe checkout session or invoice, a Twilio call id and
// part) taken only once, so a webhook or a relay report that arrives twice changes nothing.
//
// NEVER BELOW ZERO (Amgad, 17 Nov 12:29). The relay ends a call before a minute the balance cannot
// pay; if Twilio still reports a little more than was left, the balance stops at zero and the rest is
// written off at BlackArk's cost, recorded on the ledger row, never carried as debt.

const ARK_PHONE_KINDS = ['incoming', 'landline', 'mobile'];

function ark_phone_rates(): array
{
    $rates = (array) ark_config('phone_rates_mils', []);
    return [
        // Partner Pack v1.3 (Amgad, 30 Nov 2026), the only rates: EUR 0.129 incoming, 0.140 to a Greek
        // landline, 0.193 to a mobile, a minute.
        'incoming' => (int) ($rates['incoming'] ?? 129),
        'landline' => (int) ($rates['landline'] ?? 140),
        'mobile' => (int) ($rates['mobile'] ?? 193),
    ];
}

function ark_phone_block_mils(): int
{
    return (int) ark_config('phone_block_mils', 23400);
}

/** What a part of a call costs: its seconds rounded up to whole minutes, at its rate. */
function ark_phone_cost(string $kind, int $seconds): array
{
    $minutes = $seconds > 0 ? intdiv($seconds + 59, 60) : 0;
    return ['minutes' => $minutes, 'mils' => $minutes * (ark_phone_rates()[$kind] ?? 0)];
}

/** ok; low (the last hour); empty (cannot pay one more minute: calls are not answered). */
function ark_phone_state(int $balance): string
{
    if ($balance < ark_phone_rates()['incoming']) {
        return 'empty';
    }
    return $balance <= (int) ark_config('phone_low_mils', 11580) ? 'low' : 'ok';
}

function ark_phone_balance(PDO $db, string $customerId): int
{
    $find = $db->prepare('SELECT balance_mils FROM phone_accounts WHERE customer_id = ?');
    $find->execute([$customerId]);
    $balance = $find->fetchColumn();
    return $balance === false ? 0 : (int) $balance;
}

/**
 * Adds one ledger entry and moves the balance by it, once per reference. A charge never takes the
 * balance below zero: what it cannot cover is written off on the same row. Returns false when the
 * reference was already taken (nothing changes).
 */
function ark_phone_post(PDO $db, string $customerId, string $ref, string $kind, int $minutes, int $mils): bool
{
    $db->beginTransaction();
    try {
        $db->prepare('INSERT OR IGNORE INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES (?, 0, ?)')
            ->execute([$customerId, ark_now()]);
        $writtenOff = 0;
        if ($mils < 0) {
            $balance = max(0, ark_phone_balance($db, $customerId));
            if (-$mils > $balance) {
                $writtenOff = -$mils - $balance;
                $mils = -$balance;
            }
        }
        $insert = $db->prepare('INSERT OR IGNORE INTO phone_ledger (customer_id, ref, kind, minutes, mils, written_off_mils, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        $insert->execute([$customerId, $ref, $kind, $minutes, $mils, $writtenOff, ark_now()]);
        if ($insert->rowCount() === 0) {
            $db->rollBack();
            return false;
        }
        if ($writtenOff > 0) {
            error_log("ark-phone: $ref charged past the balance; $writtenOff mils written off");
        }
        $db->prepare('UPDATE phone_accounts SET balance_mils = balance_mils + ?, updated_at = ? WHERE customer_id = ?')
            ->execute([$mils, ark_now(), $customerId]);
        if ($mils > 0 && ark_phone_balance($db, $customerId) > (int) ark_config('phone_low_mils', 11580)) {
            // Topped up past the last hour: the next time it runs low is worth a notice again.
            $db->prepare('UPDATE phone_accounts SET low_notified_at = NULL WHERE customer_id = ?')->execute([$customerId]);
        }
        $db->commit();
        return true;
    } catch (Throwable $error) {
        $db->rollBack();
        throw $error;
    }
}

/** Credits `blocks` EUR 23.40 blocks for a paid Stripe checkout session or invoice (its id is `ref`). */
function ark_phone_credit_blocks(PDO $db, string $customerId, string $ref, int $blocks): bool
{
    $blocks = max(1, min(10, $blocks));
    // The minutes on the ledger row are for information: what the block buys at the incoming rate
    // (181 at Partner Pack v1.3). The balance is the money.
    $minutes = $blocks * intdiv(ark_phone_block_mils(), max(1, ark_phone_rates()['incoming']));
    $credited = ark_phone_post($db, $customerId, 'stripe:' . $ref, 'block', $minutes, $blocks * ark_phone_block_mils());
    if ($credited) {
        // A paid block: the next automatic top-up may start when this one runs low.
        $db->prepare('UPDATE phone_accounts SET auto_topup_at = NULL WHERE customer_id = ?')->execute([$customerId]);
    }
    return $credited;
}

/** The top-up page for this customer, which opens a Stripe Checkout for one EUR 23.40 block. */
function ark_phone_topup_url(string $customerId): string
{
    $base = rtrim((string) ark_config('buy_url', 'https://blackark.uk/checkin/buy/'), '/') . '/';
    // A top-up only adds to the balance of a customer who has the phone add-on, so it needs no
    // signed link, and the low-balance email's link keeps working.
    return $base . '?topup=1&customer=' . rawurlencode($customerId);
}

/** The balance as the relay and the app read it. */
function ark_phone_view(PDO $db, string $customerId): array
{
    $balance = ark_phone_balance($db, $customerId);
    $rates = ark_phone_rates();
    return [
        'customerId' => $customerId,
        'balanceMils' => $balance,
        'state' => ark_phone_state($balance),
        // At the mobile rate, so it is never more than what is left.
        'minutesLeftAtLeast' => $balance > 0 ? intdiv($balance, max(1, $rates['mobile'])) : 0,
        'topUpUrl' => ark_phone_topup_url($customerId),
        // The relay sets aside each minute at these rates before it starts, so calls stop at zero.
        'rates' => $rates,
    ];
}

/**
 * Automatic top-up (optional, chosen at checkout): when the last hour starts, charge the card saved
 * with the subscription for one EUR 23.40 block, through a Stripe invoice so VAT is added the same way.
 * The block is credited only when Stripe says the invoice is paid (invoice.paid). At most one attempt
 * per block: a declined card leaves the app's notice and the "Add €23.40 of phone time" button.
 *
 * When Stripe refuses to make the invoice (an older customer with no address, once VAT is on: Security
 * Engineer v0.1.71, F2c), nothing is charged: the pending item is taken back, the failure is kept on
 * the account for the board, the block is not counted as tried, so the next low point tries again,
 * and the customer gets the low-balance email (when it is on) to top up by hand.
 */
function ark_phone_auto_topup(PDO $db, string $customerId): void
{
    $find = $db->prepare('SELECT auto_topup, stripe_customer, auto_topup_at FROM phone_accounts WHERE customer_id = ?');
    $find->execute([$customerId]);
    $row = $find->fetch();
    $find->closeCursor(); // or nobody else could write while Stripe answers
    if (!$row || !(int) $row['auto_topup'] || !$row['stripe_customer'] || $row['auto_topup_at']) {
        return;
    }
    $block = (string) (((array) ark_config('stripe_buy', []))['block'] ?? '');
    $sub = $db->prepare("SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' LIMIT 1");
    $sub->execute([$customerId]);
    $active = $sub->fetchColumn();
    $sub->closeCursor();
    if ($block === '' || !$active) {
        return;
    }
    $mark = $db->prepare('UPDATE phone_accounts SET auto_topup_at = ? WHERE customer_id = ? AND auto_topup_at IS NULL');
    $mark->execute([ark_now(), $customerId]);
    if ($mark->rowCount() === 0) {
        return;
    }
    $customer = (string) $row['stripe_customer'];
    $card = ark_phone_topup_card($customer);
    if ($card === null) {
        // Nothing was asked for yet: noted for the board, and the next call tries again.
        $db->prepare('UPDATE phone_accounts SET auto_topup_at = NULL, auto_topup_failed_at = ?, auto_topup_failure = ? WHERE customer_id = ?')
            ->execute([ark_now(), 'The saved card could not be read at Stripe.', $customerId]);
        ark_phone_low_email($db, $customerId, ark_phone_view($db, $customerId));
        return;
    }
    // An empty draft first, then the block on that invoice alone: it bills nothing else that waits at
    // Stripe, and a draft left behind is never charged. Not an invoice of the subscription: that one
    // takes what else waits on it, and Stripe refuses `subscription` beside this `exclude`.
    $invoice = ark_stripe_api('/v1/invoices', array_merge([
        'customer' => $customer,
        'pending_invoice_items_behavior' => 'exclude',
        'auto_advance' => 'false',
        'collection_method' => 'charge_automatically',
        'metadata' => ['kind' => 'phone_topup', 'customer_id' => $customerId, 'phone_blocks' => '1'],
    ], ark_stripe_tax() ? ['automatic_tax' => ['enabled' => 'true']] : []));
    $id = is_array($invoice) ? (string) ($invoice['id'] ?? '') : '';
    $draft = preg_match('/^in_[A-Za-z0-9_]+$/', $id) === 1;
    $item = $draft ? ark_stripe_api('/v1/invoiceitems', ['customer' => $customer, 'invoice' => $id, 'pricing' => ['price' => $block]]) : null;
    $added = is_array($item) && isset($item['id']);
    $final = $added ? ark_stripe_api('/v1/invoices/' . $id . '/finalize', []) : null;
    if (!is_array($final) || !isset($final['id'])) {
        $reason = ark_stripe_failure($added ? $final : ($draft ? $item : $invoice));
        error_log('ark-phone: automatic top-up for ' . $customerId . ' was not created: ' . $reason);
        // Tried again at the next low point, unless the invoice may be a real one by now: its deletion
        // is only taken for a draft.
        // The block goes first: it must not wait at Stripe for the customer's next invoice.
        $taken = $added ? ark_stripe_api('/v1/invoiceitems/' . rawurlencode((string) $item['id']), [], 'DELETE') : null;
        $gone = $draft ? ark_stripe_api('/v1/invoices/' . $id, [], 'DELETE') : null;
        $again = !$added || ($taken['deleted'] ?? false) === true || ($gone['deleted'] ?? false) === true;
        $db->prepare('UPDATE phone_accounts SET auto_topup_at = CASE WHEN ? THEN NULL ELSE auto_topup_at END, auto_topup_failed_at = ?, auto_topup_failure = ? WHERE customer_id = ?')
            ->execute([$again ? 1 : 0, ark_now(), $reason, $customerId]);
        ark_phone_low_email($db, $customerId, ark_phone_view($db, $customerId));
        return;
    }
    $db->prepare('UPDATE phone_accounts SET auto_topup_failed_at = NULL, auto_topup_failure = NULL WHERE customer_id = ?')
        ->execute([$customerId]);
    $paid = ark_stripe_api('/v1/invoices/' . $id . '/pay', $card === '' ? [] : ['payment_method' => $card]);
    if (is_array($paid) && !isset($paid['id'])) {
        // The card was refused: shown on the board, and not tried again on every call. The next block
        // the customer pays switches automatic top-ups on again.
        $db->prepare('UPDATE phone_accounts SET auto_topup_failed_at = ?, auto_topup_failure = ? WHERE customer_id = ?')
            ->execute([ark_now(), ark_stripe_failure($paid), $customerId]);
        ark_phone_low_email($db, $customerId, ark_phone_view($db, $customerId));
    }
}

/**
 * The card Checkout saved for this Stripe customer. It is on their subscription, and the top-up is not
 * one of its invoices, so it has to be named. Empty: none there, and the customer's own default card
 * is used. Null: Stripe did not say.
 */
function ark_phone_topup_card(string $customer): ?string
{
    $found = ark_stripe_get('/v1/subscriptions', ['customer' => $customer, 'status' => 'active']);
    if (!is_array($found['data'] ?? null)) {
        return null;
    }
    foreach ($found['data'] as $one) {
        $card = is_array($one) ? ($one['default_payment_method'] ?? null) : null;
        if (is_string($card) && $card !== '') {
            return $card;
        }
    }
    return '';
}

/** Why a Stripe call did not give what was asked, in Stripe's own code and words, for the board. */
function ark_stripe_failure(?array $answer): string
{
    if ($answer === null) {
        return 'Stripe could not be reached.';
    }
    $error = is_array($answer['error'] ?? null) ? $answer['error'] : [];
    $code = (string) ($error['code'] ?? $error['type'] ?? 'unknown');
    $message = (string) ($error['message'] ?? 'no answer');
    return mb_substr(preg_replace('/[^\P{C}]+/u', ' ', $code . ': ' . $message) ?? $code, 0, 300);
}

/** Whether Stripe works out VAT on what BlackArk charges (on by default; Amgad, 15 Dec 2026, #240). */
function ark_stripe_tax(): bool
{
    return (bool) ark_config('stripe_automatic_tax', true);
}

/**
 * What every Stripe checkout here shares (Amgad, 15 Dec 2026, #240): the page in English; the billing
 * address, which Stripe needs to work out the VAT; the VAT itself, added on top of the prices, which
 * are all exclusive of it (24% for a customer in Greece); and the customer's VAT number, so an EU
 * business elsewhere gets the reverse charge.
 */
function ark_checkout_form(array $form): array
{
    $form['locale'] = 'en';
    $form['billing_address_collection'] = 'required';
    if (ark_stripe_tax()) {
        $form['automatic_tax'] = ['enabled' => 'true'];
        $form['tax_id_collection'] = ['enabled' => 'true'];
        if (isset($form['customer'])) {
            // A VAT number and address given on the page are kept on a customer Stripe already knows.
            $form['customer_update'] = ['address' => 'auto', 'name' => 'auto'];
        }
    }
    return $form;
}

/**
 * Calls Stripe's API with the restricted key in config.php (form-encoded, as Stripe takes it).
 * Returns the decoded answer, or null when the key is missing or Stripe could not be reached.
 */
function ark_stripe_api(string $path, array $form, string $method = 'POST'): ?array
{
    $key = (string) ark_config('stripe_api_key', '');
    if ($key === '') {
        return null;
    }
    $context = stream_context_create(['http' => [
        'method' => $method,
        'header' => "Authorization: Bearer $key\r\nContent-Type: application/x-www-form-urlencoded\r\n",
        'content' => http_build_query($form, '', '&'),
        'timeout' => 15,
        'ignore_errors' => true,
    ]]);
    $base = rtrim((string) ark_config('stripe_api_base', 'https://api.stripe.com'), '/');
    $raw = @file_get_contents($base . $path, false, $context);
    if ($raw === false) {
        return null;
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : null;
}


// ---- Phone usage to Stripe's meters (v0.1.49; COO's setup of 19 Nov) -------------------------------
//
// ONLY SO CUSTOMERS SEE THEIR USAGE. Billing stays the prepaid EUR 23.40 blocks above; the per-minute
// prices on the phone add-on are not charged. Each part of a call booked by ark_phone_post is queued
// here with its whole minutes, then sent as one meter event, with an identifier made of the call id
// and the part so Stripe counts a retry once. Never fatal: without the key (`stripe_meter_key`, a
// restricted key with "Billing meter events: write" only), without the buyer's Stripe customer, or
// with Stripe down, the event waits and is tried again with the next call; the call and the balance
// are not affected. The board shows how many wait.

const ARK_METER_EVENTS = [
    'incoming' => 'arkagent_phone_minutes_incoming',
    'landline' => 'arkagent_phone_minutes_landline',
    'mobile' => 'arkagent_phone_minutes_mobile',
];

/** Queues one part of a call for its meter, once per call and part. */
function ark_meter_queue(PDO $db, string $customerId, string $callId, string $kind, int $minutes): void
{
    if ($minutes < 1 || !isset(ARK_METER_EVENTS[$kind])) {
        return;
    }
    $db->prepare('INSERT OR IGNORE INTO meter_events (identifier, customer_id, kind, minutes, at) VALUES (?, ?, ?, ?, ?)')
        ->execute(['call_' . $callId . '_' . $kind, $customerId, $kind, $minutes, time()]);
}

/** The buyer's Stripe customer (cus_…), from the paid checkout, or the automatic top-up's. */
function ark_meter_customer(PDO $db, string $customerId): ?string
{
    $find = $db->prepare("SELECT stripe_customer FROM licenses WHERE customer_id = ? AND stripe_customer IS NOT NULL ORDER BY updated_at DESC LIMIT 1");
    $find->execute([$customerId]);
    $found = (string) ($find->fetchColumn() ?: '');
    if ($found === '') {
        $find = $db->prepare('SELECT stripe_customer FROM phone_accounts WHERE customer_id = ? AND stripe_customer IS NOT NULL');
        $find->execute([$customerId]);
        $found = (string) ($find->fetchColumn() ?: '');
    }
    return preg_match('/^cus_[A-Za-z0-9]+$/', $found) === 1 ? $found : null;
}

/** Sends what waits, oldest first, at most `$limit`. Returns how many went. Never throws. */
function ark_meter_flush(PDO $db, int $limit = 20): int
{
    $key = (string) ark_config('stripe_meter_key', '');
    if ($key === '') {
        return 0;
    }
    $sent = 0;
    try {
        $waiting = $db->query('SELECT identifier, customer_id, kind, minutes, at FROM meter_events WHERE sent_at IS NULL ORDER BY at, identifier LIMIT ' . max(1, $limit))->fetchAll();
        $base = rtrim((string) ark_config('stripe_api_base', 'https://api.stripe.com'), '/');
        foreach ($waiting as $row) {
            $customer = ark_meter_customer($db, (string) $row['customer_id']);
            if ($customer === null) {
                $db->prepare("UPDATE meter_events SET last_error = 'no Stripe customer yet' WHERE identifier = ?")->execute([$row['identifier']]);
                continue;
            }
            $form = [
                'event_name' => ARK_METER_EVENTS[$row['kind']] ?? '',
                'payload' => ['stripe_customer_id' => $customer, 'value' => (string) $row['minutes']],
                'identifier' => (string) $row['identifier'],
                'timestamp' => (string) $row['at'],
            ];
            $context = stream_context_create(['http' => [
                'method' => 'POST',
                'header' => "Authorization: Bearer $key\r\nContent-Type: application/x-www-form-urlencoded\r\n",
                'content' => http_build_query($form, '', '&'),
                'timeout' => 5,
                'ignore_errors' => true,
            ]]);
            $raw = @file_get_contents($base . '/v1/billing/meter_events', false, $context);
            $status = 0;
            foreach ((array) ($http_response_header ?? []) as $line) {
                if (preg_match('#^HTTP/\S+\s+(\d{3})#', (string) $line, $match) === 1) {
                    $status = (int) $match[1];
                }
            }
            $answer = is_string($raw) ? json_decode($raw, true) : null;
            $duplicate = $status === 400 && stripos((string) ($answer['error']['message'] ?? ''), 'identifier') !== false;
            if (($status >= 200 && $status < 300) || $duplicate) {
                // A duplicate identifier means Stripe already counted it: done, not again.
                $db->prepare('UPDATE meter_events SET sent_at = ?, attempts = attempts + 1, last_error = NULL WHERE identifier = ?')
                    ->execute([ark_now(), $row['identifier']]);
                $sent += 1;
                continue;
            }
            $db->prepare('UPDATE meter_events SET attempts = attempts + 1, last_error = ? WHERE identifier = ?')
                ->execute([$status === 0 ? 'Stripe not reached' : "Stripe answered $status", $row['identifier']]);
            if ($status === 0 || $status >= 500) {
                break; // Stripe is down: the rest wait for the next call.
            }
        }
    } catch (Throwable $error) {
        error_log('ark-meter: ' . $error->getMessage());
    }
    return $sent;
}

/** A GET to Stripe's API with the restricted key; the answer, or null when it could not be asked. */
function ark_stripe_get(string $path, array $query): ?array
{
    $key = (string) ark_config('stripe_api_key', '');
    if ($key === '') {
        return null;
    }
    $context = stream_context_create(['http' => [
        'method' => 'GET',
        'header' => "Authorization: Bearer $key\r\n",
        'timeout' => 15,
        'ignore_errors' => true,
    ]]);
    $base = rtrim((string) ark_config('stripe_api_base', 'https://api.stripe.com'), '/');
    $raw = @file_get_contents($base . $path . '?' . http_build_query($query, '', '&'), false, $context);
    if ($raw === false) {
        return null;
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : null;
}

/** Ark Private Server's tiers (servers-catalogue.php), in the order the app shows them. */
function ark_server_catalogue(): array
{
    static $catalogue = null;
    if ($catalogue === null) {
        $catalogue = require __DIR__ . '/servers-catalogue.php';
    }
    return $catalogue;
}

/**
 * The Stripe price ids for one tier, found by their lookup keys (COO, 19 Nov: never hard-coded), as
 * ['monthly' => id, 'activation' => id|null]. Null when Stripe cannot be asked, a price is missing or
 * inactive, or its amount, currency or kind differs from the catalogue: a price the customer was not
 * shown is never charged.
 */
function ark_server_prices(string $tier): ?array
{
    $entry = ark_server_catalogue()[$tier] ?? null;
    if (!is_array($entry)) {
        return null;
    }
    $keys = array_values((array) $entry['lookupKeys']);
    $answer = ark_stripe_get('/v1/prices', ['lookup_keys' => $keys, 'active' => 'true', 'limit' => 10]);
    $found = [];
    foreach ((array) ($answer['data'] ?? []) as $price) {
        if (is_array($price) && is_string($price['lookup_key'] ?? null)) {
            $found[$price['lookup_key']] = $price;
        }
    }
    $want = ['monthly' => [(int) $entry['monthlyCents'], 'recurring']];
    if ((int) $entry['activationCents'] > 0) {
        $want['activation'] = [(int) $entry['activationCents'], 'one_time'];
    }
    $ids = ['monthly' => null, 'activation' => null];
    foreach ($want as $kind => [$cents, $type]) {
        $price = $found[$entry['lookupKeys'][$kind] ?? ''] ?? null;
        if (
            !is_array($price) || ($price['active'] ?? false) !== true || (int) ($price['unit_amount'] ?? -1) !== $cents
            || strtolower((string) ($price['currency'] ?? '')) !== 'eur' || ($price['type'] ?? '') !== $type
            || ($type === 'recurring' && ($price['recurring']['interval'] ?? '') !== 'month')
            || preg_match('/^price_[A-Za-z0-9]{1,80}$/', (string) ($price['id'] ?? '')) !== 1
        ) {
            error_log('ark-server: the Stripe price for ' . $tier . ' ' . $kind . ' is missing or differs from the catalogue.');
            return null;
        }
        $ids[$kind] = (string) $price['id'];
    }
    return $ids;
}

/**
 * Private server orders (#149): one row per Stripe subscription. `status` is setting_up (paid, BlackArk
 * is ordering and setting it up), ready (BlackArk attached its address, model and key), stopped
 * (BlackArk took it down) or cancelled (the subscription ended). The key is sent only to the paying
 * customer's own install (servers/, with its proof).
 */
function ark_private_servers_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS private_servers (
        subscription_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        status TEXT NOT NULL,
        session_id TEXT,
        ordered_at INTEGER NOT NULL,
        paid_until INTEGER,
        base_url TEXT,
        model TEXT,
        api_key TEXT,
        ready_at INTEGER,
        updated_at INTEGER NOT NULL
    )');
    $db->exec('CREATE INDEX IF NOT EXISTS private_servers_customer ON private_servers (customer_id, ordered_at)');
}

/**
 * One more phone number for a customer who has the phone add-on (Amgad, 4 Dec 2026, for Eurodiagnosi's
 * call centre). Each paid order is one number: setting_up (BlackArk is buying the number and adding
 * its line to the relay), ready (BlackArk attached the number and the line token the relay printed)
 * or cancelled (the subscription ended). The token is sent only to the paying customer's own installs
 * (phone/numbers/, with their proof), and never once the number is cancelled.
 */
function ark_phone_numbers_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS phone_numbers (
        subscription_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        status TEXT NOT NULL,
        session_id TEXT,
        ordered_at INTEGER NOT NULL,
        paid_until INTEGER,
        number TEXT,
        line_token TEXT,
        install_id TEXT,
        ready_at INTEGER,
        updated_at INTEGER NOT NULL
    )');
    $db->exec('CREATE INDEX IF NOT EXISTS phone_numbers_customer ON phone_numbers (customer_id, ordered_at)');
    // A table made before the install binding (Security Engineer, 4 Dec 2026) gets its column.
    if (!in_array('install_id', array_column($db->query('PRAGMA table_info(phone_numbers)')->fetchAll(), 'name'), true)) {
        $db->exec('ALTER TABLE phone_numbers ADD COLUMN install_id TEXT');
    }
}

/**
 * A line token sealed at rest (Security Engineer, 4 Dec 2026, N2): a copy of the database alone does
 * not answer anybody's calls. The key comes from `relay_secret`, which only config.php holds. Null
 * while there is no relay secret to seal with.
 */
function ark_seal_line_token(string $token): ?string
{
    $secret = (string) ark_config('relay_secret', '');
    if (strlen($secret) < 32) {
        return null;
    }
    $key = sodium_crypto_generichash('ark-phone-number-line-token', $secret, SODIUM_CRYPTO_SECRETBOX_KEYBYTES);
    $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    return 's1:' . base64_encode($nonce . sodium_crypto_secretbox($token, $nonce, $key));
}

/** The token sealed by ark_seal_line_token, or null when it cannot be opened. */
function ark_open_line_token(?string $sealed): ?string
{
    $secret = (string) ark_config('relay_secret', '');
    if ($sealed === null || strncmp($sealed, 's1:', 3) !== 0 || strlen($secret) < 32) {
        return null;
    }
    $raw = base64_decode(substr($sealed, 3), true);
    if ($raw === false || strlen($raw) <= SODIUM_CRYPTO_SECRETBOX_NONCEBYTES) {
        return null;
    }
    $key = sodium_crypto_generichash('ark-phone-number-line-token', $secret, SODIUM_CRYPTO_SECRETBOX_KEYBYTES);
    $open = sodium_crypto_secretbox_open(substr($raw, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), substr($raw, 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), $key);
    return $open === false ? null : $open;
}

/** The Stripe price of one more number, or null while it is not set up in config.php. */
function ark_phone_number_price(): ?string
{
    $price = (string) (((array) ark_config('stripe_buy', []))['number'] ?? '');
    return preg_match('/^price_[A-Za-z0-9_]+$/', $price) === 1 ? $price : null;
}

/** One more number's monthly price as the app shows it, in cents excl. VAT; null while not set. */
function ark_phone_number_cents(): ?int
{
    $cents = ark_config('phone_number_monthly_cents', null);
    return is_int($cents) && $cents > 0 ? $cents : null;
}

/** Whether this customer has the phone add-on: a balance, or an active licence that carries it. */
function ark_has_phone_addon(PDO $db, string $customerId): bool
{
    $known = $db->prepare("SELECT 1 FROM phone_accounts WHERE customer_id = ?
        UNION SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND (',' || addons || ',') LIKE '%,phone,%'");
    $known->execute([$customerId, $customerId]);
    return (bool) $known->fetchColumn() || ark_phone_addon_active($db, $customerId);
}

/**
 * The phone answering add-on bought from inside the app (Amgad's test, 15 Dec 2026: no copy-paste,
 * no step at BlackArk). One row per customer, written by the Stripe webhook once the first block is
 * paid. `mode` is "item" when the add-on is an item on the customer's licence subscription (the key
 * carries it), or "subscription" when it has a subscription of its own (bought on a trial; renew/
 * then signs the app BlackArk's word that it is on, and a licence bought later carries it). Status:
 * active, past_due, cancelled, or failed (paid for the block, but Stripe did not add the item).
 */
function ark_phone_addons_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS phone_addons (
        customer_id TEXT PRIMARY KEY,
        mode TEXT NOT NULL,
        subscription_id TEXT,
        item_id TEXT,
        session_id TEXT,
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )');
    $db->exec('CREATE INDEX IF NOT EXISTS phone_addons_subscription ON phone_addons (subscription_id)');
}

/** Whether this customer's phone add-on, bought in the app, is on (paid, or Stripe still retrying). */
/**
 * The licence keys and activation codes that proved a check-in (Control Board, 16 Dec 2026): what each
 * grants and until when, so a key BlackArk signed outside Stripe (a trial, one signed by hand) shows on
 * the board as well. Only the latest of each kind per customer. Never the key itself.
 */
function ark_licences_seen_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS licences_seen (
        customer_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        plan TEXT,
        seats INTEGER,
        max_agents INTEGER,
        addons TEXT,
        valid_until TEXT,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        PRIMARY KEY (customer_id, kind)
    )');
}

/** Records what a verified licence key or activation code grants. `$payload` is the signed text. */
function ark_licence_seen(PDO $db, string $customerId, string $payload): void
{
    $json = ark_base64url_decode($payload);
    $code = $json === false ? null : json_decode($json, true);
    $kind = is_array($code) ? ($code['action'] ?? '') : '';
    if (!in_array($kind, ['license', 'trial'], true) || ($code['customer'] ?? null) !== $customerId) {
        return;
    }
    $text = fn ($value, int $max) => is_string($value) && strlen($value) <= $max ? $value : null;
    $count = fn ($value) => is_int($value) && $value >= 0 && $value <= 100000 ? $value : null;
    $addons = array_values(array_filter((array) ($code['addons'] ?? []), fn ($a) => is_string($a) && preg_match('/^[a-z0-9_-]{1,32}$/', $a) === 1));
    $until = $text($code['validUntil'] ?? ($code['until'] ?? null), 40);
    $now = ark_now();
    ark_licences_seen_table($db);
    $db->prepare('INSERT INTO licences_seen (customer_id, kind, plan, seats, max_agents, addons, valid_until, first_seen, last_seen)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (customer_id, kind) DO UPDATE SET plan = excluded.plan, seats = excluded.seats,
            max_agents = excluded.max_agents, addons = excluded.addons, valid_until = excluded.valid_until,
            last_seen = excluded.last_seen')
        ->execute([$customerId, $kind, $text($code['plan'] ?? null, 32), $count($code['seats'] ?? null),
            $count($code['maxAgents'] ?? null), implode(',', array_slice($addons, 0, 20)), $until, $now, $now]);
}

/** How long a phone add-on whose payment failed stays on while Stripe retries. */
const ARK_ADDON_PAST_DUE_DAYS = 14;

function ark_phone_addon_active(PDO $db, string $customerId): bool
{
    ark_phone_addons_table($db);
    // A failed payment leaves it on while Stripe retries, for at most ARK_ADDON_PAST_DUE_DAYS.
    $find = $db->prepare("SELECT 1 FROM phone_addons WHERE customer_id = ?
        AND (status = 'active' OR (status = 'past_due' AND updated_at >= ?))");
    $find->execute([$customerId, time() - ARK_ADDON_PAST_DUE_DAYS * 86400]);
    return (bool) $find->fetchColumn();
}

/**
 * The phone add-on's Stripe price for a subscription billed by `interval` ('month', or 'year' on an
 * annual licence, #192: Stripe keeps one billing period per subscription); null while not set.
 */
function ark_phone_addon_price(string $interval): ?string
{
    $prices = (array) ark_config('stripe_buy', []);
    $price = (string) ($prices[$interval === 'year' ? 'phone_annual' : 'phone'] ?? '');
    return preg_match('/^price_[A-Za-z0-9_]{1,80}$/', $price) === 1 ? $price : null;
}

/** The add-on's monthly price in cents excl. VAT, as the checkout states it; null while not set. */
function ark_phone_addon_cents(): ?int
{
    $cents = ark_config('phone_addon_monthly_cents', null);
    return is_int($cents) && $cents > 0 ? $cents : null;
}

/**
 * BlackArk's signed word to one install that this customer's add-ons are on (15 Dec 2026), for an
 * add-on with a subscription of its own, which no licence key carries: payload base64url JSON
 * {v, action "addons", customer, installId, addons, at}, a dot, and the Ed25519 signature with the
 * licence key, like the confirmation. The app trusts it for that install only, and only for a few
 * days, so it lapses by itself once renew/ stops sending it. From the signer when `signer_url` is
 * set, which checks `$subscriptionId` with Stripe. Null when nothing could be signed.
 */
function ark_sign_addons(string $customerId, string $installId, array $addons, ?string $subscriptionId = null): ?string
{
    if (ark_signer_on()) {
        if ($subscriptionId === null || strpos($subscriptionId, 'sub_') !== 0) {
            return null;
        }
        return ark_signer_grant($installId, 'addons', $customerId, ARK_SIGNER_ADDONS_KEEP, [
            'customer' => $customerId,
            'installId' => $installId,
            'addons' => array_values($addons),
            'subscriptionId' => $subscriptionId,
        ]);
    }
    $secret = base64_decode((string) ark_config('license_secret_key', ''), true);
    if ($secret === false || strlen($secret) !== 64 || !function_exists('sodium_crypto_sign_detached')) {
        return null;
    }
    $payload = [
        'v' => 1,
        'action' => 'addons',
        'customer' => $customerId,
        'installId' => $installId,
        'addons' => array_values($addons),
        'at' => ark_now(),
    ];
    $encoded = ark_base64url(json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return $encoded . '.' . ark_base64url(sodium_crypto_sign_detached($encoded, $secret));
}

/**
 * Records which key signed the licence an install proved itself with (17 Dec 2026): 'old' or 'new',
 * on its row in `installs`, for the board's count of installs still on the old key. Nothing for a
 * proof that is not a licence key.
 */
function ark_note_licence_key(PDO $db, string $installId, $proof): void
{
    if (!is_array($proof) || ($proof['kind'] ?? '') !== 'code' || !is_string($proof['payload'] ?? null) || !is_string($proof['signature'] ?? null)) {
        return;
    }
    $json = ark_base64url_decode($proof['payload']);
    $code = $json === false ? null : json_decode($json, true);
    if (!is_array($code) || ($code['action'] ?? '') !== 'license') {
        return;
    }
    $kind = ark_licence_key_kind($proof['payload'], $proof['signature']);
    if ($kind !== null) {
        $db->prepare('UPDATE installs SET licence_key = ? WHERE install_id = ?')->execute([$kind, $installId]);
    }
}

/**
 * An approved plain-text email in BlackArk's look (Amgad, 23 Nov 2026: one BlackArk look everywhere a
 * customer looks, the low-balance email included). The words are exactly the text's: paragraphs stay
 * paragraphs, a line of "---" divides the English from the customer's own language below it, and a line
 * that is only a web address becomes that address as a link. Nothing is added but the company's tile
 * and name at the top.
 *
 * Mail apps take only inline styles, block web fonts and most images, and some drop SVG: so the
 * colours are blackark.uk's, the font is Geist where the reader has it and the system's otherwise, and
 * the tile is the PNG blackark.uk itself serves (checkin/brand/favicon-192.png).
 */
function ark_email_html(string $text, string $language, string $title): string
{
    $h = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $base = rtrim((string) ark_config('public_base_url', 'https://blackark.uk/checkin'), '/');
    $font = "Geist,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    $sections = preg_split("/\n-{3,}\n/", str_replace("\r\n", "\n", $text));
    $parts = [];
    foreach ($sections as $index => $section) {
        // Only a two-language email has a second section: English first, then the customer's own language.
        $lang = $index === count($sections) - 1 ? $language : 'en';
        $paragraphs = [];
        foreach (preg_split("/\n{2,}/", trim($section)) as $paragraph) {
            $lines = [];
            foreach (explode("\n", $paragraph) as $line) {
                $line = trim($line);
                if (preg_match('#^https://[^\s<>"]+$#', $line) === 1) {
                    $lines[] = '<a href="' . $h($line) . '" style="color:#ff9a3c;text-decoration:underline;word-break:break-all;">' . $h($line) . '</a>';
                } else {
                    $lines[] = $h($line);
                }
            }
            $paragraphs[] = '<p style="margin:0 0 16px;">' . implode('<br>', $lines) . '</p>';
        }
        $parts[] = '<div lang="' . $h($lang) . '">' . implode('', $paragraphs) . '</div>';
    }
    $rule = '<hr style="border:0;border-top:1px solid #2a211b;margin:24px 0;">';
    return '<!doctype html><html lang="' . $h(count($sections) > 1 ? 'en' : $language) . '"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark">'
        . '<title>' . $h($title) . '</title></head>'
        . '<body style="margin:0;padding:0;background:#070504;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#070504;"><tr><td align="center" style="padding:24px 12px;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">'
        . '<tr><td style="padding:0 4px 20px;font-family:' . $font . ';font-size:16px;font-weight:600;color:#f3f2ef;">'
        . '<img src="' . $h($base . '/brand/favicon-192.png') . '" width="28" height="28" alt="" style="vertical-align:middle;border:0;border-radius:6px;margin-right:10px;">BlackArk</td></tr>'
        . '<tr><td style="background:#110b07;border:1px solid #2a211b;border-radius:12px;padding:28px 24px;font-family:' . $font . ';font-size:15px;line-height:1.6;color:#f3f2ef;">'
        . '<div style="height:3px;width:56px;border-radius:2px;background:#ff7a1a;background-image:linear-gradient(105deg,#ffb067,#ff7a1a 38%,#f2551b 78%,#e5481a);margin:0 0 20px;"></div>'
        . implode($rule, $parts)
        . '</td></tr>'
        . '<tr><td style="padding:16px 4px 0;font-family:' . $font . ';font-size:12px;color:#9b9893;">BlackArk · <a href="https://blackark.uk/" style="color:#9b9893;">blackark.uk</a></td></tr>'
        . '</table></td></tr></table></body></html>';
}

/**
 * One email in two languages (Amgad, 28 Dec 2026): English first, then the customer's own language below a
 * line of "---", in the subject too. A customer whose language is English gets the English alone.
 *
 * @param array{0: string, 1: string} $english subject and text
 * @param array{0: string, 1: string} $own the same in the customer's language
 * @return array{0: string, 1: string}
 */
function ark_two_languages(array $english, array $own, string $language): array
{
    return $language === 'en'
        ? $english
        : ["$english[0] / $own[0]", "$english[1]\n\n---\n\n$own[1]"];
}

/** Which approved text a customer's country gets (phone-emails.php), and whether it has its own. */
function ark_phone_email_text(?string $country): array
{
    $emails = require __DIR__ . '/phone-emails.php';
    $country = strtoupper((string) $country);
    $language = $emails['countries'][$country] ?? null;
    if ($language === null) {
        error_log("ark-phone: no approved low-balance email for country '$country'; sent in English");
        $language = 'en';
    }
    return $emails['texts'][$language] + ['language' => $language];
}

/**
 * The one email when the last hour starts (v0.1.47), only while `phone_low_email` is on in
 * config.php (Amgad approved the text on 17 Nov; switching it on comes with his yes on the deploy).
 * From no-reply@, Reply-To General@; once per block, again only after a top-up, or after the next call
 * when it was not sent.
 */
function ark_phone_low_email(PDO $db, string $customerId, array $view): void
{
    if (!ark_config('phone_low_email', false)) {
        return;
    }
    $find = $db->prepare('SELECT email, country, low_notified_at FROM phone_accounts WHERE customer_id = ?');
    $find->execute([$customerId]);
    $row = $find->fetch();
    $find->closeCursor(); // a read left open keeps everybody else from writing until the email is out
    if (!$row || $row['low_notified_at'] || !filter_var((string) $row['email'], FILTER_VALIDATE_EMAIL)) {
        return;
    }
    $mark = $db->prepare('UPDATE phone_accounts SET low_notified_at = ? WHERE customer_id = ? AND low_notified_at IS NULL');
    $at = ark_now();
    $mark->execute([$at, $customerId]);
    if ($mark->rowCount() === 0) {
        return;
    }
    $text = ark_phone_email_text($row['country']);
    $body = strtr($text['body'], [
        '{minutes}' => (string) $view['minutesLeftAtLeast'],
        '{link}' => $view['topUpUrl'],
    ]);
    if (!ark_send_mail((string) $row['email'], $text['subject'], $body, $text['language'], $customerId)) {
        $db->prepare('UPDATE phone_accounts SET low_notified_at = NULL WHERE customer_id = ? AND low_notified_at = ?')->execute([$customerId, $at]);
    }
}

/**
 * One email from blackark.uk (v0.1.47; shared from v0.1.58): the text as written (text/plain), and the
 * same words in BlackArk's HTML for mail apps that show it (multipart/alternative; Amgad, 23 Nov).
 * `$code`: it carries a code for the person alone, and says so in a header of its own, by which ArkAgent
 * keeps it from digital employees (shared/code-mail.ts; the subject and first sentence are listed there).
 * Sent through Microsoft 365, or, without its settings, with the host's own mail() (both in send-mail.php);
 * in tests, written to `mail_outbox_dir` as <name>.eml.
 *
 * False when it was certainly not sent. True says only that it was taken, or that no clear answer came. It is not
 * tried again here. A failure is counted for the Control Board, except in mail/, where the Worker that
 * asked counts it.
 */
function ark_send_mail(string $to, string $subjectText, string $body, string $language, string $name, bool $code = false): bool
{
    $from = (string) ark_config('phone_low_email_from', 'no-reply@blackark.uk');
    $replyTo = (string) ark_config('phone_low_email_reply_to', '');
    $boundary = 'ark-' . bin2hex(random_bytes(12));
    $headers = "From: $from\r\n"
        . ($replyTo !== '' ? "Reply-To: $replyTo\r\n" : '')
        . ($code ? "X-Ark-Mail: code\r\n" : '')
        . "MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"$boundary\"\r\n";
    $subject = '=?UTF-8?B?' . base64_encode($subjectText) . '?=';
    $html = ark_email_html($body, $language, $subjectText);
    $encoded = "--$boundary\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
        . chunk_split(base64_encode($body), 76, "\r\n")
        . "--$boundary\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
        . chunk_split(base64_encode($html), 76, "\r\n")
        . "--$boundary--\r\n";
    $outbox = (string) ark_config('mail_outbox_dir', '');
    if ($outbox !== '') {
        // Tests only: the message is written to a folder instead of being sent.
        $sent = @file_put_contents($outbox . '/' . $name . '.eml', "To: $to\r\nSubject: $subject\r\n$headers\r\n$encoded") !== false;
    } else {
        require_once __DIR__ . '/send-mail.php';
        $sent = ark_graph_ready()
            ? ark_graph_mail($to, $subjectText, $html, $from, $replyTo, $code, str_starts_with($name, 'trial-'))
            : ark_hand_to_host($to, $subject, $encoded, $headers);
    }
    if (!$sent && !defined('ARK_STAYS_HERE')) {
        error_log('ark-mail: not sent.');
        try {
            $db = ark_db();
            ark_mail_failures_table($db);
            $db->prepare("INSERT INTO mail_failures (kind, at) VALUES ('not_sent', ?)")->execute([time()]);
        } catch (Throwable $error) {
            error_log('ark-mail: the count for the Control Board was not kept.');
        }
    }
    return $sent;
}

/**
 * 24/7 Priority Support (Amgad, 24 Nov 2026, #149): one monthly price, found by its lookup key, never
 * hard-coded. The offer as the app shows it, word for word from the Eurodiagnosi offer v6.
 */
const ARK_SUPPORT_247_LOOKUP = 'arkagent_support_247_monthly_eur';
const ARK_SUPPORT_247_CENTS = 10000;

function ark_support_247_offer(): array
{
    return [
        'monthlyCents' => ARK_SUPPORT_247_CENTS,
        'currency' => 'eur',
        'vat' => 'excluded',
        'scope' => [
            'el' => 'Υποστήριξη 24/7: απάντηση μέσα σε 1 ώρα, όλο το 24ωρο, 7 ημέρες την εβδομάδα, και επίλυση μέσα σε 1 εργάσιμη ημέρα, για το Ark Team, τους ψηφιακούς υπαλλήλους και το γλωσσικό μοντέλο. €100,00 / μήνα, σταθερή τιμή, χωρίς έκπτωση. Πληρωμή μηνιαία, προκαταβολικά. Προστίθεται ΦΠΑ 24%.',
            'en' => '24/7 support: response within 1 hour, around the clock, 7 days a week, and resolution within 1 business day, for Ark Team, the digital employees and the language model. €100.00 / month, flat price, no discount. Payment monthly, in advance. VAT at 24% is added.',
        ],
    ];
}

/**
 * The live Stripe price for 24/7 support, or null when Stripe cannot be asked, or the price found by the
 * lookup key is inactive or differs from what the app shows (EUR 100.00 a month, VAT on top): a price
 * the customer was not shown is never charged.
 */
function ark_support_247_price(): ?string
{
    $answer = ark_stripe_get('/v1/prices', ['lookup_keys' => [ARK_SUPPORT_247_LOOKUP], 'active' => 'true', 'limit' => 1]);
    $price = $answer['data'][0] ?? null;
    if (
        !is_array($price) || ($price['lookup_key'] ?? '') !== ARK_SUPPORT_247_LOOKUP || ($price['active'] ?? false) !== true
        || (int) ($price['unit_amount'] ?? -1) !== ARK_SUPPORT_247_CENTS || strtolower((string) ($price['currency'] ?? '')) !== 'eur'
        || ($price['type'] ?? '') !== 'recurring' || ($price['recurring']['interval'] ?? '') !== 'month'
        || ($price['tax_behavior'] ?? '') !== 'exclusive'
        || preg_match('/^price_[A-Za-z0-9]{1,80}$/', (string) ($price['id'] ?? '')) !== 1
    ) {
        error_log('ark-support-247: the Stripe price is missing or differs from the offer.');
        return null;
    }
    return (string) $price['id'];
}

/**
 * 24/7 support subscriptions: one row per Stripe subscription, `status` active, past_due (a renewal
 * failed) or cancelled. No name, email or company here: those go to the Control Board only.
 */
function ark_support_plans_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS support_plans (
        subscription_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        status TEXT NOT NULL,
        session_id TEXT,
        started_at INTEGER NOT NULL,
        paid_until INTEGER,
        updated_at INTEGER NOT NULL
    )');
    $db->exec('CREATE INDEX IF NOT EXISTS support_plans_customer ON support_plans (customer_id, started_at)');
}

/** This customer's latest 24/7 support plan, as the app may show it, or null. */
function ark_support_plan_view(PDO $db, string $customerId): ?array
{
    ark_support_plans_table($db);
    $read = $db->prepare('SELECT * FROM support_plans WHERE customer_id = ? ORDER BY started_at DESC LIMIT 1');
    $read->execute([$customerId]);
    $row = $read->fetch();
    if (!$row) {
        return null;
    }
    return [
        'status' => (string) $row['status'],
        'startedAt' => gmdate('Y-m-d\TH:i:s\Z', (int) $row['started_at']),
        'paidUntil' => $row['paid_until'] ? gmdate('Y-m-d\TH:i:s\Z', (int) $row['paid_until']) : null,
    ];
}

/**
 * Sends one signed message to the Control Board (`intake_url` with /intake/app replaced by `$path`),
 * as the support forward is signed. When the board cannot take it now, it waits in `board_outbox` and
 * goes on the next call (the webhook, Help & support, the support plan): nothing is lost, and nothing
 * is kept once the board has it.
 */
function ark_board_send(PDO $db, string $path, array $payload): bool
{
    $db->exec('CREATE TABLE IF NOT EXISTS board_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, body TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)');
    $db->prepare('INSERT INTO board_outbox (path, body, at) VALUES (?, ?, ?)')
        ->execute([$path, json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), time()]);
    return ark_board_flush($db) === 0;
}

/** Delivers what waits for the board, oldest first. Returns how many still wait. */
function ark_board_flush(PDO $db, int $limit = 10): int
{
    $db->exec('CREATE TABLE IF NOT EXISTS board_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, body TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)');
    $intake = (string) ark_config('intake_url', '');
    $secret = (string) ark_config('intake_secret', '');
    if ($intake === '' || strlen($secret) < 32) {
        return (int) $db->query('SELECT COUNT(*) FROM board_outbox')->fetchColumn();
    }
    $rows = $db->query('SELECT id, path, body FROM board_outbox ORDER BY id LIMIT ' . $limit)->fetchAll();
    foreach ($rows as $row) {
        $url = preg_replace('#/intake/app$#', (string) $row['path'], $intake);
        $time = (string) time();
        $nonce = ark_base64url(random_bytes(18));
        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/json\r\nX-Ark-Time: $time\r\nX-Ark-Nonce: $nonce\r\nX-Ark-Signature: "
                . hash_hmac('sha256', $time . '.' . $nonce . '.' . $row['body'], $secret) . "\r\n",
            'content' => $row['body'],
            'timeout' => 10,
            'ignore_errors' => true,
        ]]);
        @file_get_contents($url, false, $context);
        $headers = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
        $status = 0;
        foreach ($headers as $line) {
            if (preg_match('#^HTTP/\S+ (\d{3})#', $line, $match) === 1) {
                $status = (int) $match[1];
            }
        }
        if ($status >= 200 && $status < 300 || $status === 400) {
            // Taken, or refused as malformed (sending it again would not help): either way, gone.
            $db->prepare('DELETE FROM board_outbox WHERE id = ?')->execute([(int) $row['id']]);
            if ($status === 400) {
                error_log('ark-board: the board refused a ' . $row['path'] . ' message as malformed.');
            }
        } else {
            $db->prepare('UPDATE board_outbox SET attempts = attempts + 1 WHERE id = ?')->execute([(int) $row['id']]);
            error_log('ark-board: the board did not take a ' . $row['path'] . ' message (HTTP ' . $status . '); it will be sent again.');
            break;
        }
    }
    return (int) $db->query('SELECT COUNT(*) FROM board_outbox')->fetchColumn();
}

/**
 * Staff sub-profiles (Amgad, 24 Nov 2026): EUR 15 a month each, an add-on on top of the Ark Team seat
 * price, off until the customer's administrator makes the first one. The price is found by its lookup
 * key and must match exactly, or nothing is sold.
 */
const ARK_SUBPROFILE_LOOKUP = 'arkagent_subprofile_monthly_eur';
const ARK_SUBPROFILE_CENTS = 1500;
/**
 * The annual twin (Amgad, 1 Dec 2026, #192): EUR 144 a year, 12 months less 20%, for a sub-profile on
 * an annual subscription, because Stripe keeps one billing period per subscription.
 */
const ARK_SUBPROFILE_ANNUAL_LOOKUP = 'arkagent_subprofile_annual_eur';
const ARK_SUBPROFILE_ANNUAL_CENTS = 14400;
const ARK_SUBPROFILE_MAX = 50;
/** At most this many more sub-profiles in one change (security review of v0.1.54, F7). */
const ARK_SUBPROFILE_STEP = 5;

/**
 * The live sub-profile prices, by billing period: ['month' => id|null, 'year' => id|null]. A price is
 * left out (null) when it is missing, inactive, or differs from what the customer is shown.
 */
function ark_subprofile_prices(): array
{
    $want = [
        'month' => [ARK_SUBPROFILE_LOOKUP, ARK_SUBPROFILE_CENTS],
        'year' => [ARK_SUBPROFILE_ANNUAL_LOOKUP, ARK_SUBPROFILE_ANNUAL_CENTS],
    ];
    $answer = ark_stripe_get('/v1/prices', ['lookup_keys' => [ARK_SUBPROFILE_LOOKUP, ARK_SUBPROFILE_ANNUAL_LOOKUP], 'active' => 'true', 'limit' => 2]);
    $found = ['month' => null, 'year' => null];
    foreach ((array) ($answer['data'] ?? []) as $price) {
        foreach ($want as $interval => [$lookup, $cents]) {
            if (
                is_array($price) && ($price['lookup_key'] ?? '') === $lookup && ($price['active'] ?? false) === true
                && (int) ($price['unit_amount'] ?? -1) === $cents && strtolower((string) ($price['currency'] ?? '')) === 'eur'
                && ($price['type'] ?? '') === 'recurring' && ($price['recurring']['interval'] ?? '') === $interval
                && ($price['tax_behavior'] ?? '') === 'exclusive'
                && preg_match('/^price_[A-Za-z0-9]{1,80}$/', (string) ($price['id'] ?? '')) === 1
            ) {
                $found[$interval] = (string) $price['id'];
            }
        }
    }
    return $found;
}

/** The sub-profile price for a billing period ('month', or 'year' on an annual subscription), or null. */
function ark_subprofile_price(string $interval = 'month'): ?string
{
    $price = ark_subprofile_prices()[$interval] ?? null;
    if ($price === null) {
        error_log('ark-subprofile: the Stripe price is missing or differs from ' . ($interval === 'year' ? 'EUR 144 a year.' : 'EUR 15 a month.'));
    }
    return $price;
}

/** How a Stripe subscription is billed: 'month' or 'year', from its plan item; null when unknown. */
function ark_subscription_interval(string $subscription): ?string
{
    $sub = ark_stripe_get('/v1/subscriptions/' . rawurlencode($subscription), []);
    foreach ((array) ($sub['items']['data'] ?? []) as $one) {
        $interval = (string) ($one['price']['recurring']['interval'] ?? '');
        if (in_array($interval, ['month', 'year'], true)) {
            return $interval;
        }
    }
    return null;
}

/**
 * One row per customer: where their sub-profiles are billed (an item on their Ark Team subscription, or
 * a subscription of its own for a customer without one), and the last paid number and status seen, so
 * a change reaches the Control Board once.
 */
function ark_subprofile_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS subprofile_plans (
        customer_id TEXT PRIMARY KEY,
        subscription_id TEXT,
        item_id TEXT,
        session_id TEXT,
        paid INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT \'none\',
        updated_at INTEGER NOT NULL
    )');
}

/**
 * How many sub-profiles this customer has paid for, asked of Stripe (never a copy kept here): the
 * item's quantity while its subscription is active, otherwise 0. A checkout left open finishes here.
 */
/**
 * Sub-profiles BlackArk gives one customer free of charge while its trial lasts (Amgad, 2 Dec 2026,
 * for Eurodiagnosi's 30-day trial): `'subprofiles_free' => ['<customer id>' => ['count' => 2,
 * 'until' => '<ISO date with offset>']]` in config.php. They count as paid until `until`, and are not
 * bought, charged or sent to Stripe. After it, the count is 0 again, so the app suspends any of them
 * the customer has not paid for since. 0 to ARK_SUBPROFILE_STEP; anything malformed counts as 0.
 */
/**
 * Free sub-profiles set by the Control Board (Amgad, 4 Dec 2026), one row per customer; a row here
 * wins over config.php's `subprofiles_free`.
 */
function ark_subprofile_free_table(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS subprofile_free (
        customer_id TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        until INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )');
}

function ark_subprofile_free(string $customer, ?int $now = null): int
{
    try {
        $db = ark_db();
        ark_subprofile_free_table($db);
        $read = $db->prepare('SELECT count, until FROM subprofile_free WHERE customer_id = ?');
        $read->execute([$customer]);
        $row = $read->fetch();
        if ($row) {
            return ($now ?? time()) >= (int) $row['until'] ? 0 : max(0, min(ARK_SUBPROFILE_STEP, (int) $row['count']));
        }
    } catch (Throwable $error) {
        // No database to read: config.php's allowance, as before.
    }
    $all = ark_config('subprofiles_free', []);
    $one = is_array($all) ? ($all[$customer] ?? null) : null;
    if (!is_array($one) || !is_int($one['count'] ?? null) || !is_string($one['until'] ?? null)) {
        return 0;
    }
    $until = strtotime($one['until']);
    if ($until === false || ($now ?? time()) >= $until) {
        return 0;
    }
    return max(0, min(ARK_SUBPROFILE_STEP, $one['count']));
}

function ark_subprofile_paid(PDO $db, string $customer): array
{
    ark_subprofile_table($db);
    $read = $db->prepare('SELECT * FROM subprofile_plans WHERE customer_id = ?');
    $read->execute([$customer]);
    $row = $read->fetch() ?: null;
    if (!$row) {
        return ['paid' => 0, 'status' => 'none', 'subscription' => null];
    }
    $subscription = (string) ($row['subscription_id'] ?? '');
    $item = (string) ($row['item_id'] ?? '');
    if ($subscription === '' && (string) ($row['session_id'] ?? '') !== '') {
        // A customer without Ark Team paid on a checkout: find what it made.
        $session = ark_stripe_get('/v1/checkout/sessions/' . rawurlencode((string) $row['session_id']), ['expand' => ['line_items']]);
        if (($session['status'] ?? '') === 'complete' && preg_match('/^sub_[A-Za-z0-9_]+$/', (string) ($session['subscription'] ?? '')) === 1) {
            $subscription = (string) $session['subscription'];
            $db->prepare('UPDATE subprofile_plans SET subscription_id = ?, updated_at = ? WHERE customer_id = ?')
                ->execute([$subscription, time(), $customer]);
        }
    }
    if ($subscription === '') {
        return ['paid' => 0, 'status' => 'checkout', 'subscription' => null];
    }
    $sub = ark_stripe_get('/v1/subscriptions/' . rawurlencode($subscription), []);
    $status = (string) ($sub['status'] ?? '');
    $quantity = 0;
    // Monthly, or the annual twin on an annual subscription (#192).
    $ours = array_values(array_filter(ark_subprofile_prices()));
    foreach ((array) ($sub['items']['data'] ?? []) as $one) {
        if (in_array((string) ($one['price']['id'] ?? ''), $ours, true)) {
            $quantity = (int) ($one['quantity'] ?? 0);
            if ($item === '') {
                $item = (string) ($one['id'] ?? '');
                $db->prepare('UPDATE subprofile_plans SET item_id = ?, updated_at = ? WHERE customer_id = ?')
                    ->execute([$item, time(), $customer]);
            }
        }
    }
    $active = in_array($status, ['active', 'trialing'], true);
    return ['paid' => $active ? $quantity : 0, 'status' => $active ? 'active' : ($status ?: 'unknown'), 'subscription' => $subscription];
}

/**
 * blackark.uk's own log of every change made to a customer's record from outside the webhook: by
 * the Control Board (board/) and by staff on the admin page (CLAUDE.md, 4 Dec 2026; Security
 * Engineer, 5 Dec 2026, M4). Who, what, which, and the details without any secret.
 */
function ark_action_log(PDO $db, string $actor, string $action, string $target, array $detail): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS board_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        detail TEXT NOT NULL
    )');
    $db->prepare('INSERT INTO board_actions (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)')
        ->execute([time(), $actor, $action, $target, json_encode($detail, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]);
}

/**
 * Deleting what blackark.uk no longer needs (task #24; Security Engineer P-b): records are kept for 1
 * week after a customer's service ends, phone records included, then deleted, as the privacy notice
 * says (docs/legal/privacy-notice.md). The Cloudflare Worker does the same (infra/checkin-worker,
 * retention.ts); test.sh checks both. Run at most once an hour, after a stored check-in.
 *
 * 1. Limits and nonces after their hour, day or 15 minutes; pending trial codes after a day; self-serve
 *    trials 2 years after they end (the one-trial rule).
 * 2. A cancelled 24/7 support plan or private server order 1 week after it was cancelled.
 * 3. A customer's phone records (balance, calls, meter events, numbers, the in-app add-on) 1 week
 *    after the phone line ends: the latest of the add-on's end, the end of every licence carrying
 *    phone, each number's cancellation, the last check-in of an install with a phone line and the
 *    last movement on the balance. Never while prepaid money is left on the balance.
 * 4. A customer's check-ins, the licences seen at them, and the team and sub-profile records 1 week
 *    after the customer's service ends (every trial and licence end, every check-in, anything that
 *    still runs). Licence rows and the phone ledger's credits stay: they are the payment record.
 */
const ARK_KEEP_AFTER_END = 7 * 86400;

function ark_retention_sweep(PDO $db, bool $onlyIfDue = true): void
{
    $now = time();
    $db->exec('CREATE TABLE IF NOT EXISTS maintenance (name TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    if ($onlyIfDue) {
        $last = $db->query("SELECT at FROM maintenance WHERE name = 'retention'")->fetchColumn();
        if ($last !== false && $now - (int) $last < 3600) {
            return;
        }
    }
    $db->prepare("INSERT INTO maintenance (name, at) VALUES ('retention', ?) ON CONFLICT(name) DO UPDATE SET at = excluded.at")
        ->execute([$now]);
    $tables = array_flip($db->query("SELECT name FROM sqlite_master WHERE type = 'table'")->fetchAll(PDO::FETCH_COLUMN));
    $cutoff = $now - ARK_KEEP_AFTER_END;
    $sweeps = [
        ['request_log', 'at < ?', $now - 3600], ['renew_requests', 'at < ?', $now - 3600],
        ['servers_requests', 'at < ?', $now - 3600], ['priority_requests', 'at < ?', $now - 3600],
        ['team_requests', 'at < ?', $now - 3600], ['support_reply_reads', 'at < ?', $now - 3600],
        ['support_requests', 'at < ?', $now - 86400], ['support_unverified', 'at < ?', $now - 86400],
        ['team_changes', 'at < ?', $now - 86400], ['login_failures', 'at < ?', $now - 900],
        ['export_nonces', 'at < ?', $now - 900], ['board_nonces', 'at < ?', $now - 900],
        ['audit_copy_nonces', 'at < ?', $now - 900], ['password_mails', 'at < ?', $now - 86400], ['mail_failures', 'at < ?', $now - 86400],
        ['selfserve_pending', 'day_from < ?', $now - 86400],
        ['selfserve_trials', 'until < ?', $now - 730 * 86400],
        ['support_plans', "status = 'cancelled' AND updated_at < ?", $cutoff],
        ['private_servers', "status = 'cancelled' AND updated_at < ?", $cutoff],
    ];
    foreach ($sweeps as [$table, $where, $value]) {
        if (isset($tables[$table])) {
            $db->prepare("DELETE FROM $table WHERE $where")->execute([$value]);
        }
    }
    // An ISO date or Unix time as Unix seconds; $fallback when it is neither.
    $when = static function ($value, ?int $fallback = null): ?int {
        if ($value === null || $value === '') {
            return $fallback;
        }
        if (is_int($value) || ctype_digit((string) $value)) {
            return (int) $value;
        }
        $at = strtotime((string) $value);
        return $at === false ? $fallback : $at;
    };
    $owners = array_values(array_filter(['installs', 'licences_seen', 'phone_accounts', 'phone_ledger', 'meter_events',
        'phone_numbers', 'phone_addons', 'subprofile_plans', 'subprofile_free', 'team_asked', 'team_bindings', 'team_digests'],
        fn ($t) => isset($tables[$t])));
    $customers = $owners ? $db->query(implode(' UNION ', array_map(fn ($t) => "SELECT customer_id FROM $t", $owners)))->fetchAll(PDO::FETCH_COLUMN) : [];
    foreach ($customers as $customer) {
        $read = function (string $table, string $columns, string $where = '') use ($db, $tables, $customer): array {
            if (!isset($tables[$table])) {
                return [];
            }
            $query = $db->prepare("SELECT $columns FROM $table WHERE customer_id = ?$where");
            $query->execute([$customer]);
            return $query->fetchAll();
        };
        $running = fn ($status, array $on) => in_array((string) $status, $on, true);
        $phone = [];
        foreach ($read('phone_addons', 'status, updated_at') as $r) {
            $phone[] = $running($r['status'], ['active', 'past_due']) ? $now : $when($r['updated_at'], $now);
        }
        foreach ($read('licenses', 'status, valid_until, updated_at', " AND (',' || addons || ',') LIKE '%,phone,%'") as $r) {
            $phone[] = $running($r['status'], ['active', 'past_due']) ? $now : $when($r['valid_until'], $when($r['updated_at'], $now));
        }
        foreach ($read('phone_numbers', 'status, updated_at') as $r) {
            $phone[] = $r['status'] !== 'cancelled' ? $now : $when($r['updated_at'], $now);
        }
        foreach ($read('installs', 'last_seen', ' AND phone_line = 1') as $r) {
            $phone[] = $when($r['last_seen'], $now);
        }
        $balance = 0;
        foreach ($read('phone_accounts', 'balance_mils, updated_at') as $r) {
            $balance = (int) $r['balance_mils'];
            $phone[] = $when($r['updated_at'], $now);
        }
        foreach ($read('phone_ledger', 'MAX(at) AS at', ' AND mils <= 0') as $r) {
            $phone[] = $when($r['at']);
        }
        foreach ($read('meter_events', 'MAX(at) AS at') as $r) {
            $phone[] = $when($r['at']);
        }
        $phone = array_filter($phone, fn ($v) => $v !== null);
        $phoneEnd = $phone ? max($phone) : null;
        if ($phoneEnd !== null && $phoneEnd < $cutoff && $balance <= 0) {
            // The ledger's credits stay: they are the payment record. The balance is looked at again
            // inside each delete, and goes last.
            $still = isset($tables['phone_accounts']) ? 'SELECT 1 FROM phone_accounts WHERE customer_id = ? AND (balance_mils > 0 OR updated_at >= ?)' : null;
            foreach (['phone_ledger' => ' AND mils <= 0', 'meter_events' => '', 'phone_numbers' => '', 'phone_addons' => '', 'phone_accounts' => ''] as $table => $only) {
                if (isset($tables[$table])) {
                    $db->prepare("DELETE FROM $table WHERE customer_id = ?$only" . ($still === null ? '' : " AND NOT EXISTS ($still)"))
                        ->execute($still === null ? [$customer] : [$customer, $customer, gmdate('Y-m-d\TH:i:s\Z', $cutoff)]);
                }
            }
        }
        $ends = [$phoneEnd !== null && $balance > 0 ? $now : $phoneEnd];
        foreach ($read('installs', 'ends_at, last_seen') as $r) {
            $ends[] = $when($r['ends_at']);
            $ends[] = $when($r['last_seen'], $now);
        }
        foreach ($read('licenses', 'status, valid_until, period_end, updated_at') as $r) {
            $ends[] = $running($r['status'], ['active', 'past_due']) ? $now : $when($r['valid_until'], $when($r['period_end'], $when($r['updated_at'], $now)));
        }
        foreach ($read('licences_seen', 'valid_until, last_seen') as $r) {
            $ends[] = $when($r['valid_until']);
            $ends[] = $when($r['last_seen'], $now);
        }
        foreach ($read('selfserve_trials', 'until') as $r) {
            $ends[] = $when($r['until']);
        }
        foreach ($read('subprofile_plans', 'status, paid, subscription_id, updated_at') as $r) {
            // Ended only once Stripe says so, or when nothing was ever bought.
            $over = $running($r['status'], ['canceled', 'cancelled', 'incomplete_expired']) || ($r['subscription_id'] === null && (int) $r['paid'] === 0);
            $ends[] = $over ? $when($r['updated_at'], $now) : $now;
        }
        foreach ($read('subprofile_free', 'until') as $r) {
            $ends[] = $when($r['until']);
        }
        foreach (['support_plans', 'private_servers'] as $table) {
            foreach ($read($table, 'status, updated_at') as $r) {
                $ends[] = $r['status'] !== 'cancelled' ? $now : $when($r['updated_at'], $now);
            }
        }
        foreach (['team_asked', 'team_bindings', 'team_digests'] as $table) {
            foreach ($read($table, 'at') as $r) {
                $ends[] = $when($r['at'], $now);
            }
        }
        $ends = array_filter($ends, fn ($v) => $v !== null);
        if ($ends && max($ends) < $cutoff) {
            foreach (['licences_seen', 'subprofile_plans', 'subprofile_free', 'team_asked', 'team_bindings', 'team_digests', 'team_changes', 'installs'] as $table) {
                if (isset($tables[$table])) {
                    $db->prepare("DELETE FROM $table WHERE customer_id = ? AND NOT EXISTS (SELECT 1 FROM installs WHERE customer_id = ? AND last_seen >= ?
                        UNION ALL SELECT 1 FROM licenses WHERE customer_id = ? AND status IN ('active', 'past_due'))")
                        ->execute([$customer, $customer, gmdate('Y-m-d\TH:i:s\Z', $cutoff), $customer]);
                }
            }
        }
    }
}
