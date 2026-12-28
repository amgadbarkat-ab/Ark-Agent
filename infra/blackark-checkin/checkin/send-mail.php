<?php
/**
 * The one call of PHP's mail(), in a file of its own (28 Dec 2026).
 *
 * This file has no declare(strict_types=1), ON PURPOSE. Since December 2026 one.com changes the last argument of
 * mail() to null on its way. PHP refuses that when the calling file has strict types, and the page
 * stopped there: no trial code, no code for a new password, no low-balance email. Called from a file
 * without strict types, PHP takes the null as "nothing" and the email goes out.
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
