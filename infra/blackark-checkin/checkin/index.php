<?php
/**
 * POST https://blackark.uk/checkin/ — one install's daily trial check-in (#109).
 *
 * Body (JSON), exactly what ArkAgent v0.1.37 sends:
 *   customerId  lower-case letters, digits, hyphens (2–64)
 *   installId   a UUID, random per install
 *   version     the app version
 *   status      "trial" | "ended" | "paid"
 *   daysLeft    0–10000
 *   endsAt      ISO 8601 date-time (optional)
 *   employees   0–1000 (optional)
 * From v0.1.38 also:
 *   proof       { profile, signature }: the install's signed trial profile, checked here.
 * From v0.1.72 (every activated install checks in daily; Amgad, 15 Dec 2026) the proof may also be
 * { kind: "profile", profile, signature } or { kind: "code", payload, signature }: the install's
 * licence key or trial activation code, exactly as BlackArk issued it, checked against this
 * server's own public keys (ark_install_proof_ok). A trial unlock code is never proof.
 * From v0.1.49 also (#149, Amgad 18 Nov 2026: counts only, never a name or an email), each optional:
 *   people           0–10000: people with an account on this install
 *   activePeople7d   0–10000: of those, how many used it in the last 7 days
 *   conversations7d  0–1000000: conversations started in the last 7 days
 *   phoneLine        true | false: whether a phone line is set up on this install
 *   os               "windows" | "macos" | "linux"
 *
 * Answers 204 when stored, 400 for anything else in the body, 403 when proof is required and
 * missing or wrong, 429 when the same install checked in moments ago.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require __DIR__ . '/lib.php';

ark_send_security_headers();

function ark_refuse(int $status, string $message): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['error' => $message]);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    ark_refuse(405, 'Only POST.');
}

$length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
if ($length > 700000) {
    ark_refuse(413, 'Too large.');
}
$raw = file_get_contents('php://input', false, null, 0, 700001);
if ($raw === false || strlen($raw) > 700000) {
    ark_refuse(413, 'Too large.');
}
$body = json_decode($raw, true);
if (!is_array($body)) {
    ark_refuse(400, 'Not a check-in.');
}

$allowed = ['customerId', 'installId', 'version', 'status', 'daysLeft', 'endsAt', 'employees', 'proof',
    'people', 'activePeople7d', 'conversations7d', 'phoneLine', 'os'];
foreach (array_keys($body) as $key) {
    if (!in_array($key, $allowed, true)) {
        ark_refuse(400, 'Not a check-in.');
    }
}

$customerId = $body['customerId'] ?? null;
$installId = $body['installId'] ?? null;
$version = $body['version'] ?? null;
$status = $body['status'] ?? null;
$daysLeft = $body['daysLeft'] ?? null;
$endsAt = $body['endsAt'] ?? null;
$employees = $body['employees'] ?? null;
$people = $body['people'] ?? null;
$activePeople = $body['activePeople7d'] ?? null;
$conversations = $body['conversations7d'] ?? null;
$phoneLine = $body['phoneLine'] ?? null;
$os = $body['os'] ?? null;
$count = fn ($value, int $max): bool => $value === null || (is_int($value) && $value >= 0 && $value <= $max);

$valid =
    is_string($customerId) && preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customerId) === 1 &&
    is_string($installId) && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $installId) === 1 &&
    is_string($version) && preg_match('/^[0-9A-Za-z.+-]{1,40}$/', $version) === 1 &&
    is_string($status) && in_array($status, ['trial', 'ended', 'paid'], true) &&
    is_int($daysLeft) && $daysLeft >= 0 && $daysLeft <= 10000 &&
    ($endsAt === null || (is_string($endsAt) && strlen($endsAt) <= 40 && strtotime($endsAt) !== false)) &&
    ($employees === null || (is_int($employees) && $employees >= 0 && $employees <= 1000)) &&
    $count($people, 10000) && $count($activePeople, 10000) && $count($conversations, 1000000) &&
    ($activePeople === null || $people === null || $activePeople <= $people) &&
    ($phoneLine === null || is_bool($phoneLine)) &&
    ($os === null || in_array($os, ['windows', 'macos', 'linux'], true));
if (!$valid) {
    ark_refuse(400, 'Not a check-in.');
}
$installId = strtolower($installId);

// An install that was here moments ago is answered before its proof is checked (v0.1.78); checked
// again below, in the step that stores it.
$minimumGap = (int) ark_config('rate_limit_seconds', 300);
$recent = ark_db()->prepare('SELECT last_seen FROM installs WHERE install_id = ?');
$recent->execute([$installId]);
$seenAt = $recent->fetchColumn();
if (is_string($seenAt) && (time() - (int) strtotime($seenAt)) < $minimumGap) {
    header('Retry-After: ' . $minimumGap);
    ark_refuse(429, 'This install checked in a moment ago.');
}

$verified = 0;
$licenceProof = null;
$signedProfileText = null;
$signedCodeText = null;
if (array_key_exists('proof', $body)) {
    $proof = $body['proof'];
    // Before v0.1.72 the proof is the bare signed profile, with no kind.
    $ok = is_array($proof) && array_key_exists('kind', $proof)
        ? ark_install_proof_ok($proof, $customerId)
        : ark_proof_ok($proof, $customerId);
    if ($ok === false) {
        ark_refuse(403, 'The proof is not BlackArk\'s for this customer.');
    }
    $verified = $ok === true ? 1 : 0;
    $licenceProof = $ok === true ? $proof : null;
    // The trial profile whose signature was checked, and only that one: a licence key or trial code
    // proves the install, but says nothing about a balance.
    $isProfile = !(is_array($proof) && array_key_exists('kind', $proof)) || $proof['kind'] === 'profile';
    $signedProfileText = $verified === 1 && $isProfile ? (string) $proof['profile'] : null;
    // A licence key or activation code that proved it: what it grants, for the Control Board.
    $signedCodeText = $verified === 1 && !$isProfile ? (string) $proof['payload'] : null;
} elseif (ark_config('require_proof', true)) {
    ark_refuse(403, 'A signed trial profile is required.');
}

try {
    $db = ark_db();
    $db->beginTransaction();
    $find = $db->prepare('SELECT last_seen FROM installs WHERE install_id = ?');
    $find->execute([$installId]);
    $existing = $find->fetch();
    $now = ark_now();
    if ($existing && (time() - (int) strtotime($existing['last_seen'])) < $minimumGap) {
        $db->rollBack();
        header('Retry-After: ' . $minimumGap);
        ark_refuse(429, 'This install checked in a moment ago.');
    }
    if (!$existing) {
        $count = (int) $db->query('SELECT COUNT(*) FROM installs')->fetchColumn();
        if ($count >= (int) ark_config('max_installs', 2000)) {
            $db->rollBack();
            ark_refuse(429, 'This receiver is full.');
        }
        $insert = $db->prepare('INSERT INTO installs
            (install_id, customer_id, version, status, days_left, ends_at, employees, verified, first_seen, last_seen, checkins,
             people, active_people_7d, conversations_7d, phone_line, os)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)');
        $insert->execute([$installId, $customerId, $version, $status, $daysLeft, $endsAt, $employees, $verified, $now, $now,
            $people, $activePeople, $conversations, $phoneLine === null ? null : (int) $phoneLine, $os]);
    } else {
        $update = $db->prepare('UPDATE installs SET customer_id = ?, version = ?, status = ?, days_left = ?,
            ends_at = ?, employees = ?, verified = ?, last_seen = ?, checkins = checkins + 1,
            people = ?, active_people_7d = ?, conversations_7d = ?, phone_line = ?, os = ? WHERE install_id = ?');
        $update->execute([$customerId, $version, $status, $daysLeft, $endsAt, $employees, $verified, $now,
            $people, $activePeople, $conversations, $phoneLine === null ? null : (int) $phoneLine, $os, $installId]);
    }
    $db->commit();
} catch (Throwable $error) {
    error_log('ark-checkin: ' . $error->getMessage());
    ark_refuse(500, 'The check-in could not be stored.');
}

if ($signedCodeText !== null) {
    try {
        // Which key signed it, old or new, for the board's count before the old key is dropped.
        ark_note_licence_key($db, $installId, $licenceProof);
        ark_licence_seen($db, $customerId, $signedCodeText);
    } catch (Throwable $error) {
        error_log('ark-checkin: licence seen not stored: ' . $error->getMessage());
    }
}

// A prepaid phone balance in the signed trial file (Amgad, 15 Dec 2026: Eurodiagnosi's €100 paid by
// invoice): credited once per customer, at the first check-in that proves the file, under one ledger
// reference that can be taken only once. With it, the address and country for the low-balance email,
// unless the account already has them.
if ($signedProfileText !== null) {
    $signedProfile = json_decode((string) ark_base64url_decode($signedProfileText), true);
    $prepaid = is_array($signedProfile) ? ($signedProfile['phonePrepaid'] ?? null) : null;
    $mils = is_array($prepaid) ? ($prepaid['mils'] ?? null) : null;
    if (is_int($mils) && $mils > 0 && $mils <= 10000000) {
        try {
            $db = $db ?? ark_db();
            if (ark_phone_post($db, $customerId, 'trial-prepaid:' . $customerId, 'trial_prepaid', 0, $mils)) {
                $email = $prepaid['email'] ?? null;
                $country = strtoupper((string) ($prepaid['country'] ?? ''));
                if (is_string($email) && strlen($email) <= 254 && filter_var($email, FILTER_VALIDATE_EMAIL) !== false) {
                    $db->prepare('UPDATE phone_accounts SET email = COALESCE(email, ?) WHERE customer_id = ?')->execute([$email, $customerId]);
                }
                if (preg_match('/^[A-Z]{2}$/', $country) === 1) {
                    $db->prepare('UPDATE phone_accounts SET country = COALESCE(country, ?) WHERE customer_id = ?')->execute([$country, $customerId]);
                }
            }
        } catch (Throwable $error) {
            // The check-in itself is stored; the credit is tried again at the next check-in.
            error_log('ark-checkin: prepaid phone balance not credited: ' . $error->getMessage());
        }
    }
}

// Records past their time (task #24): at most once an hour, never in the way of the check-in.
try {
    ark_retention_sweep($db ?? ark_db());
} catch (Throwable $error) {
    error_log('ark-retention: ' . $error->getMessage());
}

http_response_code(204);
