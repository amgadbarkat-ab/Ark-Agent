<?php
/**
 * https://blackark.uk/checkin/support/chat/ — the app's live support chat (Amgad, 19 Dec 2026).
 *
 * The app posts one message, or none to see what is new, with its install id and the same proof it
 * sends with a support request: the install's BlackArk-signed trial profile, activation code or
 * licence key; before activation, customer "unverified" and no proof. `person` is an id the app's
 * server makes for whoever is signed in: it says nothing about them, and keeps one person's chat
 * from a colleague's. This server checks the proof, adds the plan, and asks the Control Board
 * (`intake_url` with /intake/app replaced by /intake/chat), signed with `intake_secret`.
 *
 * Nothing of the chat is kept here: only the install id and a keyed hash of the internet address, for
 * the limits: for an hour, or for a day before activation. The board has its own limits for messages and new chats.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__, 2) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

const CHAT_MAX_BODY = 1048576; // the signed profile can be large; a message is capped below
const CHAT_UNVERIFIED_PER_DAY = 3; // installs that may write from one address before activation

function chat_answer(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    chat_answer(405, ['error' => 'POST only.']);
}
$intakeUrl = (string) ark_config('intake_url', '');
$chatUrl = (string) preg_replace('#/intake/app$#', '/intake/chat', $intakeUrl);
$secret = (string) ark_config('intake_secret', '');
if ($chatUrl === '' || $chatUrl === $intakeUrl || strlen($secret) < 32) {
    chat_answer(503, ['error' => 'The chat is not set up yet.']);
}
$raw = (string) file_get_contents('php://input', false, null, 0, CHAT_MAX_BODY + 1);
if (strlen($raw) > CHAT_MAX_BODY) {
    chat_answer(413, ['error' => 'Too large.']);
}
$in = json_decode($raw, true);
if (!is_array($in)) {
    chat_answer(400, ['error' => 'Not JSON.']);
}
$uuid = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D';
$is = static fn ($value, string $pattern): bool => is_string($value) && preg_match($pattern, $value) === 1;
$customer = $in['customerId'] ?? null;
$install = $in['installId'] ?? null;
$unverified = $customer === 'unverified' && ($in['proof'] ?? null) === null;
$message = $in['message'] ?? null;
if (
    !$is($customer, '/^[a-z0-9][a-z0-9-]{1,63}$/D') ||
    ($customer === 'unverified' && !$unverified) ||
    !$is($install, $uuid) ||
    !$is($in['person'] ?? null, '/^[0-9a-f]{32,64}$/D') ||
    !$is($in['appVersion'] ?? null, '/^[0-9A-Za-z.+-]{1,40}$/D') ||
    !in_array($in['language'] ?? null, ['el', 'en'], true) ||
    ($message !== null && (!is_array($message) || !$is($message['id'] ?? null, $uuid)
        || !is_string($message['text'] ?? null) || trim($message['text']) === '' || strlen($message['text']) > 16000))
) {
    chat_answer(400, ['error' => 'Not a chat message.']);
}
$db = ark_db();
// Per address first, before any signature is checked: the install id is whatever the caller says.
if (!ark_address_allowed($db, $unverified ? 'chat-new' : 'chat', $unverified ? 600 : (int) ark_config('chat_per_address_per_hour', 6000))) {
    chat_answer(429, ['error' => 'Too many requests.']);
}
$plan = 'none';
if (!$unverified) {
    $ok = ark_install_proof_ok($in['proof'] ?? null, $customer);
    if ($ok === null) {
        chat_answer(503, ['error' => 'This server cannot check signatures.']);
    }
    if ($ok !== true) {
        chat_answer(403, ['error' => 'Not signed for this customer.']);
    }
    $licence = $db->prepare("SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1");
    $licence->execute([$customer, ark_now()]);
    $plan = $licence->fetchColumn() ? 'paid' : 'trial';
}
if ($unverified && $message !== null) {
    // Nobody vouches for an install before activation: one address may write from three a day.
    $db->exec('CREATE TABLE IF NOT EXISTS chat_unverified (address_hash TEXT NOT NULL, install_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (address_hash, install_id))');
    $db->prepare('DELETE FROM chat_unverified WHERE at < ?')->execute([time() - 86400]);
    $from = ark_address_key();
    // The limit is written in, not bound: PDO binds a number as text, and every text is above any count.
    $db->prepare('INSERT OR IGNORE INTO chat_unverified (address_hash, install_id, at) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM chat_unverified WHERE address_hash = ?) < ' . CHAT_UNVERIFIED_PER_DAY)
        ->execute([$from, $install, time(), $from]);
    $known = $db->prepare('SELECT 1 FROM chat_unverified WHERE address_hash = ? AND install_id = ?');
    $known->execute([$from, $install]);
    if (!$known->fetchColumn()) {
        chat_answer(429, ['error' => 'Too many requests today.']);
    }
}
if (!ark_request_allowed($db, 'chat-install', $install, (int) ark_config('chat_per_install_per_hour', 3000), PHP_INT_MAX)) {
    chat_answer(429, ['error' => 'Too many requests.']);
}

$forward = json_encode([
    'customerId' => $customer,
    'installId' => $install,
    'person' => $in['person'],
    'language' => $in['language'],
    'plan' => $plan,
    'appVersion' => $in['appVersion'],
    'message' => $message === null ? null : ['id' => $message['id'], 'text' => trim($message['text'])],
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
$time = (string) time();
$nonce = ark_base64url(random_bytes(18));
$context = stream_context_create(['http' => [
    'method' => 'POST',
    'header' => "Content-Type: application/json\r\nX-Ark-Time: $time\r\nX-Ark-Nonce: $nonce\r\nX-Ark-Signature: "
        . hash_hmac('sha256', $time . '.' . $nonce . '.' . $forward, $secret) . "\r\n",
    'content' => $forward,
    'timeout' => 15,
    'ignore_errors' => true,
]]);
$answer = @file_get_contents($chatUrl, false, $context);
$headers = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
$status = 0;
foreach ($headers as $line) {
    if (preg_match('#^HTTP/\S+ (\d{3})#', $line, $match) === 1) {
        $status = (int) $match[1];
    }
}
if ($status === 400 || $status === 429) {
    // The board refused this message itself; the same again would not help.
    chat_answer($status, ['error' => $status === 429 ? 'Too many messages.' : 'Not a chat message.']);
}
$body = is_string($answer) ? json_decode($answer, true) : null;
if ($status !== 200 || !is_array($body) || !is_array($body['messages'] ?? null)) {
    error_log('ark-support-chat: the board did not answer (HTTP ' . $status . ')');
    chat_answer(502, ['error' => 'BlackArk could not be reached. Try again shortly.']);
}

// Only the fields the app shows, in the shapes it expects.
$str = static fn ($value, int $max): bool => is_string($value) && strlen($value) <= $max;
$messages = [];
foreach (array_slice($body['messages'], -200) as $one) {
    if (!is_array($one) || !$is($one['id'] ?? null, '/^[mr]\d{1,12}$/D') || !$str($one['at'] ?? null, 40)
        || !$str($one['text'] ?? null, 40000) || !in_array($one['from'] ?? null, ['customer', 'assistant', 'blackark'], true)) {
        continue;
    }
    $messages[] = ['id' => $one['id'], 'at' => $one['at'], 'from' => $one['from'], 'text' => $one['text']];
}
$chat = is_array($body['chat'] ?? null) ? $body['chat'] : null;
chat_answer(200, [
    'open' => ($body['open'] ?? null) === true,
    'assistant' => ($body['assistant'] ?? null) === true,
    'chat' => $chat === null ? null : [
        'status' => ($chat['status'] ?? null) === 'closed' ? 'closed' : 'open',
        'case' => is_int($chat['case'] ?? null) ? $chat['case'] : null,
    ],
    'messages' => $messages,
]);
