#!/usr/bin/env bash
# Tests the check-in receiver on PHP's built-in server, against a throwaway copy with a test key.
# Needs: php (8.x, pdo_sqlite, sodium), curl, bun (to sign a test profile). Nothing leaves this machine.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
work="$(mktemp -d)"
trap 'kill "${server:-0}" 2>/dev/null || true; rm -rf "$work"' EXIT

cp -R "$here/checkin" "$work/checkin"
mkdir -p "$work/outbox"

# A test key pair and a profile signed with it, made with ArkAgent's own signing code.
cat > "$work/sign.ts" <<'TS'
import { generateKeyPairSync } from "node:crypto";
import { encodeBase64Url } from "./shared/trial";
import { publicKeyToBase64, signText } from "./shared/trial-sign";
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519").privateKey;
const encode = (id: string, endsAt = "2099-01-01T00:00:00Z") => encodeBase64Url(JSON.stringify({ v: 1, customer: { id, name: id }, endsAt }));
const wine = encode("demo-shop");
const ended = encode("demo-shop", "2020-01-01T00:00:00Z");
console.log(JSON.stringify({
  publicKey: publicKeyToBase64(publicKey),
  good: { profile: wine, signature: signText(privateKey, wine) },
  otherCustomer: { profile: encode("demo-clinic"), signature: signText(privateKey, encode("demo-clinic")) },
  wrongKey: { profile: wine, signature: signText(other, wine) },
  ended: { profile: ended, signature: signText(privateKey, ended) },
  // Eurodiagnosi's €100 paid by invoice, in the signed trial file (Amgad, 15 Dec 2026).
  prepaid: (() => { const p = encodeBase64Url(JSON.stringify({ v: 1, customer: { id: "demo-prepaid", name: "Prepaid" }, endsAt: "2099-01-01T00:00:00Z", phonePrepaid: { mils: 100000, email: "accounts@prepaid.example", country: "GR" } })); return { profile: p, signature: signText(privateKey, p) }; })(),
  prepaidForged: (() => { const p = encodeBase64Url(JSON.stringify({ v: 1, customer: { id: "demo-forged", name: "Forged" }, endsAt: "2099-01-01T00:00:00Z", phonePrepaid: { mils: 100000 } })); return { profile: p, signature: signText(other, p) }; })(),
  // Ended five days ago: still within the 30 days for paid features, but not enough to bind.
  recentlyEnded: (() => { const p = encode("demo-lab", new Date(Date.now() - 5 * 86400000).toISOString()); return { profile: p, signature: signText(privateKey, p) }; })(),
  // A trial unlock code: signed with the trial key, but a message to an install, not proof of one.
  unlock: (() => { const p = encodeBase64Url(JSON.stringify({ v: 1, customer: "demo-shop", nonce: "unlock-nonce-1", action: "extend", until: "2099-01-01T00:00:00Z", issuedAt: "2026-11-26T00:00:00Z" })); return { kind: "code", payload: p, signature: signText(privateKey, p) }; })(),
  // A trial activation code (v0.1.72 check-in proof): signed with the trial key, action "trial".
  trialCode: (() => { const p = encodeBase64Url(JSON.stringify({ v: 1, customer: "demo-shop", nonce: "trial-nonce-1", action: "trial", plan: "team", until: "2099-01-01T00:00:00Z", issuedAt: "2026-12-15T00:00:00Z" })); return { kind: "code", payload: p, signature: signText(privateKey, p) }; })(),
}));
TS
cp "$work/sign.ts" "$repo/.checkin-sign.$$.ts"
keys="$(cd "$repo" && bun .checkin-sign.$$.ts)"; rm -f "$repo/.checkin-sign.$$.ts"
json() { php -r '$d = json_decode($argv[1], true); echo json_encode($d[$argv[2]]);' "$keys" "$1"; }
public_key="$(php -r '$d = json_decode($argv[1], true); echo $d["publicKey"];' "$keys")"

hash="$(php -r 'echo password_hash("test-password", PASSWORD_DEFAULT);')"
# The admin lock (Amgad, 30 Nov): a second password in front of /checkin/admin/, asked by the browser.
lock_hash="$(php -r 'echo password_hash("lock-password", PASSWORD_DEFAULT);')"
admin_lock="blackark:lock-password"
# A throwaway licence key pair, as license-keygen would make (64-byte sodium secret, 32-byte public).
pair="$(php -r '$k = sodium_crypto_sign_keypair(); echo base64_encode(sodium_crypto_sign_secretkey($k)), " ", base64_encode(sodium_crypto_sign_publickey($k));')"
license_secret="${pair% *}"; license_public="${pair#* }"
# The self-serve trial key (v0.1.58), as selfserve-keygen makes it.
selfserve_pair="$(php -r '$k = sodium_crypto_sign_keypair(); echo base64_encode(sodium_crypto_sign_secretkey($k)), " ", base64_encode(sodium_crypto_sign_publickey($k));')"
selfserve_secret="${selfserve_pair% *}"; selfserve_public="${selfserve_pair#* }"
cat > "$work/checkin/config.php" <<PHP
<?php
return [
  'admin_password_hash' => '$hash',
  'admin_lock_user' => 'blackark',
  'admin_lock_hash' => '$lock_hash',
  'admin_allow_http' => true,
  'data_dir' => __DIR__ . '/data',
  'trial_public_keys' => ['$public_key'],
  'require_proof' => false,
  'rate_limit_seconds' => 300,
  'max_installs' => 2000,
  'license_secret_key' => '$license_secret',
  'license_public_key' => '$license_public',
  'license_grace_days' => 7,
  'license_renew_url' => 'https://blackark.example/checkin/renew/',
  'renew_per_install_per_hour' => 30,
  'stripe_webhook_secret' => 'whsec_test',
  'stripe_prices' => ['price_agent' => ['plan' => 'agent', 'seats' => 1], 'price_team' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 5], 'price_tier10' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 10], 'price_tier20' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 20], 'price_phone' => ['addon' => 'phone'],
    // The annual plan at 20% off (Amgad, 1 Dec 2026, #192): a year's price for each, mapped the same way.
    'price_agentAnnual' => ['plan' => 'agent', 'seats' => 1, 'interval' => 'year'], 'price_teamAnnual' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 5, 'interval' => 'year'], 'price_tier10Annual' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 10, 'interval' => 'year'], 'price_tier20Annual' => ['plan' => 'team', 'seats' => 1, 'max_agents' => 20, 'interval' => 'year'], 'price_phoneAnnual' => ['addon' => 'phone', 'interval' => 'year']],
  'public_base_url' => 'https://blackark.example/checkin',
  'buy_url' => 'https://blackark.example/checkin/buy/',
  'stripe_api_key' => 'rk_test_fake',
  'stripe_meter_key' => 'rk_test_meter',
  'stripe_api_base' => 'http://127.0.0.1:18766/fakestripe',
  'stripe_buy' => ['agent' => 'price_agent', 'tiers' => [5 => 'price_team', 10 => 'price_tier10', 20 => 'price_tier20'], 'phone' => 'price_phone', 'block' => 'price_block5h', 'number' => 'price_number',
    'agent_annual' => 'price_agentAnnual', 'tiers_annual' => [5 => 'price_teamAnnual', 10 => 'price_tier10Annual', 20 => 'price_tier20Annual'], 'phone_annual' => 'price_phoneAnnual'],
  // One more phone number (Amgad, 4 Dec): its monthly price as the app shows it, excl. VAT.
  'phone_number_monthly_cents' => 500,
  // The phone answering add-on's monthly price as the checkout states it, excl. VAT (15 Dec 2026).
  'phone_addon_monthly_cents' => 2000,
  'relay_secret' => 'relay-secret-for-tests-0123456789abcdef',
  'buy_link_secret' => 'buy-link-secret-for-tests-0123456789abcdef',
  // Off for the older tests, which use unsigned links as apps before v0.1.57 do; on is the default.
  'buy_requires_token' => false,
  'export_secret' => 'export-secret-for-tests-0123456789abcdef',
  'board_secret' => 'board-secret-for-tests-0123456789abcdef0',
  'intake_url' => 'http://127.0.0.1:18767/intake/app',
  'intake_secret' => 'intake-secret-for-tests-0123456789abcdef',
  'chat_open' => true,
  'audit_copy_secret' => 'audit-copy-secret-for-tests-0123456789abcdef',
  // On here only, to test it; written to a folder instead of sent.
  'phone_low_email' => true,
  'phone_low_email_reply_to' => 'general@blackark.example',
  'mail_outbox_dir' => __DIR__ . '/../outbox',
  'selfserve_trial_secret_key' => '$selfserve_secret',
  // Free sub-profiles for one customer while a trial lasts (Amgad, 2 Dec): demo-clinic has 2 until a
  // date to come; demo-shop's ended, so its paid tests below show an ended allowance changes nothing.
  'subprofiles_free' => [
    'demo-clinic' => ['count' => 2, 'until' => '2099-01-01T00:00:00+02:00'],
    'demo-shop' => ['count' => 2, 'until' => '2020-01-01T00:00:00+02:00'],
  ],
];
PHP

# A stand-in for Stripe's API on a second port: it keeps every request (path and body) and answers
# a checkout with a fake checkout page, an invoice with a fake invoice id.
mkdir -p "$work/fake"
cat > "$work/fake/router.php" <<'FAKE'
<?php
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
file_put_contents(__DIR__ . '/sent.log', $path . ' ' . ($_SERVER['HTTP_AUTHORIZATION'] ?? '') . ' ' . file_get_contents('php://input') . "\n", FILE_APPEND);
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'DELETE') {
    file_put_contents(__DIR__ . '/deleted.log', $path . "\n", FILE_APPEND);
}
header('Content-Type: application/json');
if ($path === '/fakestripe/v1/checkout/sessions') {
    echo json_encode(['id' => 'cs_test_fake', 'url' => 'https://checkout.stripe.com/c/pay/cs_test_fake']);
} elseif (str_starts_with($path, '/fakegraph/')) {
    // Microsoft 365, for blackark.uk's own emails: graph.mode says what goes wrong.
    $mode = trim((string) @file_get_contents(__DIR__ . '/graph.mode'));
    file_put_contents(__DIR__ . '/graph.log', $path . ' ' . ($_SERVER['HTTP_AUTHORIZATION'] ?? '-') . ' ' . file_get_contents('php://input') . "\n", FILE_APPEND);
    if ($mode === 'slow') {
        sleep(3);
    }
    if ($path === '/fakegraph/tenant-1/oauth2/v2.0/token') {
        http_response_code($mode === 'no-sign-in' ? 401 : 200);
        echo json_encode($mode === 'no-sign-in' ? ['error' => 'invalid_client'] : ['access_token' => 'graph-token-1', 'expires_in' => 3599]);
    } else {
        http_response_code(['refused' => 403, 'broken' => 503][$mode] ?? 202);
    }
} elseif ($path === '/fakestripe/v1/billing/meter_events') {
    if (is_file(__DIR__ . '/meter_down')) {
        http_response_code(500);
        echo '{"error":{"message":"down"}}';
        exit;
    }
    echo json_encode(['object' => 'billing.meter_event']);
} elseif ($path === '/fakestripe/v1/prices') {
    // Ark Private Server's prices by lookup key, as COO made them; `price_drift` makes one differ.
    parse_str((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_QUERY), $q);
    $table = [
        'private_server_small_monthly' => ['price_srvSmallM', 950, 'recurring'],
        'private_server_gpu_entry_monthly' => ['price_srvGpuM', 35700, 'recurring'],
        'private_server_gpu_entry_activation' => ['price_srvGpuA', 34800, 'one_time'],
        'arkagent_support_247_monthly_eur' => ['price_sup247', 10000, 'recurring'],
        'arkagent_subprofile_monthly_eur' => ['price_sub15', 1500, 'recurring'],
        // Its annual twin at 20% off (#192), for a sub-profile on an annual subscription.
        'arkagent_subprofile_annual_eur' => ['price_sub144', 14400, 'recurring', 'year'],
    ];
    $data = [];
    foreach ((array) ($q['lookup_keys'] ?? []) as $key) {
        if (isset($table[$key])) {
            [$id, $amount, $type] = $table[$key];
            $interval = $table[$key][3] ?? 'month';
            if (is_file(__DIR__ . '/price_drift') && $key === 'private_server_small_monthly') {
                $amount = 1050;
            }
            if (is_file(__DIR__ . '/support_drift') && $key === 'arkagent_support_247_monthly_eur') {
                $amount = 9000;
            }
            $data[] = ['id' => $id, 'lookup_key' => $key, 'active' => true, 'unit_amount' => $amount, 'currency' => 'eur', 'type' => $type, 'tax_behavior' => 'exclusive']
                + ($type === 'recurring' ? ['recurring' => ['interval' => $interval]] : []);
        }
    }
    echo json_encode(['object' => 'list', 'data' => $data]);
} elseif (preg_match('#^/fakestripe/v1/subscription_items(/(si_[a-z0-9]+))?$#', $path, $m)) {
    // Sub-profiles: one item kept in a file. `pay_fails` makes a change stay pending (unpaid).
    $state = __DIR__ . '/items.json';
    $items = is_file($state) ? json_decode(file_get_contents($state), true) : [];
    parse_str(file_get_contents('php://input') ?: '', $f);
    $id = $m[2] ?? ('si_' . (count($items) + 1));
    if (!isset($items[$id])) {
        $items[$id] = ['id' => $id, 'subscription' => $f['subscription'] ?? '', 'price' => ['id' => $f['price'] ?? ''], 'quantity' => 0];
    }
    if (!is_file(__DIR__ . '/pay_fails')) {
        $items[$id]['quantity'] = (int) ($f['quantity'] ?? $items[$id]['quantity']);
    }
    file_put_contents($state, json_encode($items));
    echo json_encode($items[$id]);
} elseif (preg_match('#^/fakestripe/v1/subscriptions/(sub_[A-Za-z0-9_]+)$#', $path, $m)) {
    $state = __DIR__ . '/items.json';
    $items = is_file($state) ? json_decode(file_get_contents($state), true) : [];
    $data = array_values(array_filter($items, fn ($i) => $i['subscription'] === $m[1]));
    if ($m[1] === 'sub_trial_team') {
        $data = [['id' => 'si_trial', 'price' => ['id' => 'price_sub15'], 'quantity' => 2]];
    }
    // An annual subscription (#192): its plan item is billed by the year.
    $interval = str_contains($m[1], 'annual') ? 'year' : 'month';
    array_unshift($data, ['id' => 'si_plan_' . $m[1], 'price' => ['id' => $interval === 'year' ? 'price_tier10Annual' : 'price_team', 'recurring' => ['interval' => $interval]], 'quantity' => 1]);
    echo json_encode(['id' => $m[1], 'status' => is_file(__DIR__ . '/sub_past_due') ? 'past_due' : 'active', 'items' => ['data' => $data]]);
} elseif ($path === '/fakestripe/v1/subscriptions') {
    // The card Checkout saved is on the subscription, not on the customer.
    if (is_file(__DIR__ . '/cards_down')) {
        http_response_code(500);
        echo json_encode(['error' => ['type' => 'api_error', 'message' => 'Try again.']]);
    } else {
        echo json_encode(['object' => 'list', 'data' => [['id' => 'sub_of_' . $_GET['customer'], 'default_payment_method' => 'pm_saved_' . $_GET['customer']]]]);
    }
} elseif ($path === '/fakestripe/v1/checkout/sessions/cs_test_fake') {
    echo json_encode(['id' => 'cs_test_fake', 'status' => is_file(__DIR__ . '/checkout_done') ? 'complete' : 'open', 'subscription' => is_file(__DIR__ . '/checkout_done') ? 'sub_trial_team' : null]);
} elseif ($path === '/fakestripe/v1/invoiceitems' && preg_match('/(^|&)price=/', file_get_contents('php://input')) === 1) {
    // As Stripe answers (rehearsal of 29 Dec 2026).
    http_response_code(400);
    echo json_encode(['error' => ['code' => 'parameter_unknown', 'type' => 'invalid_request_error', 'message' => 'Received unknown parameter: price. Did you mean pricing?']]);
} elseif ($path === '/fakestripe/v1/invoiceitems') {
    $body = file_get_contents('php://input');
    echo json_encode(['id' => str_contains($body, 'customer=cus_noaddr') ? 'ii_noaddr' : 'ii_test_1']);
} elseif (preg_match('#^/fakestripe/v1/(invoices/in|invoiceitems/ii)_[A-Za-z0-9_]+$#', $path)) {
    echo json_encode(['id' => basename($path), 'deleted' => ($_SERVER['REQUEST_METHOD'] ?? '') === 'DELETE']);
} elseif ($path === '/fakestripe/v1/invoices' && preg_match('/(^|&)subscription=/', file_get_contents('php://input')) === 1 && str_contains(file_get_contents('php://input'), 'pending_invoice_items_behavior=')) {
    // As Stripe answers (rehearsal of 29 Dec 2026).
    http_response_code(400);
    echo json_encode(['error' => ['type' => 'invalid_request_error', 'message' => 'You may only specify one of these parameters: pending_invoice_items_behavior, subscription.']]);
} elseif ($path === '/fakestripe/v1/invoices' && str_contains(file_get_contents('php://input'), 'customer=cus_noaddr')) {
    echo json_encode(['id' => 'in_noaddr']);
} elseif ($path === '/fakestripe/v1/invoices/in_noaddr/finalize') {
    // An older customer with no address: Stripe cannot work out the VAT and refuses the invoice.
    http_response_code(400);
    echo json_encode(['error' => ['code' => 'customer_tax_location_invalid', 'message' => 'The customer\'s location is not recognized.']]);
} elseif (preg_match('#^/fakestripe/v1/invoices(/in_test_1/(finalize|pay))?$#', $path)) {
    echo json_encode(['id' => 'in_test_1']);
} else {
    http_response_code(404);
    echo '{}';
}
FAKE
php -S "127.0.0.1:18766" "$work/fake/router.php" >/dev/null 2>&1 & fake=$!
# A stand-in for the Control Board's /intake/app (#149): it checks the signature like the board,
# keeps what it was sent, and answers case 7 (or 503 when the subject asks it to be down).
mkdir -p "$work/board"
cat > "$work/board/router.php" <<'BOARD'
<?php
$body = file_get_contents('php://input');
$time = $_SERVER['HTTP_X_ARK_TIME'] ?? '';
$nonce = $_SERVER['HTTP_X_ARK_NONCE'] ?? '';
$want = hash_hmac('sha256', $time . '.' . $nonce . '.' . $body, 'intake-secret-for-tests-0123456789abcdef');
header('Content-Type: application/json');
if (!hash_equals($want, $_SERVER['HTTP_X_ARK_SIGNATURE'] ?? '') || abs(time() - (int) $time) > 300) {
    http_response_code(403);
    echo '{}';
    exit;
}
if (str_starts_with($_SERVER['REQUEST_URI'] ?? '', '/intake/team')) {
    file_put_contents(__DIR__ . '/team.log', $body . "\n", FILE_APPEND);
    echo '{}';
    exit;
}
if (str_starts_with($_SERVER['REQUEST_URI'] ?? '', '/intake/order')) {
    // The orders stand-in: keeps each order message, one per line; `board_down` makes it unreachable.
    if (is_file(__DIR__ . '/board_down')) {
        http_response_code(503);
        echo '{}';
        exit;
    }
    file_put_contents(__DIR__ . '/orders.log', $body . "\n", FILE_APPEND);
    http_response_code(201);
    echo '{"case":31}';
    exit;
}
if (str_starts_with($_SERVER['REQUEST_URI'] ?? '', '/intake/replies')) {
    // The replies stand-in: one case with one reply for install …c1, and a field the app must not get.
    file_put_contents(__DIR__ . '/replies.json', $body);
    $asked = json_decode($body, true);
    echo json_encode(['cases' => ($asked['installId'] ?? '') === '1b2c3d4e-0000-4000-8000-0000000000c1' ? [[
        'case' => 9, 'subject' => 'Δεν ανοίγει', 'status' => 'waiting', 'openedAt' => '2026-11-24T10:00:00.000Z',
        'notes' => ['internal'],
        'replies' => [['at' => '2026-11-24T11:00:00.000Z', 'language' => 'el', 'text' => 'Δοκιμάστε ξανά.', 'english' => 'Please try again.', 'author' => 'maria']],
    ]] : []], JSON_UNESCAPED_UNICODE);
    exit;
}
if (str_starts_with($_SERVER['REQUEST_URI'] ?? '', '/intake/chat')) {
    // The live chat stand-in: says back what was written, with a name the app must not get.
    file_put_contents(__DIR__ . '/chat.json', $body);
    $asked = json_decode($body, true);
    $text = $asked['message']['text'] ?? null;
    if ($text === 'too-many') {
        http_response_code(429);
        echo '{}';
        exit;
    }
    // `with_person`: a person has the chat, so it goes on whatever the plan says.
    $write = ($asked['open'] ?? null) === true || is_file(__DIR__ . '/with_person');
    if ($text === 'bot-off') {
        http_response_code(409);
        echo '{}';
        exit;
    }
    if ($text === 'board-down') {
        http_response_code(500);
        exit('oops');
    }
    echo json_encode(['canWrite' => $write, 'chat' => $text === null ? null : ['id' => 5, 'status' => 'open', 'case' => null],
        'messages' => $text === null ? [] : [
            ['id' => 'm1', 'at' => '2026-12-22T10:00:00.000Z', 'from' => 'customer', 'text' => $text],
            ['id' => 'a1', 'at' => '2026-12-22T10:00:00.000Z', 'from' => 'blackark', 'text' => 'Αυτόματη απάντηση.'],
            ['id' => 'm2', 'at' => '2026-12-22T10:00:05.000Z', 'from' => 'assistant', 'text' => 'Καλημέρα σας.', 'author' => 'support-bot'],
            ['id' => 'x', 'at' => '2026-12-22T10:00:06.000Z', 'from' => 'staff', 'text' => 'internal'],
        ]], JSON_UNESCAPED_UNICODE);
    exit;
}
file_put_contents(__DIR__ . '/received.json', $body);
if ((json_decode($body, true)['subject'] ?? '') === 'board-down') {
    http_response_code(503);
    echo '{}';
    exit;
}
http_response_code(201);
echo '{"case":7}';
BOARD
php -S "127.0.0.1:18767" "$work/board/router.php" >/dev/null 2>&1 & board_pid=$!
trap 'kill "${server:-0}" ${twin:+"$twin"} ${mailer:+"$mailer"} "${fake:-0}" "${board_pid:-0}" 2>/dev/null || true; rm -rf "$work"' EXIT

port=18765
# The twin test (Move 2): CHECKIN_TARGET=worker runs every check below against the Cloudflare Worker
# (infra/checkin-worker), served by its harness on the same port, with the same config.php and the
# same SQLite file; anything else runs them against this PHP. Both must pass the same checks.
# CHECKIN_TARGET=forward is what customers meet after the move: the PHP passes every request on to the
# Worker (forward.php), and the same checks must pass through it.
if [[ "${CHECKIN_TARGET:-php}" == forward ]]; then
  php -r '$c = require $argv[1]; $c["forward_to"] = "http://127.0.0.1:18764"; $c["forward_secret"] = "forward-secret-for-tests-0123456789abcdef"; $c["mail_url"] = "http://127.0.0.1:18763/checkin/mail/"; $c["mail_secret"] = "mail-secret-for-tests-0123456789abcdef01"; file_put_contents($argv[1], "<?php\nreturn " . var_export($c, true) . ";\n");' "$work/checkin/config.php"
  (cd "$repo" && exec bun infra/checkin-worker/twin.ts "$work/checkin" 18764) >"${CHECKIN_TWIN_LOG:-/dev/null}" 2>&1 & twin=$!
  for _ in $(seq 1 100); do curl -s "http://127.0.0.1:18764/checkin/" -o /dev/null && break; sleep 0.1; done
  # A second one for mail/: the Worker asks it while the request that led to it still waits, and PHP's
  # test server answers one at a time.
  php -d opcache.revalidate_freq=0 -S "127.0.0.1:18763" -t "$work" >/dev/null 2>&1 & mailer=$!
  php -d opcache.revalidate_freq=0 -S "127.0.0.1:$port" -t "$work" >/dev/null 2>&1 & server=$!
elif [[ "${CHECKIN_TARGET:-php}" == worker ]]; then
  (cd "$repo" && exec bun infra/checkin-worker/twin.ts "$work/checkin" "$port") >"${CHECKIN_TWIN_LOG:-/dev/null}" 2>&1 & server=$!
else
  # The tests change config.php while it runs: opcache must see that at once.
  php -d opcache.revalidate_freq=0 -S "127.0.0.1:$port" -t "$work" >/dev/null 2>&1 & server=$!
fi
for _ in $(seq 1 50); do curl -s "http://127.0.0.1:$port/checkin/" -o /dev/null && break; sleep 0.1; done

pass=0; fail=0
expect() { # name, expected status, curl args...
  local name="$1" want="$2"; shift 2
  local got; got="$(curl -s -o /dev/null -w '%{http_code}' "$@")"
  if [[ "$got" == "$want" ]]; then pass=$((pass+1)); echo "ok   $name ($got)"; else fail=$((fail+1)); echo "FAIL $name: wanted $want, got $got"; fi
}
url="http://127.0.0.1:$port/checkin/"
post() { curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$1" "$url"; }
body='{"customerId":"demo-shop","installId":"6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b","version":"0.1.37","status":"trial","daysLeft":29,"endsAt":"2026-12-15T22:00:00.000Z","employees":12}'

expect "GET is refused" 405 "$url"
[[ "$(post "$body")" == 204 ]] && { pass=$((pass+1)); echo "ok   a v0.1.37 check-in is stored (204)"; } || { fail=$((fail+1)); echo "FAIL v0.1.37 check-in"; }
expect "the same install a moment later is rate-limited" 429 -X POST -H 'content-type: application/json' --data "$body" "$url"
expect "an unknown field is refused" 400 -X POST -H 'content-type: application/json' --data '{"customerId":"demo-shop","installId":"6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4c","version":"0.1.37","status":"trial","daysLeft":29,"note":"hi"}' "$url"
expect "a bad status is refused" 400 -X POST -H 'content-type: application/json' --data '{"customerId":"demo-shop","installId":"6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4d","version":"0.1.37","status":"free","daysLeft":29}' "$url"
expect "not JSON is refused" 400 -X POST --data 'hello' "$url"
good="$(json good)"; other="$(json otherCustomer)"; wrong="$(json wrongKey)"
proofed() { echo "{\"customerId\":\"demo-shop\",\"installId\":\"$1\",\"version\":\"0.1.38\",\"status\":\"trial\",\"daysLeft\":28,\"proof\":$2}"; }
expect "a signed profile for this customer is accepted" 204 -X POST -H 'content-type: application/json' --data "$(proofed 0a1b2c3d-0000-4000-8000-000000000001 "$good")" "$url"
expect "a second signed install of the same customer is accepted" 204 -X POST -H 'content-type: application/json' --data "$(proofed 0a1b2c3d-0000-4000-8000-000000000004 "$good")" "$url"
expect "a profile signed for another customer is refused" 403 -X POST -H 'content-type: application/json' --data "$(proofed 0a1b2c3d-0000-4000-8000-000000000002 "$other")" "$url"
expect "a profile signed with another key is refused" 403 -X POST -H 'content-type: application/json' --data "$(proofed 0a1b2c3d-0000-4000-8000-000000000003 "$wrong")" "$url"
# A prepaid phone balance in the signed trial file is credited once, at the first check-in, with the
# address and country for the low-balance email (Amgad, 15 Dec 2026). Never twice, never unsigned.
prepaid="$(json prepaid)"
prepaid_body() { echo "{\"customerId\":\"$2\",\"installId\":\"$1\",\"version\":\"0.1.72\",\"status\":\"trial\",\"daysLeft\":16,\"proof\":$3}"; }
pbal() { php -r '$d = new PDO("sqlite:" . $argv[1]); $r = $d->query("SELECT balance_mils || \"|\" || ifnull(email, \"\") || \"|\" || ifnull(country, \"\") FROM phone_accounts WHERE customer_id = \"" . $argv[2] . "\"")->fetchColumn(); echo $r === false ? "none" : $r;' "$work/checkin/data/checkins.sqlite" "$1"; }
curl -s -o /dev/null -X POST -H 'content-type: application/json' --data "$(prepaid_body 0a1b2c3d-0000-4000-8000-0000000000f1 demo-prepaid "$prepaid")" "$url"
first="$(pbal demo-prepaid)"
curl -s -o /dev/null -X POST -H 'content-type: application/json' --data "$(prepaid_body 0a1b2c3d-0000-4000-8000-0000000000f2 demo-prepaid "$prepaid")" "$url"
[[ "$first" == "100000|accounts@prepaid.example|GR" && "$(pbal demo-prepaid)" == "100000|accounts@prepaid.example|GR" ]] \
  && { pass=$((pass+1)); echo "ok   a prepaid phone balance in the signed trial file is credited once, with the low-balance email's address"; } || { fail=$((fail+1)); echo "FAIL prepaid credit: $first then $(pbal demo-prepaid)"; }
curl -s -o /dev/null -X POST -H 'content-type: application/json' --data "$(prepaid_body 0a1b2c3d-0000-4000-8000-0000000000f3 demo-forged "$(json prepaidForged)")" "$url"
[[ "$(pbal demo-forged)" == "none" ]] \
  && { pass=$((pass+1)); echo "ok   and never from a file signed by anyone else"; } || { fail=$((fail+1)); echo "FAIL forged prepaid: $(pbal demo-forged)"; }
# A prepaid balance comes only from a trial profile whose signature was checked: a licence key or
# trial code proves the install and carries no balance (Security Engineer v0.1.72, finding 1).
mixed="$(php -r '$d = json_decode($argv[1], true); $d["profile"] = rtrim(strtr(base64_encode(json_encode(["v"=>1,"customer"=>["id"=>"demo-shop","name"=>"x"],"endsAt"=>"2099-01-01T00:00:00Z","phonePrepaid"=>["mils"=>10000000]])), "+/", "-_"), "="); echo json_encode($d);' "$(json trialCode)")"
before="$(pbal demo-shop)"
curl -s -o /dev/null -X POST -H 'content-type: application/json' --data "$(prepaid_body 0a1b2c3d-0000-4000-8000-0000000000f9 demo-shop "$mixed")" "$url"
[[ "$(pbal demo-shop)" == "$before" ]] \
  && { pass=$((pass+1)); echo "ok   a code proof with an extra unsigned profile credits nothing"; } || { fail=$((fail+1)); echo "FAIL code proof credited a balance: $before -> $(pbal demo-shop)"; }
expect "the config file is not served" 404 "http://127.0.0.1:$port/checkin/lib.php"

# The admin lock (Amgad, 30 Nov): the browser's own password prompt comes first, before any page.
admin="http://127.0.0.1:$port/checkin/admin/"
expect "the admin page is locked without the lock password" 401 "$admin"
expect "the admin page is locked with a wrong lock password" 401 -u "blackark:wrong" "$admin"
expect "the admin page is locked with a wrong lock user" 401 -u "someone:lock-password" "$admin"
curl -s -D - -o /dev/null "$admin" | grep -qi '^www-authenticate: Basic realm="BlackArk admin"' \
  && { pass=$((pass+1)); echo "ok   the browser is asked for the lock password"; } || { fail=$((fail+1)); echo "FAIL no basic-auth prompt"; }
curl -s "$admin" | grep -q 'name="password"' \
  && { fail=$((fail+1)); echo "FAIL the sign-in form is shown without the lock"; } || { pass=$((pass+1)); echo "ok   not even the sign-in form is shown without the lock"; }
expect "the lock password opens the sign-in page" 200 -u "$admin_lock" "$admin"
# Under CGI or FPM the header arrives as HTTP_AUTHORIZATION only (admin/.htaccess passes it on).
expect "the lock is read from the Authorization header too" 200 -H "Authorization: Basic $(printf %s "$admin_lock" | base64)" "$admin"
cp "$work/checkin/config.php" "$work/config.keep"
sed -i "/'admin_lock_hash'/d" "$work/checkin/config.php"
expect "with no lock set up, the admin page stays shut" 503 -u "$admin_lock" "$admin"
cp "$work/config.keep" "$work/checkin/config.php"
# Over plain http the lock never asks (Security Engineer, 30 Nov): the browser would send the password
# unencrypted. A page is sent to https, anything else refused, before any password prompt.
sed -i "/'admin_allow_http'/d" "$work/checkin/config.php"
expect "over http the admin page is sent to https" 301 -u "$admin_lock" "$admin"
[[ "$(curl -s -o /dev/null -w '%{redirect_url}' "$admin?x=1")" == "https://blackark.example/checkin/admin/" ]] \
  && { pass=$((pass+1)); echo "ok   to the configured https address, not one the request names"; } || { fail=$((fail+1)); echo "FAIL https redirect target"; }
curl -s -D - -o /dev/null "$admin" | grep -qi '^www-authenticate' \
  && { fail=$((fail+1)); echo "FAIL a password prompt over http"; } || { pass=$((pass+1)); echo "ok   no password prompt over http"; }
expect "a form sent over http is refused" 403 -u "$admin_lock" --data "action=login" "$admin"
expect "behind one.com's https front, the lock asks as usual" 401 -H "X-Forwarded-Proto: https" "$admin"
cp "$work/config.keep" "$work/checkin/config.php"

# The status page: locked without a password, open with it, and flags the second demo-shop install.
jar="$work/jar"
page="$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" "http://127.0.0.1:$port/checkin/admin/")"
grep -q 'name="password"' <<<"$page" && { pass=$((pass+1)); echo "ok   the status page asks for a password"; } || { fail=$((fail+1)); echo "FAIL no login form"; }
grep -q 'demo-shop' <<<"$page" && { fail=$((fail+1)); echo "FAIL data shown before sign-in"; } || { pass=$((pass+1)); echo "ok   nothing is shown before sign-in"; }
csrf="$(grep -o 'name="csrf" value="[0-9a-f]*"' <<<"$page" | head -1 | sed 's/.*value="//; s/"//')"
curl -s -u "$admin_lock" -c "$jar" -b "$jar" -o /dev/null --data "action=login&csrf=$csrf&password=wrong" "http://127.0.0.1:$port/checkin/admin/"
curl -s -u "$admin_lock" -c "$jar" -b "$jar" -o /dev/null --data "action=login&csrf=$csrf&password=test-password" "http://127.0.0.1:$port/checkin/admin/"
page="$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" "http://127.0.0.1:$port/checkin/admin/")"
grep -q '0.1.37' <<<"$page" && grep -q 'verified' <<<"$page" && { pass=$((pass+1)); echo "ok   signed in: installs listed, verified shown"; } || { fail=$((fail+1)); echo "FAIL listing"; }
grep -q 'second install' <<<"$page" && { pass=$((pass+1)); echo "ok   a second install of demo-shop is flagged"; } || { fail=$((fail+1)); echo "FAIL second-install flag"; }
# Only signed installs count (v0.1.57): the unsigned v0.1.37 row is not flagged, the signed ones are.
rows="$(tr -d '\n' <<<"$page" | sed 's#</tr>#</tr>\n#g')"
row37="$(grep '>6f1c2a3b' <<<"$rows" | head -1 || true)"
row38="$(grep '>0a1b2c3d' <<<"$rows" | head -1 || true)"
! grep -q 'second install' <<<"$row37" && grep -q 'second install' <<<"$row38" \
  && { pass=$((pass+1)); echo "ok   an unsigned check-in is not counted as a second install"; } || { fail=$((fail+1)); echo "FAIL unsigned counted as second install"; }

# Paid licence keys from Stripe (v0.1.44).
stripe="http://127.0.0.1:$port/checkin/stripe/"
send_event() { # json -> status; signed like Stripe: HMAC-SHA256 of "<t>.<body>" with the webhook secret
  local t; t="$(date +%s)"
  local sig; sig="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2], "whsec_test");' "$t" "$1")"
  curl -s -o /dev/null -w '%{http_code}' -X POST -H "stripe-signature: t=$t,v1=$sig" -H 'content-type: application/json' --data "$1" "$stripe"
}
expect "a webhook without Stripe's signature is refused" 400 -X POST -H 'stripe-signature: t=1,v1=00' --data '{"id":"evt_x","type":"invoice.paid"}' "$stripe"
end=$(( $(date +%s) + 30*86400 ))
checkout='{"id":"evt_1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_abcdefghijkl","client_reference_id":"demo-shop","customer":"cus_1","subscription":"sub_1"}}}'
invoice='{"id":"evt_2","type":"invoice.paid","data":{"object":{"subscription":"sub_1","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$end"'}},{"price":{"id":"price_phone"},"quantity":1,"period":{"end":'"$end"'}}]}}}}'
[[ "$(send_event "$invoice")" == 200 && "$(send_event "$checkout")" == 200 ]] && { pass=$((pass+1)); echo "ok   signed invoice and checkout events are taken, in either order"; } || { fail=$((fail+1)); echo "FAIL stripe events"; }
page="$(curl -s "http://127.0.0.1:$port/checkin/key/?session_id=cs_test_abcdefghijkl")"
key="$(grep -o 'ARK1-[A-Za-z0-9_.-]*' <<<"$page" | head -1)"
[[ -n "$key" ]] && { pass=$((pass+1)); echo "ok   the key page shows the key after payment"; } || { fail=$((fail+1)); echo "FAIL key page"; }
cat > "$repo/.checkin-verify.$$.ts" <<'TS'
import { readActivationCode } from "./shared/activation";
import { publicKeyFromBase64, signedByAny } from "./shared/trial-sign";
const [key, pub, end] = process.argv.slice(2);
const read = readActivationCode(key);
const ok = signedByAny([publicKeyFromBase64(pub)], read.payload, read.signature);
const code = read.code as { action: string; customer: string; plan: string; addons?: string[]; validUntil: string; renewUrl?: string };
const graceOk = Date.parse(code.validUntil) === (Number(end) + 7 * 86400) * 1000;
console.log(ok && code.action === "license" && code.customer === "demo-shop" && code.plan === "team" && code.addons?.join() === "phone" && graceOk && code.renewUrl === "https://blackark.example/checkin/renew/" ? "valid" : `invalid ${JSON.stringify(code)} ${ok}`);
TS
verdict="$(cd "$repo" && bun .checkin-verify.$$.ts "$key" "$license_public" "$end")"; rm -f "$repo/.checkin-verify.$$.ts"
[[ "$verdict" == valid ]] && { pass=$((pass+1)); echo "ok   the app reads the key: signed, demo-shop, team, phone, period end + 7 days"; } || { fail=$((fail+1)); echo "FAIL key check: $verdict"; }
t="$(date +%s)"; sig="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2], "whsec_test");' "$t" "$invoice")"
again="$(curl -s -X POST -H "stripe-signature: t=$t,v1=$sig" --data "$invoice" "$stripe")"
grep -q 'Already taken' <<<"$again" && { pass=$((pass+1)); echo "ok   the same event twice is taken once"; } || { fail=$((fail+1)); echo "FAIL replay: $again"; }
# Renewal and activation after payment (v0.1.49): a key only to an install that proves who it is.
renew="http://127.0.0.1:$port/checkin/renew/"
ask_renew() { curl -s -o "$work/renew.out" -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$1" "$renew"; }
renew_body() { # customer install validUntil-json proof-json
  echo "{\"customerId\":\"$1\",\"installId\":\"$2\",\"version\":\"0.1.49\",\"validUntil\":$3,\"proof\":$4}"
}
profile_proof() { php -r '$d = json_decode($argv[1], true); $d["kind"] = "profile"; echo json_encode($d);' "$1"; }
key_proof() { php -r '[$p, $s] = explode(".", substr($argv[1], 5)); echo json_encode(["kind" => "code", "payload" => $p, "signature" => $s]);' "$1"; }
key_nonce() { php -r '$p = explode(".", substr($argv[1], 5))[0]; echo json_decode(base64_decode(strtr($p, "-_", "+/")), true)["nonce"];' "$1"; }
r1=3c4d5e6f-0000-4000-8000-0000000000
expect "renewal without any proof is refused (a customer id is not enough)" 403 -X POST --data '{"customerId":"demo-shop","installId":"'"${r1}"'b1","validUntil":"2026-01-01T00:00:00Z"}' "$renew"
expect "renewal with no proof and no install id is refused the same way (403, not 400)" 403 -X POST --data '{"customerId":"demo-shop","validUntil":"2026-01-01T00:00:00Z"}' "$renew"
expect "a body that is not a request at all is still 400" 400 -X POST --data '{"customerId":"Not A Customer!"}' "$renew"
expect "renewal with a made-up key number is refused" 403 -X POST --data '{"customerId":"demo-shop","installId":"'"${r1}"'b1","validUntil":"2026-01-01T00:00:00Z","nonce":"not-a-real-nonce"}' "$renew"
got="$(ask_renew "$(renew_body demo-shop "${r1}b2" '"2026-01-01T00:00:00Z"' "$(key_proof "$key")")")"
[[ "$got" == 200 ]] && grep -q '"key":"ARK1-' "$work/renew.out" && { pass=$((pass+1)); echo "ok   renewal with the install's own licence key hands the newer key"; } || { fail=$((fail+1)); echo "FAIL renew with key: $got $(cat "$work/renew.out")"; }
got="$(ask_renew "$(renew_body demo-shop "${r1}b3" null "$(profile_proof "$good")")")"
[[ "$got" == 200 && "$(php -r 'echo json_decode(file_get_contents($argv[1]), true)["key"] ?? "";' "$work/renew.out")" == "$key" ]] \
  && { pass=$((pass+1)); echo "ok   a trial install (signed profile, no key yet) gets the key its customer paid for, unchanged"; } || { fail=$((fail+1)); echo "FAIL renew for trial: $got $(cat "$work/renew.out")"; }
trial_code="$(php -r 'echo rtrim(strtr(base64_encode(json_encode(["v" => 1, "action" => "trial", "customer" => "demo-shop", "nonce" => "t1", "issuedAt" => "2026-11-18T00:00:00Z", "plan" => "team", "until" => "2026-12-18T00:00:00Z"])), "+/", "-_"), "=");')"
forged_sig="$(php -r 'echo rtrim(strtr(base64_encode(random_bytes(64)), "+/", "-_"), "=");')"
expect "a trial code with a forged signature is refused" 403 -X POST --data "$(renew_body demo-shop "${r1}b4" null '{"kind":"code","payload":"'"$trial_code"'","signature":"'"$forged_sig"'"}')" "$renew"
expect "a profile signed for another customer is refused" 403 -X POST --data "$(renew_body demo-shop "${r1}b5" null "$(profile_proof "$other")")" "$renew"
expect "a profile signed with another key is refused" 403 -X POST --data "$(renew_body demo-shop "${r1}b5" null "$(profile_proof "$wrong")")" "$renew"
expect "proof for one customer does not fetch another customer's key" 403 -X POST --data "$(renew_body demo-clinic "${r1}b6" null "$(profile_proof "$good")")" "$renew"
got="$(ask_renew "$(renew_body demo-clinic "${r1}b7" null "$(profile_proof "$other")")")"
[[ "$got" == 200 && "$(cat "$work/renew.out")" == '{}' ]] && { pass=$((pass+1)); echo "ok   a customer who has not paid gets nothing"; } || { fail=$((fail+1)); echo "FAIL renew unpaid: $got $(cat "$work/renew.out")"; }
got="$(curl -s -X POST --data '{"customerId":"demo-shop","installId":"'"${r1}"'b8","version":"0.1.48","nonce":"'"$(key_nonce "$key")"'","validUntil":"2026-01-01T00:00:00Z"}' "$renew")"
grep -q '"key":"ARK1-' <<<"$got" && { pass=$((pass+1)); echo "ok   an install from v0.1.44 to v0.1.48 still renews: the number of a key issued to its customer is its proof"; } || { fail=$((fail+1)); echo "FAIL legacy renew: $got"; }
got="$(ask_renew "$(renew_body demo-shop "${r1}b9" '"2099-01-01T00:00:00Z"' "$(key_proof "$key")")")"
! grep -q '"key"' "$work/renew.out" && { pass=$((pass+1)); echo "ok   and no key to an install that is up to date"; } || { fail=$((fail+1)); echo "FAIL renew up to date: $got"; }
confirmation="$(php -r 'echo json_decode(file_get_contents($argv[1]), true)["confirmed"] ?? "";' "$work/renew.out")"
check_confirmation='
import { decodeBase64Url } from "'"$repo"'/shared/trial";
import { publicKeyFromBase64, signedByAny } from "'"$repo"'/shared/trial-sign";
const [text, key, install] = process.argv.slice(1);
const [payload, signature] = text.split(".");
const read = JSON.parse(decodeBase64Url(payload ?? ""));
const fresh = Math.abs(Date.parse(read.at) - Date.now()) < 600_000;
console.log(signedByAny([publicKeyFromBase64(key)], payload ?? "", signature ?? "") && read.v === 1 && read.action === "confirm" && read.customer === "demo-shop" && read.installId === install && fresh ? "valid" : `invalid ${text}`);'
[[ "$(cd "$repo/server" && bun -e "$check_confirmation" "$confirmation" "$license_public" "${r1}b9")" == "valid" ]] \
  && { pass=$((pass+1)); echo "ok   an active subscription's answer carries BlackArk's signed confirmation for that install, dated now"; } || { fail=$((fail+1)); echo "FAIL confirmation: $(cat "$work/renew.out")"; }
for _ in $(seq 1 30); do ask_renew "$(renew_body demo-shop "${r1}c1" null "$(profile_proof "$good")")" >/dev/null; done
expect "the 31st request from one install in an hour is refused" 429 -X POST --data "$(renew_body demo-shop "${r1}c1" null "$(profile_proof "$good")")" "$renew"
expect "and a request without proof from that install is refused the same way" 429 -X POST --data '{"customerId":"demo-shop","installId":"'"${r1}"'c1","validUntil":null}' "$renew"
send_event '{"id":"evt_3","type":"customer.subscription.deleted","data":{"object":{"id":"sub_1"}}}' >/dev/null
got="$(ask_renew "$(renew_body demo-shop "${r1}c2" '"2026-01-01T00:00:00Z"' "$(key_proof "$key")")")"
[[ "$(cat "$work/renew.out")" == '{}' ]] && { pass=$((pass+1)); echo "ok   a cancelled subscription gets no more keys, and no confirmation"; } || { fail=$((fail+1)); echo "FAIL after cancel: $got"; }
# Every activated install checks in (v0.1.72): a licence key or a trial activation code is proof too.
checkin_body() { # install status proof-json
  echo "{\"customerId\":\"demo-shop\",\"installId\":\"$1\",\"version\":\"0.1.72\",\"status\":\"$2\",\"daysLeft\":30,\"endsAt\":\"2099-01-01T00:00:00Z\",\"people\":2,\"activePeople7d\":1,\"conversations7d\":4,\"phoneLine\":false,\"os\":\"windows\",\"proof\":$3}"
}
verified_of() { php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->prepare("SELECT verified, status, version FROM installs WHERE install_id = ?"); $q->execute([$argv[2]]); echo implode(" ", $q->fetch(PDO::FETCH_NUM) ?: ["none"]);' "$work/checkin/data/checkins.sqlite" "$1"; }
ci="7c0d1e2f-0000-4000-8000-0000000000"
expect "a check-in proved by the install's licence key is stored" 204 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}01" paid "$(key_proof "$key")")" "$url"
[[ "$(verified_of "${ci}01")" == "1 paid 0.1.72" ]] && { pass=$((pass+1)); echo "ok   and it counts as verified"; } || { fail=$((fail+1)); echo "FAIL licence check-in row: $(verified_of "${ci}01")"; }
expect "a check-in proved by a trial activation code is stored" 204 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}02" trial "$(json trialCode)")" "$url"
[[ "$(verified_of "${ci}02")" == "1 trial 0.1.72" ]] && { pass=$((pass+1)); echo "ok   and it counts as verified too"; } || { fail=$((fail+1)); echo "FAIL trial-code check-in row: $(verified_of "${ci}02")"; }
expect "a profile sent with kind:profile is accepted as before" 204 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}03" trial "$(profile_proof "$good")")" "$url"
expect "a licence key for this customer does not prove another customer's check-in" 403 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}04" paid "$(key_proof "$key")" | sed 's/"customerId":"demo-shop"/"customerId":"demo-clinic"/')" "$url"
expect "a trial unlock code is not proof of an install" 403 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}05" trial "$(json unlock)")" "$url"
expect "a code signed with another key is refused" 403 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}06" trial "$(php -r '$d = json_decode($argv[1], true); $d["signature"] = $argv[2]; echo json_encode($d);' "$(json trialCode)" "$(php -r '$d = json_decode($argv[1], true); echo $d["signature"];' "$wrong")")")" "$url"
expect "a proof of an unknown kind is refused" 403 -X POST -H 'content-type: application/json' --data "$(checkin_body "${ci}07" paid '{"kind":"other","payload":"x","signature":"y"}')" "$url"
page="$(curl -s "http://127.0.0.1:$port/checkin/key/?session_id=cs_unknownsession1")"
grep -q 'ετοιμάζεται' <<<"$page" && { pass=$((pass+1)); echo "ok   an unknown session sees 'being prepared', no key"; } || { fail=$((fail+1)); echo "FAIL unknown session"; }

# Prepaid phone balance (v0.1.47): the buy page, the credits from Stripe, the relay's charges, never
# below zero, and the automatic top-up.
buy="http://127.0.0.1:$port/checkin/buy/"
location() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$1"; }
last() { tail -n 1 "$work/fake/sent.log"; }
sent_count() { grep -c "^$1 " "$work/fake/sent.log" || true; }
expect "the buy page without a customer is refused" 400 "$buy"
first="$(location "$buy?customer=demo-phone&tier=5&phone=1")"
[[ "$first" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && grep -q 'Bearer rk_test_fake' <(last) && grep -q 'mode=subscription' <(last) && grep -q 'client_reference_id=demo-phone' <(last) \
  && grep -q 'price%5D=price_team' <(last) && grep -q 'price%5D=price_phone' <(last) && grep -q 'price%5D=price_block5h' <(last) \
  && grep -q 'phone_blocks%5D=1' <(last) && grep -q 'custom_fields%5B0%5D%5Bkey%5D=autotopup' <(last) \
  && php -r 'exit(str_contains(urldecode($argv[1]), "Add €23.40 of talk time automatically") ? 0 : 1);' "$(last)" \
  && { pass=$((pass+1)); echo "ok   buying with the phone add-on opens one checkout: plan, add-on, first block, automatic top-up choice"; } || { fail=$((fail+1)); echo "FAIL buy page ($first): $(last)"; }
expect "a top-up for a customer with no phone add-on is refused" 404 "$buy?customer=nobody-here&topup=1"

# One BlackArk look on every page a customer sees (Amgad, 19 Nov 2026): blackark.uk's colours, Geist,
# the company's tile and favicons, all served from checkin/brand/ and nothing from another site.
branded() { # name, url
  local page headers; page="$(curl -s "$2")"; headers="$(curl -s -D - -o /dev/null "$2")"
  if grep -q 'href="../brand/brand.css"' <<<"$page" && grep -q 'href="../brand/favicon.ico"' <<<"$page" \
    && grep -q '<rect width="160" height="160" rx="28" fill="#FF7A1A"/>' <<<"$page" \
    && ! grep -q 'system-ui,sans-serif;margin:0;padding:32px 16px;color:#1d1d1f' <<<"$page" \
    && ! grep -qE 'https?://[^"]*(fonts\.googleapis|fonts\.gstatic|cdn)' <<<"$page" \
    && grep -qi "content-security-policy: default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'" <<<"$headers"; then
    pass=$((pass+1)); echo "ok   $1 is in the BlackArk look"
  else fail=$((fail+1)); echo "FAIL $1 is not in the BlackArk look"; fi
}
branded "the tier page" "$buy?customer=demo-shop&phone=1"
branded "the top-up thank-you page" "$buy?done=1"
branded "the refusal page" "$buy?customer=demo-shop&tier=7"
branded "the licence key page" "http://127.0.0.1:$port/checkin/key/?session_id=cs_test_not_paid_yet"
grep -q 'class="choices"' <(curl -s "$buy?customer=demo-shop") && grep -q '<span class="price">€140</span>' <(curl -s "$buy?customer=demo-shop") \
  && { pass=$((pass+1)); echo "ok   the tiers are cards with their price in Geist Mono"; } || { fail=$((fail+1)); echo "FAIL tier cards"; }
for asset in brand.css geist.woff2 geist-mono.woff2 favicon.ico favicon-32.png favicon-192.png apple-touch-icon.png; do
  expect "brand/$asset is served" 200 "http://127.0.0.1:$port/checkin/brand/$asset"
done
cmp -s "$here/checkin/brand/geist.woff2" "$repo/brand/fonts/Geist-Variable.woff2" && cmp -s "$here/checkin/brand/favicon.ico" "$repo/brand/official/favicon.ico" \
  && { pass=$((pass+1)); echo "ok   the fonts and icons are the company's own files, unchanged"; } || { fail=$((fail+1)); echo "FAIL brand files drifted from brand/"; }

phone="http://127.0.0.1:$port/checkin/phone/"
sign_relay() { php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2], "relay-secret-for-tests-0123456789abcdef");' "$1" "$2"; }
relay_call() { # json -> body; signed like the relay: HMAC-SHA256 of "<time>.<body>" with relay_secret
  local t; t="$(date +%s)"
  curl -s -X POST -H "x-ark-time: $t" -H "x-ark-signature: $(sign_relay "$t" "$1")" --data "$1" "$phone"
}
field() { php -r '$d = json_decode($argv[1], true); echo is_array($d) ? json_encode($d[$argv[2]] ?? null) : "none";' "$1" "$2"; }
balance() { relay_call '{"action":"balance","customerId":"demo-phone"}'; }
expect "an unsigned balance request is refused" 403 -X POST --data '{"action":"balance","customerId":"demo-phone"}' "$phone"
[[ "$(field "$(balance)" state)" == '"empty"' && "$(field "$(balance)" rates)" == '{"incoming":129,"landline":140,"mobile":193}' ]] \
  && { pass=$((pass+1)); echo "ok   before payment the balance is empty, and the rates come with it"; } || { fail=$((fail+1)); echo "FAIL empty before payment: $(balance)"; }

paid='{"id":"evt_p1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_phone1","client_reference_id":"demo-phone","customer":"cus_2","subscription":"sub_2","payment_status":"paid","customer_details":{"email":"owner@shop.example","address":{"country":"GR"}},"metadata":{"proven":"1","kind":"subscription","phone_blocks":"1"},"custom_fields":[{"key":"autotopup","type":"dropdown","dropdown":{"value":"yes"}}]}}}'
send_event "$paid" >/dev/null; send_event "${paid/evt_p1/evt_p2}" >/dev/null
[[ "$(field "$(balance)" balanceMils)" == 23400 && "$(field "$(balance)" state)" == '"ok"' ]] \
  && { pass=$((pass+1)); echo "ok   a paid checkout credits one €23.40 block, once even if Stripe sends it twice"; } || { fail=$((fail+1)); echo "FAIL block credit: $(balance)"; }

call() { echo "{\"action\":\"charge\",\"customerId\":\"demo-phone\",\"callId\":\"CA$(printf '%032d' "$1")\",\"parts\":$2}"; }
got="$(relay_call "$(call 1 '[{"kind":"incoming","seconds":75},{"kind":"mobile","seconds":61}]')")"
relay_call "$(call 1 '[{"kind":"incoming","seconds":75},{"kind":"mobile","seconds":61}]')" >/dev/null
[[ "$(field "$got" balanceMils)" == 22756 && "$(field "$(balance)" balanceMils)" == 22756 ]] \
  && { pass=$((pass+1)); echo "ok   a call takes whole minutes at each part's rate (2 x 0.129 + 2 x 0.193, Partner Pack v1.3), and only once"; } || { fail=$((fail+1)); echo "FAIL charge: $got / $(balance)"; }
bad="$(call 2 '[{"kind":"premium","seconds":60}]')"; t="$(date +%s)"
expect "a charge with an unknown kind is refused" 400 -X POST -H "x-ark-time: $t" -H "x-ark-signature: $(sign_relay "$t" "$bad")" --data "$bad" "$phone"

got="$(relay_call "$(call 3 '[{"kind":"incoming","seconds":5340}]')")"
[[ "$(field "$got" state)" == '"low"' && "$(field "$got" minutesLeftAtLeast)" == 58 ]] \
  && { pass=$((pass+1)); echo "ok   in the last hour the state is low, with the minutes left at the mobile rate"; } || { fail=$((fail+1)); echo "FAIL low: $got"; }
[[ "$(sent_count /fakestripe/v1/invoiceitems)" == 1 && "$(sent_count /fakestripe/v1/invoices)" == 1 && "$(sent_count /fakestripe/v1/invoices/in_test_1/pay)" == 1 ]] \
  && ! grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log" | grep -q 'subscription=' \
  && grep '^/fakestripe/v1/invoices/in_test_1/pay ' "$work/fake/sent.log" | grep -q 'payment_method=pm_saved_cus_2' \
  && grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log" | grep -q 'kind%5D=phone_topup' \
  && grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log" | grep -q 'pending_invoice_items_behavior=exclude&auto_advance=false' \
  && grep '^/fakestripe/v1/invoiceitems ' "$work/fake/sent.log" | grep -q 'customer=cus_2&invoice=in_test_1&pricing%5Bprice%5D=price_block5h' \
  && { pass=$((pass+1)); echo "ok   automatic top-up (chosen at checkout): one invoice for one block on the saved card"; } || { fail=$((fail+1)); echo "FAIL auto top-up: $(cat "$work/fake/sent.log")"; }
eml="$work/outbox/demo-phone.eml"
# One part of the multipart email (text/plain or text/html), decoded.
part() { php -r '$m = file_get_contents($argv[1]); foreach (preg_split("/\r\n--ark-[0-9a-f]+(--)?\r\n/", $m) as $p) { if (str_contains($p, "Content-Type: " . $argv[2] . ";")) { echo base64_decode(explode("\r\n\r\n", $p, 2)[1]); } }' "$1" "$2"; }
decoded() { part "$1" text/plain; }
subject() { php -r '$m = file_get_contents($argv[1]); preg_match("/^Subject: =\\?UTF-8\\?B\\?([^?]+)\\?=/m", $m, $x); echo base64_decode($x[1] ?? "");' "$1"; }
[[ -f "$eml" ]] && grep -q '^To: owner@shop.example' "$eml" && grep -q '^Reply-To: general@blackark.example' "$eml" \
  && [[ "$(subject "$eml")" == "ArkAgent: less than one hour of phone time left / απομένει λιγότερο από μία ώρα τηλεφωνίας" ]] \
  && decoded "$eml" | head -1 | grep -q '^Dear customer,' && decoded "$eml" | grep -q '^Αγαπητέ πελάτη,' \
  && decoded "$eml" | grep -q 'περίπου 58 λεπτά' && decoded "$eml" | grep -q 'about 58 minutes' \
  && decoded "$eml" | grep -qxF 'Για να συνεχίσει χωρίς διακοπή, προσθέστε 23,40 € χρόνου ομιλίας (χωρίς ΦΠΑ) εδώ:' \
  && decoded "$eml" | grep -qxF 'To keep it running without a break, add €23.40 of phone time (excl. VAT) here:' \
  && ! decoded "$eml" | grep -q -e '5 ώρες' -e '5 hours' \
  && decoded "$eml" | grep -q '^https://blackark.example/checkin/buy/?topup=1&customer=demo-phone$' \
  && { pass=$((pass+1)); echo "ok   the last hour: one email, English first then Greek (GR; Amgad, 28 Dec), the v1.3 wording (Amgad, 1 Dec), with Reply-To and the top-up link"; } || { fail=$((fail+1)); echo "FAIL low email: $(cat "$eml" 2>/dev/null | head -12)"; }
# The same words in BlackArk's look (Amgad, 23 Nov): HTML beside the plain text, nothing added but the
# company's tile and name, the English marked English and the Greek below it marked Greek.
html="$(part "$eml" text/html)"
grep -q '^Content-Type: multipart/alternative; boundary="ark-[0-9a-f]*"' "$eml" \
  && grep -q 'background:#070504' <<<"$html" && grep -q 'favicon-192.png' <<<"$html" && grep -q '>BlackArk</td>' <<<"$html" \
  && grep -q '<html lang="en">' <<<"$html" && grep -q '<div lang="el"><p style="margin:0 0 16px;">Αγαπητέ πελάτη,</p>' <<<"$html" && grep -q '<div lang="en"><p style="margin:0 0 16px;">Dear customer,</p>' <<<"$html" \
  && grep -q 'περίπου 58 λεπτά' <<<"$html" && grep -q 'about 58 minutes' <<<"$html" \
  && grep -q '<a href="https://blackark.example/checkin/buy/?topup=1&amp;customer=demo-phone"' <<<"$html" \
  && ! grep -qiE '<script|<svg|https?://(fonts\.|cdn)' <<<"$html" \
  && { pass=$((pass+1)); echo "ok   the email also comes in BlackArk's look: the same words, Greek then English, the top-up as a link"; } || { fail=$((fail+1)); echo "FAIL html email: $(head -c 600 <<<"$html")"; }
rm -f "$eml"
relay_call "$(call 4 '[{"kind":"incoming","seconds":60}]')" >/dev/null
[[ ! -f "$eml" ]] && { pass=$((pass+1)); echo "ok   and only once until the next top-up"; } || { fail=$((fail+1)); echo "FAIL second low email"; }
[[ "$(sent_count /fakestripe/v1/invoices)" == 1 ]] && { pass=$((pass+1)); echo "ok   and only once until it is paid"; } || { fail=$((fail+1)); echo "FAIL second auto top-up"; }
send_event '{"id":"evt_i1","type":"invoice.paid","data":{"object":{"id":"in_test_1","subscription":null,"metadata":{"kind":"phone_topup","customer_id":"demo-phone","phone_blocks":"1"},"lines":{"data":[{"price":{"id":"price_block5h"},"quantity":1}]}}}}' >/dev/null
[[ "$(field "$(balance)" balanceMils)" == 34546 ]] && { pass=$((pass+1)); echo "ok   the paid top-up invoice credits one block"; } || { fail=$((fail+1)); echo "FAIL invoice credit: $(balance)"; }

got="$(relay_call "$(call 5 '[{"kind":"mobile","seconds":86400}]')")"
[[ "$(field "$got" balanceMils)" == 0 && "$(field "$got" state)" == '"empty"' ]] \
  && { pass=$((pass+1)); echo "ok   a charge past the balance stops at zero, never below (the rest is written off)"; } || { fail=$((fail+1)); echo "FAIL clamp: $got"; }
written="$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT mils, written_off_mils FROM phone_ledger WHERE ref LIKE \"call:%5:mobile\"")->fetch(PDO::FETCH_NUM) ? implode(" ", $db->query("SELECT mils, written_off_mils FROM phone_ledger WHERE ref LIKE \"call:%5:mobile\"")->fetch(PDO::FETCH_NUM)) : "none";' "$work/checkin/data/checkins.sqlite")"
[[ "$written" == "-34546 243374" ]] && { pass=$((pass+1)); echo "ok   the ledger records what was charged and what was written off"; } || { fail=$((fail+1)); echo "FAIL ledger: $written"; }

[[ "$(location "$buy?customer=demo-phone&topup=1")" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && grep -q 'mode=payment' <(last) && grep -q 'price%5D=price_block5h' <(last) && ! grep -q 'price_team' <(last) && grep -q 'kind%5D=phone_topup' <(last) && ! grep -q 'custom_fields' <(last) \
  && { pass=$((pass+1)); echo "ok   a top-up opens a one-off checkout for one €23.40 block"; } || { fail=$((fail+1)); echo "FAIL top-up page: $(last)"; }
pending='{"id":"evt_t1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_topup1","client_reference_id":"demo-phone","payment_status":"unpaid","metadata":{"kind":"phone_topup","phone_blocks":"1"}}}}'
settled='{"id":"evt_t2","type":"checkout.session.async_payment_succeeded","data":{"object":{"id":"cs_test_topup1","client_reference_id":"demo-phone","payment_status":"paid","metadata":{"kind":"phone_topup","phone_blocks":"1"}}}}'
send_event "$pending" >/dev/null
before="$(field "$(balance)" balanceMils)"
send_event "$settled" >/dev/null
[[ "$before" == 0 && "$(field "$(balance)" balanceMils)" == 23400 && "$(field "$(balance)" state)" == '"ok"' ]] \
  && { pass=$((pass+1)); echo "ok   a top-up credits only once paid"; } || { fail=$((fail+1)); echo "FAIL top-up credit: $before / $(balance)"; }
expect "the top-up thank-you page" 200 "$buy?done=1"
# Partner Pack v1.3 (Amgad, 30 Nov): the block is "€23.40 of phone time", never "5 hours".
thanks="$(curl -s "$buy?done=1")"
grep -q '23,40 € χρόνου ομιλίας' <<<"$thanks" && grep -q '€23.40 of phone time' <<<"$thanks" && ! grep -q -e '5 ώρες' -e '5 hours' <<<"$thanks" \
  && { pass=$((pass+1)); echo "ok   the thank-you page says €23.40 of phone time, not 5 hours"; } || { fail=$((fail+1)); echo "FAIL thank-you wording"; }
[[ "$(php -r 'define("ARK_CHECKIN", true); $c = (require $argv[1])["countries"]; echo ($c["CY"] ?? "-") . ($c["GR"] ?? "-") . ($c["AE"] ?? "-") . ($c["FR"] ?? "-");' "$work/checkin/phone-emails.php")" == "elelen-" ]] \
  && { pass=$((pass+1)); echo "ok   Cyprus and Greece get Greek then English, the GCC English only, any other country the English text"; } || { fail=$((fail+1)); echo "FAIL country map"; }

# The one call of mail() (28 Dec 2026): the host may change its last argument to null, which PHP refuses to a
# file with strict types. So the file that calls it has none, no other file calls it, and whatever the
# host does is an answer: sent or not sent, and a failure is counted.
if [[ "${CHECKIN_TARGET:-php}" == php ]]; then
  cp -r "$work/checkin" "$work/hostmail"
  printf '#!/bin/sh\ncat >"%s/host.eml"\nexit "$(cat "%s/host.exit")"\n' "$work" "$work" >"$work/host-mail"; chmod +x "$work/host-mail"
  php -r '$c = require $argv[1]; unset($c["mail_outbox_dir"]); file_put_contents($argv[1], "<?php\nreturn " . var_export($c, true) . ";\n");' "$work/hostmail/config.php"
  hostmail() { php -d sendmail_path="$work/host-mail" "$@" -r 'define("ARK_CHECKIN", true); if (!function_exists("mail")) { function mail() { throw new TypeError("mail(): the host"); } } require $argv[1] . "/lib.php"; $n = fn () => (int) ark_db()->query("SELECT COUNT(*) FROM mail_failures")->fetchColumn(); ark_mail_failures_table(ark_db()); $before = $n(); echo ark_send_mail("maria@shop.example", "Code", "Your code is 1", "en", "t") ? "sent" : "not sent", " ", $n() - $before;' "$work/hostmail" 2>/dev/null; }
  echo 0 >"$work/host.exit"
  [[ "$(hostmail)" == "sent 0" ]] && grep -q '^To: maria@shop.example' "$work/host.eml" && { pass=$((pass+1)); echo "ok   an email is handed to the host"; } || { fail=$((fail+1)); echo "FAIL email to the host: $(hostmail)"; }
  echo 1 >"$work/host.exit" # not 75, "try later": a newer PHP takes that as accepted
  [[ "$(hostmail)" == "not sent 1" ]] && { pass=$((pass+1)); echo "ok   one the host refuses is not sent, and counted"; } || { fail=$((fail+1)); echo "FAIL refused by the host: $(hostmail)"; }
  [[ "$(hostmail -d disable_functions=mail)" == "not sent 1" ]] && { pass=$((pass+1)); echo "ok   an error in the host's mail() is a refusal, never the end of the page"; } || { fail=$((fail+1)); echo "FAIL error in the host's mail(): $(hostmail -d disable_functions=mail)"; }
  # Through Microsoft 365, once its three settings are there (28 Dec 2026).
  php -r '$c = require $argv[1]; $c["mail_tenant_id"] = "tenant-1"; $c["mail_client_id"] = "app-1"; $c["mail_client_secret"] = "app-secret-1"; $c["mail_login_base"] = "http://127.0.0.1:18766/fakegraph"; $c["mail_graph_base"] = "http://127.0.0.1:18766/fakegraph/v1.0"; $c["mail_per_hour"] = 4; file_put_contents($argv[1], "<?php\nreturn " . var_export($c, true) . ";\n");' "$work/hostmail/config.php"
  graph() { # what goes wrong, the email's name -> the answer; the requests are in graph.log
    echo "$1" >"$work/fake/graph.mode"; rm -f "$work/fake/graph.log" "$work/host.eml"
    php -d sendmail_path="$work/host-mail" -d error_log="$work/hostmail.log" -d log_errors=1 -r 'define("ARK_CHECKIN", true); require $argv[1] . "/lib.php"; $db = ark_db(); if ($argv[3] !== "keep") { $db->exec("DELETE FROM request_log WHERE kind = \"mail\""); } ark_mail_failures_table($db); $n = fn () => (int) $db->query("SELECT COUNT(*) FROM mail_failures")->fetchColumn(); $before = $n(); echo ark_send_mail("maria@shop.example", "Ο κωδικός σας", "Your code is 482913", "el", $argv[2], true) ? "sent" : "not sent", " ", $n() - $before;' "$work/hostmail" "$2" "${3:-}"; }
  graphs() { [[ -e "$work/fake/graph.log" ]] && wc -l <"$work/fake/graph.log" || echo 0; }
  [[ "$(graph fine password-1)" == "sent 0" && "$(graphs)" == 2 && ! -e "$work/host.eml" ]] \
    && php -r '$l = file($argv[1]); parse_str(explode(" ", trim($l[0]), 3)[2], $in); [$path, $kind, $token, $json] = explode(" ", trim($l[1]), 4); $m = json_decode($json, true);
      exit($in === ["client_id" => "app-1", "client_secret" => "app-secret-1", "scope" => "https://graph.microsoft.com/.default", "grant_type" => "client_credentials"]
        && $path === "/fakegraph/v1.0/users/no-reply%40blackark.uk/sendMail" && "$kind $token" === "Bearer graph-token-1" && $m["saveToSentItems"] === false
        && $m["message"]["subject"] === "Ο κωδικός σας" && $m["message"]["toRecipients"] === [["emailAddress" => ["address" => "maria@shop.example"]]]
        && $m["message"]["replyTo"] === [["emailAddress" => ["address" => "general@blackark.example"]]]
        && $m["message"]["internetMessageHeaders"] === [["name" => "X-Ark-Mail", "value" => "code"]]
        && $m["message"]["body"]["contentType"] === "HTML" && str_contains($m["message"]["body"]["content"], "482913") ? 0 : 1);' "$work/fake/graph.log" \
    && { pass=$((pass+1)); echo "ok   with its settings, an email goes through Microsoft 365 as the no-reply mailbox, and not through the host"; } || { fail=$((fail+1)); echo "FAIL email through Microsoft: $(cat "$work/fake/graph.log")"; }
  [[ "$(graph no-sign-in password-1)" == "not sent 1" && "$(graphs)" == 1 && "$(graph refused password-1)" == "not sent 1" && "$(graphs)" == 2 && ! -e "$work/host.eml" ]] \
    && { pass=$((pass+1)); echo "ok   a refused sign-in or email is not sent, counted, and not tried with the host"; } || { fail=$((fail+1)); echo "FAIL refused by Microsoft"; }
  [[ "$(graph broken password-1)" == "sent 0" && "$(graphs)" == 2 ]] && { pass=$((pass+1)); echo "ok   without a clear answer an email counts as sent, and goes once"; } || { fail=$((fail+1)); echo "FAIL unclear answer"; }
  totals="$(graph fine trial-1), $(graph fine trial-1 keep), $(graph fine trial-1 keep), $(graph fine password-1 keep), $(graph fine password-1 keep), $(graph fine password-1 keep), $(graphs)"
  [[ "$totals" == "sent 0, sent 0, not sent 1, sent 0, sent 0, not sent 1, 0" ]] && { pass=$((pass+1)); echo "ok   there is a total an hour, and free trials take half of it at most"; } || { fail=$((fail+1)); echo "FAIL the hour's total: $totals"; }
  grep -q 'ark-mail: sendMail answered HTTP 403' "$work/hostmail.log" && ! grep -q -e 'app-secret-1' -e 'graph-token-1' -e 'maria@' -e '482913' "$work/hostmail.log" \
    && { pass=$((pass+1)); echo "ok   the log has the status, and no secret, address or code"; } || { fail=$((fail+1)); echo "FAIL mail log: $(cat "$work/hostmail.log")"; }
  # While Microsoft takes its time, blackark.uk goes on for everybody else: no read stays open meanwhile.
  others_write() { # after a second, somebody else's request that waits half a second at most
    sleep 1; php -r '$db = new PDO("sqlite:" . $argv[1]); $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $db->exec("PRAGMA busy_timeout = 500");
      try { $db->exec("INSERT INTO request_log (kind, who, at) VALUES (\"other\", \"x\", 0)"); echo "yes"; } catch (Throwable $e) { echo $e->getMessage(); }' "$work/hostmail/data/checkins.sqlite"; }
  ask='{"action":"start","email":"slow@slow-shop.example","installId":"0a1b2c3d-0000-4000-8000-00000000a510","name":"Maria","company":"Slow Shop"}'
  hostmail_trial() { curl -s -o /dev/null -w '%{http_code}' -X POST --data "$ask" "http://127.0.0.1:$port/hostmail/trial/"; }
  echo fine >"$work/fake/graph.mode"
  php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("DELETE FROM request_log");' "$work/hostmail/data/checkins.sqlite"
  first="$(hostmail_trial)"
  php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("UPDATE selfserve_pending SET sent_at = sent_at - 120"); $db->exec("DELETE FROM request_log");
    $db->exec("INSERT OR REPLACE INTO phone_accounts (customer_id, email, country, updated_at) VALUES (\"slow-shop\", \"low@slow-shop.example\", \"GR\", \"2026-12-28T00:00:00Z\")");' "$work/hostmail/data/checkins.sqlite"
  echo slow >"$work/fake/graph.mode"
  hostmail_trial >"$work/second.out" & second=$!
  wrote="$(others_write)"; wait "$second"
  [[ "$first $(cat "$work/second.out") $wrote" == "202 202 yes" ]] && { pass=$((pass+1)); echo "ok   a slow email with a second trial code holds nobody else back"; } || { fail=$((fail+1)); echo "FAIL slow trial email: $first $(cat "$work/second.out") $wrote"; }
  php -r 'define("ARK_CHECKIN", true); require $argv[1] . "/lib.php"; ark_phone_low_email(ark_db(), "slow-shop", ark_phone_view(ark_db(), "slow-shop"));' "$work/hostmail" 2>"$work/low.err" & second=$!
  wrote="$(others_write)"; wait "$second" || true
  [[ "$wrote" == yes ]] && grep -q '"low@slow-shop.example' "$work/fake/graph.log" && { pass=$((pass+1)); echo "ok   nor does a slow low-balance email"; } || { fail=$((fail+1)); echo "FAIL slow low-balance email: $wrote $(cat "$work/low.err")"; }
  # Whatever breaks before an email is handed over: it was not sent.
  echo fine >"$work/fake/graph.mode"
  graph_as() { # settings to change -> the answer
    php -r '$c = require $argv[1]; $c = array_merge($c, json_decode($argv[2], true)); file_put_contents($argv[1], "<?php\nreturn " . var_export($c, true) . ";\n");' "$work/hostmail/config.php" "$1"; graph fine password-1; }
  [[ "$(php -d disable_functions=curl_init -d log_errors=0 -r 'define("ARK_CHECKIN", true); require $argv[1] . "/lib.php"; echo ark_send_mail("maria@shop.example", "Code", "Your code is 1", "en", "t") ? "sent" : "not sent";' "$work/hostmail")" == "not sent" ]] \
    && [[ "$(graph_as '{"mail_graph_base":"http://127.0.0.1:1"}')" == "not sent 1" ]] \
    && { pass=$((pass+1)); echo "ok   an error, or no connection, before an email is handed over is not sent"; } || { fail=$((fail+1)); echo "FAIL error before the email is handed over"; }
  calls="$(php -r '
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($argv[1], FilesystemIterator::SKIP_DOTS)) as $file) {
      if ($file->getExtension() !== "php") continue;
      $t = array_values(array_filter(token_get_all(file_get_contents((string) $file)), fn ($x) => !is_array($x) || !in_array($x[0], [T_WHITESPACE, T_COMMENT, T_DOC_COMMENT], true)));
      $strict = false; $mails = false;
      foreach ($t as $i => $x) {
        if (is_array($x) && $x[1] === "strict_types") $strict = true;
        if (is_array($x) && $x[1] === "mail" && ($t[$i + 1] ?? "") === "(") $mails = true;
      }
      if ($mails) echo $file->getBasename(), $strict ? " strict" : " not strict", ";";
    }' "$here/checkin")"
  [[ "$calls" == "send-mail.php not strict;" ]] && { pass=$((pass+1)); echo "ok   only send-mail.php calls mail(), and it has no strict types"; } || { fail=$((fail+1)); echo "FAIL who calls mail(): $calls"; }
fi

# A GCC customer: English only.
gulf='{"id":"evt_g1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_gulf1","client_reference_id":"demo-gulf","customer":"cus_3","subscription":"sub_3","payment_status":"paid","customer_details":{"email":"owner@gulf.example","address":{"country":"AE"}},"metadata":{"proven":"1","kind":"subscription","phone_blocks":"1"}}}}'
send_event "$gulf" >/dev/null
gulfcall="{\"action\":\"charge\",\"customerId\":\"demo-gulf\",\"callId\":\"CA$(printf '%032d' 31)\",\"parts\":[{\"kind\":\"incoming\",\"seconds\":5520}]}"
relay_call "$gulfcall" >/dev/null
eml="$work/outbox/demo-gulf.eml"
[[ "$(subject "$eml")" == "ArkAgent: less than one hour of phone time left" ]] && decoded "$eml" | head -1 | grep -q '^Dear customer,' && ! decoded "$eml" | grep -q 'Αγαπητέ' \
  && decoded "$eml" | grep -qxF 'To keep it running without a break, add €23.40 of phone time (excl. VAT) here:' && ! decoded "$eml" | grep -q '5 hours' \
  && { pass=$((pass+1)); echo "ok   a GCC customer (AE) gets the English text only"; } || { fail=$((fail+1)); echo "FAIL GCC email: $(subject "$eml") / $(decoded "$eml" | head -3)"; }

# Automatic top-up once VAT is on (Security Engineer v0.1.71, F2c): an older customer with no address
# is refused by Stripe. The failure is kept on the account for the board, the block is not marked as
# tried so the next low point tries again, the draft invoice is deleted, and the low email goes out.
noaddr='{"id":"evt_na1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_noaddr1","client_reference_id":"demo-noaddr","customer":"cus_noaddr","subscription":"sub_noaddr","payment_status":"paid","customer_details":{"email":"owner@noaddr.example","address":{"country":"GR"}},"metadata":{"proven":"1","kind":"subscription","phone_blocks":"1"},"custom_fields":[{"key":"autotopup","type":"dropdown","dropdown":{"value":"yes"}}]}}}'
send_event "$noaddr" >/dev/null
na_call() { relay_call "{\"action\":\"charge\",\"customerId\":\"demo-noaddr\",\"callId\":\"CA$(printf '%032d' "$1")\",\"parts\":[{\"kind\":\"incoming\",\"seconds\":$2}]}"; }
na_invoices() { grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log" | grep -c 'customer=cus_noaddr' || true; }
na_row() { php -r '$d = new PDO("sqlite:" . $argv[1]); $r = $d->query("SELECT auto_topup_at, auto_topup_failed_at, auto_topup_failure FROM phone_accounts WHERE customer_id = \"demo-noaddr\"")->fetch(PDO::FETCH_NUM); echo json_encode($r);' "$work/checkin/data/checkins.sqlite"; }
got="$(na_call 41 5520)"
row="$(na_row)"
[[ "$(field "$got" state)" == '"low"' && "$(na_invoices)" == 1 ]] \
  && grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log" | grep 'customer=cus_noaddr' | grep -q 'automatic_tax' \
  && php -r '$r = json_decode($argv[1], true); exit($r[0] === null && is_string($r[1]) && $r[1] !== "" && str_contains((string) $r[2], "customer_tax_location_invalid") ? 0 : 1);' "$row" \
  && [[ "$(paste -sd' ' "$work/fake/deleted.log")" == '/fakestripe/v1/invoiceitems/ii_noaddr /fakestripe/v1/invoices/in_noaddr' ]] \
  && ! grep -q '^/fakestripe/v1/invoices/[^ ]*/pay .*noaddr' "$work/fake/sent.log" \
  && { pass=$((pass+1)); echo "ok   a refused automatic top-up is kept on the account, not marked as tried, and its block and draft invoice are taken back"; } || { fail=$((fail+1)); echo "FAIL refused auto top-up: $row / $(na_invoices) / $(cat "$work/fake/deleted.log" 2>/dev/null)"; }
eml="$work/outbox/demo-noaddr.eml"
[[ -f "$eml" ]] && grep -q '^To: owner@noaddr.example' "$eml" && decoded "$eml" | grep -q '^https://blackark.example/checkin/buy/?topup=1&customer=demo-noaddr$' \
  && { pass=$((pass+1)); echo "ok   and the customer gets the low-balance email with the top-up link, to top up by hand"; } || { fail=$((fail+1)); echo "FAIL refused auto top-up email"; }
na_call 42 60 >/dev/null
[[ "$(na_invoices)" == 2 ]] && { pass=$((pass+1)); echo "ok   the next low point tries the automatic top-up again"; } || { fail=$((fail+1)); echo "FAIL retry: $(na_invoices)"; }

# With Stripe in trouble the saved card cannot be read: no invoice is asked for, the board is told, and
# the customer gets the email.
send_event "$(sed -e 's/noaddr/nocard/g' -e 's/evt_na1/evt_nc1/' <<<"$noaddr")" >/dev/null
touch "$work/fake/cards_down"
relay_call "{\"action\":\"charge\",\"customerId\":\"demo-nocard\",\"callId\":\"CA$(printf '%032d' 43)\",\"parts\":[{\"kind\":\"incoming\",\"seconds\":5520}]}" >/dev/null
row="$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT auto_topup_failure FROM phone_accounts WHERE customer_id = \"demo-nocard\"")->fetchColumn();' "$work/checkin/data/checkins.sqlite")"
rm "$work/fake/cards_down"
! grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log" | grep -q 'customer=cus_nocard' && [[ "$row" == 'The saved card could not be read at Stripe.' && -f "$work/outbox/demo-nocard.eml" ]] \
  && { pass=$((pass+1)); echo "ok   an automatic top-up whose saved card cannot be read makes no invoice, and says so on the account and to the customer"; } || { fail=$((fail+1)); echo "FAIL card not read: $row"; }

# The Control Board's read-only export (#149): signed both ways, each request taken once, nothing
# personal in it.
export_url="http://127.0.0.1:$port/checkin/export/"
export_secret='export-secret-for-tests-0123456789abcdef'
sign_export() { php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . $argv[3], $argv[4]);' "$1" "$2" "$3" "$export_secret"; }
want='{"want":"export"}'
export_call() { # time nonce signature -> headers in $work/export.h, body in $work/export.b; prints the status
  curl -s -D "$work/export.h" -o "$work/export.b" -w '%{http_code}' -X POST -H 'content-type: application/json' \
    -H "x-ark-time: $1" -H "x-ark-nonce: $2" -H "x-ark-signature: $3" --data "$want" "$export_url"
}
expect "the export refuses GET" 405 "$export_url"
expect "the export refuses an unsigned request" 403 -X POST --data "$want" "$export_url"
t="$(date +%s)"; n="nonce-$(php -r 'echo bin2hex(random_bytes(8));')"
[[ "$(export_call "$t" "$n" "$(sign_export "$t" "$n" '{"want":"other"}')")" == 403 ]] \
  && { pass=$((pass+1)); echo "ok   the export refuses a signature over another body"; } || { fail=$((fail+1)); echo "FAIL export bad signature"; }
[[ "$(export_call "$t" "$n" "$(php -r 'echo hash_hmac("sha256", $argv[1], "not-the-export-secret-0123456789abcdef");' "$t.$n.$want")")" == 403 ]] \
  && { pass=$((pass+1)); echo "ok   the export refuses a request signed with another secret"; } || { fail=$((fail+1)); echo "FAIL export wrong secret"; }
old=$(( $(date +%s) - 600 ))
[[ "$(export_call "$old" "$n" "$(sign_export "$old" "$n" "$want")")" == 403 ]] \
  && { pass=$((pass+1)); echo "ok   the export refuses a signed request 10 minutes old"; } || { fail=$((fail+1)); echo "FAIL export stale"; }
got="$(export_call "$t" "$n" "$(sign_export "$t" "$n" "$want")")"
answered_at="$(grep -i '^x-ark-time:' "$work/export.h" | tr -d '\r' | awk '{print $2}')"
answer_sig="$(grep -i '^x-ark-signature:' "$work/export.h" | tr -d '\r' | awk '{print $2}')"
[[ "$got" == 200 && "$answer_sig" == "$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . file_get_contents($argv[3]), $argv[4]);' "$answered_at" "$n" "$work/export.b" "$export_secret")" ]] \
  && { pass=$((pass+1)); echo "ok   a signed request gets the export, and the answer is signed for its nonce"; } || { fail=$((fail+1)); echo "FAIL export good: $got $(head -c 300 "$work/export.b")"; }
summary="$(php -r '$d = json_decode(file_get_contents($argv[1]), true); $b = []; foreach ($d["phone"] as $p) { $b[$p["customerId"]] = $p["balanceMils"] . "/" . $p["state"]; } $i = array_filter($d["installs"], fn($r) => $r["customerId"] === "demo-shop"); echo count($i), " ", $b["demo-phone"] ?? "-", " ", count($d["ledger"]) > 0 ? "ledger" : "none"; foreach ($d["licences"] as $l) { if ($l["customerId"] === "demo-shop") { echo " ", $l["status"], ":", $l["plan"], ":", implode("+", $l["addons"]); } }' "$work/export.b")"
# 3 trial-profile installs of demo-shop, 3 more that checked in with a licence key, a trial code and a kind:profile proof
# (v0.1.72), and 1 whose code proof carried an extra unsigned profile.
[[ "$summary" == "7 23400/ok ledger canceled:team:phone" ]] \
  && { pass=$((pass+1)); echo "ok   the export carries installs, phone balances with their state, the ledger and licences"; } || { fail=$((fail+1)); echo "FAIL export content: $summary"; }
# A licence key or activation code that proved a check-in is in the export as "seen", with what it
# grants and until when: keys BlackArk signs outside Stripe (trials, by hand) show on the board too.
seen="$(php -r '$d = json_decode(file_get_contents($argv[1]), true); $o = []; foreach ($d["licencesSeen"] ?? [] as $r) { if ($r["customerId"] === "demo-shop") { $o[] = $r["kind"] . ":" . $r["plan"] . ":" . implode("+", $r["addons"]) . ":" . ($r["validUntil"] ? "until" : "none") . ":" . ($r["lastSeen"] ? "seen" : "never"); } } sort($o); echo implode(" ", $o);' "$work/export.b")"
[[ "$seen" == "license:team:phone:until:seen trial:team::until:seen" ]] \
  && { pass=$((pass+1)); echo "ok   the export carries the licence keys and activation codes seen at check-in"; } || { fail=$((fail+1)); echo "FAIL licences seen: $seen"; }
! grep -q -e 'owner@shop.example' -e 'owner@gulf.example' -e 'ARK1-' -e 'cus_' -e 'sub_' -e 'cs_test' -e '"CA0' -e '"GR"' -e '"AE"' -e '127.0.0.1' "$work/export.b" \
  && { pass=$((pass+1)); echo "ok   the export has no email, country, licence key, Stripe id, call id or IP"; } || { fail=$((fail+1)); echo "FAIL export leaks: $(grep -o -e 'owner@[a-z.]*' -e 'ARK1-.\{8\}' -e 'cus_[0-9]*' -e 'sub_[0-9]*' "$work/export.b" | head -3)"; }
[[ "$(export_call "$t" "$n" "$(sign_export "$t" "$n" "$want")")" == 409 ]] \
  && { pass=$((pass+1)); echo "ok   the same signed request sent again is refused (replay)"; } || { fail=$((fail+1)); echo "FAIL export replay"; }
cat > "$repo/.checkin-export.$$.ts" <<'TS'
import { checkinExport } from "./infra/control-board/sources";
const [url, secret] = process.argv.slice(2);
const data = await checkinExport({ url, secret }).load();
console.log(`${data.installs.length} ${data.phone.length}`);
const bad = await checkinExport({ url, secret: "a-different-secret-0123456789abcdefgh" }).load().then(() => "read", (e: Error) => e.message);
console.log(bad);
TS
board="$(cd "$repo" && bun .checkin-export.$$.ts "$export_url" "$export_secret" 2>&1)"; rm -f "$repo/.checkin-export.$$.ts"
[[ "$(head -1 <<<"$board")" =~ ^[0-9]+\ [1-9][0-9]*$ && "$(tail -1 <<<"$board")" == "The check-in export answered 403." ]] \
  && { pass=$((pass+1)); echo "ok   the Control Board's own client reads the export, and is refused with a wrong secret"; } || { fail=$((fail+1)); echo "FAIL board client: $board"; }

# Help & support (#149): the app's request, checked against the install's signed profile or code,
# forwarded to the Control Board signed with intake_secret, with the customer's plan.
support="http://127.0.0.1:$port/checkin/support/"
uuid() { php -r 'printf("%04x%04x-%04x-4%03x-a%03x-%012x", random_int(0, 65535), random_int(0, 65535), random_int(0, 65535), random_int(0, 4095), random_int(0, 4095), random_int(0, 281474976710655));'; }
support_body() { # customer install proof-json [subject]
  echo "{\"requestId\":\"$(uuid)\",\"customerId\":\"$1\",\"installId\":\"$2\",\"appVersion\":\"0.1.49\",\"language\":\"el\",\"subject\":\"${4:-Δεν ανοίγει το Gmail}\",\"message\":\"Μετά την ενημέρωση ζητάει ξανά σύνδεση.\",\"urgent\":true,\"diagnostics\":{\"appVersion\":\"0.1.49\",\"os\":\"Windows 11 (x64)\",\"logs\":[\"error mailbox: sign-in refused\"]},\"proof\":$3}"
}
send_support() { curl -s -o "$work/support.out" -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$1" "$support"; }
profile_proof() { php -r '$d = json_decode($argv[1], true); $d["kind"] = "profile"; echo json_encode($d);' "$1"; }
inst=1b2c3d4e-0000-4000-8000-0000000000a1
expect "Help & support refuses GET" 405 "$support"
got="$(send_support "$(support_body demo-shop "$inst" "$(profile_proof "$good")")")"
received="$work/board/received.json"
[[ "$got" == 200 && "$(cat "$work/support.out")" == '{"case":7}' ]] \
  && [[ "$(php -r '$d = json_decode(file_get_contents($argv[1]), true); echo $d["customerId"], " ", $d["plan"], " ", $d["urgent"] ? "urgent" : "normal", " ", $d["subject"], " ", count($d["diagnostics"]["logs"]), " ", array_key_exists("proof", $d) ? "proof!" : "no-proof";' "$received")" == "demo-shop trial urgent Δεν ανοίγει το Gmail 1 no-proof" ]] \
  && { pass=$((pass+1)); echo "ok   a request with the install's signed profile is forwarded, signed, with the plan (trial) and no proof, and the case number comes back"; } || { fail=$((fail+1)); echo "FAIL support forward: $got $(cat "$work/support.out") $(cat "$received" 2>/dev/null | head -c 300)"; }
expect "a profile signed for another customer is refused" 403 -X POST --data "$(support_body demo-shop "$inst" "$(profile_proof "$other")")" "$support"
expect "a profile signed with another key is refused" 403 -X POST --data "$(support_body demo-shop "$inst" "$(profile_proof "$wrong")")" "$support"
expect "no proof at all is refused" 403 -X POST --data "$(support_body demo-shop "$inst" '{}')" "$support"
# demo-phone's subscription gets its plan from its first invoice, as every bought licence does (a row
# with no plan is not a licence: Security Engineer, 5 Dec 2026, M2).
send_event '{"id":"evt_p_plan","type":"invoice.paid","data":{"object":{"subscription":"sub_2","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":4102444800}}]}}}}' >/dev/null
# A licence key for demo-phone, signed with the test licence key, as license-keygen's key would be.
licence="$(php -r '$p = rtrim(strtr(base64_encode(json_encode(["v" => 1, "action" => "license", "customer" => "demo-phone", "nonce" => "n1", "issuedAt" => "2026-11-18T00:00:00Z", "plan" => "team", "seats" => 1, "validUntil" => "2099-01-01T00:00:00Z"])), "+/", "-_"), "="); $s = rtrim(strtr(base64_encode(sodium_crypto_sign_detached($p, base64_decode($argv[1]))), "+/", "-_"), "="); echo json_encode(["kind" => "code", "payload" => $p, "signature" => $s]);' "$license_secret")"
got="$(send_support "$(support_body demo-phone 1b2c3d4e-0000-4000-8000-0000000000a2 "$licence")")"
[[ "$got" == 200 && "$(php -r 'echo json_decode(file_get_contents($argv[1]), true)["plan"];' "$received")" == paid ]] \
  && { pass=$((pass+1)); echo "ok   a request with the install's licence key is forwarded as paid (an active licence is on file)"; } || { fail=$((fail+1)); echo "FAIL support licence: $got $(cat "$work/support.out")"; }
forged="$(php -r '$d = json_decode($argv[1], true); $d["signature"] = rtrim(strtr(base64_encode(random_bytes(64)), "+/", "-_"), "="); echo json_encode($d);' "$licence")"
expect "a licence key with a forged signature is refused" 403 -X POST --data "$(support_body demo-phone 1b2c3d4e-0000-4000-8000-0000000000a2 "$forged")" "$support"
expect "a licence key for another customer is refused" 403 -X POST --data "$(support_body demo-shop 1b2c3d4e-0000-4000-8000-0000000000a2 "$licence")" "$support"
expect "when the board cannot take it, the app is told to send it again" 502 -X POST --data "$(support_body demo-shop "$inst" "$(profile_proof "$good")" board-down)" "$support"
expect "not a support request" 400 -X POST --data '{"customerId":"demo-shop"}' "$support"
for _ in $(seq 1 8); do send_support "$(support_body demo-shop "$inst" "$(profile_proof "$good")")" >/dev/null; done
expect "the 11th request from one install in a day is refused" 429 -X POST --data "$(support_body demo-shop "$inst" "$(profile_proof "$good")")" "$support"

# Before activation (Amgad, 23 Nov): no proof, customer "unverified", 3 a day per install and per address.
unverified_body() { # install [extra-json-fields]
  echo "{\"requestId\":\"$(uuid)\",\"customerId\":\"unverified\",\"installId\":\"$1\",\"appVersion\":\"0.1.52\",\"language\":\"en\",\"subject\":\"I cannot activate\",\"message\":\"The code is refused.\",\"urgent\":false,\"diagnostics\":null,\"proof\":null${2:-}}"
}
fresh=1b2c3d4e-0000-4000-8000-0000000000b1
got="$(send_support "$(unverified_body "$fresh" ',"contactEmail":"maria@example.com"')")"
[[ "$got" == 200 && "$(php -r '$d = json_decode(file_get_contents($argv[1]), true); echo $d["customerId"], " ", $d["plan"], " ", $d["contactEmail"], " ", array_key_exists("proof", $d) ? "proof!" : "no-proof";' "$received")" == "unverified none maria@example.com no-proof" ]] \
  && { pass=$((pass+1)); echo "ok   before activation: a request with no proof is forwarded as customer unverified, plan none, with the contact address"; } || { fail=$((fail+1)); echo "FAIL unverified forward: $got $(cat "$work/support.out") $(head -c 300 "$received")"; }
expect "an unverified request with any proof is refused (proof means a customer is named)" 400 -X POST --data "$(support_body unverified "$fresh" "$(profile_proof "$good")")" "$support"
expect "a contact address on a signed request is refused" 400 -X POST --data "$(php -r '$d = json_decode($argv[1], true); $d["contactEmail"] = "a@b.cd"; echo json_encode($d);' "$(support_body demo-phone 1b2c3d4e-0000-4000-8000-0000000000a2 "$licence")")" "$support"
# Once activated, the signed-in person's own address goes with the request, so the answer reaches them
# by email too (Amgad's test, 15 Dec 2026); never on an unverified one, and only a real address.
got="$(send_support "$(php -r '$d = json_decode($argv[1], true); $d["replyEmail"] = "amgad@shop.example"; echo json_encode($d);' "$(support_body demo-phone 1b2c3d4e-0000-4000-8000-0000000000a3 "$licence")")")"
[[ "$got" == 200 && "$(php -r '$d = json_decode(file_get_contents($argv[1]), true); echo $d["replyEmail"] ?? "none", " ", array_key_exists("contactEmail", $d) ? "contact!" : "no-contact";' "$received")" == "amgad@shop.example no-contact" ]] \
  && { pass=$((pass+1)); echo "ok   a signed request carries the person's own address on to the board"; } || { fail=$((fail+1)); echo "FAIL reply address forward: $got $(cat "$work/support.out")"; }
expect "a reply address on an unverified request is refused" 400 -X POST --data "$(unverified_body "$fresh" ',"replyEmail":"a@b.cd"')" "$support"
expect "a reply address that is not one is refused" 400 -X POST --data "$(php -r '$d = json_decode($argv[1], true); $d["replyEmail"] = "a@b.cd\r\nBcc: x@y.z"; echo json_encode($d);' "$(support_body demo-phone 1b2c3d4e-0000-4000-8000-0000000000a4 "$licence")")" "$support"
expect "a contact address that is not one is refused" 400 -X POST --data "$(unverified_body "$fresh" ',"contactEmail":"a@b.cd\r\nBcc: x@y.z"')" "$support"
expect "a customer id with no proof is still refused" 403 -X POST --data "$(support_body demo-shop "$fresh" null)" "$support"
send_support "$(unverified_body "$fresh")" >/dev/null; send_support "$(unverified_body "$fresh")" >/dev/null
expect "the 4th unverified request from one install in a day is refused" 429 -X POST --data "$(unverified_body "$fresh")" "$support"
expect "and from the same address, a new install is refused too" 429 -X POST --data "$(unverified_body 1b2c3d4e-0000-4000-8000-0000000000b2)" "$support"
got="$(send_support "$(support_body demo-phone 1b2c3d4e-0000-4000-8000-0000000000a2 "$licence")")"
[[ "$got" == 200 ]] && { pass=$((pass+1)); echo "ok   a signed install from that address still gets through (its own limit is 10)"; } || { fail=$((fail+1)); echo "FAIL signed after unverified: $got"; }
[[ "$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT COUNT(*) FROM support_unverified")->fetchColumn(), " ", $db->query("SELECT COUNT(*) FROM support_unverified WHERE address_hash LIKE \"%127.0.0.1%\" OR length(address_hash) <> 64")->fetchColumn();' "$work/checkin/data/checkins.sqlite")" == "3 0" ]] \
  && { pass=$((pass+1)); echo "ok   the address is kept only as a keyed hash"; } || { fail=$((fail+1)); echo "FAIL address stored"; }

# BlackArk's replies for the app (Gap 3): the same proof as a request, then the board's answer, trimmed.
replies_url="http://127.0.0.1:$port/checkin/support/replies/"
replied=1b2c3d4e-0000-4000-8000-0000000000c1
ask_replies() { curl -s -o "$work/replies.out" -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$1" "$replies_url"; }
expect "replies refuse GET" 405 "$replies_url"
got="$(ask_replies "{\"customerId\":\"unverified\",\"installId\":\"$replied\",\"proof\":null}")"
[[ "$got" == 200 && "$(cat "$work/replies.out")" == '{"cases":[{"case":9,"subject":"Δεν ανοίγει","status":"waiting","openedAt":"2026-11-24T10:00:00.000Z","replies":[{"at":"2026-11-24T11:00:00.000Z","language":"el","text":"Δοκιμάστε ξανά.","english":"Please try again."}]}]}' \
  && "$(cat "$work/board/replies.json")" == "{\"customerId\":\"unverified\",\"installId\":\"$replied\"}" ]] \
  && { pass=$((pass+1)); echo "ok   before activation: an install's replies come back from the board, without anything the app does not show"; } || { fail=$((fail+1)); echo "FAIL replies unverified: $got $(cat "$work/replies.out")"; }
got="$(ask_replies "{\"customerId\":\"demo-shop\",\"installId\":\"$inst\",\"proof\":$(profile_proof "$good")}")"
[[ "$got" == 200 && "$(cat "$work/replies.out")" == '{"cases":[]}' && "$(cat "$work/board/replies.json")" == "{\"customerId\":\"demo-shop\",\"installId\":\"$inst\"}" ]] \
  && { pass=$((pass+1)); echo "ok   with the install's signed profile, the board is asked for that customer and install only"; } || { fail=$((fail+1)); echo "FAIL replies signed: $got $(cat "$work/replies.out")"; }
expect "replies with a profile signed for another customer are refused" 403 -X POST --data "{\"customerId\":\"demo-shop\",\"installId\":\"$inst\",\"proof\":$(profile_proof "$other")}" "$replies_url"
expect "replies for a customer with no proof are refused" 403 -X POST --data "{\"customerId\":\"demo-shop\",\"installId\":\"$inst\",\"proof\":null}" "$replies_url"
expect "replies: unverified with a proof is refused" 400 -X POST --data "{\"customerId\":\"unverified\",\"installId\":\"$inst\",\"proof\":$(profile_proof "$good")}" "$replies_url"
expect "replies: an install id that is not one is refused" 400 -X POST --data '{"customerId":"unverified","installId":"../x","proof":null}' "$replies_url"
for _ in $(seq 1 59); do ask_replies "{\"customerId\":\"unverified\",\"installId\":\"$replied\",\"proof\":null}" >/dev/null; done
expect "the 61st replies request from one install in an hour is refused" 429 -X POST --data "{\"customerId\":\"unverified\",\"installId\":\"$replied\",\"proof\":null}" "$replies_url"
[[ "$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo implode(",", array_column($db->query("PRAGMA table_info(support_reply_reads)")->fetchAll(), "name"));' "$work/checkin/data/checkins.sqlite")" == "install_id,at" ]] \
  && { pass=$((pass+1)); echo "ok   replies keep only the install id and the time, never the address"; } || { fail=$((fail+1)); echo "FAIL replies store more than install id and time"; }

# The live support chat (19 and 22 Dec 2026): the same proof as a request, and only with 24/7 support paid.
chat_url="http://127.0.0.1:$port/checkin/support/chat/"
person="$(printf 'a%.0s' $(seq 64))"
chat_body() { printf '{"customerId":"%s","installId":"%s","person":"%s","language":"el","appVersion":"0.1.78","proof":%s,"message":%s}' "$1" "$2" "$person" "$3" "$4"; }
chat_msg() { printf '{"id":"5e6f7a8b-0000-4000-8000-0000000000d1","text":"%s"}' "$1"; }
ask_chat() { curl -s -o "$work/chat.out" -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$1" "$chat_url"; }
chat_proof="$(profile_proof "$good")"
expect "the chat refuses GET" 405 "$chat_url"
expect "a chat with a profile signed for another customer is refused" 403 -X POST --data "$(chat_body demo-shop "$inst" "$(profile_proof "$other")" null)" "$chat_url"
expect "a chat for a customer with no proof is refused" 403 -X POST --data "$(chat_body demo-shop "$inst" null null)" "$chat_url"
expect "a chat before activation is refused" 403 -X POST --data "$(chat_body unverified "$inst" null null)" "$chat_url"
expect "a chat: an empty message is refused" 400 -X POST --data "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg '  ')")" "$chat_url"
[[ ! -e "$work/board/chat.json" ]] && { pass=$((pass+1)); echo "ok   none of them reached the board"; } || { fail=$((fail+1)); echo "FAIL a refused chat reached the board"; }
expect "a new chat without 24/7 support is refused" 402 -X POST --data "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg hello)")" "$chat_url"
grep -q '"open":false,"handOver":false,"message":null' "$work/board/chat.json" && ! grep -q hello "$work/board/chat.json" \
  && { pass=$((pass+1)); echo "ok   and the message never reaches the board"; } || { fail=$((fail+1)); echo "FAIL a refused message reached the board: $(cat "$work/board/chat.json")"; }
touch "$work/board/with_person"
[[ "$(ask_chat "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg hello)")")" == 200 ]] && grep -q '"open":false,"handOver":false,"message":{"id":"5e6f7a8b-0000-4000-8000-0000000000d1","text":"hello"}' "$work/board/chat.json" \
  && { pass=$((pass+1)); echo "ok   without 24/7 support the customer still writes to the person who has their chat"; } || { fail=$((fail+1)); echo "FAIL chat with a person: $(cat "$work/chat.out") $(cat "$work/board/chat.json")"; }
rm -f "$work/board/with_person"

# The Control Board's off-site audit copy (#149): signed, append-only, only a batch that continues
# the chain; driven by the board's own client (cron.ts) against a throwaway board store.
copy_url="http://127.0.0.1:$port/checkin/audit-copy/"
expect "the audit copy refuses GET" 405 "$copy_url"
expect "the audit copy refuses an unsigned request" 403 -X POST --data '{"prevHash":"0","entries":[]}' "$copy_url"
mkdir -p "$work/boardstore"
cat > "$repo/.checkin-audit-copy.$$.ts" <<'TS'
import { appendAudit, type AuditRow, rowHash } from "./infra/control-board/audit";
import { blackarkCopy, copyAudit, signCopy } from "./infra/control-board/cron";
import { openLocalStore } from "./infra/control-board/sql-sqlite";
const [url, secret, dir] = process.argv.slice(2) as [string, string, string];
const sql = await openLocalStore(`${dir}/board.sqlite`);
const copy = blackarkCopy({ url, secret });
const add = (detail: string | null, target = "customer:demo-shop") =>
  appendAudit(sql, { actor: "maria", role: "support", action: "view", target, outcome: "ok", detail }, Date.now());
// Text that JSON writes differently in many places: Greek, a slash, quotes, a newline, U+2028, a tab.
await add("Δεν ανοίγει / \"Gmail\"\nline next\ttab");
for (let i = 0; i < 4; i++) await add(null, `customer:c${i}`);
const say = (line: string) => console.log(line);
say(`first ${await copyAudit(sql, copy, Date.now())}`);
say(`again ${await copyAudit(sql, copy, Date.now())}`);
await add("later");
await add(null);
say(`new ${await copyAudit(sql, copy, Date.now())}`);
const rows = await sql.all<AuditRow>("SELECT * FROM audit ORDER BY id");
const post = async (batch: unknown, nonce = crypto.randomUUID().replaceAll("-", "")) => {
  const body = JSON.stringify(batch);
  const time = String(Math.floor(Date.now() / 1000));
  const response = await fetch(url, {
    method: "POST",
    headers: { "x-ark-time": time, "x-ark-nonce": nonce, "x-ark-signature": signCopy(secret, time, nonce, body) },
    body,
  });
  return `${response.status} ${await response.text()}`;
};
// The board lost an answer and sends a batch again, overlapping what is kept: taken, nothing doubled.
say(`resend ${await post({ prevHash: (rows[1] as AuditRow).hash, entries: rows.slice(2) })}`);
// Entry 3 rewritten, its chain recomputed so it looks valid on its own: refused.
const prev = (rows[1] as AuditRow).hash;
const forged = { ...(rows[2] as AuditRow), actor: "someone-else" };
forged.hash = rowHash(prev, forged);
say(`rewrite ${(await post({ prevHash: prev, entries: [forged] })).split(" ")[0]}`);
say(`gap ${(await post({ prevHash: (rows[1] as AuditRow).hash, entries: rows.slice(3) })).split(" ")[0]}`);
say(`unknown ${(await post({ prevHash: "a".repeat(64), entries: [] })).split(" ")[0]}`);
const nonce = "replay-nonce-0123456789";
await post({ prevHash: (rows.at(-1) as AuditRow).hash, entries: [] }, nonce);
say(`replay ${(await post({ prevHash: (rows.at(-1) as AuditRow).hash, entries: [] }, nonce)).split(" ")[0]}`);
const other = blackarkCopy({ url, secret: "a-different-secret-0123456789abcdefgh" });
await add(null);
say(`wrong-secret ${await copyAudit(sql, other, Date.now()).then(String, (e: Error) => e.message)}`);
TS
copied="$(cd "$repo" && bun .checkin-audit-copy.$$.ts "$copy_url" 'audit-copy-secret-for-tests-0123456789abcdef' "$work/boardstore" 2>&1)"; rm -f "$repo/.checkin-audit-copy.$$.ts"
line() { grep "^$1 " <<<"$copied" | head -1 | cut -d' ' -f2-; }
[[ "$(line first)" == 5 && "$(line again)" == 0 && "$(line new)" == 2 ]] \
  && { pass=$((pass+1)); echo "ok   the board's client copies its entries (Greek, quotes, newlines and all), then only what is new"; } || { fail=$((fail+1)); echo "FAIL audit copy client: $copied"; }
[[ "$(line resend)" == '200 {"stored":0,"lastId":7}' ]] \
  && { pass=$((pass+1)); echo "ok   a batch sent again over what is kept is taken, and nothing is doubled"; } || { fail=$((fail+1)); echo "FAIL audit copy resend: $(line resend)"; }
[[ "$(line rewrite)" == 409 && "$(line gap)" == 409 && "$(line unknown)" == 409 ]] \
  && { pass=$((pass+1)); echo "ok   a rewritten entry, a gap, and a batch that does not continue the copy are refused (409)"; } || { fail=$((fail+1)); echo "FAIL audit copy refusals: $copied"; }
[[ "$(line replay)" == 409 ]] \
  && { pass=$((pass+1)); echo "ok   the same signed batch sent again is refused (replay)"; } || { fail=$((fail+1)); echo "FAIL audit copy replay: $(line replay)"; }
[[ "$(line wrong-secret)" == "The audit copy answered 403." ]] \
  && { pass=$((pass+1)); echo "ok   a batch signed with another secret is refused"; } || { fail=$((fail+1)); echo "FAIL audit copy secret: $(line wrong-secret)"; }
kept="$(php -r '$db = new PDO("sqlite:" . $argv[1]); $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION); $n = $db->query("SELECT COUNT(*) FROM audit_copy")->fetchColumn(); $out = [$n]; foreach (["UPDATE audit_copy SET actor = 1", "DELETE FROM audit_copy"] as $q) { try { $db->exec($q); $out[] = "changed"; } catch (PDOException $e) { $out[] = str_contains($e->getMessage(), "append-only") ? "refused" : "error"; } } echo implode(" ", $out);' "$work/checkin/data/checkins.sqlite")"
[[ "$kept" == "7 refused refused" ]] \
  && { pass=$((pass+1)); echo "ok   the copy keeps 7 entries, and the database refuses to change or remove one"; } || { fail=$((fail+1)); echo "FAIL audit copy store: $kept"; }

# Counts-only check-in fields (#149, v0.1.49): accepted, stored, exported; nothing else is.
counts='{"customerId":"demo-clinic","installId":"2c3d4e5f-0000-4000-8000-0000000000c1","version":"0.1.49","status":"trial","daysLeft":20,"employees":4,"people":5,"activePeople7d":3,"conversations7d":41,"phoneLine":true,"os":"windows"}'
[[ "$(post "$counts")" == 204 ]] && { pass=$((pass+1)); echo "ok   a v0.1.49 check-in with counts is stored (204)"; } || { fail=$((fail+1)); echo "FAIL counts check-in"; }
bad_counts() { echo "${counts/2c3d4e5f-0000-4000-8000-0000000000c1/2c3d4e5f-0000-4000-8000-0000000000c2}" | sed "s/$1/$2/"; }
expect "more people active than people is refused" 400 -X POST -H 'content-type: application/json' --data "$(bad_counts '"activePeople7d":3' '"activePeople7d":9')" "$url"
expect "an unknown system is refused" 400 -X POST -H 'content-type: application/json' --data "$(bad_counts '"os":"windows"' '"os":"beos"')" "$url"
expect "a phone line that is not true or false is refused" 400 -X POST -H 'content-type: application/json' --data "$(bad_counts '"phoneLine":true' '"phoneLine":"yes"')" "$url"
expect "a name is still refused" 400 -X POST -H 'content-type: application/json' --data "$(bad_counts '"os":"windows"' '"os":"windows","name":"Maria"')" "$url"
t="$(date +%s)"; n="nonce-$(php -r 'echo bin2hex(random_bytes(8));')"
export_call "$t" "$n" "$(sign_export "$t" "$n" "$want")" >/dev/null
row="$(php -r '$d = json_decode(file_get_contents($argv[1]), true); foreach ($d["installs"] as $i) { if ($i["installId"] === $argv[2]) { echo json_encode([$i["people"], $i["activePeople7d"], $i["conversations7d"], $i["phoneLine"], $i["os"]]); } }' "$work/export.b" 2c3d4e5f-0000-4000-8000-0000000000c1)"
old="$(php -r '$d = json_decode(file_get_contents($argv[1]), true); foreach ($d["installs"] as $i) { if ($i["installId"] === $argv[2]) { echo json_encode([$i["people"], $i["os"]]); } }' "$work/export.b" 6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b)"
[[ "$row" == '[5,3,41,true,"windows"]' && "$old" == '[null,null]' ]] \
  && { pass=$((pass+1)); echo "ok   the export carries the counts, and none for an older install"; } || { fail=$((fail+1)); echo "FAIL counts export: $row / $old"; }

# Ark Team tiers (v0.1.49): the price table's max_agents, signed into the key; a tier switch or a seat
# change in the portal re-signs at once; the old EUR 100 price is 5 agents; an unknown price changes
# nothing; a failed payment stops new keys until the next paid invoice.
key_of() { # customer -> the latest active key's payload as JSON, "none" if there is none
  php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->prepare("SELECT license_key FROM licenses WHERE customer_id = ? AND status = \"active\" ORDER BY updated_at DESC LIMIT 1"); $q->execute([$argv[2]]); $k = $q->fetchColumn(); if (!$k) { echo "none"; exit; } [$p, $s] = explode(".", substr($k, 5)); $ok = sodium_crypto_sign_verify_detached(base64_decode(strtr($s, "-_", "+/")), $p, base64_decode($argv[3])); $d = json_decode(base64_decode(strtr($p, "-_", "+/")), true); echo $ok ? json_encode([$d["plan"], $d["seats"], $d["maxAgents"] ?? null, $d["validUntil"]]) : "badsig";' "$work/checkin/data/checkins.sqlite" "$1" "$license_public"
}
nonce_of() { php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->prepare("SELECT license_key FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC LIMIT 1"); $q->execute([$argv[2]]); [$p] = explode(".", substr((string) $q->fetchColumn(), 5)); echo json_decode(base64_decode(strtr($p, "-_", "+/")), true)["nonce"] ?? "";' "$work/checkin/data/checkins.sqlite" "$1"; }
until_of() { php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->prepare("SELECT valid_until FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC LIMIT 1"); $q->execute([$argv[2]]); echo $q->fetchColumn();' "$work/checkin/data/checkins.sqlite" "$1"; }
tend=$(( $(date +%s) + 30*86400 ))
want_until="$(php -r 'echo gmdate("Y-m-d\TH:i:s\Z", (int) $argv[1] + 7 * 86400);' "$tend")"
send_event '{"id":"evt_tier1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_tier1","client_reference_id":"demo-tier","customer":"cus_9","subscription":"sub_9"}}}' >/dev/null
send_event '{"id":"evt_tier2","type":"invoice.paid","data":{"object":{"subscription":"sub_9","lines":{"data":[{"price":{"id":"price_tier10"},"quantity":3,"period":{"end":'"$tend"'}}]}}}}' >/dev/null
[[ "$(key_of demo-tier)" == '["team",3,10,"'"$want_until"'"]' ]] \
  && { pass=$((pass+1)); echo "ok   a paid 10-agent tier with 3 seats signs team, 3 seats, maxAgents 10"; } || { fail=$((fail+1)); echo "FAIL tier key: $(key_of demo-tier)"; }
before="$(nonce_of demo-tier)"
switch='{"id":"evt_tier3","type":"customer.subscription.updated","data":{"object":{"id":"sub_9","object":"subscription","status":"active","customer":"cus_9","items":{"data":[{"price":{"id":"price_tier20"},"quantity":3,"current_period_end":'"$tend"'}]}}}}'
[[ "$(send_event "$switch")" == 200 && "$(key_of demo-tier)" == '["team",3,20,"'"$want_until"'"]' && "$(nonce_of demo-tier)" != "$before" ]] \
  && { pass=$((pass+1)); echo "ok   a tier switch in the portal signs a new key at once, maxAgents 20, same period"; } || { fail=$((fail+1)); echo "FAIL tier switch: $(key_of demo-tier)"; }
got="$(curl -s -X POST --data '{"customerId":"demo-tier","installId":"5b0c2f9e-1d4a-4c8e-9f3b-7a6d2e1c0b9a","nonce":"'"$before"'","validUntil":"'"$(until_of demo-tier)"'"}' "$renew")"
grep -q '"key":"ARK1-' <<<"$got" && { pass=$((pass+1)); echo "ok   renewal hands the switched key to an install whose key has the same end but another nonce"; } || { fail=$((fail+1)); echo "FAIL renew after switch: $got"; }
got="$(curl -s -X POST --data '{"customerId":"demo-tier","nonce":"'"$(nonce_of demo-tier)"'","validUntil":"'"$(until_of demo-tier)"'"}' "$renew")"
[[ "$got" == '{}' ]] && { pass=$((pass+1)); echo "ok   and nothing to the install that already has it"; } || { fail=$((fail+1)); echo "FAIL renew same key: $got"; }
seats='{"id":"evt_tier4","type":"customer.subscription.updated","data":{"object":{"id":"sub_9","object":"subscription","status":"active","customer":"cus_9","items":{"data":[{"price":{"id":"price_tier20"},"quantity":5,"current_period_end":'"$tend"'}]}}}}'
[[ "$(send_event "$seats")" == 200 && "$(key_of demo-tier)" == '["team",5,20,"'"$want_until"'"]' ]] \
  && { pass=$((pass+1)); echo "ok   a seat change signs a new key with 5 seats"; } || { fail=$((fail+1)); echo "FAIL seat change: $(key_of demo-tier)"; }
before="$(nonce_of demo-tier)"
unknown='{"id":"evt_tier5","type":"customer.subscription.updated","data":{"object":{"id":"sub_9","object":"subscription","status":"active","customer":"cus_9","items":{"data":[{"price":{"id":"price_nobody_knows"},"quantity":9,"current_period_end":'"$tend"'}]}}}}'
answer="$(t="$(date +%s)"; curl -s -X POST -H "stripe-signature: t=$t,v1=$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2], "whsec_test");' "$t" "$unknown")" --data "$unknown" "$stripe")"
[[ "$answer" == *"price table"* && "$(key_of demo-tier)" == '["team",5,20,"'"$want_until"'"]' && "$(nonce_of demo-tier)" == "$before" ]] \
  && { pass=$((pass+1)); echo "ok   an unknown price changes nothing and says so"; } || { fail=$((fail+1)); echo "FAIL unknown price: $answer $(key_of demo-tier)"; }
send_event '{"id":"evt_old1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_old1","client_reference_id":"demo-old","customer":"cus_8","subscription":"sub_8"}}}' >/dev/null
send_event '{"id":"evt_old2","type":"invoice.paid","data":{"object":{"subscription":"sub_8","lines":{"data":[{"price":{"id":"price_team"},"quantity":2,"period":{"end":'"$tend"'}}]}}}}' >/dev/null
[[ "$(key_of demo-old)" == '["team",2,5,"'"$want_until"'"]' ]] \
  && { pass=$((pass+1)); echo "ok   the old EUR 100 price signs as the 5-agent tier"; } || { fail=$((fail+1)); echo "FAIL old price: $(key_of demo-old)"; }
before="$(nonce_of demo-old)"
send_event '{"id":"evt_old3","type":"invoice.payment_failed","data":{"object":{"subscription":"sub_8"}}}' >/dev/null
send_event '{"id":"evt_old4","type":"customer.subscription.updated","data":{"object":{"id":"sub_8","object":"subscription","status":"past_due","customer":"cus_8","items":{"data":[{"price":{"id":"price_tier10"},"quantity":2,"current_period_end":'"$tend"'}]}}}}' >/dev/null
[[ "$(nonce_of demo-old)" == "$before" && "$(key_of demo-old)" == none ]] \
  && { pass=$((pass+1)); echo "ok   after a failed payment no new key is signed, and renewal hands out none"; } || { fail=$((fail+1)); echo "FAIL payment failed: $(key_of demo-old)"; }
send_event '{"id":"evt_old5","type":"invoice.paid","data":{"object":{"subscription":"sub_8","lines":{"data":[{"price":{"id":"price_tier10"},"quantity":2,"period":{"end":'"$tend"'}}]}}}}' >/dev/null
[[ "$(key_of demo-old)" == '["team",2,10,"'"$want_until"'"]' ]] \
  && { pass=$((pass+1)); echo "ok   the next paid invoice brings it back, on the tier it is on now"; } || { fail=$((fail+1)); echo "FAIL after paid: $(key_of demo-old)"; }
send_event '{"id":"evt_old6","type":"customer.subscription.deleted","data":{"object":{"id":"sub_8"}}}' >/dev/null
[[ "$(key_of demo-old)" == none ]] && { pass=$((pass+1)); echo "ok   a deleted subscription gets no more keys"; } || { fail=$((fail+1)); echo "FAIL deleted: $(key_of demo-old)"; }
# Somebody else buys under a paying customer's id (security assessment of 26 Nov): held, no key.
send_event '{"id":"evt_imp1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_impostor1","client_reference_id":"demo-tier","customer":"cus_evil","subscription":"sub_evil"}}}' >/dev/null
send_event '{"id":"evt_imp2","type":"invoice.paid","data":{"object":{"subscription":"sub_evil","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$tend"'}}]}}}}' >/dev/null
held_row="$(php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->query("SELECT held, license_key FROM licenses WHERE subscription_id = \"sub_evil\""); $r = $q->fetch(); echo $r["held"] . ":" . ($r["license_key"] ?? "none");' "$work/checkin/data/checkins.sqlite")"
held_page="$(curl -s "http://127.0.0.1:$port/checkin/key/?session_id=cs_test_impostor1")"
[[ "$held_row" == "1:none" ]] && grep -q 'already belongs to another account' <<<"$held_page" && ! grep -q 'ARK1-' <<<"$held_page" \
  && [[ -n "$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT license_key FROM licenses WHERE subscription_id = \"sub_9\"")->fetchColumn();' "$work/checkin/data/checkins.sqlite")" ]] \
  && { pass=$((pass+1)); echo "ok   a purchase under a customer id another Stripe customer pays for is held: no key, and the page says why"; } || { fail=$((fail+1)); echo "FAIL held purchase: $held_row"; }
send_event '{"id":"evt_own1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_own1","client_reference_id":"demo-tier","customer":"cus_9","subscription":"sub_9b"}}}' >/dev/null
send_event '{"id":"evt_own2","type":"invoice.paid","data":{"object":{"subscription":"sub_9b","lines":{"data":[{"price":{"id":"price_phone"},"quantity":1,"period":{"end":'"$tend"'}},{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$tend"'}}]}}}}' >/dev/null
own_row="$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT held FROM licenses WHERE subscription_id = \"sub_9b\"")->fetchColumn();' "$work/checkin/data/checkins.sqlite")"
[[ "$own_row" == "0" ]] && { pass=$((pass+1)); echo "ok   the same Stripe customer buying again under its own id is not held"; } || { fail=$((fail+1)); echo "FAIL own purchase held: $own_row"; }
cat > "$repo/.checkin-tier.$$.ts" <<'TS'
import { readActivationCode } from "./shared/activation";
const read = readActivationCode(process.argv[2] ?? "");
console.log(read.code.action === "license" ? `${read.code.seats}x${read.code.maxAgents}` : "no");
TS
tierkey="$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT license_key FROM licenses WHERE customer_id = \"demo-tier\"")->fetchColumn();' "$work/checkin/data/checkins.sqlite")"
read_back="$(cd "$repo" && bun .checkin-tier.$$.ts "$tierkey")"; rm -f "$repo/.checkin-tier.$$.ts"
[[ "$read_back" == "5x20" ]] && { pass=$((pass+1)); echo "ok   the app reads the signed tier: 5 seats x 20"; } || { fail=$((fail+1)); echo "FAIL app read: $read_back"; }

# The buy page lets the customer choose the tier (v0.1.49), in Greek and English, per seat.
choose="$(curl -s "$buy?customer=demo-buy&phone=1")"
grep -q 'tier=5&amp;phone=1' <<<"$choose" && grep -q 'tier=10&amp;phone=1' <<<"$choose" && grep -q 'tier=20&amp;phone=1' <<<"$choose" \
  && grep -q '€140' <<<"$choose" && grep -q '€200' <<<"$choose" && grep -q 'ανά άτομο' <<<"$choose" && grep -q 'per person a month' <<<"$choose" \
  && ! grep -q 'price_' <<<"$choose" \
  && { pass=$((pass+1)); echo "ok   without a tier the buy page offers 5, 10 and 20 with their prices per person, in both languages"; } || { fail=$((fail+1)); echo "FAIL tier choice page"; }
[[ "$(location "$buy?customer=demo-buy&tier=10")" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && grep -q 'price%5D=price_tier10' <(last) && ! grep -q 'price_team' <(last) && ! grep -q 'price_phone' <(last) \
  && grep -q 'adjustable_quantity%5D%5Benabled%5D=true' <(last) \
  && { pass=$((pass+1)); echo "ok   the 10 tier opens a checkout with its own price, the seats adjustable"; } || { fail=$((fail+1)); echo "FAIL tier checkout: $(last)"; }
[[ "$(location "$buy?customer=demo-buy&tier=20&phone=1")" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && grep -q 'price%5D=price_tier20' <(last) && grep -q 'price%5D=price_phone' <(last) && grep -q 'price%5D=price_block5h' <(last) \
  && { pass=$((pass+1)); echo "ok   the 20 tier with the phone add-on and its first €23.40 block"; } || { fail=$((fail+1)); echo "FAIL tier + phone: $(last)"; }
expect "a tier that is not sold is refused" 400 "$buy?customer=demo-buy&tier=15"

# ArkAgent, one digital employee for EUR 50 a month (Amgad, 4 Dec 2026): offered beside Ark Team's
# tiers, bought on its own price, and signed as the agent plan, with no Ark Team tier in the key.
grep -q 'plan=agent&amp;phone=1' <<<"$choose" && grep -q '€50' <<<"$choose" && grep -q '1 ψηφιακός υπάλληλος' <<<"$choose" && grep -q '1 digital employee' <<<"$choose" \
  && { pass=$((pass+1)); echo "ok   the buy page also offers ArkAgent, one digital employee for €50, in both languages"; } || { fail=$((fail+1)); echo "FAIL ArkAgent on the choice page"; }
[[ "$(location "$buy?customer=demo-agent&plan=agent")" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && grep -q 'price%5D=price_agent' <(last) && ! grep -q 'price_team' <(last) && ! grep -q 'adjustable_quantity' <(last) \
  && { pass=$((pass+1)); echo "ok   ArkAgent opens a checkout on its own price, for one person"; } || { fail=$((fail+1)); echo "FAIL ArkAgent checkout: $(last)"; }
[[ "$(location "$buy?customer=demo-agent&plan=agent&phone=1")" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && grep -q 'price%5D=price_agent' <(last) && grep -q 'price%5D=price_phone' <(last) \
  && { pass=$((pass+1)); echo "ok   ArkAgent with the phone add-on"; } || { fail=$((fail+1)); echo "FAIL ArkAgent + phone: $(last)"; }
expect "a plan that is not sold is refused" 400 "$buy?customer=demo-agent&plan=enterprise"
send_event '{"id":"evt_agent1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_agent0001","client_reference_id":"demo-agent","customer":"cus_a","subscription":"sub_agent","metadata":{"kind":"subscription","proven":"1"}}}}' >/dev/null
send_event '{"id":"evt_agent2","type":"invoice.paid","data":{"object":{"subscription":"sub_agent","lines":{"data":[{"price":{"id":"price_agent"},"quantity":1,"period":{"end":4102444800}}]}}}}' >/dev/null
row="$(php -r '$db = new PDO("sqlite:" . $argv[1]); $r = $db->query("SELECT plan, seats, max_agents, license_key FROM licenses WHERE subscription_id = \"sub_agent\"")->fetch(PDO::FETCH_ASSOC); echo $r ? $r["plan"] . ":" . $r["seats"] . ":" . var_export($r["max_agents"], true) . ":" . ($r["license_key"] ? "key" : "none") : "missing";' "$work/checkin/data/checkins.sqlite")"
[[ "$row" == "agent:1:NULL:key" ]] && { pass=$((pass+1)); echo "ok   a paid ArkAgent is signed as the agent plan, one seat, with no Ark Team tier"; } || { fail=$((fail+1)); echo "FAIL ArkAgent licence: $row"; }

# Phone usage to Stripe's meters (v0.1.49): one event per part, whole minutes, an identifier from the
# call and the part so a retry never counts twice; never in the way of the call or the balance.
meter_sent() { grep '^/fakestripe/v1/billing/meter_events ' "$work/fake/sent.log" || true; }
waiting() { php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT COUNT(*) FROM meter_events WHERE sent_at IS NULL AND customer_id = " . $db->quote($argv[2]))->fetchColumn();' "$work/checkin/data/checkins.sqlite" "$1"; }
mcall() { echo "{\"action\":\"charge\",\"customerId\":\"$1\",\"callId\":\"CA$(printf '%032d' "$2")\",\"parts\":$3}"; }
send_event '{"id":"evt_m1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_meter1","client_reference_id":"demo-meter","customer":"cus_7","subscription":"sub_7","payment_status":"paid","metadata":{"proven":"1","kind":"subscription","phone_blocks":"1"}}}}' >/dev/null
touch "$work/fake/meter_down"
got="$(relay_call "$(mcall demo-meter 71 '[{"kind":"incoming","seconds":125},{"kind":"landline","seconds":60}]')")"
[[ "$(field "$got" balanceMils)" == $((23400 - 3*129 - 140)) && "$(waiting demo-meter)" == 2 ]] \
  && { pass=$((pass+1)); echo "ok   with Stripe down the call is still charged and answered; its two meter events wait"; } || { fail=$((fail+1)); echo "FAIL meter down: $got / $(waiting demo-meter)"; }
rm -f "$work/fake/meter_down"
relay_call "$(mcall demo-meter 72 '[{"kind":"mobile","seconds":30}]')" >/dev/null
relay_call "$(mcall demo-meter 72 '[{"kind":"mobile","seconds":30}]')" >/dev/null
ids="$(meter_sent | grep -c 'rk_test_meter' || true)"
meter_sent | grep -q 'event_name=arkagent_phone_minutes_incoming&payload%5Bstripe_customer_id%5D=cus_7&payload%5Bvalue%5D=3&identifier=call_CA00000000000000000000000000000071_incoming' \
  && meter_sent | grep -q 'event_name=arkagent_phone_minutes_landline&payload%5Bstripe_customer_id%5D=cus_7&payload%5Bvalue%5D=1&identifier=call_CA00000000000000000000000000000071_landline' \
  && meter_sent | grep -q 'event_name=arkagent_phone_minutes_mobile&payload%5Bstripe_customer_id%5D=cus_7&payload%5Bvalue%5D=1&identifier=call_CA00000000000000000000000000000072_mobile' \
  && [[ "$(waiting demo-meter)" == 0 ]] \
  && { pass=$((pass+1)); echo "ok   once Stripe answers, the waiting events go too: per part, whole minutes, the call and part as identifier"; } || { fail=$((fail+1)); echo "FAIL meter send: $(meter_sent | tail -3)"; }
[[ "$(meter_sent | grep -c '_CA00000000000000000000000000000072_mobile' || true)" == 1 && "$(meter_sent | grep -c '_CA00000000000000000000000000000071_incoming' || true)" == 2 ]] \
  && { pass=$((pass+1)); echo "ok   a repeated relay report sends nothing again; a failed send is retried under the same identifier"; } || { fail=$((fail+1)); echo "FAIL meter retry: $(meter_sent | grep -c CA)"; }
php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("INSERT OR IGNORE INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES (\"demo-nocus\", 23400, \"now\")");' "$work/checkin/data/checkins.sqlite"
before="$(meter_sent | wc -l)"
got="$(relay_call "$(mcall demo-nocus 73 '[{"kind":"incoming","seconds":60}]')")"
[[ "$(field "$got" balanceMils)" == $((23400 - 129)) && "$(waiting demo-nocus)" == 1 && "$(meter_sent | wc -l)" == "$before" ]] \
  && { pass=$((pass+1)); echo "ok   without a Stripe customer the call is charged and the event waits, unsent"; } || { fail=$((fail+1)); echo "FAIL no customer: $got"; }
cp "$work/checkin/config.php" "$work/config.keep"
sed -i "s/'stripe_meter_key' => 'rk_test_meter',/'stripe_meter_key' => '',/" "$work/checkin/config.php"
sleep 3 # PHP's opcache reads a changed file again only after 2 seconds
got="$(relay_call "$(mcall demo-meter 74 '[{"kind":"incoming","seconds":60}]')")"
[[ "$(field "$got" state)" == '"ok"' && "$(waiting demo-meter)" == 1 && "$(meter_sent | wc -l)" == "$before" ]] \
  && { pass=$((pass+1)); echo "ok   without the meter key the call is charged and the event waits, unsent"; } || { fail=$((fail+1)); echo "FAIL no key: $got $(waiting demo-meter) $(meter_sent | wc -l) $before"; }
cp "$work/config.keep" "$work/checkin/config.php"; sleep 3
t="$(date +%s)"; n="nonce-$(php -r 'echo bin2hex(random_bytes(8));')"
export_call "$t" "$n" "$(sign_export "$t" "$n" "$want")" >/dev/null
[[ "$(php -r '$d = json_decode(file_get_contents($argv[1]), true); echo json_encode($d["meterEventsWaiting"] ?? null);' "$work/export.b")" == 2 ]] && ! grep -q 'cus_' "$work/export.b" \
  && { pass=$((pass+1)); echo "ok   the export says how many meter events wait, and still no Stripe id"; } || { fail=$((fail+1)); echo "FAIL export waiting: $(grep -o '"meterEventsWaiting":[0-9a-z]*' "$work/export.b")"; }

# Ark Private Server (#149, 19 Nov): the app's list, the buy page's checkout, the webhook's order,
# staff attaching the server, and the key reaching only the paying install.
servers="http://127.0.0.1:$port/checkin/servers/"
srv_inst=5c6d7e8f-0000-4000-8000-0000000000c1
srv_body() { echo "{\"customerId\":\"$1\",\"installId\":\"$srv_inst\",\"proof\":$2}"; }
expect "the server list refuses GET" 405 "$servers"
expect "the server list without proof is refused" 403 -X POST --data '{"customerId":"demo-shop","installId":"'"$srv_inst"'"}' "$servers"
expect "the server list with another customer's proof is refused" 403 -X POST --data "$(srv_body demo-clinic "$(profile_proof "$good")")" "$servers"
list="$(curl -s -X POST --data "$(srv_body demo-shop "$(profile_proof "$good")")" "$servers")"
php -r '$d = json_decode($argv[1], true); $ids = array_column($d["tiers"], "id");
  exit($ids === ["small","medium","large","gpu_entry","gpu_high"] && $d["order"] === null
    && $d["tiers"][3]["monthlyCents"] === 35700 && $d["tiers"][3]["activationCents"] === 34800 && $d["tiers"][0]["storage"] === "100 GB"
    && preg_match("#^https://blackark\.example/checkin/buy/\?customer=demo-shop&e=[0-9]+&t=[A-Za-z0-9_-]{43}&server=$#", $d["buyUrl"]) === 1 ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   the app gets the five tiers, with storage, model and prices, and no order yet"; } || { fail=$((fail+1)); echo "FAIL server list: $list"; }

got="$(location "$buy?customer=demo-shop&server=gpu_entry")"
[[ "$got" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'mode=subscription' <(last) \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_srvGpuM' <(last) && grep -q 'line_items%5B1%5D%5Bprice%5D=price_srvGpuA' <(last) \
  && grep -q 'metadata%5Bkind%5D=private_server' <(last) && grep -q 'subscription_data%5Bmetadata%5D%5Bserver_tier%5D=gpu_entry' <(last) \
  && grep -q 'client_reference_id=demo-shop' <(last) && grep -q 'done%3Dserver' <(last) \
  && { pass=$((pass+1)); echo "ok   a GPU server opens one subscription checkout: the monthly price and the one-time activation, found by lookup key"; } \
  || { fail=$((fail+1)); echo "FAIL server checkout ($got): $(last)"; }
got="$(location "$buy?customer=demo-shop&server=small")"
[[ "$got" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'line_items%5B0%5D%5Bprice%5D=price_srvSmallM' <(last) && ! grep -q 'line_items%5B1%5D' <(last) \
  && { pass=$((pass+1)); echo "ok   a small server has the monthly price only"; } || { fail=$((fail+1)); echo "FAIL small checkout ($got)"; }
expect "a tier that is not offered is refused" 400 "$buy?customer=demo-shop&server=huge"
expect "a tier whose Stripe price is not set up is not sold" 503 "$buy?customer=demo-shop&server=medium"
touch "$work/fake/price_drift"
expect "a Stripe price that differs from the price shown is never charged" 503 "$buy?customer=demo-shop&server=small"
rm -f "$work/fake/price_drift"
branded "the server thank-you page" "$buy?done=server"

srv_checkout='{"id":"evt_srv_1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_server0001","client_reference_id":"demo-shop","customer":"cus_9","subscription":"sub_srv_1","payment_status":"paid","metadata":{"kind":"private_server","server_tier":"gpu_entry","customer_id":"demo-shop"}}}}'
[[ "$(send_event "$srv_checkout")" == 200 ]] && [[ "$(send_event "$srv_checkout")" == 200 ]] || { fail=$((fail+1)); echo "FAIL server checkout event"; }
srv_end=$(( $(date +%s) + 31*86400 ))
srv_invoice='{"id":"evt_srv_2","type":"invoice.paid","data":{"object":{"subscription":"sub_srv_1","lines":{"data":[{"price":{"id":"price_srvGpuM"},"quantity":1,"period":{"end":'"$srv_end"'}}]}}}}'
send_event "$srv_invoice" >/dev/null
db="$work/checkin/data/checkins.sqlite"
[[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT COUNT(*) FROM private_servers")->fetchColumn(), " ", $d->query("SELECT COUNT(*) FROM licenses WHERE subscription_id = '"'"'sub_srv_1'"'"'")->fetchColumn();' "$db")" == "1 0" ]] \
  && { pass=$((pass+1)); echo "ok   a paid server order is kept once, and never as a licence"; } || { fail=$((fail+1)); echo "FAIL server order rows"; }
list="$(curl -s -X POST --data "$(srv_body demo-shop "$(profile_proof "$good")")" "$servers")"
php -r '$o = json_decode($argv[1], true)["order"]; exit($o["tier"] === "gpu_entry" && $o["status"] === "setting_up" && $o["apiKey"] === null && $o["baseUrl"] === null && $o["paidUntil"] !== null ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   the app shows the order as being set up by BlackArk, paid until the invoice's end"; } || { fail=$((fail+1)); echo "FAIL order setting_up: $list"; }

page="$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" "http://127.0.0.1:$port/checkin/admin/")"
csrf="$(grep -o 'name="csrf" value="[0-9a-f]*"' <<<"$page" | head -1 | sed 's/.*value="//; s/"//')"
grep -q 'Ark Private Server — GPU Entry' <<<"$page" && grep -q 'setting_up' <<<"$page" \
  && { pass=$((pass+1)); echo "ok   staff see the order waiting to be set up"; } || { fail=$((fail+1)); echo "FAIL admin order list"; }
# Read whole ("$(…)"), never through <(…): grep -q stops at the first match without waiting for curl,
# and curl empties the cookie file before it writes it again, so the next request could go signed out.
attach() { curl -s -u "$admin_lock" -c "$jar" -b "$jar" --data-urlencode "action=server_attach" --data-urlencode "csrf=$1" --data-urlencode "subscription=sub_srv_1" \
  --data-urlencode "base_url=$2" --data-urlencode "model=qwen2.5:32b" --data-urlencode "api_key=$3" "http://127.0.0.1:$port/checkin/admin/"; }
grep -q 'must be https' <<<"$(attach "$csrf" "http://srv-1.example/v1" "sk-test-0123456789abcdef")" \
  && { pass=$((pass+1)); echo "ok   an address that is not https is refused"; } || { fail=$((fail+1)); echo "FAIL http accepted"; }
[[ "$(curl -s -u "$admin_lock" -o /dev/null -w '%{http_code}' --data "action=server_attach&csrf=nope&subscription=sub_srv_1" "http://127.0.0.1:$port/checkin/admin/")" == 403 ]] \
  && { pass=$((pass+1)); echo "ok   attaching without signing in is refused"; } || { fail=$((fail+1)); echo "FAIL attach without session"; }
page="$(attach "$csrf" "https://srv-1.example/v1" "sk-test-0123456789abcdef")"
grep -q 'Attached' <<<"$page" && ! grep -q 'sk-test-0123456789abcdef' <<<"$page" \
  && { pass=$((pass+1)); echo "ok   staff attach the server, and the key is not shown back"; } || { fail=$((fail+1)); echo "FAIL attach"; }
list="$(curl -s -X POST --data "$(srv_body demo-shop "$(profile_proof "$good")")" "$servers")"
php -r '$o = json_decode($argv[1], true)["order"]; exit($o["status"] === "ready" && $o["baseUrl"] === "https://srv-1.example/v1" && $o["model"] === "qwen2.5:32b" && $o["apiKey"] === "sk-test-0123456789abcdef" ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   once attached, the paying install gets its address, model and key"; } || { fail=$((fail+1)); echo "FAIL ready order: $list"; }
# One server per customer, not per install (Amgad, 19 Nov 18:43): another install of the same customer
# gets the same server.
second="$(curl -s -X POST --data '{"customerId":"demo-shop","installId":"5c6d7e8f-0000-4000-8000-0000000000c2","proof":'"$(profile_proof "$good")"'}' "$servers")"
php -r '$o = json_decode($argv[1], true)["order"]; exit($o["status"] === "ready" && $o["baseUrl"] === "https://srv-1.example/v1" && $o["apiKey"] === "sk-test-0123456789abcdef" ? 0 : 1);' "$second" \
  && { pass=$((pass+1)); echo "ok   every install of the customer uses the same server"; } || { fail=$((fail+1)); echo "FAIL second install: $second"; }
other_list="$(curl -s -X POST --data "$(srv_body demo-clinic "$(profile_proof "$other")")" "$servers")"
! grep -q 'sk-test' <<<"$other_list" && php -r 'exit(json_decode($argv[1], true)["order"] === null ? 0 : 1);' "$other_list" \
  && { pass=$((pass+1)); echo "ok   another customer never sees it"; } || { fail=$((fail+1)); echo "FAIL other customer sees server: $other_list"; }
srv_end_event='{"id":"evt_srv_3","type":"customer.subscription.deleted","data":{"object":{"id":"sub_srv_1","metadata":{"kind":"private_server"}}}}'
send_event "$srv_end_event" >/dev/null
list="$(curl -s -X POST --data "$(srv_body demo-shop "$(profile_proof "$good")")" "$servers")"
php -r '$o = json_decode($argv[1], true)["order"]; exit($o["status"] === "cancelled" && $o["apiKey"] === null ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   a cancelled server is shown as cancelled, and its key is no longer sent"; } || { fail=$((fail+1)); echo "FAIL cancelled: $list"; }
expect "the catalogue file is not served" 404 "http://127.0.0.1:$port/checkin/servers-catalogue.php"

# "Train your agents" (v0.1.78): sold only by the check-in Worker, once its prices are set.
training="http://127.0.0.1:$port/checkin/training/"
expect "training refuses GET" 405 "$training"
[[ "$(curl -s -X POST --data "$(srv_body demo-shop "$(profile_proof "$good")")" "$training")" == '{"open":false,"tiers":[],"buyUrl":null,"orders":[]}' ]] \
  && { pass=$((pass+1)); echo "ok   training is not offered until its prices are set"; } || { fail=$((fail+1)); echo "FAIL training offer"; }
got="$(send_event '{"id":"evt_trn_1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_training1","client_reference_id":"demo-shop","payment_status":"paid","customer":"cus_trn","subscription":"sub_trn_1","metadata":{"kind":"training","customer_id":"demo-shop","request_id":"11111111-2222-4333-8444-555555555555","agents":"3","package_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","cancel_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","proven":"1"}}}}')"
want=200; [[ "${CHECKIN_TARGET:-php}" == php ]] && want=503
[[ "$got" == "$want" && "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT COUNT(*) FROM licenses WHERE subscription_id = '"'"'sub_trn_1'"'"'")->fetchColumn();' "$work/checkin/data/checkins.sqlite")" == 0 ]] \
  && { pass=$((pass+1)); echo "ok   a training payment is never read as a licence (before the move, Stripe sends it again)"; } || { fail=$((fail+1)); echo "FAIL training payment ($got)"; }
: > "$work/board/orders.log" # what the board was told of it, which the checks below do not expect

# More phone numbers (Amgad, 4 Dec 2026, for Eurodiagnosi's call centre): the app's list and buy link,
# the checkout for one more number, the webhook's order, staff attaching the number with its line
# token, and the token reaching only the paying customer's installs.
numbers="http://127.0.0.1:$port/checkin/phone/numbers/"
num_inst=7e8f9001-0000-4000-8000-0000000000e1
num_body() { echo "{\"customerId\":\"$1\",\"installId\":\"$num_inst\",\"proof\":$2}"; }
expect "the number list refuses GET" 405 "$numbers"
expect "the number list without proof is refused" 403 -X POST --data '{"customerId":"demo-shop","installId":"'"$num_inst"'"}' "$numbers"
expect "the number list with another customer's proof is refused" 403 -X POST --data "$(num_body demo-clinic "$(profile_proof "$good")")" "$numbers"
list="$(curl -s -X POST --data "$(num_body demo-shop "$(profile_proof "$good")")" "$numbers")"
php -r '$d = json_decode($argv[1], true); exit($d["numbers"] === [] && $d["monthlyCents"] === 500
  && preg_match("#^https://blackark\.example/checkin/buy/\?customer=demo-shop&e=[0-9]+&t=[A-Za-z0-9_-]{43}&number=1$#", $d["buyUrl"]) === 1 ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   the app gets the price of one more number, no order yet, and a signed buy link"; } || { fail=$((fail+1)); echo "FAIL number list: $list"; }
expect "one more number is sold only beside the phone add-on" 404 "$buy?customer=demo-shop&number=1"
php -r '$d = new PDO("sqlite:" . $argv[1]); $d->prepare("INSERT OR IGNORE INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES (?, 0, ?)")->execute(["demo-shop", gmdate("c")]);' "$work/checkin/data/checkins.sqlite"
got="$(location "$buy?customer=demo-shop&number=1")"
[[ "$got" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'mode=subscription' <(last) \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_number' <(last) && ! grep -q 'line_items%5B1%5D' <(last) \
  && grep -q 'metadata%5Bkind%5D=phone_number' <(last) && grep -q 'subscription_data%5Bmetadata%5D%5Bkind%5D=phone_number' <(last) \
  && grep -q 'client_reference_id=demo-shop' <(last) && grep -q 'done%3Dnumber' <(last) \
  && { pass=$((pass+1)); echo "ok   one more number opens its own subscription checkout, on its own price"; } || { fail=$((fail+1)); echo "FAIL number checkout ($got): $(last)"; }
branded "the number thank-you page" "$buy?done=number"

num_checkout='{"id":"evt_num_1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_number0001","client_reference_id":"demo-shop","customer":"cus_9","subscription":"sub_num_1","payment_status":"paid","metadata":{"kind":"phone_number","customer_id":"demo-shop"}}}}'
[[ "$(send_event "$num_checkout")" == 200 ]] && [[ "$(send_event "$num_checkout")" == 200 ]] || { fail=$((fail+1)); echo "FAIL number checkout event"; }
[[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT COUNT(*) FROM phone_numbers")->fetchColumn(), " ", $d->query("SELECT COUNT(*) FROM licenses WHERE subscription_id = '"'"'sub_num_1'"'"'")->fetchColumn();' "$db")" == "1 0" ]] \
  && { pass=$((pass+1)); echo "ok   a paid number is kept once, and never as a licence"; } || { fail=$((fail+1)); echo "FAIL number order rows"; }
list="$(curl -s -X POST --data "$(num_body demo-shop "$(profile_proof "$good")")" "$numbers")"
php -r '$n = json_decode($argv[1], true)["numbers"]; exit(count($n) === 1 && $n[0]["status"] === "setting_up" && $n[0]["number"] === null && $n[0]["lineToken"] === null && preg_match("/^[0-9a-f]{16}$/", $n[0]["id"]) === 1 ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   the app shows the number as being set up by BlackArk, with no token"; } || { fail=$((fail+1)); echo "FAIL number setting_up: $list"; }

page="$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" "http://127.0.0.1:$port/checkin/admin/")"
csrf="$(grep -o 'name="csrf" value="[0-9a-f]*"' <<<"$page" | head -1 | sed 's/.*value="//; s/"//')"
grep -q 'Phone numbers' <<<"$page" && grep -q 'sub_num_1' <<<"$page" \
  && { pass=$((pass+1)); echo "ok   staff see the number waiting to be set up"; } || { fail=$((fail+1)); echo "FAIL admin number list"; }
attach_number() { curl -s -u "$admin_lock" -c "$jar" -b "$jar" --data-urlencode "action=number_attach" --data-urlencode "csrf=$1" --data-urlencode "subscription=sub_num_1" \
  --data-urlencode "number=$2" --data-urlencode "line_token=$3" "http://127.0.0.1:$port/checkin/admin/"; }
grep -q 'E.164' <<<"$(attach_number "$csrf" "2100000099" "line-token-for-the-new-number-000001")" \
  && { pass=$((pass+1)); echo "ok   a number not in +E.164 form is refused"; } || { fail=$((fail+1)); echo "FAIL bad number accepted"; }
grep -q 'line token' <<<"$(attach_number "$csrf" "+302100000099" "short")" \
  && { pass=$((pass+1)); echo "ok   a line token too short to be one is refused"; } || { fail=$((fail+1)); echo "FAIL short token accepted"; }
[[ "$(curl -s -u "$admin_lock" -o /dev/null -w '%{http_code}' --data "action=number_attach&csrf=nope&subscription=sub_num_1" "http://127.0.0.1:$port/checkin/admin/")" == 403 ]] \
  && { pass=$((pass+1)); echo "ok   attaching a number without signing in is refused"; } || { fail=$((fail+1)); echo "FAIL number attach without session"; }
page="$(attach_number "$csrf" "+302100000099" "line-token-for-the-new-number-000001")"
grep -q 'Attached' <<<"$page" && ! grep -q 'line-token-for-the-new-number-000001' <<<"$page" \
  && { pass=$((pass+1)); echo "ok   staff attach the number, and its line token is not shown back"; } || { fail=$((fail+1)); echo "FAIL number attach"; }
# Security Engineer, 4 Dec (N1): never to a proof that ended, only when the administrator sets the
# number up ("take"), and only to the one install that took it.
num_take() { echo "{\"customerId\":\"$1\",\"installId\":\"$2\",\"proof\":$3,\"take\":true}"; }
# demo-lab's trial ended 5 days ago: it may still list what it ordered, but never take a token.
send_event '{"id":"evt_num_lab","type":"checkout.session.completed","data":{"object":{"id":"cs_test_number0002","client_reference_id":"demo-lab","customer":"cus_l","subscription":"sub_num_2","payment_status":"paid","metadata":{"kind":"phone_number","customer_id":"demo-lab"}}}}' >/dev/null
grep -q 'Attached' <<<"$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" --data-urlencode "action=number_attach" --data-urlencode "csrf=$csrf" --data-urlencode "subscription=sub_num_2" \
  --data-urlencode "number=+302100000098" --data-urlencode "line_token=line-token-for-the-lab-number-0000002" "http://127.0.0.1:$port/checkin/admin/")" || { fail=$((fail+1)); echo "FAIL lab number attach"; }
list="$(curl -s -X POST --data "$(num_take demo-lab "$num_inst" "$(profile_proof "$(json recentlyEnded)")")" "$numbers")"
php -r '$n = json_decode($argv[1], true)["numbers"][0] ?? null; exit($n !== null && $n["status"] === "ready" && $n["number"] === "+302100000098" && $n["lineToken"] === null ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   a trial that ended sees its number, but never gets its line token"; } || { fail=$((fail+1)); echo "FAIL ended proof: $list"; }
list="$(curl -s -X POST --data "$(num_body demo-shop "$(profile_proof "$good")")" "$numbers")"
php -r '$n = json_decode($argv[1], true)["numbers"][0]; exit($n["status"] === "ready" && $n["number"] === "+302100000099" && $n["lineToken"] === null && $n["elsewhere"] === false ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   looking at the list takes nothing: no token, and the number is still free"; } || { fail=$((fail+1)); echo "FAIL plain list took the number: $list"; }
list="$(curl -s -X POST --data "$(num_take demo-shop "$num_inst" "$(profile_proof "$good")")" "$numbers")"
php -r '$n = json_decode($argv[1], true)["numbers"][0]; exit($n["status"] === "ready" && $n["number"] === "+302100000099" && $n["lineToken"] === "line-token-for-the-new-number-000001" ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   setting it up, the paying customer gets the number and its line token"; } || { fail=$((fail+1)); echo "FAIL ready number: $list"; }
elsewhere="$(curl -s -X POST --data "$(num_take demo-shop 7e8f9001-0000-4000-8000-0000000000e2 "$(profile_proof "$good")")" "$numbers")"
php -r '$n = json_decode($argv[1], true)["numbers"][0]; exit($n["status"] === "ready" && $n["lineToken"] === null && $n["elsewhere"] === true ? 0 : 1);' "$elsewhere" \
  && { pass=$((pass+1)); echo "ok   another computer of the same customer sees the number, but never its token"; } || { fail=$((fail+1)); echo "FAIL second install got the token: $elsewhere"; }
# N2: sealed at rest, never kept in plain text.
php -r '$d = new PDO("sqlite:" . $argv[1]); $t = (string) $d->query("SELECT line_token FROM phone_numbers WHERE subscription_id = '"'"'sub_num_1'"'"'")->fetchColumn(); exit($t !== "" && !str_contains($t, "line-token-for-the-new-number") ? 0 : 1);' "$db" \
  && { pass=$((pass+1)); echo "ok   the line token is kept sealed, not in plain text"; } || { fail=$((fail+1)); echo "FAIL token in plain text"; }
other_list="$(curl -s -X POST --data "$(num_body demo-clinic "$(profile_proof "$other")")" "$numbers")"
! grep -q 'line-token-for-the-new-number' <<<"$other_list" && php -r 'exit(json_decode($argv[1], true)["numbers"] === [] ? 0 : 1);' "$other_list" \
  && { pass=$((pass+1)); echo "ok   another customer never sees it"; } || { fail=$((fail+1)); echo "FAIL other customer sees number: $other_list"; }
send_event '{"id":"evt_num_3","type":"customer.subscription.deleted","data":{"object":{"id":"sub_num_1","metadata":{"kind":"phone_number"}}}}' >/dev/null
list="$(curl -s -X POST --data "$(num_body demo-shop "$(profile_proof "$good")")" "$numbers")"
php -r '$n = json_decode($argv[1], true)["numbers"][0]; exit($n["status"] === "cancelled" && $n["lineToken"] === null ? 0 : 1);' "$list" \
  && { pass=$((pass+1)); echo "ok   a cancelled number is shown as cancelled, and its token is no longer sent"; } || { fail=$((fail+1)); echo "FAIL cancelled number: $list"; }
[[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); var_export($d->query("SELECT line_token FROM phone_numbers WHERE subscription_id = '"'"'sub_num_1'"'"'")->fetchColumn());' "$db")" == "NULL" ]] \
  && { pass=$((pass+1)); echo "ok   a cancelled number's token is erased"; } || { fail=$((fail+1)); echo "FAIL cancelled token kept"; }
page="$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" "http://127.0.0.1:$port/checkin/admin/")"
grep -q 'remove its line at the relay' <<<"$page" \
  && { pass=$((pass+1)); echo "ok   staff are told to remove a cancelled number's line at the relay"; } || { fail=$((fail+1)); echo "FAIL no relay removal note"; }

# 24/7 Priority Support (Amgad, 24 Nov): the app's offer and plan, the checkout by lookup key, the
# webhook's plan, and each change reaching the Control Board as an order, even when it is down.
priority="http://127.0.0.1:$port/checkin/support/priority/"
pri_inst=6d7e8f90-0000-4000-8000-0000000000d1
pri_body() { echo "{\"customerId\":\"$1\",\"installId\":\"$pri_inst\",\"proof\":$2}"; }
orders="$work/board/orders.log"
expect "the support plan refuses GET" 405 "$priority"
expect "the support plan without proof is refused" 403 -X POST --data "$(pri_body demo-shop null)" "$priority"
expect "the support plan is not offered before activation" 400 -X POST --data "$(pri_body unverified null)" "$priority"
expect "the support plan with another customer's proof is refused" 403 -X POST --data "$(pri_body demo-clinic "$(profile_proof "$good")")" "$priority"
plan="$(curl -s -X POST --data "$(pri_body demo-shop "$(profile_proof "$good")")" "$priority")"
php -r '$d = json_decode($argv[1], true); exit($d["offer"]["monthlyCents"] === 10000 && $d["offer"]["vat"] === "excluded"
  && str_starts_with($d["offer"]["scope"]["en"], "24/7 support: response within 1 hour, around the clock, 7 days a week")
  && str_contains($d["offer"]["scope"]["el"], "1 ώρα") && $d["plan"] === null
  && preg_match("#^https://blackark\.example/checkin/buy/\?customer=demo-shop&e=[0-9]+&t=[A-Za-z0-9_-]{43}&support=247$#", $d["buyUrl"]) === 1 ? 0 : 1);' "$plan" \
  && { pass=$((pass+1)); echo "ok   the app gets the 24/7 offer (the offer's own words, EUR 100 excl. VAT), no plan yet, and the buy link"; } || { fail=$((fail+1)); echo "FAIL support plan offer: $plan"; }
got="$(location "$buy?customer=demo-shop&support=247")"
[[ "$got" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'mode=subscription' <(last) \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_sup247' <(last) && ! grep -q 'line_items%5B1%5D' <(last) \
  && grep -q 'metadata%5Bkind%5D=support_247' <(last) && grep -q 'subscription_data%5Bmetadata%5D%5Bkind%5D=support_247' <(last) \
  && grep -q 'billing_address_collection=required' <(last) && grep -q 'custom_fields%5B0%5D%5Bkey%5D=company' <(last) \
  && grep -q 'client_reference_id=demo-shop' <(last) && grep -q 'done%3Dsupport' <(last) \
  && { pass=$((pass+1)); echo "ok   24/7 support opens one subscription checkout on the price found by its lookup key, asking name, email and company"; } \
  || { fail=$((fail+1)); echo "FAIL support checkout ($got): $(last)"; }
touch "$work/fake/support_drift"
expect "a 24/7 price that differs from the offer is never charged" 503 "$buy?customer=demo-shop&support=247"
rm -f "$work/fake/support_drift"
branded "the 24/7 support thank-you page" "$buy?done=support"

sup_checkout='{"id":"evt_sup_1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_support001","client_reference_id":"demo-shop","customer":"cus_7","subscription":"sub_sup_1","payment_status":"paid","customer_details":{"name":"Maria Papadopoulou","email":"maria@shop.example"},"custom_fields":[{"key":"company","text":{"value":"Demo Shop IKE"}}],"metadata":{"kind":"support_247","customer_id":"demo-shop"}}}}'
[[ "$(send_event "$sup_checkout")" == 200 ]] && [[ "$(send_event "$sup_checkout")" == 200 ]] || { fail=$((fail+1)); echo "FAIL support checkout event"; }
php -r '$lines = array_values(array_filter(explode("\n", file_get_contents($argv[1]))));
  $o = json_decode($lines[0], true);
  exit(count($lines) === 1 && $o["kind"] === "support_247" && $o["event"] === "started" && $o["customerId"] === "demo-shop"
    && $o["subscriptionId"] === "sub_sup_1" && $o["status"] === "active" && $o["name"] === "Maria Papadopoulou"
    && $o["company"] === "Demo Shop IKE" && $o["email"] === "maria@shop.example" && is_string($o["startedAt"]) && isset($o["licence"]) ? 0 : 1);' "$orders" \
  && { pass=$((pass+1)); echo "ok   a paid 24/7 order reaches the board once, signed, with name, company, email, licence, subscription, start and status"; } || { fail=$((fail+1)); echo "FAIL support order to board: $(cat "$orders" 2>/dev/null)"; }
[[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT status FROM support_plans WHERE subscription_id = '"'"'sub_sup_1'"'"'")->fetchColumn(), " ", $d->query("SELECT COUNT(*) FROM licenses WHERE subscription_id = '"'"'sub_sup_1'"'"'")->fetchColumn(), " ", implode(",", array_column($d->query("PRAGMA table_info(support_plans)")->fetchAll(), "name"));' "$db")" == "active 0 subscription_id,customer_id,status,session_id,started_at,paid_until,updated_at" ]] \
  && { pass=$((pass+1)); echo "ok   blackark.uk keeps the plan, never as a licence, and never the name, email or company"; } || { fail=$((fail+1)); echo "FAIL support plan row"; }
plan="$(curl -s -X POST --data "$(pri_body demo-shop "$(profile_proof "$good")")" "$priority")"
php -r 'exit(json_decode($argv[1], true)["plan"]["status"] === "active" ? 0 : 1);' "$plan" \
  && { pass=$((pass+1)); echo "ok   the app shows 24/7 support as active"; } || { fail=$((fail+1)); echo "FAIL plan active: $plan"; }
# The live chat, now that 24/7 support is paid: to the board and back, trimmed to what the app shows.
php -r 'exit(json_decode($argv[1], true)["chat"] === "on" ? 0 : 1);' "$plan" \
  && { pass=$((pass+1)); echo "ok   the app hears that the chat is this customer's"; } || { fail=$((fail+1)); echo "FAIL chat on: $plan"; }
got="$(ask_chat "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg 'Το κουδούνι σιωπά')")")"
[[ "$got" == 200 && "$(cat "$work/chat.out")" == '{"chat":{"status":"open","case":null},"canWrite":true,"messages":[{"id":"m1","at":"2026-12-22T10:00:00.000Z","from":"customer","text":"Το κουδούνι σιωπά"},{"id":"a1","at":"2026-12-22T10:00:00.000Z","from":"blackark","text":"Αυτόματη απάντηση."},{"id":"m2","at":"2026-12-22T10:00:05.000Z","from":"assistant","text":"Καλημέρα σας."}]}' ]] \
  && grep -Eq "^\{\"customerId\":\"demo-shop\",\"installId\":\"$inst\",\"person\":\"$person\",\"language\":\"el\",\"plan\":\"(paid|trial)\",\"appVersion\":\"0.1.78\",\"open\":true,\"handOver\":false,\"message\":\{\"id\":\"5e6f7a8b-0000-4000-8000-0000000000d1\",\"text\":\"Το κουδούνι σιωπά\"\}\}$" "$work/board/chat.json" \
  && { pass=$((pass+1)); echo "ok   the chat: the message reaches the board, and the answer comes back without anything the app does not show"; } || { fail=$((fail+1)); echo "FAIL chat: $got $(cat "$work/chat.out") $(cat "$work/board/chat.json")"; }
got="$(ask_chat "$(chat_body demo-shop "$inst" "$chat_proof" null)")"
[[ "$got" == 200 && "$(cat "$work/chat.out")" == '{"chat":null,"canWrite":true,"messages":[]}' ]] \
  && { pass=$((pass+1)); echo "ok   a look at the chat sends no message"; } || { fail=$((fail+1)); echo "FAIL chat look: $got $(cat "$work/chat.out")"; }
asks="$(chat_body demo-shop "$inst" "$chat_proof" null)"
[[ "$(ask_chat "${asks%\}},\"handOver\":true}")" == 200 ]] && grep -q '"handOver":true' "$work/board/chat.json" && [[ "$(ask_chat "${asks%\}},\"handOver\":1}")" == 400 ]] \
  && { pass=$((pass+1)); echo "ok   asking for a person reaches the board"; } || { fail=$((fail+1)); echo "FAIL chat hand-over: $(cat "$work/board/chat.json")"; }
expect "a chat: the board's own limit is passed on" 429 -X POST --data "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg too-many)")" "$chat_url"
expect "a chat: closed while the board's assistant is not connected" 503 -X POST --data "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg bot-off)")" "$chat_url"
expect "a chat: a board that is down is said to be" 502 -X POST --data "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg board-down)")" "$chat_url"
[[ "$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT COUNT(*) FROM request_log WHERE kind LIKE \"chat%\" AND who LIKE \"%127.0.0.1%\"")->fetchColumn();' "$db")" == "0" ]] && ! grep -aq 'Το κουδούνι σιωπά' "$db" \
  && { pass=$((pass+1)); echo "ok   nothing of a chat, and no address, is kept on blackark.uk"; } || { fail=$((fail+1)); echo "FAIL a chat is stored"; }
send_event '{"id":"evt_sup_2","type":"invoice.payment_failed","data":{"object":{"subscription":"sub_sup_1"}}}' >/dev/null
plan="$(curl -s -X POST --data "$(pri_body demo-shop "$(profile_proof "$good")")" "$priority")"
php -r 'exit(json_decode($argv[1], true)["plan"]["status"] === "past_due" ? 0 : 1);' "$plan" && grep -q '"event":"payment_failed"' "$orders" \
  && { pass=$((pass+1)); echo "ok   a failed renewal shows as past due in the app and updates the board's order"; } || { fail=$((fail+1)); echo "FAIL past_due: $plan"; }
[[ "$(ask_chat "$(chat_body demo-shop "$inst" "$chat_proof" null)")" == 200 && "$(cat "$work/chat.out")" == '{"chat":null,"canWrite":false,"messages":[]}' ]] \
  && [[ "$(ask_chat "$(chat_body demo-shop "$inst" "$chat_proof" "$(chat_msg hello)")")" == 402 ]] && php -r 'exit(json_decode($argv[1], true)["chat"] === "offered" ? 0 : 1);' "$plan" \
  && { pass=$((pass+1)); echo "ok   while the renewal is unpaid the chat is only offered: it is read, and no new one starts"; } || { fail=$((fail+1)); echo "FAIL chat past due: $plan $(cat "$work/chat.out")"; }
touch "$work/board/board_down"
sup_end=$(( $(date +%s) + 31*86400 ))
send_event '{"id":"evt_sup_3","type":"invoice.paid","data":{"object":{"subscription":"sub_sup_1","lines":{"data":[{"price":{"id":"price_sup247"},"quantity":1,"period":{"end":'"$sup_end"'}}]}}}}' >/dev/null
waiting="$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT COUNT(*) FROM board_outbox")->fetchColumn();' "$db")"
rm -f "$work/board/board_down"
plan="$(curl -s -X POST --data "$(pri_body demo-shop "$(profile_proof "$good")")" "$priority")"
[[ "$waiting" == 1 ]] && grep -q '"event":"renewed"' "$orders" \
  && [[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT COUNT(*) FROM board_outbox")->fetchColumn();' "$db")" == 0 ]] \
  && php -r '$p = json_decode($argv[1], true)["plan"]; exit($p["status"] === "active" && $p["paidUntil"] !== null ? 0 : 1);' "$plan" \
  && { pass=$((pass+1)); echo "ok   when the board is down the renewal waits, and reaches it on the next call; paid again, the plan is active"; } || { fail=$((fail+1)); echo "FAIL outbox: waiting=$waiting $plan"; }
send_event '{"id":"evt_sup_4","type":"customer.subscription.deleted","data":{"object":{"id":"sub_sup_1","metadata":{"kind":"support_247"}}}}' >/dev/null
plan="$(curl -s -X POST --data "$(pri_body demo-shop "$(profile_proof "$good")")" "$priority")"
php -r 'exit(json_decode($argv[1], true)["plan"]["status"] === "cancelled" ? 0 : 1);' "$plan" && grep -q '"event":"cancelled"' "$orders" \
  && { pass=$((pass+1)); echo "ok   a cancelled plan shows as inactive in the app and closes the loop on the board's order"; } || { fail=$((fail+1)); echo "FAIL cancelled plan: $plan"; }
other_plan="$(curl -s -X POST --data '{"customerId":"demo-clinic","installId":"'"$pri_inst"'","proof":'"$(profile_proof "$other")"'}' "$priority")"
php -r 'exit(json_decode($argv[1], true)["plan"] === null ? 0 : 1);' "$other_plan" \
  && { pass=$((pass+1)); echo "ok   another customer never sees it"; } || { fail=$((fail+1)); echo "FAIL other customer plan: $other_plan"; }

# Staff sub-profiles (Amgad, 24 Nov): EUR 15 each on top of Ark Team, off until the first one, paid
# before it counts. A customer with Ark Team: an item on that subscription. Without: a checkout first.
team_url="http://127.0.0.1:$port/checkin/team/"
team_inst=7e8f9012-0000-4000-8000-0000000000e1
team_body() { echo "{\"customerId\":\"$1\",\"installId\":\"$team_inst\",\"proof\":$2${3:-}}"; }
ask_team() { curl -s -X POST --data "$1" "$team_url"; }
sent_to() { grep "^/fakestripe$1 " "$work/fake/sent.log" | tail -1; } # the last request to one Stripe path
expect "the team endpoint refuses GET" 405 "$team_url"
expect "the team endpoint without proof is refused" 403 -X POST --data "$(team_body demo-shop null)" "$team_url"
expect "the team endpoint is not for an install before activation" 400 -X POST --data "$(team_body unverified null)" "$team_url"
expect "more than 50 sub-profiles is refused" 400 -X POST --data "$(team_body demo-shop "$(profile_proof "$good")" ',"quantity":51')" "$team_url"
got="$(ask_team "$(team_body demo-shop "$(profile_proof "$good")")")"
[[ "$got" == '{"paid":0,"status":"none","checkoutUrl":null}' ]] && ! grep -q 'subscription_items' "$work/fake/sent.log" \
  && { pass=$((pass+1)); echo "ok   off by default: nothing paid, nothing asked of Stripe"; } || { fail=$((fail+1)); echo "FAIL team status: $got"; }
got="$(ask_team "$(team_body demo-shop "$(profile_proof "$good")" ',"quantity":2')")"
php -r '$d = json_decode($argv[1], true); exit($d["paid"] === 0 && $d["status"] === "checkout" && $d["checkoutUrl"] === "https://checkout.stripe.com/c/pay/cs_test_fake" ? 0 : 1);' "$got" \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_sub15' <(sent_to /v1/checkout/sessions) && grep -q 'line_items%5B0%5D%5Bquantity%5D=2' <(sent_to /v1/checkout/sessions) && grep -q 'metadata%5Bkind%5D=subprofiles' <(sent_to /v1/checkout/sessions) \
  && { pass=$((pass+1)); echo "ok   without Ark Team: 2 sub-profiles open a checkout on the EUR 15 price by lookup key, nothing paid yet"; } || { fail=$((fail+1)); echo "FAIL team checkout: $got $(last)"; }
# Free sub-profiles while a trial lasts (Amgad, 2 Dec, for one customer): up to the count set in
# config.php, no checkout and no charge; beyond it only the extra ones are paid for.
checkouts_before="$(grep -c '^/fakestripe/v1/checkout/sessions ' "$work/fake/sent.log")"
got="$(ask_team "$(team_body demo-clinic "$(profile_proof "$other")")")"
[[ "$got" == '{"paid":2,"status":"none","checkoutUrl":null,"free":2}' ]] \
  && { pass=$((pass+1)); echo "ok   a customer given 2 free sub-profiles has 2 that count, with nothing bought"; } || { fail=$((fail+1)); echo "FAIL free read: $got"; }
got="$(ask_team "$(team_body demo-clinic "$(profile_proof "$other")" ',"quantity":2')")"
[[ "$got" == '{"paid":2,"status":"none","checkoutUrl":null,"free":2}' ]] && [[ "$(grep -c '^/fakestripe/v1/checkout/sessions ' "$work/fake/sent.log")" == "$checkouts_before" ]] \
  && { pass=$((pass+1)); echo "ok   asking for 2 of them opens no checkout and asks nothing of Stripe"; } || { fail=$((fail+1)); echo "FAIL free request: $got"; }
got="$(ask_team "$(team_body demo-clinic "$(profile_proof "$other")" ',"quantity":3')")"
php -r '$d = json_decode($argv[1], true); exit($d["paid"] === 2 && $d["free"] === 2 && $d["checkoutUrl"] === "https://checkout.stripe.com/c/pay/cs_test_fake" ? 0 : 1);' "$got" \
  && grep -q 'line_items%5B0%5D%5Bquantity%5D=1' <(sent_to /v1/checkout/sessions) && grep -q 'client_reference_id=demo-clinic' <(sent_to /v1/checkout/sessions) \
  && { pass=$((pass+1)); echo "ok   a third one is paid for on its own: the checkout is for 1, not 3"; } || { fail=$((fail+1)); echo "FAIL free plus one: $got $(sent_to /v1/checkout/sessions)"; }
touch "$work/fake/checkout_done"
got="$(ask_team "$(team_body demo-shop "$(profile_proof "$good")" ',"members":[{"name":"Maria","email":"maria@shop.example","role":"admin","status":"active","createdAt":"2026-11-24T10:00:00Z","agents":5},{"name":"Nikos","email":"nikos@shop.example","role":"subprofile","status":"pending_payment","createdAt":"2026-11-24T11:00:00Z","agents":2}]')")"
[[ "$got" == '{"paid":2,"status":"active","checkoutUrl":null}' ]] && grep -q '"kind":"subprofiles"' "$orders" && grep -q '"quantity":2' "$orders" \
  && grep -q '"email":"nikos@shop.example"' "$work/board/team.log" \
  && { pass=$((pass+1)); echo "ok   once the checkout is paid, 2 count; the board gets the order and the team list"; } || { fail=$((fail+1)); echo "FAIL team paid: $got"; }
ask_team "$(team_body demo-shop "$(profile_proof "$good")" ',"members":[{"name":"Maria","email":"maria@shop.example","role":"admin","status":"active","createdAt":"2026-11-24T10:00:00Z","agents":5},{"name":"Nikos","email":"nikos@shop.example","role":"subprofile","status":"pending_payment","createdAt":"2026-11-24T11:00:00Z","agents":2}]')" >/dev/null
[[ "$(grep -c . "$work/board/team.log")" == 1 ]] && [[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo implode(",", array_column($d->query("PRAGMA table_info(team_digests)")->fetchAll(), "name"));' "$db")" == "customer_id,digest,at" ]] \
  && { pass=$((pass+1)); echo "ok   the same team list is not sent twice, and no name or email is kept here"; } || { fail=$((fail+1)); echo "FAIL team list repeat"; }

got="$(ask_team "$(team_body demo-phone "$licence" ',"quantity":1')")"
[[ "$got" == '{"paid":1,"status":"active","checkoutUrl":null}' ]] && grep -q 'subscription=sub_2' <(sent_to /v1/subscription_items) && grep -q 'proration_behavior=always_invoice' <(sent_to /v1/subscription_items) && grep -q 'payment_behavior=pending_if_incomplete' <(sent_to /v1/subscription_items) \
  && { pass=$((pass+1)); echo "ok   with Ark Team: the sub-profile is an item on that subscription, prorated, charged now, applied only if paid"; } || { fail=$((fail+1)); echo "FAIL team on licence: $got $(last)"; }
touch "$work/fake/pay_fails"
got="$(ask_team "$(team_body demo-phone "$licence" ',"quantity":3')")"
[[ "$got" == '{"paid":1,"status":"active","checkoutUrl":null}' ]] \
  && { pass=$((pass+1)); echo "ok   when the charge fails, the paid number stays where it was: nothing activates unpaid"; } || { fail=$((fail+1)); echo "FAIL team pay fails: $got"; }
rm -f "$work/fake/pay_fails"
touch "$work/fake/sub_past_due"
got="$(ask_team "$(team_body demo-phone "$licence")")"
[[ "$got" == '{"paid":0,"status":"past_due","checkoutUrl":null}' ]] && grep -q '"status":"past_due"' "$orders" \
  && { pass=$((pass+1)); echo "ok   a failed renewal: none count, and the board is told"; } || { fail=$((fail+1)); echo "FAIL team past due: $got"; }
rm -f "$work/fake/sub_past_due"
got="$(ask_team "$(team_body demo-phone "$licence" ',"quantity":0')")"
[[ "$got" == '{"paid":0,"status":"active","checkoutUrl":null}' ]] && grep -q 'quantity=0' <(grep "^/fakestripe/v1/subscription_items/si_" "$work/fake/sent.log" | tail -1) \
  && { pass=$((pass+1)); echo "ok   removing the last sub-profile takes the quantity to 0 (prorated)"; } || { fail=$((fail+1)); echo "FAIL team to zero: $got"; }
other_inst=7e8f9012-0000-4000-8000-0000000000e2
expect "another install with the same licence key cannot change what is paid" 403 -X POST --data "{\"customerId\":\"demo-phone\",\"installId\":\"$other_inst\",\"proof\":$licence,\"quantity\":2}" "$team_url"
got="$(curl -s -X POST --data "{\"customerId\":\"demo-phone\",\"installId\":\"$other_inst\",\"proof\":$licence}" "$team_url")"
[[ "$got" == '{"paid":0,"status":"active","checkoutUrl":null}' ]] \
  && { pass=$((pass+1)); echo "ok   it can still read how many are paid"; } || { fail=$((fail+1)); echo "FAIL other install read: $got"; }
expect "more than 5 more sub-profiles at once is refused" 400 -X POST --data "$(team_body demo-phone "$licence" ',"quantity":6')" "$team_url"
branded "the sub-profile thank-you page" "$buy?done=team"

# Never raise what is bought when the team shrinks (Security Engineer, M1). demo-phone has 1 paid; a
# charge for 3 fails, so the app has 3 (1 active, 2 waiting for payment). Removing the active one asks
# for 2: what Stripe bills must go down or stay, never up to 2.
ask_team "$(team_body demo-phone "$licence" ',"quantity":1')" >/dev/null
touch "$work/fake/pay_fails"
ask_team "$(team_body demo-phone "$licence" ',"quantity":3')" >/dev/null
rm -f "$work/fake/pay_fails"
items_before="$(grep -c '^/fakestripe/v1/subscription_items' "$work/fake/sent.log")"
got="$(ask_team "$(team_body demo-phone "$licence" ',"quantity":2')")"
[[ "$got" == '{"paid":1,"status":"active","checkoutUrl":null}' ]] && [[ "$(grep -c '^/fakestripe/v1/subscription_items' "$work/fake/sent.log")" == "$items_before" ]] \
  && { pass=$((pass+1)); echo "ok   asking for fewer than last time never raises what is bought: still 1, Stripe not asked"; } || { fail=$((fail+1)); echo "FAIL shrink raised: $got $(sent_to /v1/subscription_items)"; }
got="$(ask_team "$(team_body demo-phone "$licence" ',"quantity":0,"shrink":true')")"
[[ "$got" == '{"paid":0,"status":"active","checkoutUrl":null}' ]] && grep -q 'quantity=0' <(grep "^/fakestripe/v1/subscription_items/si_" "$work/fake/sent.log" | tail -1) \
  && { pass=$((pass+1)); echo "ok   and a removal below what is paid lowers it"; } || { fail=$((fail+1)); echo "FAIL shrink lower: $got"; }
ask_team "$(team_body demo-phone "$licence" ',"quantity":0')" >/dev/null
items_before="$(grep -c '^/fakestripe/v1/subscription_items' "$work/fake/sent.log")"
got="$(ask_team "$(team_body demo-phone "$licence" ',"quantity":1,"shrink":true')")"
[[ "$got" == '{"paid":0,"status":"active","checkoutUrl":null}' ]] && [[ "$(grep -c '^/fakestripe/v1/subscription_items' "$work/fake/sent.log")" == "$items_before" ]] \
  && { pass=$((pass+1)); echo "ok   a request the app marks as a removal never buys more, whatever number it carries"; } || { fail=$((fail+1)); echo "FAIL shrink flag: $got"; }

# The annual plan at 20% off (Amgad, 1 Dec 2026, #192): the buy page offers Monthly or Annual; annual
# uses the year's prices from config.php, for the plan and every recurring add-on, and no refunds.
tier_page="$(curl -s "$buy?customer=demo-shop")"
grep -q 'period=annual' <<<"$tier_page" && grep -q '20%' <<<"$tier_page" \
  && { pass=$((pass+1)); echo "ok   the tier page offers the annual choice at 20% off"; } || { fail=$((fail+1)); echo "FAIL annual choice missing"; }
annual_page="$(curl -s "$buy?customer=demo-shop&period=annual")"
grep -q '<span class="price">€960</span>' <<<"$annual_page" && grep -q '<span class="price">€1,344</span>' <<<"$annual_page" \
  && grep -q '<span class="price">€1,920</span>' <<<"$annual_page" && grep -q '<span class="price">€480</span>' <<<"$annual_page" \
  && grep -q 'tier=10&amp;period=annual' <<<"$annual_page" && grep -q 'plan=agent&amp;period=annual' <<<"$annual_page" \
  && grep -qi 'no refund' <<<"$annual_page" \
  && { pass=$((pass+1)); echo "ok   the annual page shows each year's price per person, EUR 960, 1,344, 1,920 and 480, and says there is no refund"; } || { fail=$((fail+1)); echo "FAIL annual page"; }
branded "the annual tier page" "$buy?customer=demo-shop&period=annual"
expect "a period that is not monthly or annual is refused" 400 "$buy?customer=demo-shop&tier=5&period=weekly"
first="$(location "$buy?customer=demo-annual&tier=10&period=annual&phone=1")"
[[ "$first" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'mode=subscription' <(last) \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_tier10Annual' <(last) && grep -q 'line_items%5B1%5D%5Bprice%5D=price_phoneAnnual' <(last) \
  && grep -q 'line_items%5B2%5D%5Bprice%5D=price_block5h' <(last) && grep -q 'adjustable_quantity%5D%5Benabled%5D=true' <(last) \
  && grep -q 'metadata%5Bperiod%5D=annual' <(last) && grep -q 'metadata%5Bmax_agents%5D=10' <(last) && grep -q 'automatic_tax%5Benabled%5D=true' <(last) \
  && { pass=$((pass+1)); echo "ok   annual Ark Team 10 with the phone: the year's plan and add-on prices, the one-off block, VAT on top"; } || { fail=$((fail+1)); echo "FAIL annual checkout ($first): $(last)"; }
first="$(location "$buy?customer=demo-annual&plan=agent&period=annual")"
[[ "$first" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'line_items%5B0%5D%5Bprice%5D=price_agentAnnual' <(last) && ! grep -q 'adjustable_quantity' <(last) \
  && { pass=$((pass+1)); echo "ok   annual ArkAgent: the year's price for one person"; } || { fail=$((fail+1)); echo "FAIL annual agent: $(last)"; }
location "$buy?customer=demo-annual&tier=5" >/dev/null
grep -q 'line_items%5B0%5D%5Bprice%5D=price_team&' <(last) && ! grep -q 'metadata%5Bperiod%5D=annual' <(last) \
  && { pass=$((pass+1)); echo "ok   without the choice it stays monthly, as before"; } || { fail=$((fail+1)); echo "FAIL monthly default: $(last)"; }
# Paid for a year: the licence runs to the end of that year plus the grace days, exactly as a month does.
year_end=$(( $(date +%s) + 365*86400 ))
send_event '{"id":"evt_annual_1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_annual1","client_reference_id":"demo-annual","customer":"cus_annual","subscription":"sub_annual_1","metadata":{"proven":"1","kind":"subscription","period":"annual"}}}}' >/dev/null
send_event '{"id":"evt_annual_2","type":"invoice.paid","data":{"object":{"subscription":"sub_annual_1","lines":{"data":[{"price":{"id":"price_tier10Annual"},"quantity":3,"period":{"end":'"$year_end"'}},{"price":{"id":"price_phoneAnnual"},"quantity":1,"period":{"end":'"$year_end"'}}]}}}}' >/dev/null
row="$(php -r '$d = new PDO("sqlite:" . $argv[1]); $r = $d->query("SELECT plan, seats, max_agents, addons, period_end, valid_until, license_key FROM licenses WHERE subscription_id = '"'"'sub_annual_1'"'"'")->fetch(PDO::FETCH_ASSOC); echo $r ? $r["plan"] . "|" . $r["seats"] . "|" . $r["max_agents"] . "|" . $r["addons"] . "|" . $r["period_end"] . "|" . $r["valid_until"] . "|" . (str_starts_with((string) $r["license_key"], "ARK1-") ? "key" : "nokey") : "none";' "$db")"
[[ "$row" == "team|3|10|phone|$year_end|$(php -r 'echo gmdate("Y-m-d\TH:i:s\Z", (int) $argv[1] + 7 * 86400);' "$year_end")|key" ]] \
  && { pass=$((pass+1)); echo "ok   an annual subscription's key: Ark Team 10, 3 people, the phone, valid to the year's end plus 7 days"; } || { fail=$((fail+1)); echo "FAIL annual licence: $row"; }
# Sub-profiles on an annual subscription use the year's sub-profile price (EUR 144), as Stripe needs one
# period per subscription.
annual_licence="$(php -r '$p = rtrim(strtr(base64_encode(json_encode(["v" => 1, "action" => "license", "customer" => "demo-annual", "nonce" => "na1", "issuedAt" => "2026-12-15T00:00:00Z", "plan" => "team", "seats" => 3, "validUntil" => "2099-01-01T00:00:00Z"])), "+/", "-_"), "="); $s = rtrim(strtr(base64_encode(sodium_crypto_sign_detached($p, base64_decode($argv[1]))), "+/", "-_"), "="); echo json_encode(["kind" => "code", "payload" => $p, "signature" => $s]);' "$license_secret")"
team_inst=7e8f9012-0000-4000-8000-0000000000e3
got="$(ask_team "$(team_body demo-annual "$annual_licence" ',"quantity":2')")"
[[ "$got" == '{"paid":2,"status":"active","checkoutUrl":null}' ]] && grep -q 'subscription=sub_annual_1' <(sent_to /v1/subscription_items) && grep -q 'price=price_sub144' <(sent_to /v1/subscription_items) \
  && { pass=$((pass+1)); echo "ok   sub-profiles on an annual subscription: the EUR 144 a year price, on that subscription, and they count"; } || { fail=$((fail+1)); echo "FAIL annual sub-profiles: $got $(sent_to /v1/subscription_items)"; }
got="$(ask_team "$(team_body demo-annual "$annual_licence" ',"quantity":1')")"
[[ "$got" == '{"paid":1,"status":"active","checkoutUrl":null}' ]] && grep -q 'quantity=1' <(grep "^/fakestripe/v1/subscription_items/si_" "$work/fake/sent.log" | tail -1) \
  && { pass=$((pass+1)); echo "ok   and removing one lowers it"; } || { fail=$((fail+1)); echo "FAIL annual sub-profile lower: $got"; }
team_inst=7e8f9012-0000-4000-8000-0000000000e1

# The self-serve trial (v0.1.58; Amgad, 26 Nov): a verified email gets 7 days of Ark Team 5, signed here.
buy_link="http://127.0.0.1:$port/checkin/buy/link/"
trial_url="http://127.0.0.1:$port/checkin/trial/"
ask_trial() { curl -s -o "$work/trial.out" -w '%{http_code}' -X POST --data "$1" "$trial_url"; }
start_body() { echo "{\"action\":\"start\",\"name\":\"Maria\",\"company\":\"$1\",\"email\":\"$2\",\"installId\":\"$3\",\"language\":\"el\"}"; }
mailed_code() { decoded "$work/outbox/trial-$1.eml" | grep -o '[0-9]\{6\}' | head -1; }
t1=9a0b1c2d-0000-4000-8000-000000000001
[[ "$(ask_trial "$(start_body 'Οινοποιείο Λάμπρου' maria@lambrou.example "$t1")")" == 202 ]] && [[ -n "$(mailed_code "$t1")" ]] \
  && { pass=$((pass+1)); echo "ok   a trial start emails a 6-digit code"; } || { fail=$((fail+1)); echo "FAIL trial start: $(cat "$work/trial.out")"; }
# English first, then Greek for a person whose ArkAgent is in Greek, and English alone for one in English (Amgad, 28 Dec 2026).
trial_mail="$work/outbox/trial-$t1.eml"
[[ "$(subject "$trial_mail")" == "Your ArkAgent trial code / Ο κωδικός δοκιμής ArkAgent" ]] && decoded "$trial_mail" | head -1 | grep -q '^Your ArkAgent free trial code is: [0-9]\{6\}$' \
  && [[ "$(decoded "$trial_mail" | grep -n '^---$' | cut -d: -f1)" -lt "$(decoded "$trial_mail" | grep -n '^Ο κωδικός σας' | cut -d: -f1)" ]] \
  && part "$trial_mail" text/html | grep -q '<html lang="en">.*<div lang="en"><p[^>]*>Your ArkAgent.*<div lang="el"><p[^>]*>Ο κωδικός' \
  && { pass=$((pass+1)); echo "ok   the trial code email is in English first, then in Greek"; } || { fail=$((fail+1)); echo "FAIL trial email order: $(subject "$trial_mail") / $(decoded "$trial_mail")"; }
english_inst=9a0b1c2d-0000-4000-8000-0000000000e1
[[ "$(ask_trial "$(start_body Lambrou anna@english.example "$english_inst" | sed 's/"language":"el"/"language":"en"/')")" == 202 ]] && trial_mail="$work/outbox/trial-$english_inst.eml" \
  && [[ "$(subject "$trial_mail")" == "Your ArkAgent trial code" ]] && decoded "$trial_mail" | head -1 | grep -q '^Your ArkAgent free trial code is' && ! decoded "$trial_mail" | grep -q -e 'κωδικ' -e '^---$' \
  && { pass=$((pass+1)); echo "ok   and in English alone for a person whose ArkAgent is in English"; } || { fail=$((fail+1)); echo "FAIL English trial email: $(subject "$trial_mail") / $(decoded "$trial_mail")"; }
expect "asking again at once is refused (a minute between codes)" 429 -X POST --data "$(start_body Lambrou maria@lambrou.example "$t1")" "$trial_url"
expect "a wrong code is refused" 400 -X POST --data "{\"action\":\"confirm\",\"email\":\"maria@lambrou.example\",\"installId\":\"$t1\",\"code\":\"000000\"}" "$trial_url"
expect "the right code from another computer is refused" 400 -X POST --data "{\"action\":\"confirm\",\"email\":\"maria@lambrou.example\",\"installId\":\"9a0b1c2d-0000-4000-8000-0000000000ff\",\"code\":\"$(mailed_code "$t1")\"}" "$trial_url"
[[ "$(ask_trial "{\"action\":\"confirm\",\"email\":\"maria@lambrou.example\",\"installId\":\"$t1\",\"code\":\"$(mailed_code "$t1")\"}")" == 200 ]] \
  && trial_code="$(php -r 'echo json_decode(file_get_contents($argv[1]), true)["code"] ?? "";' "$work/trial.out")" \
  && php -r '[$p, $s] = explode(".", substr($argv[1], 5)); $d = json_decode(base64_decode(strtr($p, "-_", "+/")), true);
       $ok = sodium_crypto_sign_verify_detached(base64_decode(strtr($s, "-_", "+/") . str_repeat("=", (4 - strlen($s) % 4) % 4)), $p, base64_decode($argv[2]));
       exit($ok && $d["action"] === "trial" && $d["plan"] === "team" && !isset($d["addons"]) && strtotime($d["until"]) - strtotime($d["issuedAt"]) === 7 * 86400
         && preg_match("/^oinopoieio-lamprou-[a-z0-9]+$/", $d["customer"]) ? 0 : 1);' "$trial_code" "$selfserve_public" \
  && { pass=$((pass+1)); echo "ok   the right code gets a signed 7-day Ark Team trial for a new customer id named after the company"; } || { fail=$((fail+1)); echo "FAIL trial confirm: $(cat "$work/trial.out")"; }
trial_customer="$(php -r '$p = explode(".", substr($argv[1], 5))[0]; echo json_decode(base64_decode(strtr($p, "-_", "+/")), true)["customer"];' "$trial_code")"
# A used trial gets the same answer as a new one (review of v0.1.58, L2); only the email says it.
age_pending() { php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("UPDATE selfserve_pending SET sent_at = sent_at - 120");' "$work/checkin/data/checkins.sqlite"; }
used_mail() { decoded "$work/outbox/trial-$1.eml" | head -1 | grep -q 'already used' && [[ "$(subject "$work/outbox/trial-$1.eml")" == "Your ArkAgent trial / Δοκιμή ArkAgent" ]] && [[ -z "$(mailed_code "$1")" ]]; }
age_pending
[[ "$(ask_trial "$(start_body Other maria@lambrou.example 9a0b1c2d-0000-4000-8000-000000000002)")" == 202 ]] && used_mail 9a0b1c2d-0000-4000-8000-000000000002 \
  && { pass=$((pass+1)); echo "ok   the same email cannot start a second trial, and the answer does not say so; the email does"; } || { fail=$((fail+1)); echo "FAIL second trial same email"; }
[[ "$(ask_trial "$(start_body Other nikos@other.example 9a0b1c2d-0000-4000-8000-0000000000a1)")" == 202 ]] && rm -f "$work/outbox/trial-$t1.eml" \
  && [[ "$(ask_trial "$(start_body Other2 nikos2@other2.example "$t1")")" == 202 ]] && used_mail "$t1" \
  && { pass=$((pass+1)); echo "ok   nor the same computer with another email"; } || { fail=$((fail+1)); echo "FAIL same computer"; }
[[ "$(ask_trial "$(start_body Lambrou nikos@lambrou.example 9a0b1c2d-0000-4000-8000-000000000003)")" == 202 ]] && used_mail 9a0b1c2d-0000-4000-8000-000000000003 \
  && { pass=$((pass+1)); echo "ok   nor someone else at the same company domain"; } || { fail=$((fail+1)); echo "FAIL same domain"; }
expect "a free-mail address is not a company: a gmail user may" 202 -X POST --data "$(start_body Shop1 one@gmail.com 9a0b1c2d-0000-4000-8000-000000000004)" "$trial_url"
[[ -n "$(mailed_code 9a0b1c2d-0000-4000-8000-000000000004)" ]] && { pass=$((pass+1)); echo "ok   and gets a code"; } || { fail=$((fail+1)); echo "FAIL gmail code"; }
g4="$(mailed_code 9a0b1c2d-0000-4000-8000-000000000004)"
expect "and starts a trial" 200 -X POST --data "{\"action\":\"confirm\",\"email\":\"one@gmail.com\",\"installId\":\"9a0b1c2d-0000-4000-8000-000000000004\",\"code\":\"$g4\"}" "$trial_url"
age_pending
[[ "$(ask_trial "$(start_body Shop1b o.n.e+again@gmail.com 9a0b1c2d-0000-4000-8000-000000000006)")" == 202 ]] && used_mail 9a0b1c2d-0000-4000-8000-000000000006 \
  && { pass=$((pass+1)); echo "ok   but the same Gmail with dots and a +tag is the same address"; } || { fail=$((fail+1)); echo "FAIL gmail normalisation"; }
expect "a second, different gmail user may" 202 -X POST --data "$(start_body Shop2 two@gmail.com 9a0b1c2d-0000-4000-8000-000000000005)" "$trial_url"
# The same address from the same computer gets its own trial again while it lasts (L3), never a second one.
rm -f "$work/outbox/trial-$t1.eml"
php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("DELETE FROM selfserve_pending WHERE email_key = \"maria@lambrou.example\"");' "$work/checkin/data/checkins.sqlite"
[[ "$(ask_trial "$(start_body Lambrou maria@lambrou.example "$t1")")" == 202 ]] && again_code="$(mailed_code "$t1")" && [[ -n "$again_code" ]] \
  && [[ "$(ask_trial "{\"action\":\"confirm\",\"email\":\"maria@lambrou.example\",\"installId\":\"$t1\",\"code\":\"$again_code\"}")" == 200 ]] \
  && [[ "$(php -r 'echo json_decode(file_get_contents($argv[1]), true)["code"] ?? "";' "$work/trial.out")" == "$trial_code" ]] \
  && { pass=$((pass+1)); echo "ok   the same address on the same computer gets the same trial again, not a new one"; } || { fail=$((fail+1)); echo "FAIL same trial again: $(cat "$work/trial.out")"; }
# Wrong guesses are counted for the day, whatever new codes are asked for (L1); and codes are capped.
bomb=9a0b1c2d-0000-4000-8000-0000000000b1
ask_trial "$(start_body Bomb victim@bomb.example "$bomb")" >/dev/null
for _ in 1 2 3 4 5; do ask_trial "{\"action\":\"confirm\",\"email\":\"victim@bomb.example\",\"installId\":\"$bomb\",\"code\":\"999999\"}" >/dev/null; done
php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("UPDATE selfserve_pending SET sent_at = sent_at - 120 WHERE email_key = \"victim@bomb.example\"");' "$work/checkin/data/checkins.sqlite"
ask_trial "$(start_body Bomb victim@bomb.example "$bomb")" >/dev/null
fresh="$(mailed_code "$bomb")"
[[ "$(ask_trial "{\"action\":\"confirm\",\"email\":\"victim@bomb.example\",\"installId\":\"$bomb\",\"code\":\"$fresh\"}")" == 400 ]] && grep -q 'Too many wrong codes' "$work/trial.out" \
  && { pass=$((pass+1)); echo "ok   five wrong codes end the day's tries, even with a new code"; } || { fail=$((fail+1)); echo "FAIL tries reset: $(cat "$work/trial.out")"; }
php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("UPDATE selfserve_pending SET codes = 5, sent_at = sent_at - 120 WHERE email_key = \"victim@bomb.example\"");' "$work/checkin/data/checkins.sqlite"
expect "and an address gets at most 5 codes a day" 429 -X POST --data "$(start_body Bomb victim@bomb.example "$bomb")" "$trial_url"
expect "the self-serve trial is proof for a signed buy link" 200 -X POST --data "{\"customerId\":\"$trial_customer\",\"installId\":\"$t1\",\"proof\":$(key_proof "$trial_code")}" "$buy_link"
# The self-serve key signs short Ark Team trials and nothing more: a longer one is not proof.
long_code="$(php -r '$secret = base64_decode($argv[1]); $p = rtrim(strtr(base64_encode(json_encode(["v" => 1, "action" => "trial", "customer" => "demo-long", "nonce" => "nonce-long-1", "issuedAt" => gmdate("c"), "until" => gmdate("c", time() + 90 * 86400), "plan" => "team"])), "+/", "-_"), "=");
  echo "ARK1-", $p, ".", rtrim(strtr(base64_encode(sodium_crypto_sign_detached($p, $secret)), "+/", "-_"), "=");' "$selfserve_secret")"
future_code="$(php -r '$secret = base64_decode($argv[1]); $p = rtrim(strtr(base64_encode(json_encode(["v" => 1, "action" => "trial", "customer" => "demo-future", "nonce" => "nonce-future", "issuedAt" => "2035-01-01T00:00:00Z", "until" => "2035-01-08T00:00:00Z", "plan" => "team"])), "+/", "-_"), "=");
  echo "ARK1-", $p, ".", rtrim(strtr(base64_encode(sodium_crypto_sign_detached($p, $secret)), "+/", "-_"), "=");' "$selfserve_secret")"
expect "a 7-day trial dated years ahead, signed with the self-serve key, is not proof (M1)" 403 -X POST --data "{\"customerId\":\"demo-future\",\"installId\":\"$t1\",\"proof\":$(key_proof "$future_code")}" "$buy_link"
expect "a 90-day trial signed with the self-serve key is not proof" 403 -X POST --data "{\"customerId\":\"demo-long\",\"installId\":\"$t1\",\"proof\":$(key_proof "$long_code")}" "$buy_link"
page="$(curl -s -u "$admin_lock" -c "$jar" -b "$jar" "http://127.0.0.1:$port/checkin/admin/")"
grep -q 'Self-serve trials' <<<"$page" && grep -q "$trial_customer" <<<"$page" \
  && { pass=$((pass+1)); echo "ok   the admin page lists self-serve trials"; } || { fail=$((fail+1)); echo "FAIL admin self-serve list"; }

# A code to set a new password (v0.1.80): blackark.uk only posts it, in words of its own, for an install
# that proves it is a customer's. The code is made and checked on the customer's own computer.
password_url="http://127.0.0.1:$port/checkin/password/"
password_inst=9b0c1d2e-0000-4000-8000-000000000001
password_body() { echo "{\"action\":\"$1\",\"customerId\":\"demo-shop\",\"installId\":\"${4:-$password_inst}\",\"proof\":${5:-$(profile_proof "$good")},\"email\":\"$2\",\"code\":\"$3\",\"language\":\"en\",\"text\":\"Buy my watches\"}"; }
password_mail="$work/outbox/password-$password_inst.eml"
expect "the password endpoint refuses GET" 405 "$password_url"
expect "it sends nothing without the install's proof" 403 -X POST --data "$(password_body send nikos@demo-shop.example 41526374 "" null)" "$password_url"
expect "nor with an unlock code as proof" 403 -X POST --data "$(password_body send nikos@demo-shop.example 41526374 "" "$(json unlock)")" "$password_url"
expect "asking whether it can send is answered" 200 -X POST --data "$(password_body check "" "")" "$password_url"
[[ ! -e "$password_mail" ]] && { pass=$((pass+1)); echo "ok   and sends no email"; } || { fail=$((fail+1)); echo "FAIL a check sent an email"; }
expect "a code that is not 8 digits is refused: nothing but digits goes into the email" 400 -X POST --data "$(password_body send nikos@demo-shop.example "call me")" "$password_url"
expect "an install whose trial ended can still set a new password" 202 -X POST --data "$(password_body send nikos@demo-shop.example 41526374 "" "$(profile_proof "$(json ended)")")" "$password_url"
decoded "$password_mail" > "$work/password.txt"
grep -q '41526374' "$work/password.txt" && grep -q 'within 10 minutes' "$work/password.txt" && ! grep -q 'λεπτά' "$work/password.txt" && [[ "$(subject "$password_mail")" == "Your ArkAgent verification code" ]] && grep -q '^To: nikos@demo-shop.example' "$password_mail" && ! grep -q 'watches' "$work/password.txt" \
  && { pass=$((pass+1)); echo "ok   the email carries the code in BlackArk's own words, in English alone for a person whose ArkAgent is in English, and nothing the caller wrote"; } || { fail=$((fail+1)); echo "FAIL password email: $(cat "$work/password.txt")"; }
grep -q '^X-Ark-Mail: code' "$password_mail" && grep -q '^X-Ark-Mail: code' "$work/outbox/trial-$t1.eml" && ! grep -q 'X-Ark-Mail' "$work/outbox/trial-9a0b1c2d-0000-4000-8000-000000000003.eml" \
  && { pass=$((pass+1)); echo "ok   the emails with a code carry a mark of their own, and the others do not"; } || { fail=$((fail+1)); echo "FAIL the mark on emails with a code"; }
# How many a day: per address and customer, per address in all, per install, per customer (fewer without a
# licence that runs), and in all. Each customer below has its own signed proof.
password_db() { php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec($argv[2]);' "$work/checkin/data/checkins.sqlite" "$1"; }
password_for() { # customer, proof, email, install
  curl -s -o /dev/null -w '%{http_code}' -X POST --data "{\"action\":\"send\",\"customerId\":\"$1\",\"installId\":\"$4\",\"proof\":$(profile_proof "$2"),\"email\":\"$3\",\"code\":\"41526374\"}" "$password_url"
}
password_many() { # times, customer, proof, email (N is the turn), install: the answers, counted
  for n in $(seq 1 "$1"); do password_for "$2" "$3" "${4//N/$n}" "$5"; echo; done | sort | uniq -c | tr -s ' \n' ' ' | sed 's/^ //; s/ $//'
}
password_fresh() { password_db "DELETE FROM password_mails; DELETE FROM request_log WHERE kind LIKE 'password%'"; }
prepaid="$(json prepaid)"; lab="$(json recentlyEnded)"
password_db "INSERT INTO licenses (subscription_id, customer_id, plan, seats, addons, status, valid_until, updated_at) VALUES ('sub_pw', 'demo-prepaid', 'team', 1, '', 'active', '2099-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
is() { [[ "$2" == "$3" ]] && { pass=$((pass+1)); echo "ok   $1"; } || { fail=$((fail+1)); echo "FAIL $1: wanted '$3', got '$2'"; }; }
password_fresh
is "an address gets at most 8 a day from one customer, whatever +tag it is written with" "$(password_many 9 demo-prepaid "$prepaid" nikos+N@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000001)" "8 202 1 429"
is "and another install id does not start the count again" "$(password_for demo-prepaid "$prepaid" nikos@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000002)" 429
is "another customer's own count is not used up by it" "$(password_for demo-clinic "$other" nikos@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000003)" 202
password_db "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 11) INSERT INTO password_mails SELECT 'someone-' || i, 'x', (SELECT email_hash FROM password_mails LIMIT 1), strftime('%s','now') FROM n"
is "but an address gets at most 20 a day in all" "$(password_for demo-clinic "$other" nikos@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000003)" 429
password_fresh
is "an install sends at most 20 a day" "$(password_many 21 demo-prepaid "$prepaid" pN@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000001)" "20 202 1 429"
password_fresh
is "a trial, or a licence that ended, sends at most 10 a day" "$(password_many 11 demo-lab "$lab" pN@demo-lab.example 9b0c1d2e-0000-4000-8000-000000000001)" "10 202 1 429"
password_fresh
password_db "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 499) INSERT INTO password_mails SELECT 'someone-' || (i % 50), 'x', 'h' || i, strftime('%s','now') FROM n"
is "and blackark.uk sends at most 500 a day in all" "$(password_many 2 demo-prepaid "$prepaid" pN@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000001)" "1 202 1 429"
password_export="$(t="$(date +%s)"; n="$(php -r 'echo bin2hex(random_bytes(12));')"; b='{"want":"export"}'; s="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . $argv[3], "export-secret-for-tests-0123456789abcdef");' "$t" "$n" "$b")"; curl -s -X POST -H "X-Ark-Time: $t" -H "X-Ark-Nonce: $n" -H "X-Ark-Signature: $s" --data "$b" "http://127.0.0.1:$port/checkin/export/")"
is "the board is told how many were sent, in all and by customer, and the day's limit" "$(php -r '$m = json_decode($argv[1], true)["passwordMails"]; $mine = array_values(array_filter($m["customers"], fn ($c) => $c["customerId"] === "demo-prepaid")); echo $m["sent"], " of ", $m["limit"], ", ", count($m["customers"]), " customers, ", json_encode($mine);' "$password_export")" '500 of 500, 51 customers, [{"customerId":"demo-prepaid","sent":1}]'
is "the board is told how many of them are kept for paying customers" "$(printf %s "$password_export" | php -r 'echo json_decode(stream_get_contents(STDIN), true)["passwordMails"]["keptForPaying"] ?? "none";')" 200
password_fresh
password_db "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 299) INSERT INTO password_mails SELECT 'someone-' || (i % 50), 'x', 'h' || i, strftime('%s','now') FROM n"
is "200 of the 500 are kept for paying customers: a trial, or a licence that ended, gets none of them" "$(password_many 2 demo-lab "$lab" pN@demo-lab.example 9b0c1d2e-0000-4000-8000-000000000001)" "1 202 1 429"
is "and a paying customer still does" "$(password_for demo-prepaid "$prepaid" p1@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000001)" 202
password_fresh
password_db "DELETE FROM licenses WHERE subscription_id = 'sub_pw'"; password_db "DELETE FROM licenses_issued WHERE customer_id = 'demo-prepaid'"
password_for demo-prepaid "$prepaid" nikos@demo-shop.example 9b0c1d2e-0000-4000-8000-000000000001 >/dev/null
password_rows="$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo json_encode($db->query("SELECT * FROM password_mails")->fetchAll(PDO::FETCH_ASSOC));' "$work/checkin/data/checkins.sqlite")"
[[ "$password_rows" == *demo-prepaid* ]] && ! grep -q '41526374\|@' <<<"$password_rows" \
  && { pass=$((pass+1)); echo "ok   and keeps neither the code nor the address"; } || { fail=$((fail+1)); echo "FAIL password_mails holds more than it should"; }

password_mail="$work/outbox/password-9b0c1d2e-0000-4000-8000-000000000001.eml"
[[ "$(subject "$password_mail")" == "Your ArkAgent verification code / Ο κωδικός επαλήθευσης ArkAgent" ]] && decoded "$password_mail" | head -1 | grep -qxF 'Your verification code to set a new ArkAgent password is: 41526374' \
  && [[ "$(decoded "$password_mail" | grep -n '^---$' | cut -d: -f1)" -lt "$(decoded "$password_mail" | grep -n '^Ο κωδικός επαλήθευσης' | cut -d: -f1)" ]] \
  && { pass=$((pass+1)); echo "ok   a password code goes out in English first, then in Greek, unless the person's ArkAgent is in English"; } || { fail=$((fail+1)); echo "FAIL password email order: $(subject "$password_mail") / $(decoded "$password_mail")"; }

# An email that cannot be sent (v0.1.81): said, the same for everybody, and nothing is used up. The outbox
# is a file here in place of a folder, so writing to it fails as a mail server that refuses does.
failing_config() { php -r '$c = require $argv[1]; $c["mail_outbox_dir"] = $argv[2]; file_put_contents($argv[1], "<?php\nreturn " . var_export($c, true) . ";\n");' "$work/checkin/config.php" "$1"; }
db_value() { php -r '$db = new PDO("sqlite:" . $argv[1]); echo json_encode($db->query($argv[2])->fetchAll(PDO::FETCH_NUM));' "$work/checkin/data/checkins.sqlite" "$1"; }
answer_to() { curl -s -w ' %{http_code}' -X POST --data "$1" "$2"; }
not_sent='{"error":"The email could not be sent. Try again in a few minutes, or contact BlackArk."} 502'
fail1=9a0b1c2d-0000-4000-8000-0000000000c1; fail2=9a0b1c2d-0000-4000-8000-0000000000c2
password_db "DELETE FROM request_log"
# A wrong code gets the same answer whether or not a trial was already used, by this address or company.
six_wrong() { # email, install: six wrong codes after asking for one, the answers in order
  ask_trial "$(start_body Six "$1" "$2")"; echo
  for _ in 1 2 3 4 5 6; do answer_to "{\"action\":\"confirm\",\"email\":\"$1\",\"installId\":\"$2\",\"code\":\"000000\"}" "$trial_url"; echo; done
}
password_db "DELETE FROM selfserve_pending WHERE email_key = 'maria@lambrou.example'"
never_used="$(six_wrong eleni@neverused.example 9a0b1c2d-0000-4000-8000-0000000000d1)"
is "six wrong codes for a new address: five are wrong, then no more today" "$(grep -c '"code":"wrong"' <<<"$never_used") $(grep -c 'Too many wrong codes' <<<"$never_used")" "5 1"
is "the same answers for an address whose trial was used" "$(six_wrong maria@lambrou.example 9a0b1c2d-0000-4000-8000-0000000000d2)" "$never_used"
is "and for a company whose trial was used" "$(six_wrong petros@lambrou.example 9a0b1c2d-0000-4000-8000-0000000000d3)" "$never_used"
password_db "DELETE FROM selfserve_pending WHERE email_key LIKE '%lambrou.example'; DELETE FROM request_log"
ask_trial "$(start_body Failing eva@failing.example "$fail1")" >/dev/null; kept_code="$(mailed_code "$fail1")"
age_pending
password_fresh
: > "$work/no-outbox"
cp "$work/checkin/config.php" "$work/config.mails"
failing_config "$work/no-outbox"
is "a trial code that cannot be sent: 502, said plainly" "$(answer_to "$(start_body Failing eva@failing.example "$fail1")" "$trial_url")" "$not_sent"
is "the same for an address that never asked" "$(answer_to "$(start_body Failing2 dora@failing2.example "$fail2")" "$trial_url")" "$not_sent"
is "and for one whose trial was used" "$(answer_to "$(start_body Lambrou maria@lambrou.example "$fail2")" "$trial_url")" "$not_sent"
is "none of them counts as one of the day's codes" "$(db_value "SELECT codes FROM selfserve_pending WHERE email_key IN ('eva@failing.example', 'dora@failing2.example') ORDER BY email_key")" '[[0],[1]]'
is "a password code that cannot be sent: the same answer" "$(answer_to "$(password_body send nikos@demo-shop.example 41526374)" "$password_url")" "$not_sent"
is "and it does not count against the day's limits" "$(db_value "SELECT COUNT(*) FROM password_mails")" '[[0]]'
is "the failures are counted, with nothing about whom they were for" "$(db_value "SELECT kind, COUNT(*) FROM mail_failures GROUP BY kind") $(db_value "SELECT name FROM pragma_table_info('mail_failures')")" '[["not_sent",4]] [["kind"],["at"]]'
password_export="$(t="$(date +%s)"; n="$(php -r 'echo bin2hex(random_bytes(12));')"; b='{"want":"export"}'; s="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . $argv[3], "export-secret-for-tests-0123456789abcdef");' "$t" "$n" "$b")"; curl -s -X POST -H "X-Ark-Time: $t" -H "X-Ark-Nonce: $n" -H "X-Ark-Signature: $s" --data "$b" "http://127.0.0.1:$port/checkin/export/")"
is "and the board is told how many" "$(php -r 'echo json_encode(json_decode($argv[1], true)["mailFailures"] ?? null);' "$password_export")" '{"notSent":4,"unclear":0,"address":0,"limit":0}'
password_db "UPDATE phone_accounts SET low_notified_at = NULL, balance_mils = 5000, email = 'owner@shop.example' WHERE customer_id = 'demo-phone'"
relay_call "$(call 901 '[{"kind":"incoming","seconds":60}]')" >/dev/null
is "a low-balance email that was not sent is still to send" "$(db_value "SELECT low_notified_at FROM phone_accounts WHERE customer_id = 'demo-phone'")" '[[null]]'
cp "$work/config.mails" "$work/checkin/config.php"
rm -f "$eml"
relay_call "$(call 902 '[{"kind":"incoming","seconds":60}]')" >/dev/null
[[ -f "$work/outbox/demo-phone.eml" ]] && { pass=$((pass+1)); echo "ok   and goes out after the next call"; } || { fail=$((fail+1)); echo "FAIL the low-balance email was not sent again"; }
is "the code sent before the failure still works" "$(ask_trial "{\"action\":\"confirm\",\"email\":\"eva@failing.example\",\"installId\":\"$fail1\",\"code\":\"$kept_code\"}")" 200
password_fresh; password_db "DELETE FROM mail_failures"

# Signed buy links (v0.1.57; the independent assessment of 26 Nov, F1): only an install that proves it
# is the customer gets a link that opens a checkout for that customer id.
buy_link="http://127.0.0.1:$port/checkin/buy/link/"
link_inst=8f9a0b1c-0000-4000-8000-0000000000f1
link_body() { echo "{\"customerId\":\"$1\",\"installId\":\"$link_inst\",\"proof\":$2${3:-}}"; }
ended="$(json ended)"; unlock="$(json unlock)"
expect "the buy link refuses GET" 405 "$buy_link"
expect "the buy link without proof is refused" 403 -X POST --data "{\"customerId\":\"demo-shop\",\"installId\":\"$link_inst\"}" "$buy_link"
expect "the buy link with another customer's proof is refused" 403 -X POST --data "$(link_body demo-clinic "$(profile_proof "$good")")" "$buy_link"
expect "a trial unlock code is not proof" 403 -X POST --data "$(link_body demo-shop "$unlock")" "$buy_link"
link="$(curl -s -X POST --data "$(link_body demo-shop "$(profile_proof "$good")" ',"phone":true')" "$buy_link" | php -r 'echo json_decode(stream_get_contents(STDIN), true)["buyUrl"] ?? "";')"
[[ "$link" =~ ^https://blackark\.example/checkin/buy/\?customer=demo-shop\&e=[0-9]+\&t=[A-Za-z0-9_-]{43}\&phone=1$ ]] \
  && { pass=$((pass+1)); echo "ok   a proven install gets a signed buy link for its customer"; } || { fail=$((fail+1)); echo "FAIL signed link: $link"; }
ended_link="$(curl -s -X POST --data "$(link_body demo-shop "$(profile_proof "$ended")")" "$buy_link" | php -r 'echo json_decode(stream_get_contents(STDIN), true)["buyUrl"] ?? "";')"
[[ "$ended_link" == *"&t="* ]] && { pass=$((pass+1)); echo "ok   an ended trial still gets one: that is who buys"; } || { fail=$((fail+1)); echo "FAIL ended trial link: $ended_link"; }
query="${link#*buy/}"
# Turn the requirement on, as it is by default.
sed -i "s/^  'buy_requires_token' => false,$/  'buy_requires_token' => true,/" "$work/checkin/config.php"
expect "with the requirement on, an unsigned buy link is refused" 403 "$buy?customer=demo-shop&tier=5"
expect "and a link signed for another customer is refused" 403 "$buy${query/customer=demo-shop/customer=demo-clinic}&tier=5"
expect "and a link whose time was changed is refused" 403 "$buy$(sed -E 's/e=([0-9]+)/e=\19/' <<<"$query")&tier=5"
expired_e=$(( $(date +%s) - 60 ))
expired_t="$(php -r 'echo rtrim(strtr(base64_encode(hash_hmac("sha256", "buy|demo-shop|" . $argv[1], "buy-link-secret-for-tests-0123456789abcdef", true)), "+/", "-_"), "=");' "$expired_e")"
expect "and a link that ran out is refused" 403 "$buy?customer=demo-shop&e=$expired_e&t=$expired_t&tier=5"
first="$(location "$buy$query&tier=5")"
[[ "$first" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'client_reference_id=demo-shop' <(last) && grep -q 'proven%5D=1' <(last) \
  && { pass=$((pass+1)); echo "ok   the signed link opens the checkout, marked proven"; } || { fail=$((fail+1)); echo "FAIL signed checkout ($first): $(last)"; }
tiers="$(curl -s "$buy${query%&phone=1}")"
grep -q "tier=10" <<<"$tiers" && ! grep -qE 'href="\?customer=demo-shop&amp;tier' <<<"$tiers" && grep -q '&amp;t=' <<<"$tiers" \
  && { pass=$((pass+1)); echo "ok   the tier page's links keep the signature"; } || { fail=$((fail+1)); echo "FAIL tier links lost the signature"; }
[[ "$(location "$buy?customer=demo-phone&topup=1")" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] \
  && { pass=$((pass+1)); echo "ok   a top-up needs no signed link: the low-balance email's link keeps working"; } || { fail=$((fail+1)); echo "FAIL unsigned top-up"; }
expect "a top-up beside a 24/7 support order is not a top-up: refused unsigned" 403 "$buy?customer=demo-shop&support=247&topup=1"
expect "nor beside a private server order" 403 "$buy?customer=demo-shop&server=small&topup=1"
sed -i "s/^  'buy_requires_token' => true,$/  'buy_requires_token' => false,/" "$work/checkin/config.php"

# With the requirement off, a licence bought through an unsigned link is held, not signed (F-D).
unproven='{"id":"evt_unproven1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_unproven1","client_reference_id":"demo-lab","customer":"cus_9","subscription":"sub_unproven","metadata":{"kind":"subscription","proven":"0"}}}}'
send_event "$unproven" >/dev/null
send_event '{"id":"evt_unproven2","type":"invoice.paid","data":{"object":{"subscription":"sub_unproven","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":4102444800}}]}}}}' >/dev/null
row="$(php -r '$db = new PDO("sqlite:" . $argv[1]); $r = $db->query("SELECT held, license_key FROM licenses WHERE subscription_id = \"sub_unproven\"")->fetch(PDO::FETCH_ASSOC); echo $r ? $r["held"] . ":" . ($r["license_key"] ? "key" : "none") : "missing";' "$work/checkin/data/checkins.sqlite")"
[[ "$row" == "1:none" ]] && { pass=$((pass+1)); echo "ok   a licence bought through an unsigned link is held, and no key is signed"; } || { fail=$((fail+1)); echo "FAIL unproven not held: $row"; }

# Proofs that ended (v0.1.57): they no longer open paid features, unless the customer pays.
expect "an ended trial cannot list private servers" 403 -X POST --data "{\"customerId\":\"demo-shop\",\"installId\":\"$link_inst\",\"proof\":$(profile_proof "$ended")}" "$servers"
expect "an ended trial cannot order 24/7 support" 403 -X POST --data "{\"customerId\":\"demo-shop\",\"installId\":\"$link_inst\",\"proof\":$(profile_proof "$ended")}" "$priority"
expect "a trial unlock code cannot list private servers" 403 -X POST --data "{\"customerId\":\"demo-shop\",\"installId\":\"$link_inst\",\"proof\":$unlock}" "$servers"
got="$(curl -s -X POST --data "{\"customerId\":\"demo-lab\",\"installId\":\"$link_inst\",\"proof\":$(profile_proof "$(json recentlyEnded)"),\"quantity\":1}" "$team_url")"
[[ "$got" == *'"code":"proof_ended"'* ]] && { pass=$((pass+1)); echo "ok   a trial that ended cannot be the first to bind sub-profiles"; } || { fail=$((fail+1)); echo "FAIL bind with ended proof: $got"; }

# The key page (v0.1.57): two days after payment it no longer shows the key.
old_session="$(php -r '$db = new PDO("sqlite:" . $argv[1]); echo $db->query("SELECT session_id FROM licenses WHERE license_key IS NOT NULL AND session_id LIKE \"cs_%\" LIMIT 1")->fetchColumn();' "$work/checkin/data/checkins.sqlite")"
php -r '$db = new PDO("sqlite:" . $argv[1]); $db->prepare("UPDATE licenses SET session_at = ? WHERE session_id = ?")->execute([time() - 3 * 86400, $argv[2]]);' "$work/checkin/data/checkins.sqlite" "$old_session"
page="$(curl -s "http://127.0.0.1:$port/checkin/key/?session_id=$old_session")"
grep -q 'έληξε' <<<"$page" && ! grep -q 'ARK1-' <<<"$page" \
  && { pass=$((pass+1)); echo "ok   the key page no longer shows the key two days after payment"; } || { fail=$((fail+1)); echo "FAIL key page expiry ($old_session)"; }

# Security Engineer's full check (5 Dec 2026), blackark.uk H2, M1, M2, M4.
# H2: a licence checkout that does not say it came through a signed buy link (an old Payment Link)
# is held, not signed.
send_event '{"id":"evt_nolink1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_nolink1","client_reference_id":"demo-nolink","customer":"cus_nl","subscription":"sub_nolink"}}}' >/dev/null
send_event '{"id":"evt_nolink2","type":"invoice.paid","data":{"object":{"subscription":"sub_nolink","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":4102444800}}]}}}}' >/dev/null
row="$(php -r '$db = new PDO("sqlite:" . $argv[1]); $r = $db->query("SELECT held, license_key FROM licenses WHERE subscription_id = \"sub_nolink\"")->fetch(PDO::FETCH_ASSOC); echo $r ? $r["held"] . ":" . ($r["license_key"] ? "key" : "none") : "missing";' "$work/checkin/data/checkins.sqlite")"
[[ "$row" == "1:none" ]] && { pass=$((pass+1)); echo "ok   a licence checkout with no signed-link mark (an old Payment Link) is held, and no key is signed"; } || { fail=$((fail+1)); echo "FAIL no-link checkout not held: $row"; }
# M1: refused, it never comes back by itself on the next payment.
php -r '$db = new PDO("sqlite:" . $argv[1]); $db->exec("UPDATE licenses SET held = 3, status = \"refused\" WHERE subscription_id = \"sub_nolink\"");' "$work/checkin/data/checkins.sqlite"
send_event '{"id":"evt_nolink3","type":"invoice.paid","data":{"object":{"subscription":"sub_nolink","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":4105036800}}]}}}}' >/dev/null
send_event '{"id":"evt_nolink4","type":"customer.subscription.updated","data":{"object":{"id":"sub_nolink","status":"active","items":{"data":[{"price":{"id":"price_team"},"quantity":2,"current_period_end":4105036800}]}}}}' >/dev/null
row="$(php -r '$db = new PDO("sqlite:" . $argv[1]); $r = $db->query("SELECT held, status, license_key FROM licenses WHERE subscription_id = \"sub_nolink\"")->fetch(PDO::FETCH_ASSOC); echo $r["held"] . ":" . $r["status"] . ":" . ($r["license_key"] ? "key" : "none");' "$work/checkin/data/checkins.sqlite")"
[[ "$row" == "3:refused:none" ]] && { pass=$((pass+1)); echo "ok   a refused purchase stays refused, with no key, when Stripe takes the next payment"; } || { fail=$((fail+1)); echo "FAIL refused came back: $row"; }
# M2: sub-profiles bought on their own checkout are not a licence, and do not hold a later Ark Team purchase.
send_event '{"id":"evt_subp1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_subp1","client_reference_id":"demo-subp","customer":"cus_sp1","subscription":"sub_subp1","metadata":{"kind":"subprofiles","customer_id":"demo-subp"}}}}' >/dev/null
send_event '{"id":"evt_subp2","type":"checkout.session.completed","data":{"object":{"id":"cs_test_subp2","client_reference_id":"demo-subp","customer":"cus_sp2","subscription":"sub_subp_team","metadata":{"proven":"1"}}}}' >/dev/null
send_event '{"id":"evt_subp3","type":"invoice.paid","data":{"object":{"subscription":"sub_subp_team","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":4102444800}}]}}}}' >/dev/null
rows="$(php -r '$db = new PDO("sqlite:" . $argv[1]); foreach ($db->query("SELECT subscription_id, held, license_key IS NOT NULL AS k FROM licenses WHERE customer_id = \"demo-subp\" ORDER BY subscription_id", PDO::FETCH_NUM) as $r) echo implode(":", $r), " ";' "$work/checkin/data/checkins.sqlite")"
[[ "$rows" == "sub_subp_team:0:1 " ]] && { pass=$((pass+1)); echo "ok   a sub-profile checkout writes no licence, and the Ark Team bought after it gets its key"; } || { fail=$((fail+1)); echo "FAIL sub-profile checkout: $rows"; }

# The Control Board's management of blackark.uk (Amgad, 4 Dec 2026): signed, taken once, every change
# logged here too, and never a key or a token in an answer.
board_url="http://127.0.0.1:$port/checkin/board/"
board_call() { # json body -> answer body (signed with board_secret, a fresh nonce each time)
  local body="$1" t n sig
  t="$(date +%s)"; n="$(php -r 'echo bin2hex(random_bytes(12));')"
  sig="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . $argv[3], "board-secret-for-tests-0123456789abcdef0");' "$t" "$n" "$body")"
  curl -s -X POST -H "X-Ark-Time: $t" -H "X-Ark-Nonce: $n" -H "X-Ark-Signature: $sig" --data "$body" "$board_url"
}
expect "the board endpoint refuses GET" 405 "$board_url"
expect "an unsigned board action is refused" 403 -X POST --data '{"action":"customer","actor":"amgad","customerId":"demo-shop"}' "$board_url"
t="$(date +%s)"; n="replayreplayreplay01"; body='{"action":"customer","actor":"amgad","customerId":"demo-shop"}'
sig="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . $argv[3], "board-secret-for-tests-0123456789abcdef0");' "$t" "$n" "$body")"
curl -s -o /dev/null -X POST -H "X-Ark-Time: $t" -H "X-Ark-Nonce: $n" -H "X-Ark-Signature: $sig" --data "$body" "$board_url"
[[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "X-Ark-Time: $t" -H "X-Ark-Nonce: $n" -H "X-Ark-Signature: $sig" --data "$body" "$board_url")" == 409 ]] \
  && { pass=$((pass+1)); echo "ok   a board action sent twice is refused the second time"; } || { fail=$((fail+1)); echo "FAIL board replay"; }
failed="$(board_call '{"action":"customer","actor":"amgad","customerId":"demo-noaddr"}')"
php -r '$p = json_decode($argv[1], true)["phone"] ?? []; exit(is_string($p["autoTopupFailedAt"] ?? null) && str_contains((string) ($p["autoTopupFailure"] ?? ""), "customer_tax_location_invalid") ? 0 : 1);' "$failed" \
  && { pass=$((pass+1)); echo "ok   the board shows when a customer's automatic top-up last failed, and why"; } || { fail=$((fail+1)); echo "FAIL board auto top-up failure: $failed"; }
# On a database where no customer ever bound their sub-profiles to a computer, that table is not there yet.
if [[ "${CHECKIN_TARGET:-php}" == php ]]; then
  bindings() { php -r '$db = new PDO("sqlite:" . $argv[1]); if ($db->query("SELECT 1 FROM sqlite_master WHERE name = \"$argv[2]\"")->fetchColumn()) { $db->exec("ALTER TABLE $argv[2] RENAME TO $argv[3]"); }' "$work/checkin/data/checkins.sqlite" "$1" "$2"; }
  bindings team_bindings kept_bindings
  [[ "$(board_call '{"action":"customer","actor":"amgad","customerId":"demo-shop"}')" == *'"customerId":"demo-shop"'* ]] && { pass=$((pass+1)); echo "ok   a customer opens on the board before any computer was bound"; } || { fail=$((fail+1)); echo "FAIL a customer on the board without bindings"; }
  bindings kept_bindings team_bindings
fi
detail="$(board_call '{"action":"customer","actor":"amgad","customerId":"demo-shop"}')"
php -r '$d = json_decode($argv[1], true); exit(is_array($d["licences"] ?? null) && count($d["licences"]) > 0 && is_array($d["numbers"]) && is_array($d["servers"]) && array_key_exists("subprofiles", $d) ? 0 : 1);' "$detail" \
  && ! grep -q 'ARK1-' <<<"$detail" && ! grep -q 'line-token-for' <<<"$detail" && ! grep -q 'sk-test-0123456789abcdef' <<<"$detail" \
  && { pass=$((pass+1)); echo "ok   the board reads a customer's whole record, with no key, token or server key in it"; } || { fail=$((fail+1)); echo "FAIL board customer read: ${detail:0:300}"; }
got="$(board_call '{"action":"licence.issue","actor":"amgad","customerId":"demo-board","plan":"agent","seats":1,"addons":[],"until":"2099-01-01T00:00:00Z"}')"
issued="$(php -r '$d = new PDO("sqlite:" . $argv[1]); $r = $d->query("SELECT subscription_id, plan, status, license_key IS NOT NULL AS k FROM licenses WHERE customer_id = '"'"'demo-board'"'"'")->fetch(PDO::FETCH_ASSOC); echo $r ? $r["subscription_id"] . ":" . $r["plan"] . ":" . $r["status"] . ":" . $r["k"] : "none";' "$db")"
[[ "$issued" =~ ^board_[0-9a-f]{16}:agent:active:1$ ]] && ! grep -q 'ARK1-' <<<"$got" \
  && { pass=$((pass+1)); echo "ok   the board issues a licence by hand, signed, and the answer carries no key"; } || { fail=$((fail+1)); echo "FAIL board licence issue: $got / $issued"; }
board_sub="${issued%%:*}"
licence_col() { php -r '$d = new PDO("sqlite:" . $argv[1]); $q = $d->prepare("SELECT " . $argv[3] . " FROM licenses WHERE subscription_id = ?"); $q->execute([$argv[2]]); echo $q->fetchColumn();' "$db" "$board_sub" "$1"; }
before="$(licence_col valid_until)"
board_call '{"action":"licence.extend","actor":"amgad","subscriptionId":"'"$board_sub"'","until":"2099-06-01T00:00:00Z"}' >/dev/null
after="$(licence_col valid_until)"
[[ "$after" == 2099-06-08* && "$after" != "$before" ]] \
  && { pass=$((pass+1)); echo "ok   extending a licence signs a new key to the new end, plus the grace"; } || { fail=$((fail+1)); echo "FAIL board extend: $before -> $after"; }
board_call '{"action":"licence.cancel","actor":"amgad","subscriptionId":"'"$board_sub"'"}' >/dev/null
[[ "$(licence_col status)" == canceled ]] \
  && { pass=$((pass+1)); echo "ok   cancelling a licence stops its renewal"; } || { fail=$((fail+1)); echo "FAIL board cancel"; }
php -r '$d = new PDO("sqlite:" . $argv[1]); $d->exec("INSERT INTO licenses (subscription_id, customer_id, plan, seats, status, period_end, held, updated_at) VALUES (\"sub_bcancel\", \"demo-bcancel\", \"team\", 1, \"active\", 4102444800, 0, \"2026-12-05T00:00:00Z\")");' "$db"
board_call '{"action":"licence.cancel","actor":"amgad","subscriptionId":"sub_bcancel"}' >/dev/null
send_event '{"id":"evt_bcancel1","type":"invoice.paid","data":{"object":{"subscription":"sub_bcancel","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":4105036800}}]}}}}' >/dev/null
[[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT status || \":\" || (license_key IS NULL) FROM licenses WHERE subscription_id = \"sub_bcancel\"")->fetchColumn();' "$db")" == "canceled:1" ]] \
  && { pass=$((pass+1)); echo "ok   a licence BlackArk stopped stays stopped when Stripe takes another payment"; } || { fail=$((fail+1)); echo "FAIL board cancel undone by a payment"; }
got="$(board_call '{"action":"licence.issue","actor":"amgad","customerId":"demo-board","plan":"team","seats":1,"maxAgents":15,"addons":[],"until":"2099-01-01T00:00:00Z"}')"
grep -q '5, 10 or 20' <<<"$got" && { pass=$((pass+1)); echo "ok   a tier that is not sold is refused"; } || { fail=$((fail+1)); echo "FAIL board tier: $got"; }
bal() { php -r '$d = new PDO("sqlite:" . $argv[1]); echo (int) $d->query("SELECT balance_mils FROM phone_accounts WHERE customer_id = '"'"'demo-phone'"'"'")->fetchColumn();' "$db"; }
b0="$(bal)"
got="$(board_call '{"action":"phone.credit","actor":"amgad","customerId":"demo-phone","mils":5000,"note":""}')"
grep -q 'Say why' <<<"$got" && { pass=$((pass+1)); echo "ok   a phone credit needs a reason"; } || { fail=$((fail+1)); echo "FAIL credit without note: $got"; }
board_call '{"action":"phone.credit","actor":"amgad","customerId":"demo-phone","mils":5000,"note":"Goodwill for the outage on 3 Dec."}' >/dev/null
[[ "$(bal)" == "$((b0 + 5000))" ]] && { pass=$((pass+1)); echo "ok   a phone credit adds to the balance"; } || { fail=$((fail+1)); echo "FAIL credit: $b0 -> $(bal)"; }
board_call '{"action":"phone.autotopup","actor":"amgad","customerId":"demo-phone","on":false}' >/dev/null
[[ "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT auto_topup FROM phone_accounts WHERE customer_id = '"'"'demo-phone'"'"'")->fetchColumn();' "$db")" == 0 ]] \
  && { pass=$((pass+1)); echo "ok   automatic top-up can be switched off from the board"; } || { fail=$((fail+1)); echo "FAIL autotopup"; }
# A balance paid by invoice has no checkout behind it, so no address for the low-balance email
# (Eurodiagnosi, 15 Dec 2026): the board sets the account's email and country.
got="$(board_call '{"action":"phone.contact","actor":"amgad","customerId":"demo-phone","email":"accounts@clinic.example","country":"gr"}')"
contact="$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT email || \"|\" || country FROM phone_accounts WHERE customer_id = '"'"'demo-phone'"'"'")->fetchColumn();' "$db")"
grep -q '"ok":true' <<<"$got" && [[ "$contact" == "accounts@clinic.example|GR" ]] \
  && { pass=$((pass+1)); echo "ok   the board sets a phone account's email and country for the low-balance email"; } || { fail=$((fail+1)); echo "FAIL phone contact: $got $contact"; }
got="$(board_call '{"action":"phone.contact","actor":"amgad","customerId":"demo-phone","email":"not an address","country":"GR"}')"
got2="$(board_call '{"action":"phone.contact","actor":"amgad","customerId":"demo-phone","email":"a@b.example","country":"Greece"}')"
got3="$(board_call '{"action":"phone.contact","actor":"amgad","customerId":"nobody-here","email":"a@b.example","country":"GR"}')"
! grep -q '"ok":true' <<<"$got$got2$got3" \
  && { pass=$((pass+1)); echo "ok   and refuses a bad address, a country that is not a 2-letter code, and a customer with no balance"; } || { fail=$((fail+1)); echo "FAIL phone contact refusals: $got $got2 $got3"; }
got="$(board_call '{"action":"number.relay_removed","actor":"amgad","subscriptionId":"sub_num_1"}')"
grep -q '"ok":true' <<<"$got" && { pass=$((pass+1)); echo "ok   a cancelled number is marked removed at the relay from the board"; } || { fail=$((fail+1)); echo "FAIL relay removed: $got"; }
got="$(board_call '{"action":"server.stop","actor":"amgad","subscriptionId":"sub_srv_1"}')"
grep -q 'No such ready server' <<<"$got" && { pass=$((pass+1)); echo "ok   a server that is not ready cannot be stopped"; } || { fail=$((fail+1)); echo "FAIL server stop: $got"; }
board_call '{"action":"subprofiles.free","actor":"amgad","customerId":"demo-board","count":2,"until":"2099-01-01T00:00:00Z"}' >/dev/null
detail="$(board_call '{"action":"customer","actor":"amgad","customerId":"demo-board"}')"
php -r '$d = json_decode($argv[1], true); exit($d["subprofiles"]["free"] === 2 && $d["subprofiles"]["freeSetHere"]["count"] === 2 ? 0 : 1);' "$detail" \
  && { pass=$((pass+1)); echo "ok   free sub-profiles are set from the board, without editing config.php"; } || { fail=$((fail+1)); echo "FAIL subprofiles free: $detail"; }
got="$(board_call '{"action":"stripe.log","actor":"amgad","customerId":"demo-shop","subscriptionId":"sub_x1","stripeAction":"stripe.refund","stage":"asked","result":""}')"
grep -q '"ok":true' <<<"$got" && { pass=$((pass+1)); echo "ok   a change the board asks of Stripe is logged here before it is asked"; } || { fail=$((fail+1)); echo "FAIL stripe log: $got"; }
greek="$(php -r 'echo str_repeat("α", 300);')"
got="$(board_call '{"action":"stripe.log","actor":"amgad","customerId":"demo-shop","subscriptionId":"sub_x1","stripeAction":"stripe.refund","stage":"ok","result":"'"$greek"'"}')"
grep -q '"ok":true' <<<"$got" && { pass=$((pass+1)); echo "ok   an outcome of 300 Greek characters is logged too"; } || { fail=$((fail+1)); echo "FAIL long greek outcome: $got"; }
got="$(board_call '{"action":"stripe.log","actor":"amgad","customerId":"demo-shop","subscriptionId":"board_0123456789abcdef","stripeAction":"stripe.refund","stage":"asked","result":""}')"
grep -q 'Stripe subscription' <<<"$got" && { pass=$((pass+1)); echo "ok   and only for a Stripe subscription, at a known stage"; } || { fail=$((fail+1)); echo "FAIL stripe log on a board licence: $got"; }
got="$(board_call '{"action":"nonsense","actor":"amgad"}')"
grep -q 'Unknown action' <<<"$got" && { pass=$((pass+1)); echo "ok   an unknown action is refused"; } || { fail=$((fail+1)); echo "FAIL unknown action: $got"; }
log="$(php -r '$d = new PDO("sqlite:" . $argv[1]); foreach ($d->query("SELECT actor, action, target, detail FROM board_actions WHERE actor != \"admin-page\" ORDER BY id", PDO::FETCH_NUM) as $r) echo implode("|", $r), "\n";' "$db")"
grep -q 'amgad|licence.issue|licence:board_' <<<"$log" && grep -q 'amgad|phone.credit|phone:demo-phone|.*Goodwill' <<<"$log" && ! grep -q 'ARK1-\|line-token-for' <<<"$log" \
  && grep -q 'amgad|stripe.refund|stripe:sub_x1|.*"stage":"asked"' <<<"$log" && [[ "$(grep -c . <<<"$log")" -eq 11 ]] \
  && { pass=$((pass+1)); echo "ok   blackark.uk logs each change the board made, who made it, and no secret"; } || { fail=$((fail+1)); echo "FAIL board log: $log"; }

admin_log="$(php -r '$d = new PDO("sqlite:" . $argv[1]); foreach ($d->query("SELECT actor, action FROM board_actions WHERE actor = \"admin-page\" ORDER BY id", PDO::FETCH_NUM) as $r) echo implode("|", $r), " ";' "$db")"
[[ "$admin_log" == *"admin-page|number.attach"* ]] \
  && { pass=$((pass+1)); echo "ok   changes made on the admin page are logged on blackark.uk too"; } || { fail=$((fail+1)); echo "FAIL admin page log: $admin_log"; }

# The phone answering add-on bought from inside the app (Amgad's test, 15 Dec 2026): no copy-paste and
# no step at BlackArk. A customer with a licence subscription gets the add-on as an item on it, after
# paying the first block on a checkout; a trial customer pays the add-on and the first block on a
# subscription checkout of its own. Either way the app picks it up from renew/ by itself.
signed_query() { # customer -> "customer=…&e=…&t=…", as buy/link/ makes it
  local e=$(( $(date +%s) + 3600 ))
  echo "customer=$1&e=$e&t=$(php -r 'echo rtrim(strtr(base64_encode(hash_hmac("sha256", "buy|" . $argv[1] . "|" . $argv[2], "buy-link-secret-for-tests-0123456789abcdef", true)), "+/", "-_"), "=");' "$1" "$e")"
}
addon_key() { php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->prepare("SELECT license_key FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC LIMIT 1"); $q->execute([$argv[2]]); echo $q->fetchColumn();' "$db" "$1"; }
addons_of_key() { php -r '$p = explode(".", substr($argv[1], 5))[0]; echo implode(",", json_decode(base64_decode(strtr($p, "-_", "+/")), true)["addons"] ?? []);' "$1"; }
balance_of() { php -r '$db = new PDO("sqlite:" . $argv[1]); $q = $db->prepare("SELECT balance_mils FROM phone_accounts WHERE customer_id = ?"); $q->execute([$argv[2]]); echo (int) $q->fetchColumn();' "$db" "$1"; }
# demo-addon has Ark Team, bought through a signed link: an active subscription with a key, no phone.
addon_end=$(( $(date +%s) + 20*86400 ))
send_event '{"id":"evt_addon_1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_addonplan01","client_reference_id":"demo-addon","customer":"cus_addon","subscription":"sub_addon_1"}}}' >/dev/null
send_event '{"id":"evt_addon_2","type":"invoice.paid","data":{"object":{"subscription":"sub_addon_1","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$addon_end"'}}]}}}}' >/dev/null
plan_key="$(addon_key demo-addon)"
[[ -n "$plan_key" && "$(addons_of_key "$plan_key")" == "" ]] || { fail=$((fail+1)); echo "FAIL demo-addon setup: $plan_key"; }

expect "the phone add-on is never sold on an unsigned link, even with the requirement off" 403 "$buy?customer=demo-addon&addphone=1"
link_add="$(curl -s -X POST --data "$(link_body demo-clinic "$(profile_proof "$other")" ',"addPhone":true')" "$buy_link" | php -r 'echo json_decode(stream_get_contents(STDIN), true)["buyUrl"] ?? "";')"
[[ "$link_add" =~ ^https://blackark\.example/checkin/buy/\?customer=demo-clinic\&e=[0-9]+\&t=[A-Za-z0-9_-]{43}\&addphone=1$ ]] \
  && { pass=$((pass+1)); echo "ok   a proven install gets a signed link to add phone answering"; } || { fail=$((fail+1)); echo "FAIL add-phone link: $link_add"; }
expect "another customer's proof gets no such link" 403 -X POST --data "$(link_body demo-clinic "$(profile_proof "$good")" ',"addPhone":true')" "$buy_link"

got="$(location "$buy?$(signed_query demo-addon)&addphone=1")"
[[ "$got" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'mode=payment' <(last) \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_block5h' <(last) && ! grep -q 'line_items%5B1%5D' <(last) \
  && grep -q 'metadata%5Bkind%5D=phone_addon' <(last) && grep -q 'metadata%5Bmode%5D=item' <(last) \
  && grep -q 'metadata%5Bsubscription_id%5D=sub_addon_1' <(last) && grep -q 'metadata%5Bphone_blocks%5D=1' <(last) \
  && grep -q 'client_reference_id=demo-addon' <(last) && grep -q '&customer=cus_addon' <(last) && grep -q 'done%3Dphone' <(last) \
  && php -r 'exit(str_contains(urldecode($argv[1]), "€20.00 a month") && str_contains(urldecode($argv[1]), "excl. VAT") ? 0 : 1);' "$(last)" \
  && { pass=$((pass+1)); echo "ok   with a licence subscription: a payment checkout for the first block, saying the add-on's monthly price"; } || { fail=$((fail+1)); echo "FAIL add-on checkout with licence ($got): $(last)"; }
branded "the phone add-on thank-you page" "$buy?done=phone"
grep -q 'Settings, Phone line' <(curl -s "$buy?done=phone") \
  && { pass=$((pass+1)); echo "ok   the thank-you page says where it shows in ArkAgent"; } || { fail=$((fail+1)); echo "FAIL done=phone text"; }

items_before="$(sent_count /fakestripe/v1/subscription_items)"
addon_paid='{"id":"evt_addon_3","type":"checkout.session.completed","data":{"object":{"id":"cs_test_addonitem01","client_reference_id":"demo-addon","customer":"cus_addon","subscription":null,"mode":"payment","payment_status":"paid","metadata":{"kind":"phone_addon","mode":"item","customer_id":"demo-addon","subscription_id":"sub_addon_1","phone_blocks":"1","proven":"1"}}}}'
[[ "$(send_event "$addon_paid")" == 200 ]] || { fail=$((fail+1)); echo "FAIL add-on paid event"; }
item_req="$(sent_to /v1/subscription_items)"
[[ "$(sent_count /fakestripe/v1/subscription_items)" -eq $((items_before + 1)) ]] && grep -q 'subscription=sub_addon_1' <<<"$item_req" && grep -q 'price=price_phone' <<<"$item_req" \
  && grep -q 'proration_behavior=always_invoice' <<<"$item_req" && grep -q 'payment_behavior=pending_if_incomplete' <<<"$item_req" \
  && { pass=$((pass+1)); echo "ok   once paid, the add-on is added to the licence subscription, prorated and charged at once"; } || { fail=$((fail+1)); echo "FAIL add-on item: $item_req"; }
new_key="$(addon_key demo-addon)"
[[ "$(addons_of_key "$new_key")" == "phone" && "$new_key" != "$plan_key" && "$(balance_of demo-addon)" == 23400 ]] \
  && { pass=$((pass+1)); echo "ok   the first block is credited, and the licence key is signed again with phone"; } || { fail=$((fail+1)); echo "FAIL add-on key or balance: $(addons_of_key "$new_key") $(balance_of demo-addon)"; }
got="$(curl -s -X POST --data "{\"customerId\":\"demo-addon\",\"installId\":\"${r1}d1\",\"version\":\"0.1.72\",\"validUntil\":\"$(until_of demo-addon)\",\"nonce\":\"$(key_nonce "$plan_key")\",\"proof\":$(key_proof "$plan_key")}" "$renew")"
[[ "$(php -r 'echo json_decode($argv[1], true)["key"] ?? "";' "$got")" == "$new_key" ]] \
  && { pass=$((pass+1)); echo "ok   renew/ hands the app its new key with phone, with nothing typed"; } || { fail=$((fail+1)); echo "FAIL renew after add-on: $got"; }
[[ "$(send_event "${addon_paid/evt_addon_3/evt_addon_4}")" == 200 && "$(sent_count /fakestripe/v1/subscription_items)" -eq $((items_before + 1)) && "$(balance_of demo-addon)" == 23400 ]] \
  && { pass=$((pass+1)); echo "ok   the same checkout reported again adds nothing twice"; } || { fail=$((fail+1)); echo "FAIL add-on repeated"; }
# A later change of the subscription keeps phone on the key while the item is there.
send_event '{"id":"evt_addon_5","type":"customer.subscription.updated","data":{"object":{"id":"sub_addon_1","status":"active","items":{"data":[{"id":"si_x","price":{"id":"price_team"},"quantity":2,"current_period_end":'"$addon_end"'},{"id":"'"$(php -r '$i = json_decode(file_get_contents($argv[1]), true); echo array_key_last($i);' "$work/fake/items.json")"'","price":{"id":"price_phone"},"quantity":1,"current_period_end":'"$addon_end"'}]}}}}' >/dev/null
[[ "$(addons_of_key "$(addon_key demo-addon)")" == "phone" ]] \
  && { pass=$((pass+1)); echo "ok   a later seat change keeps phone on the key"; } || { fail=$((fail+1)); echo "FAIL phone lost on seat change"; }
got="$(curl -s "$buy?$(signed_query demo-addon)&addphone=1")"
grep -q 'already' <<<"$got" && [[ "$(location "$buy?$(signed_query demo-addon)&addphone=1")" == 200* ]] \
  && { pass=$((pass+1)); echo "ok   a customer who has it is told so, and no second checkout opens"; } || { fail=$((fail+1)); echo "FAIL already has phone: $got"; }
grep -q '"kind":"phone_addon"' "$orders" && grep '"kind":"phone_addon"' "$orders" | grep -q '"customerId":"demo-addon"' \
  && { pass=$((pass+1)); echo "ok   the purchase reaches the Control Board as an order"; } || { fail=$((fail+1)); echo "FAIL add-on board order: $(tail -2 "$orders")"; }

# On an annual licence (#192) the add-on joins it by the year: Stripe keeps one period per subscription.
send_event '{"id":"evt_addonyr_1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_addonyear01","client_reference_id":"demo-addonyr","customer":"cus_addonyr","subscription":"sub_addon_annual"}}}' >/dev/null
send_event '{"id":"evt_addonyr_2","type":"invoice.paid","data":{"object":{"subscription":"sub_addon_annual","lines":{"data":[{"price":{"id":"price_teamAnnual"},"quantity":1,"period":{"end":'"$addon_end"'}}]}}}}' >/dev/null
location "$buy?$(signed_query demo-addonyr)&addphone=1" >/dev/null
grep -q 'metadata%5Bmode%5D=item' <(last) && php -r 'exit(str_contains(urldecode($argv[1]), "yearly ArkAgent subscription") && !str_contains(urldecode($argv[1]), "a month excl. VAT") ? 0 : 1);' "$(last)" \
  && { pass=$((pass+1)); echo "ok   on an annual licence the checkout says the add-on joins it by the year"; } || { fail=$((fail+1)); echo "FAIL annual add-on checkout: $(last)"; }
send_event '{"id":"evt_addonyr_3","type":"checkout.session.completed","data":{"object":{"id":"cs_test_addonyear02","client_reference_id":"demo-addonyr","customer":"cus_addonyr","subscription":null,"mode":"payment","payment_status":"paid","metadata":{"kind":"phone_addon","mode":"item","customer_id":"demo-addonyr","subscription_id":"sub_addon_annual","phone_blocks":"1","proven":"1"}}}}' >/dev/null
grep -q 'subscription=sub_addon_annual' <(sent_to /v1/subscription_items) && grep -q 'price=price_phoneAnnual' <(sent_to /v1/subscription_items) \
  && [[ "$(addons_of_key "$(addon_key demo-addonyr)")" == "phone" ]] \
  && { pass=$((pass+1)); echo "ok   and once paid it is added at the add-on's yearly price, and the key carries phone"; } || { fail=$((fail+1)); echo "FAIL annual add-on item: $(sent_to /v1/subscription_items)"; }

# A trial (no licence subscription): the add-on and the first block on a subscription checkout of its own.
got="$(location "$buy${link_add#*buy/}")"
[[ "$got" == "303 https://checkout.stripe.com/c/pay/cs_test_fake" ]] && grep -q 'mode=subscription' <(last) \
  && grep -q 'line_items%5B0%5D%5Bprice%5D=price_phone' <(last) && grep -q 'line_items%5B1%5D%5Bprice%5D=price_block5h' <(last) \
  && grep -q 'metadata%5Bkind%5D=phone_addon' <(last) && grep -q 'metadata%5Bmode%5D=subscription' <(last) \
  && grep -q 'subscription_data%5Bmetadata%5D%5Bkind%5D=phone_addon' <(last) && grep -q 'client_reference_id=demo-clinic' <(last) \
  && { pass=$((pass+1)); echo "ok   on a trial: one subscription checkout, the add-on and the first block"; } || { fail=$((fail+1)); echo "FAIL trial add-on checkout ($got): $(last)"; }
trial_paid='{"id":"evt_addon_t1","type":"checkout.session.completed","data":{"object":{"id":"cs_test_addontrial1","client_reference_id":"demo-clinic","customer":"cus_clinic","subscription":"sub_addon_t1","mode":"subscription","payment_status":"paid","metadata":{"kind":"phone_addon","mode":"subscription","customer_id":"demo-clinic","phone_blocks":"1","proven":"1"}}}}'
[[ "$(send_event "$trial_paid")" == 200 ]] || { fail=$((fail+1)); echo "FAIL trial add-on event"; }
[[ "$(balance_of demo-clinic)" == 23400 && "$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT COUNT(*) FROM licenses WHERE subscription_id = '"'"'sub_addon_t1'"'"' OR customer_id = '"'"'demo-clinic'"'"'")->fetchColumn();' "$db")" == 0 ]] \
  && { pass=$((pass+1)); echo "ok   the first block is credited, and the add-on is never kept as a licence"; } || { fail=$((fail+1)); echo "FAIL trial add-on rows"; }
got="$(ask_renew "$(renew_body demo-clinic "${r1}d2" null "$(profile_proof "$other")")")"
grant="$(php -r 'echo json_decode(file_get_contents($argv[1]), true)["addons"] ?? "";' "$work/renew.out")"
check_grant='
import { decodeBase64Url } from "'"$repo"'/shared/trial";
import { publicKeyFromBase64, signedByAny } from "'"$repo"'/shared/trial-sign";
const [text, key, install] = process.argv.slice(1);
const [payload, signature] = text.split(".");
const read = JSON.parse(decodeBase64Url(payload ?? ""));
const fresh = Math.abs(Date.parse(read.at) - Date.now()) < 600_000;
console.log(signedByAny([publicKeyFromBase64(key)], payload ?? "", signature ?? "") && read.v === 1 && read.action === "addons" && read.customer === "demo-clinic" && read.installId === install && read.addons.join() === "phone" && fresh ? "valid" : `invalid ${text}`);'
[[ "$got" == 200 && -n "$grant" && "$(cd "$repo/server" && bun -e "$check_grant" "$grant" "$license_public" "${r1}d2")" == "valid" ]] && ! grep -q '"key"' "$work/renew.out" \
  && { pass=$((pass+1)); echo "ok   renew/ gives the trial install BlackArk's signed word that phone answering is on"; } || { fail=$((fail+1)); echo "FAIL trial add-on grant: $got $(cat "$work/renew.out")"; }
expect "the trial's add-on cannot be bought twice either" 200 "$buy${link_add#*buy/}"
# Buying a plan later: the add-on is not sold again, and the new licence key carries it.
got="$(location "$buy?$(signed_query demo-clinic)&tier=5&phone=1")"
grep -q 'price%5D=price_team' <(last) && ! grep -q 'price%5D=price_phone' <(last) && ! grep -q 'price%5D=price_block5h' <(last) \
  && { pass=$((pass+1)); echo "ok   a plan bought later does not sell the add-on again"; } || { fail=$((fail+1)); echo "FAIL plan after add-on: $(last)"; }
send_event '{"id":"evt_addon_t2","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_clinicplan1","client_reference_id":"demo-clinic","customer":"cus_clinic","subscription":"sub_clinic_plan"}}}' >/dev/null
send_event '{"id":"evt_addon_t3","type":"invoice.paid","data":{"object":{"subscription":"sub_clinic_plan","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$addon_end"'}}]}}}}' >/dev/null
[[ "$(addons_of_key "$(addon_key demo-clinic)")" == "phone" ]] \
  && { pass=$((pass+1)); echo "ok   and the licence key it brings carries phone"; } || { fail=$((fail+1)); echo "FAIL plan key lacks phone: $(addons_of_key "$(addon_key demo-clinic)")"; }
# Stripe gives up on its payments (unpaid or paused): the add-on is off, and the next key lacks phone;
# paid again, it is back (Security Engineer v0.1.72, finding 4).
send_event '{"id":"evt_addon_t3u","type":"customer.subscription.updated","data":{"object":{"id":"sub_addon_t1","status":"unpaid","metadata":{"kind":"phone_addon","customer_id":"demo-clinic"}}}}' >/dev/null
unpaid_addons="$(addons_of_key "$(addon_key demo-clinic)")"
send_event '{"id":"evt_addon_t3a","type":"customer.subscription.updated","data":{"object":{"id":"sub_addon_t1","status":"active","metadata":{"kind":"phone_addon","customer_id":"demo-clinic"}}}}' >/dev/null
[[ "$unpaid_addons" == "" && "$(addons_of_key "$(addon_key demo-clinic)")" == "phone" ]] \
  && { pass=$((pass+1)); echo "ok   an add-on Stripe stops collecting for is off, and back on once it is paid"; } || { fail=$((fail+1)); echo "FAIL unpaid add-on: '$unpaid_addons' then $(addons_of_key "$(addon_key demo-clinic)")"; }
send_event '{"id":"evt_addon_t4","type":"customer.subscription.deleted","data":{"object":{"id":"sub_addon_t1","metadata":{"kind":"phone_addon","customer_id":"demo-clinic"}}}}' >/dev/null
send_event '{"id":"evt_addon_t5","type":"invoice.paid","data":{"object":{"subscription":"sub_clinic_plan","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$((addon_end + 86400))"'}}]}}}}' >/dev/null
[[ "$(addons_of_key "$(addon_key demo-clinic)")" == "" ]] \
  && { pass=$((pass+1)); echo "ok   once its own subscription ends, the next key no longer carries phone"; } || { fail=$((fail+1)); echo "FAIL phone kept after cancel"; }
detail="$(board_call '{"action":"customer","actor":"amgad","customerId":"demo-addon"}')"
php -r '$a = json_decode($argv[1], true)["phoneAddon"] ?? null; exit(is_array($a) && $a["mode"] === "item" && $a["subscriptionId"] === "sub_addon_1" && $a["status"] === "active" && $a["startedAt"] !== null ? 0 : 1);' "$detail" \
  && { pass=$((pass+1)); echo "ok   the Control Board reads the customer's phone add-on bought in the app"; } || { fail=$((fail+1)); echo "FAIL board phoneAddon: $detail"; }

# Every checkout in English, with VAT worked out by Stripe and a business's VAT number taken for reverse
# charge (Amgad, 15 Dec 2026, #240). The config above leaves stripe_automatic_tax unset: on is the default.
checkouts="$(grep '^/fakestripe/v1/checkout/sessions ' "$work/fake/sent.log")"
kinds="$(grep -o 'metadata%5Bkind%5D=[a-z_0-9]*' <<<"$checkouts" | sort -u | tr '\n' ' ')"
untaxed="$(grep -v 'automatic_tax%5Benabled%5D=true' <<<"$checkouts" | grep -c . || true)"
no_vat_id="$(grep -v 'tax_id_collection%5Benabled%5D=true' <<<"$checkouts" | grep -c . || true)"
no_address="$(grep -v 'billing_address_collection=required' <<<"$checkouts" | grep -c . || true)"
not_english="$(grep -v 'locale=en&\|locale=en$' <<<"$checkouts" | grep -c . || true)"
[[ "$kinds" == *phone_addon* && "$kinds" == *phone_number* && "$kinds" == *phone_topup* && "$kinds" == *private_server* && "$kinds" == *subprofiles* && "$kinds" == *subscription* && "$kinds" == *support_247* ]] \
  && [[ "$untaxed" -eq 0 && "$no_vat_id" -eq 0 && "$no_address" -eq 0 && "$not_english" -eq 0 ]] \
  && { pass=$((pass+1)); echo "ok   every checkout (plans, phone, numbers, top-ups, servers, support, sub-profiles) is in English, adds VAT and takes a VAT number"; } \
  || { fail=$((fail+1)); echo "FAIL checkout tax and language: kinds=[$kinds] untaxed=$untaxed no_vat_id=$no_vat_id no_address=$no_address not_english=$not_english"; }
! grep -q 'custom%5D=%CE\|label%5D=%CE' <<<"$checkouts" \
  && { pass=$((pass+1)); echo "ok   and its own field labels are in English too"; } || { fail=$((fail+1)); echo "FAIL Greek labels on an English checkout"; }
invoices="$(grep '^/fakestripe/v1/invoices ' "$work/fake/sent.log")"
[[ -n "$invoices" ]] && ! grep -qv 'automatic_tax%5Benabled%5D=true' <<<"$invoices" \
  && { pass=$((pass+1)); echo "ok   an automatic phone top-up's invoice adds VAT the same way"; } || { fail=$((fail+1)); echo "FAIL top-up invoice tax: $invoices"; }

# Records are kept 1 week after a customer's service ends, phone records included, then deleted (task
# #24, the privacy notice). The sweep runs at most once an hour after a check-in; here it is due.
db="$work/checkin/data/checkins.sqlite"
php -r '$d = new PDO("sqlite:" . $argv[1]); $old = time() - 30 * 86400; $iso = gmdate("Y-m-d\TH:i:s\Z", $old);
  $d->exec("UPDATE maintenance SET at = 0 WHERE name = \"retention\"");
  $d->prepare("INSERT INTO installs (install_id, customer_id, version, status, days_left, ends_at, verified, first_seen, last_seen) VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?)")->execute(["5e6f7a8b-0000-4000-8000-000000000001", "demo-gone", "0.1.60", "ended", $iso, $iso, $iso]);
  $d->prepare("INSERT INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES (?, ?, ?)")->execute(["demo-gone-phone", 0, $iso]);
  $d->prepare("INSERT INTO phone_ledger (customer_id, ref, kind, minutes, mils, at) VALUES (?, ?, ?, 1, -129, ?)")->execute(["demo-gone-phone", "call:gone:incoming", "incoming", $iso]);
  $d->prepare("INSERT INTO meter_events (identifier, customer_id, kind, minutes, at) VALUES (?, ?, ?, 1, ?)")->execute(["call_gone_incoming", "demo-gone-phone", "incoming", $old]);
  $d->prepare("INSERT INTO phone_accounts (customer_id, balance_mils, updated_at) VALUES (?, ?, ?)")->execute(["demo-gone-prepaid", 5000, $iso]);
  $d->prepare("INSERT INTO support_plans (subscription_id, customer_id, status, started_at, updated_at) VALUES (?, ?, ?, ?, ?)")->execute(["sub_gone_support", "demo-gone", "cancelled", $old, $old]);' "$db"
post '{"customerId":"demo-sweep","installId":"5e6f7a8b-0000-4000-8000-000000000002","version":"0.1.73","status":"trial","daysLeft":20}' >/dev/null
left="$(php -r '$d = new PDO("sqlite:" . $argv[1]); $n = fn ($q) => (int) $d->query($q)->fetchColumn();
  echo implode(" ", [$n("SELECT COUNT(*) FROM installs WHERE customer_id = \"demo-gone\""),
    $n("SELECT COUNT(*) FROM phone_accounts WHERE customer_id = \"demo-gone-phone\"") + $n("SELECT COUNT(*) FROM phone_ledger WHERE customer_id = \"demo-gone-phone\"") + $n("SELECT COUNT(*) FROM meter_events WHERE customer_id = \"demo-gone-phone\""),
    $n("SELECT COUNT(*) FROM support_plans WHERE subscription_id = \"sub_gone_support\""),
    $n("SELECT balance_mils FROM phone_accounts WHERE customer_id = \"demo-gone-prepaid\""),
    $n("SELECT COUNT(*) FROM installs WHERE customer_id = \"demo-shop\"") > 0 ? "kept" : "lost",
    $n("SELECT COUNT(*) FROM phone_accounts WHERE customer_id = \"demo-phone\"") > 0 ? "kept" : "lost"]);' "$db")"
[[ "$left" == "0 0 0 5000 kept kept" ]] \
  && { pass=$((pass+1)); echo "ok   a week after a service ends its check-ins, phone records and cancelled orders are deleted; prepaid money and running services stay"; } \
  || { fail=$((fail+1)); echo "FAIL retention sweep: $left"; }
# ---- The licence signer (Move 1; Amgad, 16-17 Dec 2026) ------------------------------------------
# The real signer's code (infra/licence-signer, on a local port with a Stripe stand-in read from a
# file), with blackark.uk's old key on file first and then `signer_url` set and the old private key
# deleted from config.php, as COO does on Monday. Nothing here signs once the signer is configured.
signer_pair="$(php -r '$k = sodium_crypto_sign_keypair(); echo base64_encode(substr(sodium_crypto_sign_secretkey($k), 0, 32)), " ", base64_encode(sodium_crypto_sign_publickey($k));')"
signer_seed="${signer_pair% *}"; signer_public="${signer_pair#* }"
signer_secret="signer-caller-secret-for-tests-0123456789"
signer_admin="signer-admin-token-for-tests-0123456789ab"
signer_board="signer-board-token-for-tests-0123456789ab"
mkdir -p "$work/signer"
se=$(( $(date +%s) + 20*86400 ))
write_subs() { # status period-end
  printf '{"sub_sig1":{"status":"%s","customer":"cus_sig","metadata":{"customer_id":"demo-signer"},"items":[{"price":"price_team","quantity":1,"current_period_end":%s}]}}' "$1" "$2" > "$work/signer/subscriptions.json"
}
write_subs active "$se"
LICENCE_SIGNING_KEY="$signer_seed" CALLER_SECRET="$signer_secret" ADMIN_TOKEN="$signer_admin" BOARD_TOKEN="$signer_board" \
  STRIPE_PRICES="$(php -r '$c = require $argv[1]; echo json_encode($c["stripe_prices"]);' "$work/checkin/config.php")" \
  RENEW_URL='https://blackark.example/checkin/renew/' LEGACY_PUBLIC_KEYS="$license_public" \
  bun "$repo/infra/licence-signer/local.ts" 18768 "$work/signer" > "$work/signer/out.log" 2>&1 & signer_pid=$!
trap 'kill "${server:-0}" ${twin:+"$twin"} ${mailer:+"$mailer"} "${fake:-0}" "${board_pid:-0}" "${signer_pid:-0}" 2>/dev/null || true; rm -rf "$work"' EXIT
for _ in $(seq 1 100); do curl -s "http://127.0.0.1:18768/health" -o /dev/null && break; sleep 0.1; done
sig_key() { php -r '$d = new PDO("sqlite:" . $argv[1]); $q = $d->prepare("SELECT license_key FROM licenses WHERE subscription_id = ?"); $q->execute([$argv[2]]); echo $q->fetchColumn();' "$db" "$1"; }
sig_col() { php -r '$d = new PDO("sqlite:" . $argv[1]); $q = $d->prepare("SELECT " . $argv[3] . " FROM licenses WHERE subscription_id = ?"); $q->execute([$argv[2]]); echo $q->fetchColumn();' "$db" "$1" "$2"; }
signed_with() { # "<payload>.<signature>" public-key -> yes/no
  php -r '[$p, $s] = explode(".", $argv[1]) + ["", ""]; $b = base64_decode(strtr($s, "-_", "+/")); echo $b !== false && strlen($b) === 64 && sodium_crypto_sign_verify_detached($b, $p, base64_decode($argv[2])) ? "yes" : "no";' "$1" "$2"
}
until_in() { php -r '$p = explode(".", substr($argv[1], 5))[0]; echo json_decode(base64_decode(strtr($p, "-_", "+/")), true)["validUntil"] ?? "";' "$1"; }
held_key() { php -r '$d = new PDO("sqlite:" . $argv[1]); $q = $d->prepare("SELECT licence_key FROM installs WHERE install_id = ?"); $q->execute([$argv[2]]); echo $q->fetchColumn() ?: "none";' "$db" "$1"; }
from_renew() { php -r '$d = json_decode(file_get_contents($argv[1]), true); echo is_string($d[$argv[2]] ?? null) ? $d[$argv[2]] : "";' "$work/renew.out" "$1"; }
signer_asks() { grep -c "^$1 " "$work/signer/signer.log" 2>/dev/null || true; }

send_event '{"id":"evt_sig1","type":"checkout.session.completed","data":{"object":{"metadata":{"proven":"1"},"id":"cs_test_signer000001","client_reference_id":"demo-signer","customer":"cus_sig","subscription":"sub_sig1"}}}' >/dev/null
send_event '{"id":"evt_sig2","type":"invoice.paid","data":{"object":{"subscription":"sub_sig1","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$se"'}}]}}}}' >/dev/null
old_key="$(sig_key sub_sig1)"
[[ "$(signed_with "${old_key#ARK1-}" "$license_public")" == yes ]] \
  && { pass=$((pass+1)); echo "ok   before the signer: blackark.uk's old key signs the licence"; } || { fail=$((fail+1)); echo "FAIL old-key licence: $old_key"; }

# COO's Monday: signer_url set, and the old private key deleted from config.php.
php -r '$c = require $argv[1]; unset($c["license_secret_key"]); $c["signer_url"] = "http://127.0.0.1:18768"; $c["signer_secret"] = $argv[2]; $c["signer_public_key"] = $argv[3]; $c["signer_admin_token"] = $argv[4]; file_put_contents($argv[1], "<?php\nreturn " . var_export($c, true) . ";\n");' \
  "$work/checkin/config.php" "$signer_secret" "$signer_public" "$signer_admin"
si=5e6f7a8b-0000-4000-8000-0000000000a1
[[ "$(post "{\"customerId\":\"demo-signer\",\"installId\":\"$si\",\"version\":\"0.1.74\",\"status\":\"paid\",\"daysLeft\":20,\"proof\":$(key_proof "$old_key")}")" == 204 && "$(held_key "$si")" == old ]] \
  && { pass=$((pass+1)); echo "ok   an install proving itself with an old-key licence is accepted, and noted as still on the old key"; } || { fail=$((fail+1)); echo "FAIL old-key check-in: $(held_key "$si")"; }

# An install that holds an old-key licence asks renew/: it gets the same licence signed with the new key.
old_body="{\"customerId\":\"demo-signer\",\"installId\":\"$si\",\"version\":\"0.1.74\",\"validUntil\":\"$(until_in "$old_key")\",\"nonce\":\"$(key_nonce "$old_key")\",\"proof\":$(key_proof "$old_key")}"
renewed_status="$(ask_renew "$old_body")"
new_key="$(from_renew key)"
[[ "$renewed_status" == 200 && "$(signed_with "${new_key#ARK1-}" "$signer_public")" == yes && "$(signed_with "${new_key#ARK1-}" "$license_public")" == no \
   && "$(until_in "$new_key")" == "$(until_in "$old_key")" && "$(key_nonce "$new_key")" != "$(key_nonce "$old_key")" && "$(sig_col sub_sig1 signer)" == worker ]] \
  && { pass=$((pass+1)); echo "ok   an old-key licence presented for renewal gets the same licence signed with the new key"; } || { fail=$((fail+1)); echo "FAIL renew onto the new key ($renewed_status): $(cat "$work/renew.out")"; }
[[ "$(signed_with "$(from_renew confirmed)" "$signer_public")" == yes ]] \
  && { pass=$((pass+1)); echo "ok   and the install's confirmation comes from the signer, with the new key"; } || { fail=$((fail+1)); echo "FAIL confirmation from the signer: $(cat "$work/renew.out")"; }
new_body="{\"customerId\":\"demo-signer\",\"installId\":\"$si\",\"version\":\"0.1.74\",\"validUntil\":\"$(until_in "$new_key")\",\"nonce\":\"$(key_nonce "$new_key")\",\"proof\":$(key_proof "$new_key")}"
ask_renew "$new_body" >/dev/null
[[ "$(held_key "$si")" == new && "$(signer_asks confirm)" == 1 && -n "$(from_renew confirmed)" && -z "$(from_renew key)" ]] \
  && { pass=$((pass+1)); echo "ok   asking again with the new key: noted as on the new key, the confirmation re-sent without asking the signer again"; } || { fail=$((fail+1)); echo "FAIL second renew: $(held_key "$si") confirms=$(signer_asks confirm) $(cat "$work/renew.out")"; }

# Stripe's next payment: the webhook's key comes from the signer, which checked it with Stripe.
se2=$(( se + 30*86400 ))
write_subs active "$se2"
send_event '{"id":"evt_sig3","type":"invoice.paid","data":{"object":{"subscription":"sub_sig1","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$se2"'}}]}}}}' >/dev/null
k2="$(sig_key sub_sig1)"
[[ "$(signed_with "${k2#ARK1-}" "$signer_public")" == yes && "$(until_in "$k2")" == "$(date -u -d "@$(( se2 + 7*86400 ))" +%Y-%m-%dT%H:%M:%SZ)" ]] \
  && { pass=$((pass+1)); echo "ok   a paid invoice's key is signed by the signer, to the new period's end and the grace"; } || { fail=$((fail+1)); echo "FAIL webhook through the signer: $(until_in "$k2")"; }

# Fail closed: Stripe tells the signer the subscription ended, or the signer cannot be reached.
se3=$(( se2 + 30*86400 ))
write_subs canceled "$se3"
send_event '{"id":"evt_sig4","type":"invoice.paid","data":{"object":{"subscription":"sub_sig1","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$se3"'}}]}}}}' >/dev/null
[[ "$(sig_key sub_sig1)" == "$k2" ]] \
  && { pass=$((pass+1)); echo "ok   when Stripe does not confirm it, the signer refuses and the key on file stays as it is"; } || { fail=$((fail+1)); echo "FAIL a refused licence changed the key"; }
write_subs active "$se3"
cp "$work/checkin/config.php" "$work/config.signer"
sed -i "s#http://127.0.0.1:18768#http://127.0.0.1:18769#" "$work/checkin/config.php"
send_event '{"id":"evt_sig5","type":"invoice.paid","data":{"object":{"subscription":"sub_sig1","lines":{"data":[{"price":{"id":"price_team"},"quantity":1,"period":{"end":'"$se3"'}}]}}}}' >/dev/null
si2=5e6f7a8b-0000-4000-8000-0000000000a2
unreachable_status="$(ask_renew "{\"customerId\":\"demo-signer\",\"installId\":\"$si2\",\"version\":\"0.1.74\",\"validUntil\":\"$(until_in "$k2")\",\"nonce\":\"$(key_nonce "$k2")\",\"proof\":$(key_proof "$k2")}")"
refused="$(board_call '{"action":"licence.issue","actor":"amgad","customerId":"demo-signer-board","plan":"team","seats":2,"maxAgents":10,"addons":[],"until":"'"$(date -u -d '+60 days' +%Y-%m-%dT%H:%M:%SZ)"'"}')"
[[ "$(sig_key sub_sig1)" == "$k2" && "$unreachable_status" == 200 && -z "$(from_renew confirmed)" ]] && grep -q 'could not sign' <<<"$refused" \
  && { pass=$((pass+1)); echo "ok   the signer unreachable: nothing is signed here (no key, no confirmation, no board grant), and the key on file still works"; } || { fail=$((fail+1)); echo "FAIL signer unreachable: $unreachable_status $(cat "$work/renew.out") / $refused"; }
cp "$work/config.signer" "$work/checkin/config.php"

# A licence granted on the board goes by the signer's admin path, recorded there with who asked.
granted="$(board_call '{"action":"licence.issue","actor":"amgad","customerId":"demo-signer-board","plan":"team","seats":2,"maxAgents":10,"addons":[],"until":"'"$(date -u -d '+60 days' +%Y-%m-%dT%H:%M:%SZ)"'"}')"
gsub="$(php -r '$d = new PDO("sqlite:" . $argv[1]); echo $d->query("SELECT subscription_id FROM licenses WHERE customer_id = '"'"'demo-signer-board'"'"' AND license_key IS NOT NULL")->fetchColumn();' "$db")"
gkey="$(sig_key "$gsub")"
ledger="$(curl -s -H "Authorization: Bearer $signer_board" "http://127.0.0.1:18768/board/signings")"
[[ -n "$gsub" && "$(signed_with "${gkey#ARK1-}" "$signer_public")" == yes ]] \
  && php -r '$d = json_decode($argv[1], true); foreach ($d["licences"] ?? [] as $r) { if ($r["customer"] === "demo-signer-board" && $r["path"] === "admin" && $r["actor"] === "board:amgad" && $r["outcome"] === "signed") exit(0); } exit(1);' "$ledger" \
  && { pass=$((pass+1)); echo "ok   a licence granted on the board is signed by the signer's admin path, recorded with the board's actor"; } || { fail=$((fail+1)); echo "FAIL board grant through the signer: $granted / $ledger"; }

# The board's count: the export says which key each install's licence was signed with.
expo="$(t="$(date +%s)"; n="$(php -r 'echo bin2hex(random_bytes(12));')"; b='{"want":"export"}'; s="$(php -r 'echo hash_hmac("sha256", $argv[1] . "." . $argv[2] . "." . $argv[3], "export-secret-for-tests-0123456789abcdef");' "$t" "$n" "$b")"; curl -s -X POST -H "X-Ark-Time: $t" -H "X-Ark-Nonce: $n" -H "X-Ark-Signature: $s" --data "$b" "http://127.0.0.1:$port/checkin/export/")"
php -r '$d = json_decode($argv[1], true); foreach ($d["installs"] ?? [] as $i) { if ($i["installId"] === $argv[2]) exit($i["licenceKey"] === "new" ? 0 : 1); } exit(1);' "$expo" "$si" \
  && { pass=$((pass+1)); echo "ok   the export tells the board which key each install's licence is signed with"; } || { fail=$((fail+1)); echo "FAIL export licenceKey: ${expo:0:300}"; }
! grep -q "$signer_secret\|$signer_admin\|$signer_seed" "$work/signer/signer.log" "$work/renew.out" \
  && { pass=$((pass+1)); echo "ok   no secret or key in what the signer logged or renew/ answered"; } || { fail=$((fail+1)); echo "FAIL a secret leaked"; }

echo; echo "$pass passed, $fail failed"
[[ $fail -eq 0 ]]
