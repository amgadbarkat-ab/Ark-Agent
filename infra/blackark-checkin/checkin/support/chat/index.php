<?php
/**
 * https://blackark.uk/checkin/support/chat/ — the app's live support chat (Amgad, 19 and 22 Dec 2026).
 *
 * A NEW CHAT IS ONLY FOR CUSTOMERS WHO PAY FOR 24/7 PRIORITY SUPPORT, and only while `chat_open` is true in
 * config.php: both are decided here, on every request, and the board hears it as `open`. Anybody else gets
 * 402, and a chat that is not open 503. Reading a chat, and writing to the person who has it, always go on,
 * so nobody loses an answer when a payment fails or the chat is switched off.
 *
 * The app posts one message, or none to see what is new, with its install id and the same proof it
 * sends with a support request. `person` is an id the app's server makes for whoever is signed in: it
 * says nothing about them, and keeps one person's chat from a colleague's. This server checks the proof
 * and the plan, and asks the Control Board (`intake_url` with /intake/app replaced by /intake/chat),
 * signed with `intake_secret`.
 *
 * Nothing of the chat is kept here: only the install id and a keyed hash of the internet address, for
 * the limits, for an hour. The board has its own limits for messages and new chats.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__, 2) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

const CHAT_MAX_BODY = 1048576; // the signed profile can be large; a message is capped below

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
$message = $in['message'] ?? null;
$handOver = $in['handOver'] ?? false;
if (
    !$is($customer, '/^[a-z0-9][a-z0-9-]{1,63}$/D') ||
    !$is($install, $uuid) ||
    !$is($in['person'] ?? null, '/^[0-9a-f]{32,64}$/D') ||
    !$is($in['appVersion'] ?? null, '/^[0-9A-Za-z.+-]{1,40}$/D') ||
    !in_array($in['language'] ?? null, ['el', 'en'], true) ||
    !is_bool($handOver) ||
    ($message !== null && (!is_array($message) || !$is($message['id'] ?? null, $uuid)
        || !is_string($message['text'] ?? null) || trim($message['text']) === '' || strlen($message['text']) > 16000))
) {
    chat_answer(400, ['error' => 'Not a chat message.']);
}
$db = ark_db();
// Per address first, before any signature is checked: the install id is whatever the caller says.
if (!ark_address_allowed($db, 'chat', (int) ark_config('chat_per_address_per_hour', 6000))) {
    chat_answer(429, ['error' => 'Too many requests.']);
}
$ok = ark_install_proof_ok($in['proof'] ?? null, $customer);
if ($ok === null) {
    chat_answer(503, ['error' => 'This server cannot check signatures.']);
}
if ($ok !== true) {
    chat_answer(403, ['error' => 'Not signed for this customer.']);
}
$paid = (ark_support_plan_view($db, $customer)['status'] ?? '') === 'active';
$licence = $db->prepare("SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2) AND plan IS NOT NULL AND (valid_until IS NULL OR valid_until > ?) LIMIT 1");
$licence->execute([$customer, ark_now()]);
$plan = $licence->fetchColumn() ? 'paid' : 'trial';
if (!ark_request_allowed($db, 'chat-install', $install, (int) ark_config('chat_per_install_per_hour', 3000), PHP_INT_MAX)) {
    chat_answer(429, ['error' => 'Too many requests.']);
}

$open = $paid && ark_config('chat_open', false) === true;

/** Asks the board, signed; its status (0: no answer) and its answer. */
function chat_board(string $url, string $secret, array $ask): array
{
    $forward = json_encode($ask, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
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
    $answer = @file_get_contents($url, false, $context);
    $headers = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
    $status = 0;
    foreach ($headers as $line) {
        if (preg_match('#^HTTP/\S+ (\d{3})#', $line, $match) === 1) {
            $status = (int) $match[1];
        }
    }
    return [$status, $answer];
}

$look = [
    'customerId' => $customer,
    'installId' => $install,
    'person' => $in['person'],
    'language' => $in['language'],
    'plan' => $plan,
    'appVersion' => $in['appVersion'],
    'open' => $open,
    'handOver' => false,
    'message' => null,
];
[$status, $answer] = [0, false];
$mayWrite = $open;
if (!$open && $message !== null) {
    // No new chat for this customer: the message goes on only when the board says that a person has
    // their chat. Asked first, so a board that does not know this rule never gets the message.
    [$status, $answer] = chat_board($chatUrl, $secret, $look);
    $seen = $status === 200 && is_string($answer) ? json_decode($answer, true) : null;
    $mayWrite = is_array($seen) && ($seen['canWrite'] ?? null) === true;
    if (is_array($seen) && !$mayWrite) {
        $status = 409;
    }
}
if ($mayWrite || $message === null) {
    [$status, $answer] = chat_board($chatUrl, $secret, array_merge($look, [
        'handOver' => $handOver && $open,
        'message' => $message === null ? null : ['id' => $message['id'], 'text' => trim($message['text'])],
    ]));
}
if ($status === 409) {
    // No new chat can start: without 24/7 support, or while the chat is closed or has no assistant.
    chat_answer($paid ? 503 : 402, ['error' => $paid ? 'The chat is not open.' : 'The chat comes with 24/7 Priority Support.']);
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

// Only the fields the app shows, in the shapes it expects. The board's ids: m, what the customer wrote;
// a, its automatic reply; r, a person's answer.
$str = static fn ($value, int $max): bool => is_string($value) && strlen($value) <= $max;
$messages = [];
foreach (array_slice($body['messages'], -200) as $one) {
    if (!is_array($one) || !$is($one['id'] ?? null, '/^[mar]\d{1,12}$/D') || !$str($one['at'] ?? null, 40)
        || !$str($one['text'] ?? null, 40000) || !in_array($one['from'] ?? null, ['customer', 'assistant', 'blackark'], true)) {
        continue;
    }
    $messages[] = ['id' => $one['id'], 'at' => $one['at'], 'from' => $one['from'], 'text' => $one['text']];
}
$chat = is_array($body['chat'] ?? null) ? $body['chat'] : null;
chat_answer(200, [
    'chat' => $chat === null ? null : [
        'status' => ($chat['status'] ?? null) === 'closed' ? 'closed' : 'open',
        'case' => is_int($chat['case'] ?? null) ? $chat['case'] : null,
    ],
    'canWrite' => ($body['canWrite'] ?? null) === true,
    'messages' => $messages,
]);
