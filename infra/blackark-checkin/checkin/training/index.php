<?php
/**
 * https://blackark.uk/checkin/training/ — "Train your agents" (v0.1.78).
 *
 * It exists only on BlackArk's check-in Worker: with `forward_to` set (Move 2), lib.php passes the
 * request on before anything below runs. Without it, training is not offered, and the app shows nothing.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__) . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    exit('{}');
}
echo '{"open":false,"tiers":[],"buyUrl":null,"orders":[]}';
