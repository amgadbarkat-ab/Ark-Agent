<?php
/**
 * https://blackark.uk/checkin/phone/numbers/ — more phone numbers for the app (Amgad, 4 Dec 2026, for
 * Eurodiagnosi's call centre).
 *
 * POST {customerId, installId, proof, take?: true}, the same install proof as servers/ and renew/
 * (lib.php, ark_paid_or_recent). `take` is sent only when the administrator sets a number up in the
 * app, so a screen merely showing the list never binds a computer. Answers:
 *   {"monthlyCents": 500 | null, "buyUrl": "https://blackark.uk/checkin/buy/?customer=…&e=…&t=…&number=1",
 *    "numbers": [{"id", "status", "number", "orderedAt", "paidUntil", "readyAt", "lineToken"}]}
 * Each number this customer ordered beyond the first: being set up by BlackArk, ready or cancelled.
 * Once BlackArk has attached it, a ready number carries the number and the line token the relay
 * printed for it, because the token answers its calls (Security Engineer, 4 Dec 2026, N1):
 *   - only to a proof that has not ended;
 *   - only when it is taken (`take`), and only to one install: the first that takes it is bound to it,
 *     and every other computer of the
 *     customer sees the number with `"elsewhere": true` and no token. Re-attaching it in
 *     checkin/admin/ (a new token) frees it.
 * Anything without proof: 403.
 *
 * At most `numbers_per_install_per_hour` (default 60) and `numbers_per_address_per_hour` (default
 * 240) requests an hour.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__, 2) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

function numbers_answer(int $status, array $body = []): void
{
    http_response_code($status);
    echo $body ? json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : '{}';
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    numbers_answer(405);
}
$raw = (string) file_get_contents('php://input', false, null, 0, 65537);
$body = strlen($raw) > 65536 ? null : json_decode($raw, true);
if (!is_array($body)) {
    numbers_answer(400);
}
$customer = (string) ($body['customerId'] ?? '');
$install = (string) ($body['installId'] ?? '');
if (preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1 || $customer === 'unverified') {
    numbers_answer(400);
}
if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $install) !== 1) {
    numbers_answer(403);
}
$db = ark_db();
if (!ark_request_allowed($db, 'phone_numbers', $install, (int) ark_config('numbers_per_install_per_hour', 60), (int) ark_config('numbers_per_address_per_hour', 240))) {
    numbers_answer(429);
}
$ok = ark_paid_or_recent($db, $body['proof'] ?? null, $customer);
if ($ok === null) {
    numbers_answer(503);
}
if ($ok !== true) {
    numbers_answer(403);
}

ark_phone_numbers_table($db);
$current = ark_install_proof_ok($body['proof'] ?? null, $customer, 0) === true;
$find = $db->prepare('SELECT * FROM phone_numbers WHERE customer_id = ? ORDER BY ordered_at, subscription_id');
$find->execute([$customer]);
$numbers = [];
foreach ($find->fetchAll() as $row) {
    $ready = $row['status'] === 'ready';
    $token = null;
    $elsewhere = false;
    $take = ($body['take'] ?? false) === true;
    if ($ready && $row['install_id'] !== null && $row['install_id'] !== $install) {
        $elsewhere = true;
    } elseif ($ready && $current && $take) {
        if ($row['install_id'] === null) {
            // The first install to take a ready number is the one that answers it.
            $bind = $db->prepare('UPDATE phone_numbers SET install_id = ?, updated_at = ? WHERE subscription_id = ? AND install_id IS NULL');
            $bind->execute([$install, time(), $row['subscription_id']]);
            if ($bind->rowCount() === 1) {
                $row['install_id'] = $install;
            } else {
                $again = $db->prepare('SELECT install_id FROM phone_numbers WHERE subscription_id = ?');
                $again->execute([$row['subscription_id']]);
                $row['install_id'] = $again->fetchColumn();
            }
        }
        if ($row['install_id'] === $install) {
            $token = ark_open_line_token($row['line_token']);
        } else {
            $elsewhere = true;
        }
    }
    $numbers[] = [
        // Not the Stripe id: a short stable id the app keeps beside the line it made from it.
        'id' => substr(hash('sha256', 'phone-number:' . $row['subscription_id']), 0, 16),
        'status' => $row['status'],
        'number' => $ready ? $row['number'] : null,
        'orderedAt' => gmdate('c', (int) $row['ordered_at']),
        'paidUntil' => $row['paid_until'] ? gmdate('c', (int) $row['paid_until']) : null,
        'readyAt' => $ready && $row['ready_at'] ? gmdate('c', (int) $row['ready_at']) : null,
        'lineToken' => $token,
        'elsewhere' => $elsewhere,
    ];
}
numbers_answer(200, [
    'monthlyCents' => ark_phone_number_cents(),
    'buyUrl' => ark_buy_url($customer, '&number=1'),
    'numbers' => $numbers,
]);
