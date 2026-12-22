<?php
/**
 * https://blackark.uk/checkin/stripe/ — Stripe's webhook for paid licence keys (#109, v0.1.44;
 * Amgad 16 Nov: "ok, go").
 *
 * Events, each checked with the Stripe-Signature header (HMAC-SHA256 with the webhook secret in
 * config.php, timestamp within 5 minutes) and taken once:
 * - checkout.session.completed: which subscription belongs to which customer id (the Payment Link's
 *   client_reference_id) and which checkout session, so the key page can find it.
 * - invoice.paid: the plan, seats and add-ons (from config's price table) and the paid period's end;
 *   a new key is signed, valid to that end plus the grace days.
 * - customer.subscription.updated (v0.1.49): a tier switch or a seat change in the billing portal
 *   updates the plan, seats and tier (`max_agents`) and signs a new key at once, for the same period.
 * - invoice.payment_failed (v0.1.49): no new key until the next paid invoice.
 * - customer.subscription.deleted: no more keys; the last one runs out on its own.
 * - Prepaid phone balance (v0.1.47): a checkout the buy page opened with the phone add-on, or a
 *   top-up, credits a EUR 23.40 block once Stripe says it is paid (checkout.session.completed with
 *   payment_status "paid", or checkout.session.async_payment_succeeded). The checkout session id is
 *   the reference, so a repeated event credits nothing. An automatic top-up is a Stripe invoice
 *   (metadata kind "phone_topup"), credited on invoice.paid under the invoice id. A checkout where
 *   the customer chose "automatic top-up: yes" remembers that choice and the Stripe customer.
 *
 * Kept: the customer id, the Stripe subscription and session ids, the plan, seats, add-ons, the
 * period end and the latest key. No card data, no name and no address. For a phone customer only,
 * the billing country (to choose the low-balance email's language) and, while `phone_low_email` is
 * on, the email address paid with (to send that email).
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

/** Set once an answer below 500 is sent: the event was handled and may stay recorded as taken. */
$handled = false;

function reply(int $status, string $message = 'ok'): void
{
    global $handled;
    $handled = $status < 500;
    http_response_code($status);
    echo json_encode(['result' => $message]);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    reply(405, 'POST only.');
}
$secret = (string) ark_config('stripe_webhook_secret', '');
if ($secret === '') {
    reply(503, 'Not configured.');
}
$body = (string) file_get_contents('php://input', false, null, 0, 1048577);
if (strlen($body) > 1048576) {
    reply(413, 'Too large.');
}

// Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>…]
$header = (string) ($_SERVER['HTTP_STRIPE_SIGNATURE'] ?? '');
$time = 0;
$signatures = [];
foreach (explode(',', $header) as $part) {
    [$name, $value] = array_pad(explode('=', trim($part), 2), 2, '');
    if ($name === 't') {
        $time = (int) $value;
    } elseif ($name === 'v1') {
        $signatures[] = $value;
    }
}
$expected = hash_hmac('sha256', $time . '.' . $body, $secret);
$valid = false;
foreach ($signatures as $signature) {
    if (hash_equals($expected, $signature)) {
        $valid = true;
    }
}
$now = time();
if (!$valid || abs($now - $time) > 300) {
    reply(400, 'Bad signature.');
}

$event = json_decode($body, true);
if (!is_array($event) || !is_string($event['id'] ?? null) || !is_string($event['type'] ?? null)) {
    reply(400, 'Not an event.');
}
$db = ark_db();
$seen = $db->prepare('INSERT OR IGNORE INTO stripe_events (event_id, received_at) VALUES (?, ?)');
$seen->execute([$event['id'], ark_now()]);
if ($seen->rowCount() === 0) {
    reply(200, 'Already taken.');
}
/*
 * Recorded first so that two deliveries at once are taken once. If handling it then fails part-way
 * (security assessment of 26 Nov 2026), the record is taken back, so Stripe's retry is handled
 * rather than answered "Already taken". Each credit below is taken once by its own reference.
 */
$eventId = $event['id'];
register_shutdown_function(static function () use ($db, $eventId): void {
    global $handled;
    if (!$handled) {
        $db->prepare('DELETE FROM stripe_events WHERE event_id = ?')->execute([$eventId]);
    }
});
$object = is_array($event['data']['object'] ?? null) ? $event['data']['object'] : [];

function customer_id_from($reference, $customer): string
{
    $reference = is_string($reference) ? strtolower(trim($reference)) : '';
    if (preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $reference) === 1) {
        return $reference;
    }
    return 'stripe-' . strtolower(preg_replace('/[^A-Za-z0-9]/', '', (string) $customer));
}

/**
 * The row and all its fields in one statement, so nobody reads it half written. With `$hold`, the
 * purchase is held for BlackArk to check, unless it was already released, refused or stopped.
 */
function upsert(PDO $db, string $subscription, array $fields, bool $hold = false): void
{
    $names = array_merge(['subscription_id', 'updated_at'], array_keys($fields), $hold ? ['held'] : []);
    $values = array_merge([$subscription, ark_now()], array_values($fields), $hold ? [1] : []);
    $set = array_map(fn ($column) => "$column = excluded.$column", array_merge(['updated_at'], array_keys($fields)));
    if ($hold) {
        $set[] = 'held = CASE WHEN licenses.held = 0 THEN 1 ELSE licenses.held END';
    }
    $db->prepare('INSERT INTO licenses (' . implode(', ', $names) . ') VALUES (' . implode(', ', array_fill(0, count($names), '?')) . ')
        ON CONFLICT (subscription_id) DO UPDATE SET ' . implode(', ', $set))->execute($values);
}

/** Whether BlackArk refused this purchase (3) or stopped this licence (4): no payment undoes that. */
function stopped(PDO $db, string $subscription): bool
{
    $read = $db->prepare('SELECT held FROM licenses WHERE subscription_id = ?');
    $read->execute([$subscription]);
    return in_array((int) $read->fetchColumn(), [3, 4], true);
}

/** Signs a key once the row has both its customer (from checkout) and its plan (from the invoice). */
function issue(PDO $db, string $subscription): void
{
    $read = $db->prepare('SELECT * FROM licenses WHERE subscription_id = ?');
    $read->execute([$subscription]);
    $row = $read->fetch();
    if (!$row || $row['status'] !== 'active' || !$row['customer_id'] || !$row['plan'] || !$row['period_end']) {
        return;
    }
    // Signed only when nobody stopped it: 0 (as bought) or 2 (released). Never when held for a check
    // (1), refused (3) or stopped by BlackArk (4) (Security Engineer, 5 Dec 2026, M1).
    if (!in_array((int) ($row['held'] ?? 0), [0, 2], true)) {
        return;
    }
    /*
     * A customer id is not a secret, and the buy link names it (security assessment of 26 Nov 2026):
     * if another Stripe customer already pays under this id, the purchase is held for BlackArk to
     * check, and no key is signed for it. BlackArk releases or refuses it on the admin page.
     */
    if ((int) ($row['held'] ?? 0) === 0 && $row['stripe_customer']) {
        $other = $db->prepare("SELECT COUNT(*) FROM licenses WHERE customer_id = ? AND subscription_id != ? AND stripe_customer IS NOT NULL AND stripe_customer != ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL");
        $other->execute([$row['customer_id'], $subscription, $row['stripe_customer']]);
        if ((int) $other->fetchColumn() > 0) {
            upsert($db, $subscription, ['held' => 1]);
            error_log('ark-licence: purchase held, customer id ' . $row['customer_id'] . ' is paid for by another Stripe customer.');
            return;
        }
    }
    $addons = $row['addons'] ? explode(',', (string) $row['addons']) : [];
    // The phone add-on bought in the app (15 Dec 2026) is on the key while it is on, whichever
    // subscription pays it.
    if (!in_array('phone', $addons, true) && ark_phone_addon_active($db, (string) $row['customer_id'])) {
        $addons[] = 'phone';
    }
    $maxAgents = $row['max_agents'] === null ? null : (int) $row['max_agents'];
    // With the licence signer (17 Dec 2026) it checks all of this with Stripe itself. When it cannot
    // sign, the key on file stays, and works until its own end (fail closed).
    $signed = ark_sign_license((string) $row['customer_id'], (string) $row['plan'], (int) $row['seats'], $addons, (int) $row['period_end'], $maxAgents, ark_licence_evidence($db, $row));
    // Signing took a moment: the key is kept only if the row is still what was signed and nothing holds
    // or stops it now.
    if ($signed) {
        $db->prepare("UPDATE licenses SET license_key = ?, valid_until = ?, signer = ?, signer_retry_at = NULL, updated_at = ?
            WHERE subscription_id = ? AND customer_id = ? AND status = 'active' AND held IN (0, 2)
              AND plan IS ? AND CAST(seats AS TEXT) IS CAST(? AS TEXT) AND CAST(max_agents AS TEXT) IS CAST(? AS TEXT)
              AND addons IS ? AND CAST(period_end AS TEXT) IS CAST(? AS TEXT)
              AND (held = 2 OR stripe_customer IS NULL OR NOT EXISTS (SELECT 1 FROM licenses AS other WHERE other.customer_id = licenses.customer_id
                AND other.subscription_id != licenses.subscription_id AND other.stripe_customer IS NOT NULL AND other.stripe_customer != licenses.stripe_customer
                AND other.status = 'active' AND other.held IN (0, 2) AND other.plan IS NOT NULL))")
            ->execute([$signed['key'], $signed['valid_until'], $signed['signer'], ark_now(), $subscription, (string) $row['customer_id'],
                $row['plan'], $row['seats'], $row['max_agents'], $row['addons'], $row['period_end']]);
    }
}

/**
 * The plan, seats, tier and add-ons that invoice lines or subscription items stand for, from the
 * price table in config.php; null when no line is a plan in it. Each line's quantity is its seats.
 * A plan price may carry `max_agents` (Ark Team's tier, v0.1.49); one without it is signed without a
 * tier, which the app counts as 5.
 */
function licence_from(array $lines, callable $periodEndOf): ?array
{
    $prices = (array) ark_config('stripe_prices', []);
    $plan = null;
    $seats = 1;
    $maxAgents = null;
    $addons = [];
    $periodEnd = 0;
    foreach ($lines as $line) {
        if (!is_array($line)) {
            continue;
        }
        $price = (string) ($line['price']['id'] ?? ($line['pricing']['price_details']['price'] ?? ''));
        $map = $prices[$price] ?? null;
        if (is_array($map) && isset($map['plan'])) {
            $plan = (string) $map['plan'];
            $seats = max(1, (int) ($map['seats'] ?? 1) * max(1, (int) ($line['quantity'] ?? 1)));
            $maxAgents = in_array($map['max_agents'] ?? null, ARK_AGENT_TIERS, true) ? (int) $map['max_agents'] : null;
            foreach ((array) ($map['addons'] ?? []) as $addon) {
                $addons[] = (string) $addon;
            }
        } elseif (is_array($map) && isset($map['addon'])) {
            $addons[] = (string) $map['addon'];
        }
        $periodEnd = max($periodEnd, $periodEndOf($line));
    }
    if ($plan === null) {
        return null;
    }
    return [
        'plan' => $plan,
        'seats' => $seats,
        'max_agents' => $maxAgents,
        'addons' => implode(',', array_unique($addons)),
        'period_end' => $periodEnd,
    ];
}

$subscription = (string) ($object['subscription'] ?? (in_array($event['type'], ['customer.subscription.deleted', 'customer.subscription.updated'], true) ? ($object['id'] ?? '') : ''));
if (is_array($object['subscription'] ?? null)) {
    $subscription = (string) ($object['subscription']['id'] ?? '');
}
if ($subscription === '' && is_array($object['parent']['subscription_details'] ?? null)) {
    $subscription = (string) ($object['parent']['subscription_details']['subscription'] ?? '');
}

/** Credits the prepaid phone block a paid checkout from the buy page carries. */
function credit_phone(PDO $db, array $session): void
{
    $blocks = (int) ($session['metadata']['phone_blocks'] ?? 0);
    $customer = strtolower(trim((string) ($session['client_reference_id'] ?? '')));
    if ($blocks < 1 || ($session['payment_status'] ?? '') !== 'paid' || !is_string($session['id'] ?? null)
        || preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1) {
        return;
    }
    ark_phone_credit_blocks($db, $customer, $session['id'], $blocks);
    foreach ((array) ($session['custom_fields'] ?? []) as $field) {
        if (($field['key'] ?? '') === 'autotopup' && ($field['dropdown']['value'] ?? '') === 'yes'
            && is_string($session['customer'] ?? null) && preg_match('/^cus_[A-Za-z0-9]+$/', $session['customer']) === 1) {
            $db->prepare('UPDATE phone_accounts SET auto_topup = 1, stripe_customer = ? WHERE customer_id = ?')
                ->execute([$session['customer'], $customer]);
        }
    }
    $country = strtoupper((string) ($session['customer_details']['address']['country'] ?? ''));
    if (preg_match('/^[A-Z]{2}$/', $country) === 1) {
        // Only to choose the low-balance email's language (phone-emails.php).
        $db->prepare('UPDATE phone_accounts SET country = ? WHERE customer_id = ?')->execute([$country, $customer]);
    }
    $email = (string) ($session['customer_details']['email'] ?? '');
    if (ark_config('phone_low_email', false) && filter_var($email, FILTER_VALIDATE_EMAIL)) {
        // Kept only while the low-balance email is on, and only to send that notice.
        $db->prepare('UPDATE phone_accounts SET email = ? WHERE customer_id = ?')->execute([$email, $customer]);
    }
}

/*
 * 24/7 Priority Support (Amgad, 24 Nov 2026): a subscription the buy page opened with metadata kind
 * "support_247". Kept in support_plans, never in licenses. Each change goes to the Control Board as an
 * order (`/intake/order`, signed): the paid checkout opens the board's case with the name, company and
 * email Stripe collected (passed through, never kept here); each paid invoice, failed renewal and the
 * end update the same case. Handled here, before everything else, and answered.
 */
/*
 * "Train your agents" (v0.1.78) exists only on the check-in Worker (Move 2). A payment for it that
 * reaches this server is answered 503, so Stripe sends it again once everything is passed on; it must
 * never be read as a licence.
 */
foreach ([$object['metadata'] ?? null, $object['subscription_details']['metadata'] ?? null, $object['parent']['subscription_details']['metadata'] ?? null] as $meta) {
    if (is_array($meta) && ($meta['kind'] ?? '') === 'training') {
        reply(503, 'Training is handled by the check-in Worker.');
    }
}

ark_support_plans_table($db);
/*
 * Sub-profiles bought on a checkout of their own (team/, a trial customer): not a licence. team/
 * reads them from Stripe by the checkout's id; nothing is written to `licenses`, where a planless row
 * would hold the customer's later Ark Team purchase and count as paid (Security Engineer, 5 Dec 2026,
 * M2).
 */
$subprofileMeta = (array) ($object['metadata'] ?? []);
if (($subprofileMeta['kind'] ?? '') !== 'subprofiles') {
    $subprofileMeta = (array) ($object['subscription_details']['metadata'] ?? ($object['parent']['subscription_details']['metadata'] ?? []));
}
ark_subprofile_table($db);
// What team/ finds at Stripe when it next asks is written down now: the app may never ask again.
if ($event['type'] === 'customer.subscription.deleted' && $subscription !== '') {
    $db->prepare("UPDATE subprofile_plans SET status = 'canceled', updated_at = ? WHERE subscription_id = ?")
        ->execute([time(), $subscription]);
}
if (($subprofileMeta['kind'] ?? '') === 'subprofiles') {
    if ($event['type'] === 'checkout.session.completed' && preg_match('/^sub_[A-Za-z0-9_]+$/', $subscription) === 1) {
        $db->prepare("UPDATE subprofile_plans SET subscription_id = ?, item_id = NULL, status = 'none', updated_at = ? WHERE session_id = ? AND subscription_id IS NOT ?")
            ->execute([$subscription, time(), (string) ($object['id'] ?? ''), $subscription]);
    }
    reply(200, 'Sub-profiles: team/ reads them from Stripe.');
}

$supportRow = null;
if ($subscription !== '') {
    $read = $db->prepare('SELECT * FROM support_plans WHERE subscription_id = ?');
    $read->execute([$subscription]);
    $supportRow = $read->fetch() ?: null;
}
$supportMeta = (array) ($object['metadata'] ?? []);
if (($supportMeta['kind'] ?? '') !== 'support_247') {
    $supportMeta = (array) ($object['subscription_details']['metadata'] ?? ($object['parent']['subscription_details']['metadata'] ?? []));
}
if ($supportRow !== null || ($supportMeta['kind'] ?? '') === 'support_247') {
    $licence = function (string $customer) use ($db): string {
        $find = $db->prepare("SELECT plan, status FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC LIMIT 1");
        $find->execute([$customer]);
        $row = $find->fetch();
        return $row ? ((string) $row['plan'] . ' (' . (string) $row['status'] . ')') : 'no paid licence on file (trial or not activated)';
    };
    $order = function (string $event, array $row, array $who = []) use ($db, $licence): void {
        ark_board_send($db, '/intake/order', [
            'kind' => 'support_247',
            'event' => $event,
            'customerId' => (string) $row['customer_id'],
            'subscriptionId' => (string) $row['subscription_id'],
            'status' => (string) $row['status'],
            'startedAt' => gmdate('Y-m-d\TH:i:s\Z', (int) $row['started_at']),
            'paidUntil' => !empty($row['paid_until']) ? gmdate('Y-m-d\TH:i:s\Z', (int) $row['paid_until']) : null,
            'licence' => $licence((string) $row['customer_id']),
        ] + $who);
    };
    switch ($event['type']) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
            $customer = strtolower(trim((string) ($object['client_reference_id'] ?? '')));
            $paid = in_array($object['payment_status'] ?? '', ['paid', 'no_payment_required'], true);
            if (!$paid || preg_match('/^sub_[A-Za-z0-9_]+$/', $subscription) !== 1
                || preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1) {
                reply(200, 'Support order not paid yet, or not complete.');
            }
            $db->prepare('INSERT OR IGNORE INTO support_plans (subscription_id, customer_id, status, session_id, started_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([$subscription, $customer, 'active', (string) ($object['id'] ?? ''), $now, $now]);
            $read = $db->prepare('SELECT * FROM support_plans WHERE subscription_id = ?');
            $read->execute([$subscription]);
            $company = '';
            foreach ((array) ($object['custom_fields'] ?? []) as $field) {
                if (($field['key'] ?? '') === 'company') {
                    $company = (string) ($field['text']['value'] ?? '');
                }
            }
            $details = (array) ($object['customer_details'] ?? []);
            // The first 200 characters of UTF-8 text (no mbstring needed on the host).
            $cut = static fn (string $text): string => preg_match('/^.{0,200}/su', trim($text), $m) === 1 ? $m[0] : '';
            $order('started', $read->fetch(), [
                'name' => $cut((string) ($details['name'] ?? '')),
                'company' => $cut($company),
                'email' => filter_var((string) ($details['email'] ?? ''), FILTER_VALIDATE_EMAIL) ? (string) $details['email'] : '',
            ]);
            reply(200, 'Support ordered.');
        case 'invoice.paid':
            if ($supportRow !== null) {
                $periodEnd = 0;
                foreach ((array) ($object['lines']['data'] ?? []) as $line) {
                    $periodEnd = max($periodEnd, (int) ($line['period']['end'] ?? 0));
                }
                $db->prepare("UPDATE support_plans SET paid_until = MAX(COALESCE(paid_until, 0), ?), status = CASE status WHEN 'cancelled' THEN status ELSE 'active' END, updated_at = ? WHERE subscription_id = ?")
                    ->execute([$periodEnd, $now, $subscription]);
                $read = $db->prepare('SELECT * FROM support_plans WHERE subscription_id = ?');
                $read->execute([$subscription]);
                $order('renewed', $read->fetch());
            }
            reply(200, 'Support paid.');
        case 'invoice.payment_failed':
            if ($supportRow !== null) {
                $db->prepare("UPDATE support_plans SET status = 'past_due', updated_at = ? WHERE subscription_id = ? AND status <> 'cancelled'")
                    ->execute([$now, $subscription]);
                $read = $db->prepare('SELECT * FROM support_plans WHERE subscription_id = ?');
                $read->execute([$subscription]);
                $order('payment_failed', $read->fetch());
            }
            reply(200, 'Support renewal failed.');
        case 'customer.subscription.deleted':
            if ($supportRow !== null) {
                $db->prepare("UPDATE support_plans SET status = 'cancelled', updated_at = ? WHERE subscription_id = ?")
                    ->execute([$now, $subscription]);
                $read = $db->prepare('SELECT * FROM support_plans WHERE subscription_id = ?');
                $read->execute([$subscription]);
                $order('cancelled', $read->fetch());
            }
            reply(200, 'Support cancelled.');
        default:
            reply(200, 'Support event ignored.');
    }
}

/*
 * One more phone number (Amgad, 4 Dec 2026): a subscription the buy page opened with metadata kind
 * "phone_number". Kept in phone_numbers, never in licenses, so it signs no licence key. A paid checkout
 * records the order as "setting_up" (BlackArk buys the number and adds its line to the relay by hand,
 * then attaches it in checkin/admin/); each paid invoice moves "paid until"; the subscription's end
 * marks it cancelled, and the app no longer receives its token. Handled here, before the licence events.
 */
ark_phone_numbers_table($db);
$numberRow = null;
if ($subscription !== '') {
    $read = $db->prepare('SELECT * FROM phone_numbers WHERE subscription_id = ?');
    $read->execute([$subscription]);
    $numberRow = $read->fetch() ?: null;
}
$numberMeta = (array) ($object['metadata'] ?? []);
if (($numberMeta['kind'] ?? '') !== 'phone_number') {
    $numberMeta = (array) ($object['subscription_details']['metadata'] ?? ($object['parent']['subscription_details']['metadata'] ?? []));
}
if ($numberRow !== null || ($numberMeta['kind'] ?? '') === 'phone_number') {
    switch ($event['type']) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
            $customer = strtolower(trim((string) ($object['client_reference_id'] ?? '')));
            $paid = in_array($object['payment_status'] ?? '', ['paid', 'no_payment_required'], true);
            if (!$paid || preg_match('/^sub_[A-Za-z0-9_]+$/', $subscription) !== 1
                || preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1) {
                reply(200, 'Number order not paid yet, or not complete.');
            }
            $db->prepare('INSERT OR IGNORE INTO phone_numbers (subscription_id, customer_id, status, session_id, ordered_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([$subscription, $customer, 'setting_up', (string) ($object['id'] ?? ''), $now, $now]);
            error_log('ark-phone: one more number ordered for ' . $customer . ': buy it, add its line to the relay, then attach it in checkin/admin/.');
            reply(200, 'Number ordered.');
        case 'invoice.paid':
            if ($numberRow !== null) {
                $periodEnd = 0;
                foreach ((array) ($object['lines']['data'] ?? []) as $line) {
                    $periodEnd = max($periodEnd, (int) ($line['period']['end'] ?? 0));
                }
                if ($periodEnd > (int) $numberRow['paid_until']) {
                    $db->prepare('UPDATE phone_numbers SET paid_until = ?, updated_at = ? WHERE subscription_id = ?')
                        ->execute([$periodEnd, $now, $subscription]);
                }
            }
            reply(200, 'Number paid.');
        case 'customer.subscription.deleted':
            if ($numberRow !== null) {
                // Its token is erased: nobody may take it any more (Security Engineer, 4 Dec, N2).
                $db->prepare("UPDATE phone_numbers SET status = 'cancelled', line_token = NULL, install_id = NULL, updated_at = ? WHERE subscription_id = ?")
                    ->execute([$now, $subscription]);
                error_log('ark-phone: number ' . (string) ($numberRow['number'] ?? '') . ' of ' . (string) $numberRow['customer_id'] . ' cancelled: remove its line at the relay.');
            }
            reply(200, 'Number cancelled.');
        default:
            reply(200, 'Number event ignored.');
    }
}

/*
 * Ark Private Server (#149, 19 Nov): a subscription the buy page opened with metadata kind
 * "private_server". Kept in private_servers, never in licenses, so it signs no licence key and a
 * licence's end never touches it. A paid checkout records the order as "setting_up" (BlackArk orders
 * the server and sets it up by hand); each paid invoice moves "paid until"; the subscription's end
 * marks it cancelled. Handled here, before the licence events, and answered.
 */
ark_private_servers_table($db);
$serverRow = null;
if ($subscription !== '') {
    $read = $db->prepare('SELECT * FROM private_servers WHERE subscription_id = ?');
    $read->execute([$subscription]);
    $serverRow = $read->fetch() ?: null;
}
$serverMeta = (array) ($object['metadata'] ?? []);
if (($serverMeta['kind'] ?? '') !== 'private_server') {
    $serverMeta = (array) ($object['subscription_details']['metadata'] ?? ($object['parent']['subscription_details']['metadata'] ?? []));
}
$isServer = $serverRow !== null || ($serverMeta['kind'] ?? '') === 'private_server';
if ($isServer) {
    switch ($event['type']) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
            $customer = strtolower(trim((string) ($object['client_reference_id'] ?? '')));
            $tier = (string) ($serverMeta['server_tier'] ?? '');
            $paid = in_array($object['payment_status'] ?? '', ['paid', 'no_payment_required'], true);
            if (!$paid || preg_match('/^sub_[A-Za-z0-9_]+$/', $subscription) !== 1
                || preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1 || !isset(ark_server_catalogue()[$tier])) {
                reply(200, 'Server order not paid yet, or not complete.');
            }
            $db->prepare('INSERT OR IGNORE INTO private_servers (subscription_id, customer_id, tier, status, session_id, ordered_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)')
                ->execute([$subscription, $customer, $tier, 'setting_up', (string) ($object['id'] ?? ''), $now, $now]);
            error_log('ark-server: new order ' . $tier . ' for ' . $customer . ': set it up, then attach it in checkin/admin/.');
            reply(200, 'Server ordered.');
        case 'invoice.paid':
            if ($serverRow !== null) {
                $periodEnd = 0;
                foreach ((array) ($object['lines']['data'] ?? []) as $line) {
                    $periodEnd = max($periodEnd, (int) ($line['period']['end'] ?? 0));
                }
                if ($periodEnd > (int) $serverRow['paid_until']) {
                    $db->prepare('UPDATE private_servers SET paid_until = ?, updated_at = ? WHERE subscription_id = ?')
                        ->execute([$periodEnd, $now, $subscription]);
                }
            }
            reply(200, 'Server paid.');
        case 'customer.subscription.deleted':
            if ($serverRow !== null) {
                $db->prepare("UPDATE private_servers SET status = 'cancelled', updated_at = ? WHERE subscription_id = ?")
                    ->execute([$now, $subscription]);
            }
            reply(200, 'Server cancelled.');
        default:
            reply(200, 'Server event ignored.');
    }
}

/*
 * The phone answering add-on bought from inside the app (Amgad's test, 15 Dec 2026): a checkout the
 * buy page opened with metadata kind "phone_addon". Once Stripe says it is paid, the first block is
 * credited and the add-on is switched on with no step at BlackArk:
 * - mode "item" (a customer with a licence subscription): the add-on is added to that subscription
 *   as an item, prorated and charged at once, the licence's add-ons include phone, and its key is
 *   signed again, which renew/ hands the app;
 * - mode "subscription" (a trial): the add-on has a subscription of its own; renew/ signs the app
 *   BlackArk's word that it is on, and any licence key carries it while it is on.
 * Each start and change goes to the Control Board as an order. Never kept in `licenses` as a row of
 * its own, where a planless row would hold the customer's later purchase (M2, 5 Dec 2026).
 */
ark_phone_addons_table($db);
$addonRow = null;
if ($subscription !== '') {
    $read = $db->prepare("SELECT * FROM phone_addons WHERE subscription_id = ? AND mode = 'subscription'");
    $read->execute([$subscription]);
    $addonRow = $read->fetch() ?: null;
}
$addonMeta = (array) ($object['metadata'] ?? []);
if (($addonMeta['kind'] ?? '') !== 'phone_addon') {
    $addonMeta = (array) ($object['subscription_details']['metadata'] ?? ($object['parent']['subscription_details']['metadata'] ?? []));
}
$addonOrder = function (string $customer, string $event) use ($db): void {
    $read = $db->prepare('SELECT * FROM phone_addons WHERE customer_id = ?');
    $read->execute([$customer]);
    $row = $read->fetch();
    if (!$row) {
        return;
    }
    ark_board_send($db, '/intake/order', [
        'kind' => 'phone_addon',
        'event' => $event,
        'customerId' => $customer,
        'mode' => (string) $row['mode'],
        'subscriptionId' => (string) ($row['subscription_id'] ?? ''),
        'status' => (string) $row['status'],
        'startedAt' => gmdate('Y-m-d\TH:i:s\Z', (int) $row['started_at']),
    ]);
};
/** Signs every active licence of this customer again, so its key carries phone, or no longer does. */
$reissue = function (string $customer) use ($db): void {
    $find = $db->prepare("SELECT subscription_id FROM licenses WHERE customer_id = ? AND status = 'active'");
    $find->execute([$customer]);
    foreach ($find->fetchAll(PDO::FETCH_COLUMN) as $licence) {
        issue($db, (string) $licence);
    }
};
if ($addonRow !== null || ($addonMeta['kind'] ?? '') === 'phone_addon') {
    switch ($event['type']) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
            $customer = strtolower(trim((string) ($object['client_reference_id'] ?? '')));
            $paid = in_array($object['payment_status'] ?? '', ['paid', 'no_payment_required'], true);
            $session = (string) ($object['id'] ?? '');
            $mode = (string) ($addonMeta['mode'] ?? '');
            if (!$paid || preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1 || $session === ''
                || ($addonMeta['customer_id'] ?? '') !== $customer || !in_array($mode, ['item', 'subscription'], true)) {
                reply(200, 'Phone add-on not paid yet, or not complete.');
            }
            if (($addonMeta['proven'] ?? '') !== '1') {
                // The buy page opens it only on a link blackark.uk signed; anything else is not ours.
                error_log('ark-phone: a phone add-on checkout for ' . $customer . ' did not come from a signed link: check it in Stripe.');
                reply(200, 'Phone add-on not from a signed link.');
            }
            credit_phone($db, $object);
            $read = $db->prepare('SELECT * FROM phone_addons WHERE customer_id = ?');
            $read->execute([$customer]);
            $known = $read->fetch() ?: null;
            if ($known && (string) $known['session_id'] === $session && in_array((string) $known['status'], ['active', 'past_due'], true)) {
                reply(200, 'Phone add-on already on.');
            }
            $save = $db->prepare('INSERT INTO phone_addons (customer_id, mode, subscription_id, item_id, session_id, status, started_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(customer_id) DO UPDATE SET mode = excluded.mode, subscription_id = excluded.subscription_id, item_id = excluded.item_id,
                session_id = excluded.session_id, status = excluded.status, started_at = excluded.started_at, updated_at = excluded.updated_at');
            if ($mode === 'subscription') {
                if (preg_match('/^sub_[A-Za-z0-9_]+$/', $subscription) !== 1) {
                    reply(200, 'Phone add-on without its subscription.');
                }
                $save->execute([$customer, 'subscription', $subscription, null, $session, 'active', $now, $now]);
                $reissue($customer);
                $addonOrder($customer, 'started');
                reply(200, 'Phone add-on on, on its own subscription.');
            }
            // On the licence subscription the link was made for, if it is still this customer's.
            $licence = (string) ($addonMeta['subscription_id'] ?? '');
            $check = $db->prepare("SELECT 1 FROM licenses WHERE subscription_id = ? AND customer_id = ? AND status = 'active'");
            $check->execute([$licence, $customer]);
            // By the year on an annual licence (#192): one billing period per subscription.
            $price = $check->fetchColumn() ? ark_phone_addon_price(ark_subscription_interval($licence) ?? 'month') : null;
            $itemId = '';
            if ($price !== null) {
                $item = ark_stripe_api('/v1/subscription_items', [
                    'subscription' => $licence,
                    'price' => $price,
                    'quantity' => 1,
                    'proration_behavior' => 'always_invoice',
                    'payment_behavior' => 'pending_if_incomplete',
                    'metadata' => ['kind' => 'phone_addon', 'customer_id' => $customer],
                ]);
                $itemId = is_array($item) ? (string) ($item['id'] ?? '') : '';
            }
            if (preg_match('/^si_[A-Za-z0-9_]+$/', $itemId) !== 1) {
                $save->execute([$customer, 'item', $licence, null, $session, 'failed', $now, $now]);
                error_log('ark-phone: the phone add-on for ' . $customer . ' was paid, but Stripe did not add it to ' . $licence . ': add it by hand.');
                $addonOrder($customer, 'failed');
                reply(200, 'Phone add-on paid, not added.');
            }
            $save->execute([$customer, 'item', $licence, $itemId, $session, 'active', $now, $now]);
            $addons = $db->prepare('SELECT addons FROM licenses WHERE subscription_id = ?');
            $addons->execute([$licence]);
            $list = array_filter(explode(',', (string) $addons->fetchColumn()));
            if (!in_array('phone', $list, true)) {
                $list[] = 'phone';
            }
            upsert($db, $licence, ['addons' => implode(',', $list)]);
            issue($db, $licence);
            $addonOrder($customer, 'started');
            reply(200, 'Phone add-on on, on the licence subscription.');
        case 'invoice.paid':
            if ($addonRow !== null) {
                $db->prepare("UPDATE phone_addons SET status = 'active', updated_at = ? WHERE customer_id = ? AND status = 'past_due'")
                    ->execute([$now, $addonRow['customer_id']]);
                if ((string) $addonRow['status'] === 'past_due') {
                    $addonOrder((string) $addonRow['customer_id'], 'renewed');
                }
            }
            reply(200, 'Phone add-on paid.');
        case 'invoice.payment_failed':
            if ($addonRow !== null && (string) $addonRow['status'] === 'active') {
                $db->prepare("UPDATE phone_addons SET status = 'past_due', updated_at = ? WHERE customer_id = ?")
                    ->execute([$now, $addonRow['customer_id']]);
                $addonOrder((string) $addonRow['customer_id'], 'payment_failed');
            }
            reply(200, 'Phone add-on renewal failed.');
        case 'customer.subscription.updated':
            // Its own subscription (a trial's add-on): when Stripe stops collecting for it (unpaid,
            // paused, ended), the add-on is off and the next key lacks phone; paid again, it is back.
            if ($addonRow !== null) {
                $state = (string) ($object['status'] ?? '');
                $next = match ($state) {
                    'active', 'trialing' => 'active',
                    'past_due' => 'past_due',
                    'unpaid', 'paused', 'canceled', 'incomplete_expired' => 'cancelled',
                    default => null,
                };
                if ($next !== null && $next !== (string) $addonRow['status']) {
                    $db->prepare('UPDATE phone_addons SET status = ?, updated_at = ? WHERE customer_id = ?')
                        ->execute([$next, $now, $addonRow['customer_id']]);
                    $reissue((string) $addonRow['customer_id']);
                    $addonOrder((string) $addonRow['customer_id'], $next === 'active' ? 'renewed' : ($next === 'past_due' ? 'payment_failed' : 'cancelled'));
                }
            }
            reply(200, 'Phone add-on updated.');
        case 'customer.subscription.deleted':
            if ($addonRow !== null) {
                $db->prepare("UPDATE phone_addons SET status = 'cancelled', updated_at = ? WHERE customer_id = ?")
                    ->execute([$now, $addonRow['customer_id']]);
                $reissue((string) $addonRow['customer_id']);
                $addonOrder((string) $addonRow['customer_id'], 'cancelled');
            }
            reply(200, 'Phone add-on cancelled.');
        default:
            reply(200, 'Phone add-on event ignored.');
    }
}

switch ($event['type']) {
    case 'checkout.session.async_payment_succeeded':
        credit_phone($db, $object);
        reply(200);
    case 'checkout.session.completed':
        credit_phone($db, $object);
        if ($subscription === '') {
            reply(200, 'Not a subscription.');
        }
        upsert($db, $subscription, [
            'customer_id' => customer_id_from($object['client_reference_id'] ?? null, $object['customer'] ?? ''),
            'session_id' => (string) ($object['id'] ?? ''),
            'session_at' => time(),
            // The buyer's Stripe customer, for every buyer (v0.1.49): the phone usage meters need it.
            'stripe_customer' => preg_match('/^cus_[A-Za-z0-9]+$/', (string) ($object['customer'] ?? '')) === 1 ? (string) $object['customer'] : null,
        ],
        /*
         * A licence bought through a buy link blackark.uk did not sign (v0.1.57; the Security
         * Engineer's review, F-D) is held in the same step: no key is signed until BlackArk has checked
         * it (admin page, "Held purchases"). A checkout with no `proven` mark is held too (Security
         * Engineer, 5 Dec 2026, H2); one BlackArk already released stays released.
         */
        ($object['metadata']['proven'] ?? null) !== '1');
        issue($db, $subscription);
        reply(200);
    case 'invoice.paid':
        if (($object['metadata']['kind'] ?? '') === 'phone_topup') {
            // An automatic top-up this server asked Stripe for: one block, credited once.
            $customer = strtolower((string) ($object['metadata']['customer_id'] ?? ''));
            if (preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) === 1 && is_string($object['id'] ?? null)) {
                ark_phone_credit_blocks($db, $customer, $object['id'], (int) ($object['metadata']['phone_blocks'] ?? 1));
            }
            reply(200);
        }
        if ($subscription === '') {
            reply(200, 'Not a subscription.');
        }
        $licence = licence_from((array) ($object['lines']['data'] ?? []), fn ($line) => (int) ($line['period']['end'] ?? 0));
        if ($licence === null) {
            reply(200, 'No price in this invoice is in the price table.');
        }
        upsert($db, $subscription, [
            'plan' => $licence['plan'],
            'seats' => $licence['seats'],
            'max_agents' => $licence['max_agents'],
            'addons' => $licence['addons'],
            'period_end' => $licence['period_end'] ?: (int) ($object['period_end'] ?? 0),
        ] + (stopped($db, $subscription) ? [] : ['status' => 'active']));
        issue($db, $subscription);
        reply(200);
    case 'customer.subscription.updated':
        // A tier switch or a seat change in the billing portal (v0.1.49): a new key at once, for the
        // same paid period. The app's daily renewal check picks it up.
        $subscription = (string) ($object['id'] ?? '');
        if (preg_match('/^sub_[A-Za-z0-9_]+$/', $subscription) !== 1) {
            reply(200, 'Not a subscription.');
        }
        $licence = licence_from((array) ($object['items']['data'] ?? []), fn ($item) => (int) ($item['current_period_end'] ?? 0));
        if ($licence === null) {
            reply(200, 'No price in this subscription is in the price table.');
        }
        // The phone add-on bought in the app as an item of this subscription ends when the item is
        // taken off it (the board, or Stripe's dashboard).
        $itemIds = array_map(fn ($item) => is_array($item) ? (string) ($item['id'] ?? '') : '', (array) ($object['items']['data'] ?? []));
        $onItem = $db->prepare("SELECT customer_id, item_id FROM phone_addons WHERE subscription_id = ? AND mode = 'item' AND status IN ('active', 'past_due')");
        $onItem->execute([$subscription]);
        foreach ($onItem->fetchAll() as $one) {
            if (!in_array((string) $one['item_id'], $itemIds, true)) {
                $db->prepare("UPDATE phone_addons SET status = 'cancelled', updated_at = ? WHERE customer_id = ?")->execute([$now, $one['customer_id']]);
                $addonOrder((string) $one['customer_id'], 'cancelled');
                $licence['addons'] = implode(',', array_diff(explode(',', $licence['addons']), ['phone']));
            }
        }
        $status = (string) ($object['status'] ?? '');
        $fields = [
            'plan' => $licence['plan'],
            'seats' => $licence['seats'],
            'max_agents' => $licence['max_agents'],
            'addons' => $licence['addons'],
        ];
        $periodEnd = $licence['period_end'] ?: (int) ($object['current_period_end'] ?? 0);
        $read = $db->prepare('SELECT period_end FROM licenses WHERE subscription_id = ?');
        $read->execute([$subscription]);
        $paidTo = (int) $read->fetchColumn();
        if ($periodEnd > 0 && $paidTo > 0 && $periodEnd < $paidTo) {
            // Never later than what was paid: a new period's end arrives with its invoice.paid, so a
            // renewal whose payment then fails never gets a longer key from this event.
            $fields['period_end'] = $periodEnd;
        }
        if (in_array($status, ['canceled', 'unpaid', 'incomplete_expired'], true)) {
            $fields['status'] = 'canceled';
        } elseif ($status === 'past_due') {
            $fields['status'] = 'past_due';
        }
        upsert($db, $subscription, $fields);
        issue($db, $subscription);
        reply(200);
    case 'invoice.payment_failed':
        // No new key until the next paid invoice; the last one runs out on its own (its period end
        // plus the grace days), as before. Stripe retries the card.
        if ($subscription !== '') {
            upsert($db, $subscription, ['status' => 'past_due']);
        }
        reply(200);
    case 'customer.subscription.deleted':
        if ($subscription !== '') {
            upsert($db, $subscription, ['status' => 'canceled']);
            // A phone add-on that was an item of this subscription ends with it.
            $db->prepare("UPDATE phone_addons SET status = 'cancelled', updated_at = ? WHERE subscription_id = ? AND mode = 'item'")
                ->execute([$now, $subscription]);
        }
        reply(200);
    default:
        reply(200, 'Ignored.');
}
