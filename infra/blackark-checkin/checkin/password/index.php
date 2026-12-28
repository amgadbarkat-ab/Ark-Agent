<?php
/**
 * https://blackark.uk/checkin/password/ — the email that carries a code to set a new password
 * (v0.1.80). ArkAgent runs on the customer's own computer and has no mail of its own.
 *
 * The code is made, kept (as a hash) and checked by the customer's own ArkAgent. blackark.uk only posts
 * it, and nothing here says whether a code is right, so ArkAgent relies on no answer from here.
 *
 * POST {"action":"check", customerId, installId, proof}
 *   200 {"ready":true}: this install may ask for an email. ArkAgent asks this first, whoever the code is
 *   for, so what a person sees never depends on whether their address is registered.
 * POST {"action":"send", customerId, installId, proof, email, code, language?}
 *   202 {"sent":true}: handed over. 502: the email was certainly not sent, and does not count.
 *
 * So that it cannot be used to write to strangers: only an install with BlackArk's own signature for its
 * customer is served (an ended trial too: its owner must still get in); the words are BlackArk's, and
 * the only thing taken from the caller is 8 digits; and an address, an install and a customer (fewer for a
 * trial or a licence that ended) each have a daily limit, as does blackark.uk as a whole (the last part of
 * it kept for customers who pay), besides the
 * hourly ones per install and internet address.
 * Stored for a day, for those limits and the Control Board's count: the customer and install id, a keyed hash of the address, and
 * when. Never the address or the code.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

const PASSWORD_MAX_BODY = 1048576; // the signed profile can be large
const PASSWORD_PER_EMAIL_PER_DAY = 8; // from one customer
const PASSWORD_PER_EMAIL_IN_ALL_PER_DAY = 20;
const PASSWORD_PER_INSTALL_PER_DAY = 20;
const PASSWORD_PER_CUSTOMER_PER_DAY = 40;
const PASSWORD_PER_UNPAID_CUSTOMER_PER_DAY = 10; // a trial, or a licence that ended
const PASSWORD_PER_INSTALL_PER_HOUR = 30;
const PASSWORD_PER_ADDRESS_PER_HOUR = 60;

function password_answer(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    password_answer(405, ['error' => 'POST only.']);
}
$raw = (string) file_get_contents('php://input', false, null, 0, PASSWORD_MAX_BODY + 1);
$body = strlen($raw) > PASSWORD_MAX_BODY ? null : json_decode($raw, true);
$text = fn (string $key): string => is_array($body) && is_string($body[$key] ?? null) ? $body[$key] : '';
$action = $text('action');
$customer = $text('customerId');
$install = $text('installId');
$email = strtolower(trim($text('email')));
$code = $text('code');
if (
    !in_array($action, ['check', 'send'], true) ||
    preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1 ||
    preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $install) !== 1 ||
    ($action === 'send' && (strlen($email) > 254 || filter_var($email, FILTER_VALIDATE_EMAIL) === false
        || preg_match('/^[0-9]{8}$/D', $code) !== 1))
) {
    password_answer(400, ['error' => 'Not a password request.']);
}

$db = ark_db();
$ok = ark_install_proof_ok($body['proof'] ?? null, $customer);
if ($ok === null) {
    password_answer(503, ['error' => 'This server cannot check signatures.']);
}
if ($ok !== true) {
    password_answer(403, ['error' => 'Not signed for this customer.']);
}
// Counted apart: a limit reached by sending must not show in the answer to a check.
if (!ark_request_allowed($db, 'password_' . $action, $install, PASSWORD_PER_INSTALL_PER_HOUR, PASSWORD_PER_ADDRESS_PER_HOUR)) {
    password_answer(429, ['error' => 'Too many tries. Wait an hour and try again.']);
}
if ($action === 'check') {
    password_answer(200, ['ready' => true]);
}

ark_password_mails_table($db);
$who = hash_hmac('sha256', 'password|' . ark_email_key($email), ark_limit_key());
// Counted and written in one statement: two requests at once cannot both be the last allowed.
[$most, $inAll] = ark_paid_now($db, $body['proof'], $customer)
    ? [PASSWORD_PER_CUSTOMER_PER_DAY, ARK_PASSWORD_MAILS_PER_DAY]
    : [PASSWORD_PER_UNPAID_CUSTOMER_PER_DAY, ARK_PASSWORD_MAILS_PER_DAY - ARK_PASSWORD_MAILS_KEPT_FOR_PAYING];
$take = $db->prepare('INSERT INTO password_mails (customer_id, install_id, email_hash, at) SELECT ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM password_mails WHERE email_hash = ? AND customer_id = ?) < ' . PASSWORD_PER_EMAIL_PER_DAY . '
      AND (SELECT COUNT(*) FROM password_mails WHERE email_hash = ?) < ' . PASSWORD_PER_EMAIL_IN_ALL_PER_DAY . '
      AND (SELECT COUNT(*) FROM password_mails WHERE install_id = ?) < ' . PASSWORD_PER_INSTALL_PER_DAY . '
      AND (SELECT COUNT(*) FROM password_mails WHERE customer_id = ?) < ' . $most . '
      AND (SELECT COUNT(*) FROM password_mails) < ' . $inAll);
$take->execute([$customer, $install, $who, time(), $who, $customer, $who, $install, $customer]);
if ($take->rowCount() === 0) {
    password_answer(429, ['error' => 'Too many codes today. Try again tomorrow.']);
}
$language = $text('language') === 'en' ? 'en' : 'el';
[$subject, $message] = ark_two_languages(
    ['Your ArkAgent verification code', "Your verification code to set a new ArkAgent password is: $code\n\n"
        . "Type it into ArkAgent within 10 minutes. Do not give it to anybody: BlackArk will never ask you for it.\n\n"
        . 'If you did not ask for a new password, ignore this email. Your password stays as it is.'],
    ['Ο κωδικός επαλήθευσης ArkAgent', "Ο κωδικός επαλήθευσης για νέο κωδικό πρόσβασης στο ArkAgent είναι: $code\n\n"
        . "Πληκτρολογήστε τον στο ArkAgent μέσα σε 10 λεπτά. Μην τον δώσετε σε κανέναν: η BlackArk δεν θα σας τον ζητήσει ποτέ.\n\n"
        . 'Αν δεν ζητήσατε νέο κωδικό πρόσβασης, αγνοήστε αυτό το μήνυμα. Ο κωδικός πρόσβασής σας δεν αλλάζει.'],
    $language,
);
$row = (int) $db->lastInsertId();
if (!ark_send_mail($email, $subject, $message, $language, 'password-' . $install, true)) {
    // An email that was not sent does not use up the day's.
    $db->prepare('DELETE FROM password_mails WHERE rowid = ?')->execute([$row]);
    password_answer(502, ['error' => ARK_MAIL_NOT_SENT]);
}
password_answer(202, ['sent' => true]);
