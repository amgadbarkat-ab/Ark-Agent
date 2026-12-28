<?php
/**
 * The one call of PHP's mail(), in a file of its own (28 Dec 2026).
 *
 * This file has no declare(strict_types=1), ON PURPOSE. Since December 2026 one.com changes the last argument of
 * mail() to null on its way. PHP refuses that when the calling file has strict types, and the page
 * stopped there. Without strict types the page goes on, but one.com still refuses the email.
 *
 * That call is only the old way, for a server without the settings below. blackark.uk's own records say that
 * its email comes from Microsoft 365 and from nowhere else, and ask everybody to refuse the rest, so its
 * emails go through Microsoft (ark_graph_mail), as the check-in Worker's do (checkin-worker/mail.ts).
 *
 * Denied to the web by .htaccess; read only by lib.php.
 */

if (!defined('ARK_CHECKIN')) {
    http_response_code(404);
    exit;
}

/** True when the host took the email. An error of the host is a refusal, never the end of the page. */
function ark_hand_to_host(string $to, string $subject, string $message, string $headers): bool
{
    try {
        return (bool) @mail($to, $subject, $message, $headers);
    } catch (Throwable $error) {
        error_log('ark-mail: the host\'s mail() failed: ' . get_class($error));
        return false;
    }
}

/** Whether the three settings of BlackArk's send-only app at Microsoft are there. */
function ark_graph_ready(): bool
{
    foreach (['mail_tenant_id', 'mail_client_id', 'mail_client_secret'] as $name) {
        if (trim((string) ark_config($name, '')) === '') {
            return false;
        }
    }
    return true;
}

/** One POST: the status, or 0 without a clear answer, or null when nothing was handed over; and what was said. */
function ark_graph_post(string $url, array $headers, string $body, int $seconds): array
{
    $call = curl_init($url);
    curl_setopt_array($call, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => $seconds,
    ]);
    $said = curl_exec($call);
    // No name, no connection, no secure line: the email never left.
    $never = in_array(curl_errno($call), [CURLE_COULDNT_RESOLVE_HOST, CURLE_COULDNT_CONNECT, CURLE_SSL_CONNECT_ERROR, 60], true);
    $status = $said === false ? 0 : (int) curl_getinfo($call, CURLINFO_RESPONSE_CODE);
    return [$never ? null : $status, is_string($said) ? $said : ''];
}

/**
 * Sends one email as the no-reply mailbox through Microsoft Graph. The app may send as that one mailbox and
 * read nothing; no copy is kept. The same rules as the Worker's: false when it was certainly not sent; an
 * email without a clear answer counts as sent, so that it never goes twice; and a total an hour, of
 * which free trials take half at most. Only the status is ever written to the log.
 */
function ark_graph_mail(string $to, string $subject, string $html, string $from, string $replyTo, bool $code, bool $trial): bool
{
    $tenant = trim((string) ark_config('mail_tenant_id', ''));
    if (preg_match('/^[A-Za-z0-9.-]{1,100}$/', $tenant) !== 1) {
        error_log('ark-mail: mail_tenant_id is not a tenant id.');
        return false;
    }
    try {
        if (!ark_mail_place($trial)) {
            error_log('ark-mail: over the hour\'s total.');
            return false;
        }
        [$status, $said] = ark_graph_post(
            rtrim((string) ark_config('mail_login_base', 'https://login.microsoftonline.com'), '/') . "/$tenant/oauth2/v2.0/token",
            ['Content-Type: application/x-www-form-urlencoded'],
            http_build_query([
                'client_id' => trim((string) ark_config('mail_client_id', '')),
                'client_secret' => trim((string) ark_config('mail_client_secret', '')),
                'scope' => 'https://graph.microsoft.com/.default',
                'grant_type' => 'client_credentials',
            ], '', '&'),
            6
        );
        $token = json_decode($said, true)['access_token'] ?? null;
        if ($status !== 200 || !is_string($token) || preg_match('/^[\x21-\x7e]+$/', $token) !== 1) {
            error_log('ark-mail: the sign-in at Microsoft was refused: HTTP ' . (int) $status);
            return false;
        }
    } catch (Throwable $error) {
        // Nothing was handed over yet: no curl on this server, or a busy database.
        error_log('ark-mail: an error before the email: ' . get_class($error));
        return false;
    }
    $message = [
        'subject' => $subject,
        'body' => ['contentType' => 'HTML', 'content' => $html],
        'toRecipients' => [['emailAddress' => ['address' => $to]]],
    ];
    if ($replyTo !== '') {
        $message['replyTo'] = [['emailAddress' => ['address' => $replyTo]]];
    }
    if ($code) {
        $message['internetMessageHeaders'] = [['name' => 'X-Ark-Mail', 'value' => 'code']];
    }
    $body = json_encode(['message' => $message, 'saveToSentItems' => false], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($body)) {
        return false;
    }
    [$status] = ark_graph_post(
        rtrim((string) ark_config('mail_graph_base', 'https://graph.microsoft.com/v1.0'), '/') . '/users/' . rawurlencode($from) . '/sendMail',
        ["Authorization: Bearer $token", 'Content-Type: application/json'],
        $body,
        8
    );
    if ($status !== null && $status >= 200 && $status < 300) {
        return true;
    }
    error_log('ark-mail: sendMail answered HTTP ' . (int) $status);
    return $status !== null && ($status < 400 || $status >= 500 || $status === 408);
}

/** Takes one place of the hour's total. One statement: two at once cannot both be the last. */
function ark_mail_place(bool $trial): bool
{
    $db = ark_db();
    $db->exec('CREATE TABLE IF NOT EXISTS request_log (kind TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL)');
    $since = time() - 3600;
    $most = max(1, (int) ark_config('mail_per_hour', 300));
    $take = $db->prepare("INSERT INTO request_log (kind, who, at) SELECT 'mail', ?, ?
        WHERE (SELECT COUNT(*) FROM request_log WHERE kind = 'mail' AND at >= ?) < ?
          AND (? = 0 OR (SELECT COUNT(*) FROM request_log WHERE kind = 'mail' AND who = 'trial' AND at >= ?) < ?)");
    $values = [$trial ? 'trial' : 'other', time(), $since, $most, $trial ? 1 : 0, $since, intdiv($most, 2)];
    foreach ($values as $at => $value) {
        // As numbers: SQLite compares a text with a number by type, not by value.
        $take->bindValue($at + 1, $value, is_int($value) ? PDO::PARAM_INT : PDO::PARAM_STR);
    }
    $take->execute();
    return $take->rowCount() === 1;
}
