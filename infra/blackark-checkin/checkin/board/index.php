<?php
/**
 * https://blackark.uk/checkin/board/ — the BlackArk Control Board's management of blackark.uk
 * (Amgad, 4 Dec 2026: "see and manage each and every function and customer").
 *
 * Only the board calls this, for an owner or admin who chose an action there; the board checks the
 * role, asks for the CSRF token and writes its own audit entry before it calls.
 *
 * THE REQUEST. POST, a JSON body of at most 8 KB, and three headers, as export/:
 *   X-Ark-Time       the Unix time, within 5 minutes of this server's clock;
 *   X-Ark-Nonce      16 to 64 characters of [A-Za-z0-9_-], new for every request (taken once: 409);
 *   X-Ark-Signature  the hex HMAC-SHA256 of "<time>.<nonce>.<body>" with `board_secret`, a secret of
 *                    its own (not export_secret: the export only reads).
 * The body is {"action": "…", "actor": "<board user name>", …}. The answer is signed back the same
 * way (X-Ark-Time, and X-Ark-Signature over "<time>.<the request's nonce>.<answer>").
 *
 * READING. "customer" answers one customer's whole record here: licences, phone balance and its last
 * 50 entries, phone numbers, private servers, 24/7 support, sub-profiles and their free allowance,
 * the bound install and self-serve trials. Never a licence key, a line token, a server key, a
 * caller's number, or an email.
 *
 * CHANGING. Every other action changes one thing and is written to `board_actions` (when, who,
 * what, which, the details without any secret), so blackark.uk keeps its own record of what the
 * board did, whatever happens to the board.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

function board_answer(int $status, array $body, string $nonce = '', string $secret = ''): void
{
    $text = json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($nonce !== '' && $secret !== '') {
        $time = (string) time();
        header('X-Ark-Time: ' . $time);
        header('X-Ark-Signature: ' . hash_hmac('sha256', $time . '.' . $nonce . '.' . $text, $secret));
    }
    http_response_code($status);
    echo $text;
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    board_answer(405, ['error' => 'POST only.']);
}
$secret = (string) ark_config('board_secret', '');
if (strlen($secret) < 32) {
    board_answer(503, ['error' => 'Not configured.']);
}
$raw = (string) file_get_contents('php://input', false, null, 0, 8193);
if (strlen($raw) > 8192) {
    board_answer(413, ['error' => 'Too large.']);
}
$time = (string) ($_SERVER['HTTP_X_ARK_TIME'] ?? '');
$nonce = (string) ($_SERVER['HTTP_X_ARK_NONCE'] ?? '');
$signature = (string) ($_SERVER['HTTP_X_ARK_SIGNATURE'] ?? '');
if (
    preg_match('/^\d{1,12}$/', $time) !== 1 ||
    preg_match('/^[A-Za-z0-9_-]{16,64}$/', $nonce) !== 1 ||
    !hash_equals(hash_hmac('sha256', $time . '.' . $nonce . '.' . $raw, $secret), $signature)
) {
    board_answer(403, ['error' => 'Bad signature.']);
}
if (abs(time() - (int) $time) > 300) {
    board_answer(403, ['error' => 'Stale request.']);
}
$db = ark_db();
$db->exec('CREATE TABLE IF NOT EXISTS board_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL)');
$db->prepare('DELETE FROM board_nonces WHERE at < ?')->execute([time() - 900]);
$take = $db->prepare('INSERT OR IGNORE INTO board_nonces (nonce, at) VALUES (?, ?)');
$take->execute([$nonce, time()]);
if ($take->rowCount() === 0) {
    board_answer(409, ['error' => 'Already used.']);
}
$request = json_decode($raw, true);
if (!is_array($request)) {
    board_answer(400, ['error' => 'Not JSON.'], $nonce, $secret);
}
$action = (string) ($request['action'] ?? '');
$actor = (string) ($request['actor'] ?? '');
if (preg_match('/^[A-Za-z0-9._@-]{1,80}$/', $actor) !== 1) {
    board_answer(400, ['error' => 'Say who acts.'], $nonce, $secret);
}

ark_private_servers_table($db);
ark_phone_numbers_table($db);
ark_support_plans_table($db);
ark_subprofile_table($db);
ark_subprofile_free_table($db);
ark_selfserve_tables($db);

/** Refuses with a sentence for the board's page. */
function board_refuse(string $message, string $nonce, string $secret): void
{
    board_answer(400, ['error' => $message], $nonce, $secret);
}

/** Logs a change made here, then answers it. Details never carry a secret. */
function board_done(PDO $db, string $actor, string $action, string $target, array $detail, string $nonce, string $secret): void
{
    ark_action_log($db, $actor, $action, $target, $detail);
    board_answer(200, ['ok' => true, 'action' => $action, 'target' => $target], $nonce, $secret);
}

$customer = (string) ($request['customerId'] ?? '');
$subscription = (string) ($request['subscriptionId'] ?? '');
$customerOk = preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) === 1;
$subscriptionOk = preg_match('/^(sub_[A-Za-z0-9_]+|board_[a-f0-9]{16})$/', $subscription) === 1;
$at = fn ($value) => $value ? gmdate('c', (int) $value) : null;

/** A date the board sent, as a Unix time in the future; null when it is not one. */
function board_until($value): ?int
{
    if (!is_string($value) || strlen($value) > 40) {
        return null;
    }
    $time = strtotime($value);
    return $time === false || $time <= time() ? null : $time;
}

const BOARD_DAILY_LIMIT = 'The licence signer signs a few licences by hand a day, and that limit is reached. Try again tomorrow, or raise LIMIT_ADMIN_PER_DAY on the signer.';

/**
 * Signs a key again for a licence row, from what the row says; the app fetches it on renewal. With
 * the licence signer (17 Dec 2026), a grant or an extension by the board is asked by the admin path
 * with the board's actor (`$actor`), and a released purchase is checked with Stripe (null). `$refusal`
 * is the signer's own code when it refused with one.
 */
function board_resign(PDO $db, string $subscription, ?string $actor = null, string $reason = '', ?string &$refusal = null): bool
{
    $refusal = null;
    $read = $db->prepare('SELECT * FROM licenses WHERE subscription_id = ?');
    $read->execute([$subscription]);
    $row = $read->fetch();
    if (!$row || $row['status'] !== 'active' || !$row['plan'] || !$row['period_end']) {
        return false;
    }
    $addons = $row['addons'] ? explode(',', (string) $row['addons']) : [];
    $signed = ark_sign_license((string) $row['customer_id'], (string) $row['plan'], (int) $row['seats'], $addons, (int) $row['period_end'], $row['max_agents'] === null ? null : (int) $row['max_agents'],
        ark_licence_evidence($db, $row, $actor === null ? null : "board:$actor", $reason), $refusal);
    if (!$signed) {
        return false;
    }
    $db->prepare('UPDATE licenses SET license_key = ?, valid_until = ?, signer = ?, signer_retry_at = NULL, updated_at = ? WHERE subscription_id = ?')
        ->execute([$signed['key'], $signed['valid_until'], $signed['signer'], ark_now(), $subscription]);
    return true;
}

switch ($action) {
    case 'customer':
        if (!$customerOk) {
            board_refuse('No such customer.', $nonce, $secret);
        }
        $licences = [];
        $read = $db->prepare('SELECT subscription_id, plan, seats, max_agents, addons, status, period_end, valid_until, held, stripe_customer, license_key IS NOT NULL AS has_key, updated_at FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC');
        $read->execute([$customer]);
        foreach ($read->fetchAll() as $row) {
            $licences[] = [
                'subscriptionId' => $row['subscription_id'],
                'stripeCustomer' => $row['stripe_customer'],
                'plan' => $row['plan'],
                'seats' => $row['seats'] === null ? null : (int) $row['seats'],
                'maxAgents' => $row['max_agents'] === null ? null : (int) $row['max_agents'],
                'addons' => $row['addons'] ? explode(',', (string) $row['addons']) : [],
                'status' => $row['status'],
                'held' => (int) $row['held'],
                'periodEnd' => $at($row['period_end']),
                'validUntil' => $row['valid_until'],
                'keySigned' => (int) $row['has_key'] === 1,
                'updatedAt' => $row['updated_at'],
            ];
        }
        $account = $db->prepare('SELECT balance_mils, auto_topup, auto_topup_failed_at, auto_topup_failure, updated_at FROM phone_accounts WHERE customer_id = ?');
        $account->execute([$customer]);
        $phone = $account->fetch() ?: null;
        $ledger = $db->prepare('SELECT kind, minutes, mils, written_off_mils, at FROM phone_ledger WHERE customer_id = ? ORDER BY id DESC LIMIT 50');
        $ledger->execute([$customer]);
        $numbers = $db->prepare('SELECT * FROM phone_numbers WHERE customer_id = ? ORDER BY ordered_at');
        $numbers->execute([$customer]);
        $servers = $db->prepare('SELECT * FROM private_servers WHERE customer_id = ? ORDER BY ordered_at');
        $servers->execute([$customer]);
        $support = $db->prepare('SELECT subscription_id, status, started_at, paid_until FROM support_plans WHERE customer_id = ? ORDER BY started_at');
        $support->execute([$customer]);
        $plans = $db->prepare('SELECT subscription_id, paid, status FROM subprofile_plans WHERE customer_id = ?');
        $plans->execute([$customer]);
        $plan = $plans->fetch() ?: null;
        $free = $db->prepare('SELECT count, until FROM subprofile_free WHERE customer_id = ?');
        $free->execute([$customer]);
        $freeRow = $free->fetch() ?: null;
        try {
            // The table is made with the first binding: until then there is none.
            $binding = $db->prepare('SELECT install_id, at FROM team_bindings WHERE customer_id = ?');
            $binding->execute([$customer]);
            $bound = $binding->fetch() ?: null;
        } catch (Throwable $error) {
            $bound = null;
        }
        // The phone add-on bought in the app (15 Dec 2026).
        ark_phone_addons_table($db);
        $addon = $db->prepare('SELECT mode, subscription_id, status, started_at FROM phone_addons WHERE customer_id = ?');
        $addon->execute([$customer]);
        $addonRow = $addon->fetch() ?: null;
        $trials = $db->prepare('SELECT install_id, issued_at, until FROM selfserve_trials WHERE customer_id = ? ORDER BY issued_at DESC');
        $trials->execute([$customer]);
        board_answer(200, [
            'customerId' => $customer,
            'licences' => $licences,
            'phone' => $phone ? [
                'balanceMils' => (int) $phone['balance_mils'],
                'state' => ark_phone_state((int) $phone['balance_mils']),
                'autoTopup' => (int) $phone['auto_topup'] === 1,
                // When the automatic top-up last failed and Stripe's reason (F2c); null once one works.
                'autoTopupFailedAt' => $phone['auto_topup_failed_at'] ?: null,
                'autoTopupFailure' => $phone['auto_topup_failure'] ?: null,
                'updatedAt' => $phone['updated_at'],
            ] : null,
            'ledger' => array_map(fn ($row) => [
                'kind' => $row['kind'],
                'minutes' => (int) $row['minutes'],
                'mils' => (int) $row['mils'],
                'writtenOffMils' => (int) $row['written_off_mils'],
                'at' => $row['at'],
            ], $ledger->fetchAll()),
            'numbers' => array_map(fn ($row) => [
                'subscriptionId' => $row['subscription_id'],
                'status' => $row['status'],
                'number' => $row['number'],
                'orderedAt' => $at($row['ordered_at']),
                'paidUntil' => $at($row['paid_until']),
                'readyAt' => $at($row['ready_at']),
                'tokenSet' => $row['line_token'] !== null,
                'bound' => $row['install_id'] !== null,
            ], $numbers->fetchAll()),
            'servers' => array_map(fn ($row) => [
                'subscriptionId' => $row['subscription_id'],
                'tier' => $row['tier'],
                'status' => $row['status'],
                'orderedAt' => $at($row['ordered_at']),
                'paidUntil' => $at($row['paid_until']),
                'baseUrl' => $row['base_url'],
                'model' => $row['model'],
                'keySet' => $row['api_key'] !== null,
            ], $servers->fetchAll()),
            'support' => array_map(fn ($row) => [
                'subscriptionId' => $row['subscription_id'],
                'status' => $row['status'],
                'startedAt' => $at($row['started_at']),
                'paidUntil' => $at($row['paid_until']),
            ], $support->fetchAll()),
            'phoneAddon' => $addonRow ? [
                'mode' => $addonRow['mode'],
                'subscriptionId' => $addonRow['subscription_id'],
                'status' => $addonRow['status'],
                'startedAt' => $at($addonRow['started_at']),
            ] : null,
            'subprofiles' => [
                'subscriptionId' => $plan['subscription_id'] ?? null,
                'paid' => $plan ? (int) $plan['paid'] : 0,
                'status' => $plan['status'] ?? 'none',
                'free' => ark_subprofile_free($customer),
                'freeSetHere' => $freeRow ? ['count' => (int) $freeRow['count'], 'until' => $at($freeRow['until'])] : null,
            ],
            'boundInstall' => $bound ? ['installId' => $bound['install_id'], 'since' => $at($bound['at'])] : null,
            'trials' => array_map(fn ($row) => [
                'installId' => $row['install_id'],
                'issuedAt' => $at($row['issued_at']),
                'until' => $at($row['until']),
            ], $trials->fetchAll()),
        ], $nonce, $secret);

    case 'licence.issue':
        // A licence BlackArk gives by hand (a pilot, a replacement, a deal outside Stripe).
        $plan = (string) ($request['plan'] ?? '');
        $seats = $request['seats'] ?? 1;
        $max = $request['maxAgents'] ?? null;
        $addons = $request['addons'] ?? [];
        $until = board_until($request['until'] ?? null);
        if (!$customerOk) {
            board_refuse('No such customer.', $nonce, $secret);
        }
        if (!in_array($plan, ['agent', 'team', 'enterprise'], true)) {
            board_refuse('Choose ArkAgent, Ark Team or Enterprise.', $nonce, $secret);
        }
        if (!is_int($seats) || $seats < 1 || $seats > 500) {
            board_refuse('Seats are 1 to 500.', $nonce, $secret);
        }
        if ($max !== null && !in_array($max, ARK_AGENT_TIERS, true)) {
            board_refuse('The tier is 5, 10 or 20 digital employees per person.', $nonce, $secret);
        }
        if (!is_array($addons) || array_diff($addons, ['phone']) !== []) {
            board_refuse('The only add-on is phone.', $nonce, $secret);
        }
        if ($until === null) {
            board_refuse('Give an end date in the future.', $nonce, $secret);
        }
        $id = 'board_' . bin2hex(random_bytes(8));
        $db->prepare("INSERT INTO licenses (subscription_id, customer_id, plan, seats, addons, period_end, status, max_agents, held, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 0, ?)")
            ->execute([$id, $customer, $plan, $seats, implode(',', $addons), $until, $plan === 'team' ? $max : null, ark_now()]);
        if (!board_resign($db, $id, $actor, 'Granted on the Control Board.', $refusal)) {
            // Nothing was signed, so nothing is granted: no row without a key stays behind.
            $db->prepare('DELETE FROM licenses WHERE subscription_id = ? AND license_key IS NULL')->execute([$id]);
            if ($refusal === 'daily_limit') {
                board_refuse(BOARD_DAILY_LIMIT, $nonce, $secret);
            }
            board_refuse('blackark.uk could not sign the key: check the licence signer (or license_secret_key before it).', $nonce, $secret);
        }
        board_done($db, $actor, $action, "licence:$id", ['customerId' => $customer, 'plan' => $plan, 'seats' => $seats, 'maxAgents' => $max, 'addons' => $addons, 'until' => gmdate('c', $until)], $nonce, $secret);

    case 'licence.extend':
        $until = board_until($request['until'] ?? null);
        if (!$subscriptionOk || $until === null) {
            board_refuse('Give the licence and an end date in the future.', $nonce, $secret);
        }
        $read = $db->prepare('SELECT period_end FROM licenses WHERE subscription_id = ?');
        $read->execute([$subscription]);
        $before = $read->fetchColumn();
        $update = $db->prepare("UPDATE licenses SET period_end = ?, updated_at = ? WHERE subscription_id = ? AND status = 'active'");
        $update->execute([$until, ark_now(), $subscription]);
        if ($update->rowCount() !== 1) {
            board_refuse('No such active licence.', $nonce, $secret);
        }
        if (!board_resign($db, $subscription, $actor, 'Extended on the Control Board.', $refusal)) {
            // Not signed, so not extended: the row goes back to the end it had.
            $db->prepare('UPDATE licenses SET period_end = ? WHERE subscription_id = ? AND period_end = ?')
                ->execute([$before === false ? null : $before, $subscription, $until]);
            board_refuse($refusal === 'daily_limit' ? BOARD_DAILY_LIMIT
                : 'Nothing was changed: the key could not be signed. Check the licence signer, then extend it again.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "licence:$subscription", ['until' => gmdate('c', $until)], $nonce, $secret);

    case 'licence.cancel':
        // No new key is given on renewal; the key on the install still works until its own end. Held
        // 4, "stopped by BlackArk": a later payment never brings it back by itself (Security
        // Engineer, 5 Dec 2026, M1). A Stripe subscription is cancelled with the Stripe actions.
        if (!$subscriptionOk) {
            board_refuse('No such licence.', $nonce, $secret);
        }
        $update = $db->prepare("UPDATE licenses SET status = 'canceled', held = 4, updated_at = ? WHERE subscription_id = ? AND status = 'active'");
        $update->execute([ark_now(), $subscription]);
        if ($update->rowCount() !== 1) {
            board_refuse('No such active licence.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "licence:$subscription", [], $nonce, $secret);

    case 'licence.release':
    case 'licence.refuse':
        // A held purchase (stripe/index.php): released, a key is signed; refused, it stays without one.
        $find = $db->prepare('SELECT held FROM licenses WHERE subscription_id = ?');
        $find->execute([$subscription]);
        if (!$subscriptionOk || (int) $find->fetchColumn() !== 1) {
            board_refuse('No such held purchase.', $nonce, $secret);
        }
        if ($action === 'licence.refuse') {
            $db->prepare("UPDATE licenses SET held = 3, status = 'refused', updated_at = ? WHERE subscription_id = ?")->execute([ark_now(), $subscription]);
        } else {
            $db->prepare('UPDATE licenses SET held = 2, updated_at = ? WHERE subscription_id = ?')->execute([ark_now(), $subscription]);
            board_resign($db, $subscription);
        }
        board_done($db, $actor, $action, "licence:$subscription", [], $nonce, $secret);

    case 'phone.credit':
        // A credit (+) or a correction (-) of the prepaid balance, with the reason; never below zero.
        $mils = $request['mils'] ?? null;
        $note = trim((string) ($request['note'] ?? ''));
        if (!$customerOk || !is_int($mils) || $mils === 0 || abs($mils) > 10000000) {
            board_refuse('Give the customer and an amount in mils, up to EUR 10,000 either way.', $nonce, $secret);
        }
        if ($note === '' || mb_strlen($note) > 200) {
            board_refuse('Say why, in a sentence.', $nonce, $secret);
        }
        ark_phone_post($db, $customer, 'board:' . $nonce, $mils > 0 ? 'board_credit' : 'board_debit', 0, $mils);
        board_done($db, $actor, $action, "phone:$customer", ['mils' => $mils, 'note' => $note], $nonce, $secret);

    case 'phone.contact':
        // Where the low-balance email goes and in which language, for a balance paid without a
        // checkout (an invoice: Eurodiagnosi, 15 Dec 2026). A checkout sets the same two itself.
        $email = trim((string) ($request['email'] ?? ''));
        $country = strtoupper(trim((string) ($request['country'] ?? '')));
        if (!$customerOk || strlen($email) > 254 || filter_var($email, FILTER_VALIDATE_EMAIL) === false
            || preg_match('/^[A-Z]{2}$/', $country) !== 1) {
            board_refuse('Give the customer, an email address and a 2-letter country code (GR).', $nonce, $secret);
        }
        $update = $db->prepare('UPDATE phone_accounts SET email = ?, country = ?, updated_at = ? WHERE customer_id = ?');
        $update->execute([$email, $country, ark_now(), $customer]);
        if ($update->rowCount() !== 1) {
            board_refuse('This customer has no phone balance.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "phone:$customer", ['email' => $email, 'country' => $country], $nonce, $secret);

    case 'phone.autotopup':
        $on = $request['on'] ?? null;
        if (!$customerOk || !is_bool($on)) {
            board_refuse('Give the customer and on or off.', $nonce, $secret);
        }
        $update = $db->prepare('UPDATE phone_accounts SET auto_topup = ?, updated_at = ? WHERE customer_id = ?');
        $update->execute([$on ? 1 : 0, ark_now(), $customer]);
        if ($update->rowCount() !== 1) {
            board_refuse('This customer has no phone balance.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "phone:$customer", ['on' => $on], $nonce, $secret);

    case 'number.attach':
        $number = trim((string) ($request['number'] ?? ''));
        $token = trim((string) ($request['lineToken'] ?? ''));
        $find = $db->prepare('SELECT status FROM phone_numbers WHERE subscription_id = ?');
        $find->execute([$subscription]);
        $status = $find->fetchColumn();
        if (!$subscriptionOk || $status === false || $status === 'cancelled') {
            board_refuse('No such number order, or it was cancelled.', $nonce, $secret);
        }
        if (preg_match('/^\+[1-9][0-9]{6,14}$/', $number) !== 1) {
            board_refuse('Give the number in +E.164 form, for example +302101234567.', $nonce, $secret);
        }
        if (strlen($token) < 20 || strlen($token) > 200 || preg_match('/[^\x21-\x7e]/', $token)) {
            board_refuse('The line token is 20 to 200 visible characters, as the relay printed it.', $nonce, $secret);
        }
        $sealed = ark_seal_line_token($token);
        if ($sealed === null) {
            board_refuse('Set relay_secret in config.php first: line tokens are kept sealed with it.', $nonce, $secret);
        }
        $db->prepare("UPDATE phone_numbers SET status = 'ready', number = ?, line_token = ?, install_id = NULL, ready_at = ?, updated_at = ? WHERE subscription_id = ?")
            ->execute([$number, $sealed, time(), time(), $subscription]);
        board_done($db, $actor, $action, "number:$subscription", ['number' => $number], $nonce, $secret);

    case 'number.free':
        // Frees a ready number from the computer that took it, so another can set it up.
        $update = $db->prepare("UPDATE phone_numbers SET install_id = NULL, updated_at = ? WHERE subscription_id = ? AND status = 'ready'");
        $update->execute([time(), $subscription]);
        if (!$subscriptionOk || $update->rowCount() !== 1) {
            board_refuse('No such ready number.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "number:$subscription", [], $nonce, $secret);

    case 'number.relay_removed':
        $update = $db->prepare("UPDATE phone_numbers SET number = NULL, updated_at = ? WHERE subscription_id = ? AND status = 'cancelled'");
        $update->execute([time(), $subscription]);
        if (!$subscriptionOk || $update->rowCount() !== 1) {
            board_refuse('No such cancelled number.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "number:$subscription", [], $nonce, $secret);

    case 'server.attach':
        $url = trim((string) ($request['baseUrl'] ?? ''));
        $model = trim((string) ($request['model'] ?? ''));
        $key = trim((string) ($request['apiKey'] ?? ''));
        $parts = parse_url($url);
        $find = $db->prepare('SELECT status FROM private_servers WHERE subscription_id = ?');
        $find->execute([$subscription]);
        $status = $find->fetchColumn();
        if (!$subscriptionOk || $status === false || $status === 'cancelled') {
            board_refuse('No such server order, or it was cancelled.', $nonce, $secret);
        }
        if (
            !is_array($parts) || ($parts['scheme'] ?? '') !== 'https' || empty($parts['host'])
            || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])
            || !preg_match('#/v1/?$#', (string) ($parts['path'] ?? '')) || strlen($url) > 300
        ) {
            board_refuse('The address must be https, with no name, password or query, and end in /v1.', $nonce, $secret);
        }
        if ($model === '' || strlen($model) > 120 || preg_match('/[\x00-\x1f]/', $model)) {
            board_refuse('Give the model name the server answers to.', $nonce, $secret);
        }
        if (strlen($key) < 16 || strlen($key) > 512 || preg_match('/[^\x21-\x7e]/', $key)) {
            board_refuse('The key must be 16 to 512 visible characters, with no spaces.', $nonce, $secret);
        }
        $db->prepare("UPDATE private_servers SET status = 'ready', base_url = ?, model = ?, api_key = ?, ready_at = ?, updated_at = ? WHERE subscription_id = ?")
            ->execute([rtrim($url, '/'), $model, $key, time(), time(), $subscription]);
        board_done($db, $actor, $action, "server:$subscription", ['baseUrl' => rtrim($url, '/'), 'model' => $model], $nonce, $secret);

    case 'server.stop':
        $update = $db->prepare("UPDATE private_servers SET status = 'stopped', updated_at = ? WHERE subscription_id = ? AND status = 'ready'");
        $update->execute([time(), $subscription]);
        if (!$subscriptionOk || $update->rowCount() !== 1) {
            board_refuse('No such ready server.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "server:$subscription", [], $nonce, $secret);

    case 'team.unbind':
        // Frees the customer's sub-profiles from the computer that first bought them (a new PC).
        if (!$customerOk) {
            board_refuse('No such customer.', $nonce, $secret);
        }
        $db->exec('CREATE TABLE IF NOT EXISTS team_bindings (customer_id TEXT PRIMARY KEY, install_id TEXT NOT NULL, at INTEGER NOT NULL)');
        $delete = $db->prepare('DELETE FROM team_bindings WHERE customer_id = ?');
        $delete->execute([$customer]);
        if ($delete->rowCount() !== 1) {
            board_refuse('This customer\'s sub-profiles are bound to no computer.', $nonce, $secret);
        }
        board_done($db, $actor, $action, "team:$customer", [], $nonce, $secret);

    case 'subprofiles.free':
        // Sub-profiles free until a date (Amgad, 2 Dec 2026), set here instead of in config.php.
        $count = $request['count'] ?? null;
        $until = board_until($request['until'] ?? null);
        if (!$customerOk || !is_int($count) || $count < 0 || $count > ARK_SUBPROFILE_STEP) {
            board_refuse('Give the customer and 0 to ' . ARK_SUBPROFILE_STEP . ' free sub-profiles.', $nonce, $secret);
        }
        if ($count > 0 && $until === null) {
            board_refuse('Give an end date in the future.', $nonce, $secret);
        }
        if ($count === 0) {
            $db->prepare('DELETE FROM subprofile_free WHERE customer_id = ?')->execute([$customer]);
        } else {
            $db->prepare('INSERT INTO subprofile_free (customer_id, count, until, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(customer_id) DO UPDATE SET count = excluded.count, until = excluded.until, updated_at = excluded.updated_at')
                ->execute([$customer, $count, $until, time()]);
        }
        board_done($db, $actor, $action, "team:$customer", ['count' => $count, 'until' => $until ? gmdate('c', $until) : null], $nonce, $secret);

    case 'stripe.log':
        // A change the board makes in Stripe, logged here too, before Stripe is asked and again with
        // what came of it (Security Engineer, 5 Dec 2026, M1). Stripe's own webhook then changes the
        // licence as for a customer's own change; this is only the record of who asked for what.
        $what = (string) ($request['stripeAction'] ?? '');
        $stage = (string) ($request['stage'] ?? '');
        $result = (string) ($request['result'] ?? '');
        if (!$customerOk || !$subscriptionOk || strpos($subscription, 'sub_') !== 0
            || preg_match('/^stripe\.[a-z_]{3,20}$/', $what) !== 1
            || !in_array($stage, ['asked', 'ok', 'refused'], true) || strlen($result) > 1200) {
            // The board sends at most 300 characters, which is at most 1200 bytes of UTF-8.
            board_refuse('Give the customer, the Stripe subscription, the action and its stage.', $nonce, $secret);
        }
        board_done($db, $actor, $what, "stripe:$subscription", ['customer' => $customer, 'stage' => $stage, 'result' => $result], $nonce, $secret);

    default:
        board_refuse('Unknown action.', $nonce, $secret);
}
