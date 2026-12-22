<?php
/**
 * Passing requests on to BlackArk's check-in Worker on Cloudflare (Move 2; Amgad, 27 Dec 2026).
 *
 * blackark.uk's DNS and website stay at one.com, so installed apps, Stripe and links keep these
 * addresses. With `forward_to` set in config.php, every endpoint here answers with the Worker's own
 * answer: the request goes on byte for byte, and nothing here reads, keeps or logs what it says.
 *
 *   'forward_to' => 'https://blackark-checkin.<account>.workers.dev'   pass everything on
 *   'forward_to' => 'pause'                                            answer 503 while the data moves
 *   'forward_to' => ''  (or left out)                                  answer here, as before
 *
 * Taking the setting out is the way back. audit-copy/ always answers here: the Control Board's
 * off-site copy is worth having because it is with another provider.
 *
 * `forward_secret` signs who really asked (address and http or https), since the Worker sees only
 * one.com's address. It opens nothing.
 */

declare(strict_types=1);

if (!defined('ARK_CHECKIN')) {
    http_response_code(404);
    exit;
}

/** Larger than anything an endpoint takes. */
const ARK_FORWARD_MAX_BODY = 4194304;

/** The answer's headers that go back; the rest are the connection's own. */
const ARK_FORWARD_BACK = ['allow', 'cache-control', 'content-language', 'content-security-policy', 'content-type',
    'location', 'permissions-policy', 'referrer-policy', 'retry-after', 'set-cookie', 'strict-transport-security',
    'www-authenticate', 'x-ark-nonce', 'x-ark-signature', 'x-ark-time', 'x-content-type-options', 'x-frame-options', 'x-robots-tag'];

/**
 * No answer to pass on; every caller asks again. 503 with `paused`: nothing was done, here or there.
 * 502: the Worker's answer did not arrive, and it may have done what was asked.
 */
function ark_forward_unavailable(bool $paused): void
{
    http_response_code($paused ? 503 : 502);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('Retry-After: 120');
    exit($paused
        ? '{"error":"blackark.uk is being updated. Please try again in a few minutes.","paused":true}'
        : '{"error":"blackark.uk did not answer. Please try again in a few minutes."}');
}

function ark_forward(string $to, string $secret): void
{
    $to = rtrim(trim($to), '/');
    // https only; plain http just to this computer, for the tests.
    if (preg_match('#^(https://[A-Za-z0-9.-]+|http://127\.0\.0\.1:\d+)$#', $to) !== 1 || strlen($secret) < 32) {
        if ($to !== 'pause') {
            error_log('ark-forward: forward_to or forward_secret is not valid.');
        }
        ark_forward_unavailable(true);
    }
    $method = (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET');
    $path = (string) ($_SERVER['REQUEST_URI'] ?? '');
    // `forward_from` is only for trying the forwarder in a folder of its own first: that folder's path.
    $from = rtrim((string) ark_config('forward_from', '/checkin'), '/');
    if (strpos($path, $from) !== 0 || preg_match('/^[A-Z]{3,10}$/', $method) !== 1) {
        http_response_code(404);
        exit;
    }
    $path = '/checkin' . substr($path, strlen($from));
    $body = (string) file_get_contents('php://input', false, null, 0, ARK_FORWARD_MAX_BODY + 1);
    if (strlen($body) > ARK_FORWARD_MAX_BODY) {
        http_response_code(413);
        exit;
    }
    $time = (string) time();
    $address = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    $scheme = $https ? 'https' : 'http';
    $signed = implode("\n", [$time, $address, $scheme, $method, $path, hash('sha256', $body)]);
    $headers = [
        'X-Ark-Forward-Time: ' . $time,
        'X-Ark-Forward-Address: ' . $address,
        'X-Ark-Forward-Scheme: ' . $scheme,
        'X-Ark-Forward-Signature: ' . hash_hmac('sha256', $signed, $secret),
        'Accept-Encoding: identity',
        'Connection: close',
    ];
    foreach (['CONTENT_TYPE' => 'Content-Type', 'HTTP_ACCEPT' => 'Accept', 'HTTP_ACCEPT_LANGUAGE' => 'Accept-Language', 'HTTP_COOKIE' => 'Cookie',
        'HTTP_STRIPE_SIGNATURE' => 'Stripe-Signature', 'HTTP_X_ARK_TIME' => 'X-Ark-Time', 'HTTP_X_ARK_NONCE' => 'X-Ark-Nonce',
        'HTTP_X_ARK_SIGNATURE' => 'X-Ark-Signature'] as $field => $name) {
        $value = $_SERVER[$field] ?? '';
        if (is_string($value) && $value !== '' && strpbrk($value, "\r\n") === false) {
            $headers[] = "$name: $value";
        }
    }
    [$user, $password] = ark_basic_credentials();
    if ($user !== '' || $password !== '') {
        $headers[] = 'Authorization: Basic ' . base64_encode("$user:$password");
    }
    $options = ['method' => $method, 'header' => $headers, 'timeout' => 40, 'ignore_errors' => true, 'follow_location' => 0, 'protocol_version' => 1.1];
    if ($method !== 'GET' && $method !== 'HEAD') {
        $options['content'] = $body;
    }
    $stream = @fopen($to . $path, 'rb', false, stream_context_create(['http' => $options]));
    $lines = is_resource($stream) ? (array) (stream_get_meta_data($stream)['wrapper_data'] ?? []) : [];
    if (!$lines || preg_match('#^HTTP/\S+\s+(\d{3})#', (string) $lines[0], $match) !== 1) {
        error_log('ark-forward: the check-in Worker could not be reached.');
        ark_forward_unavailable(false);
    }
    // Read to the length the answer names: a kept-open connection would hold the caller up otherwise.
    $length = null;
    foreach ($lines as $line) {
        if (preg_match('/^content-length:\s*(\d+)\s*$/i', (string) $line, $found) === 1) {
            $length = (int) $found[1];
        }
    }
    $answer = '';
    if ($method !== 'HEAD' && !in_array($match[1], ['204', '304'], true)) {
        $answer = (string) ($length === null ? stream_get_contents($stream) : ($length > 0 ? stream_get_contents($stream, $length) : ''));
    }
    fclose($stream);
    // Cut short on the way: the caller asks again rather than acting on half an answer.
    if ($length !== null && $method !== 'HEAD' && strlen($answer) !== $length && !in_array($match[1], ['204', '304'], true)) {
        error_log('ark-forward: the check-in Worker\'s answer was cut short.');
        ark_forward_unavailable(false);
    }
    http_response_code((int) $match[1]);
    header_remove('Content-Type');
    foreach (array_slice($lines, 1) as $line) {
        [$name, $value] = explode(':', $line, 2) + ['', ''];
        if (in_array(strtolower(trim($name)), ARK_FORWARD_BACK, true)) {
            header(trim($name) . ': ' . trim($value), false);
        }
    }
    echo $answer;
    exit;
}
