<?php
/**
 * POST https://blackark.uk/checkin/mail/ : the emails the check-in Worker needs sent (Move 2).
 *
 * blackark.uk's own emails (a trial's code, a phone balance running low) have always left from here,
 * with one.com's mail(). They still do: the Worker says to whom and what, and this sends it exactly as
 * before (lib.php, ark_send_mail): the same sender, the same look, one recipient. The sender, headers
 * and HTML cannot be given; `code` true says it carries a code, and adds that one header.
 *
 * Signed with `mail_secret` (config.php, and MAIL_SECRET on the Worker), which opens nothing else:
 * X-Ark-Time, X-Ark-Nonce (taken once) and X-Ark-Signature, the hex HMAC-SHA256 of
 * "<time>.<nonce>.<body>". `sent` false in the answer: certainly not sent, so it may be asked again. At most `mail_per_hour` (300) an hour. Nothing about an email is kept or
 * logged. Always answered here, never passed on (forward.php).
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
define('ARK_STAYS_HERE', true);
require dirname(__DIR__) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

function mail_answer(int $status, string $message): void
{
    http_response_code($status);
    // A refusal here comes before anything is sent; 409 is an email this took before.
    echo json_encode($status === 200 ? ['sent' => true] : ['error' => $message] + ($status === 409 ? [] : ['sent' => false]));
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    mail_answer(405, 'POST only.');
}
$secret = (string) ark_config('mail_secret', '');
if (strlen($secret) < 32) {
    mail_answer(503, 'Not configured.');
}
$raw = (string) file_get_contents('php://input', false, null, 0, 65537);
if (strlen($raw) > 65536) {
    mail_answer(413, 'Too large.');
}
$time = (string) ($_SERVER['HTTP_X_ARK_TIME'] ?? '');
$nonce = (string) ($_SERVER['HTTP_X_ARK_NONCE'] ?? '');
$signature = (string) ($_SERVER['HTTP_X_ARK_SIGNATURE'] ?? '');
if (preg_match('/^\d{1,12}$/', $time) !== 1 || preg_match('/^[A-Za-z0-9_-]{16,64}$/', $nonce) !== 1
    || !hash_equals(hash_hmac('sha256', "$time.$nonce.$raw", $secret), $signature) || abs(time() - (int) $time) > 300) {
    mail_answer(403, 'Not signed.');
}
$mail = json_decode($raw, true);
$text = fn (string $key, int $max): ?string => is_array($mail) && is_string($mail[$key] ?? null) && $mail[$key] !== '' && strlen($mail[$key]) <= $max ? $mail[$key] : null;
$to = $text('to', 254);
$subject = $text('subject', 400);
$body = $text('text', 20000);
$language = $text('language', 5);
$name = $text('name', 80) ?? 'mail';
if ($to === null || filter_var($to, FILTER_VALIDATE_EMAIL) === false || $subject === null || preg_match('/[\r\n]/', $subject) === 1
    || $body === null || $language === null || preg_match('/^[a-z]{2}$/', $language) !== 1 || preg_match('/^[A-Za-z0-9._-]+$/', $name) !== 1) {
    mail_answer(400, 'Not an email.');
}
$db = ark_db();
$db->exec('CREATE TABLE IF NOT EXISTS mail_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL)');
$db->prepare('DELETE FROM mail_nonces WHERE at < ?')->execute([time() - 3600]);
if ((int) $db->query('SELECT COUNT(*) FROM mail_nonces')->fetchColumn() >= (int) ark_config('mail_per_hour', 300)) {
    mail_answer(429, 'Too many emails this hour.');
}
$take = $db->prepare('INSERT OR IGNORE INTO mail_nonces (nonce, at) VALUES (?, ?)');
$take->execute([$nonce, time()]);
if ($take->rowCount() === 0) {
    mail_answer(409, 'Already taken.');
}
if (!ark_send_mail($to, $subject, $body, $language, $name, ($mail['code'] ?? false) === true)) {
    http_response_code(502);
    echo json_encode(['error' => ARK_MAIL_NOT_SENT, 'sent' => false]);
    exit;
}
mail_answer(200, '');
