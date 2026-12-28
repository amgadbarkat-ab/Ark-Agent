<?php
/**
 * one.com's config.php as the check-in Worker's secrets, as JSON for `wrangler secret bulk` (the
 * operations notes). Runs on the operator's own computer and goes straight into wrangler, never to a file or
 * a screen:
 *
 *   php infra/checkin-worker/from-config.php <config.php> | npx --yes wrangler@4.174.0 secret bulk
 *
 * Every secret becomes a Worker secret of its own; the rest is one JSON, CHECKIN_CONFIG. Left out: what
 * stays on one.com (the audit copy's secret, the folders), what is retired (the admin page: the Control
 * Board does its work) and the old licence signing key, which no Worker may ever hold. FORWARD_SECRET
 * is config.php's `forward_secret`: set it there first. Without that, or a signer, it stops.
 */

declare(strict_types=1);

const ARK_WORKER_SECRETS = [
    'stripe_webhook_secret' => 'STRIPE_WEBHOOK_SECRET',
    'stripe_api_key' => 'STRIPE_API_KEY',
    'stripe_meter_key' => 'STRIPE_METER_KEY',
    'relay_secret' => 'RELAY_SECRET',
    'buy_link_secret' => 'BUY_LINK_SECRET',
    'export_secret' => 'EXPORT_SECRET',
    'board_secret' => 'BOARD_SECRET',
    'intake_secret' => 'INTAKE_SECRET',
    'selfserve_trial_secret_key' => 'SELFSERVE_TRIAL_SECRET_KEY',
    'signer_secret' => 'SIGNER_SECRET',
    'signer_admin_token' => 'SIGNER_ADMIN_TOKEN',
    'forward_secret' => 'FORWARD_SECRET',
    'mail_secret' => 'MAIL_SECRET',
    'mail_tenant_id' => 'MAIL_TENANT_ID',
    'mail_client_id' => 'MAIL_CLIENT_ID',
    'mail_client_secret' => 'MAIL_CLIENT_SECRET',
];
const ARK_WORKER_LEFT = ['admin_password_hash', 'admin_lock_user', 'admin_lock_hash', 'admin_allow_http', 'audit_copy_secret',
    'data_dir', 'mail_outbox_dir', 'license_secret_key', 'forward_to', 'forward_from'];

function ark_stop(string $why): void
{
    fwrite(STDERR, $why . "\n");
    exit(1);
}

if (!isset($argv[1]) || !is_file($argv[1])) {
    ark_stop('usage: php from-config.php <config.php>');
}
$config = require $argv[1];
if (!is_array($config)) {
    ark_stop('That config.php does not return its settings.');
}
foreach (['forward_secret', 'mail_secret', 'signer_secret', 'signer_admin_token', 'stripe_webhook_secret', 'relay_secret', 'buy_link_secret', 'export_secret', 'board_secret'] as $needed) {
    if (strlen((string) ($config[$needed] ?? '')) < 16) {
        ark_stop("config.php has no $needed.");
    }
}
if ((string) ($config['signer_public_key'] ?? '') === '') {
    ark_stop('config.php has no signer_public_key.');
}
$out = [];
$settings = [];
foreach ($config as $name => $value) {
    if (in_array($name, ARK_WORKER_LEFT, true) || $value === '' || $value === null) {
        continue;
    }
    if (isset(ARK_WORKER_SECRETS[$name])) {
        $out[ARK_WORKER_SECRETS[$name]] = (string) $value;
    } elseif (preg_match('/secret|token|password|_key$/', (string) $name) === 1 && !in_array($name, ['signer_public_key', 'license_public_key', 'buy_requires_token'], true)) {
        // A secret this list does not know must not end up among the plain settings.
        ark_stop("I don't know the setting $name. Add it to from-config.php first.");
    } else {
        $settings[$name] = $value;
    }
}
$self = base64_decode((string) ($config['selfserve_trial_secret_key'] ?? ''), true);
if ($self !== false && strlen($self) === 64) {
    $settings['selfserve_trial_public_key'] = base64_encode(substr($self, 32));
    // The emailed trial codes are kept as a keyed hash; the PHP used this key, so codes sent just before
    // the move still work.
    $out['TRIAL_CODE_SECRET'] = (string) $config['selfserve_trial_secret_key'];
}
// blackark.uk's own emails leave from one.com (checkin/mail/) until the MAIL_ settings of mail.ts are there.
$settings['mail_url'] = rtrim((string) ($config['public_base_url'] ?? 'https://blackark.uk/checkin'), '/') . '/mail/';
$out['CHECKIN_CONFIG'] = json_encode($settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
if (strlen($out['CHECKIN_CONFIG']) > 5000) {
    ark_stop('The settings are larger than the 5 KB one Worker secret holds: ' . strlen($out['CHECKIN_CONFIG']) . ' bytes.');
}
fwrite(STDERR, 'Secrets: ' . implode(', ', array_keys($out)) . ".\nSettings: " . implode(', ', array_keys($settings)) . ".\n");
echo json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), "\n";
