<?php
/**
 * https://blackark.uk/checkin/buy/ — opens a Stripe Checkout (#109, v0.1.47; Amgad 17 Nov).
 *
 *   ?customer=<id>[&phone=1] without a tier: a page where the customer chooses ArkAgent (one digital
 *                            employee, EUR 50; Amgad, 4 Dec 2026) or Ark Team's tier, 5, 10 or 20
 *                            digital employees per person, with each price (v0.1.49)
 *   &plan=agent              ArkAgent's price, for one person: one digital employee
 *   &tier=5|10|20            that tier's price, per seat, the seats adjustable on Stripe's page; the old
 *                            single price is never offered
 *   ?customer=<id>&phone=1   the team plan, the phone add-on and the first prepaid EUR 23.40 block, so
 *                            the customer sees every price, per-minute ones included, before paying
 *   ?customer=<id>           the team plan alone
 *   ?customer=<id>&topup=1   one more EUR 23.40 block for the phone balance (a one-off payment)
 *   ?customer=<id>&server=<tier>  an Ark Private Server (#149, 19 Nov): the tier's monthly price, and
 *                            for a GPU tier its one-time activation, in one subscription checkout;
 *                            the prices found by their lookup keys and checked against
 *                            servers-catalogue.php, so nothing is charged that the app did not show
 *   ?customer=<id>&number=1  one more phone number (Amgad, 4 Dec 2026), for a customer who has the
 *                            phone add-on: its monthly price, in a subscription of its own; BlackArk
 *                            then sets the number up and attaches it in checkin/admin/
 *   ?customer=<id>&support=247  24/7 Priority Support (Amgad, 24 Nov): EUR 100 a month plus VAT, the
 *                            price found by its lookup key and checked against the offer the app
 *                            shows; the name, email and an optional company are asked on Stripe's
 *                            page, for the Control Board's order
 *   ?done=1                  where a top-up returns after paying
 *   ?done=server             where a private server order returns after paying
 *   ?done=support            where a 24/7 support order returns after paying
 *   ?done=number             where an order for one more phone number returns after paying
 *
 * The customer id is the ArkAgent one (lower-case letters, digits, hyphens), carried to Stripe as
 * client_reference_id so the webhook knows whose key and balance it is. From v0.1.57 every link but a
 * top-up also carries `&e=<expiry>&t=<token>`, signed by blackark.uk after it checked the install's
 * proof (buy/link/); with `buy_requires_token` on, a link without them is refused. Stripe's restricted key and
 * the price ids are in config.php. Nothing is stored here: the webhook does that once Stripe says paid.
 */

declare(strict_types=1);
define('ARK_CHECKIN', true);
require dirname(__DIR__) . '/lib.php';

ark_send_security_headers();
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

function h($text): string
{
    return htmlspecialchars((string) $text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function page(int $status, string $title, string $greek, string $english): void
{
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    echo ark_page_open($title)
        . '<h1>' . h($title) . '</h1><p>' . h($greek) . '</p><p lang="en">' . h($english) . '</p>'
        . ark_page_close();
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    page(405, 'ArkAgent', 'Μη αποδεκτό αίτημα.', 'Not accepted.');
}
if (($_GET['done'] ?? '') === 'server') {
    page(200, 'Ευχαριστούμε!', 'Η πληρωμή ολοκληρώθηκε. Ο ιδιωτικός σας διακομιστής θα είναι έτοιμος μέσα σε 1 εργάσιμη ημέρα. Το ArkAgent δείχνει πότε είναι έτοιμος, στις Ρυθμίσεις, Μοντέλα.', 'Thank you. Your private server will be ready within 1 working day. ArkAgent shows when it is ready, in Settings, Models.');
}
if (($_GET['done'] ?? '') === 'team') {
    page(200, 'Ευχαριστούμε!', 'Η πληρωμή ολοκληρώθηκε. Τα νέα προφίλ προσωπικού ενεργοποιούνται μόλις το επιβεβαιώσει η Stripe, σε λίγα λεπτά. Το ArkAgent το δείχνει στις Ρυθμίσεις, Ομάδα.', 'Thank you. The new staff sub-profiles are active as soon as Stripe confirms the payment, within a few minutes. ArkAgent shows it in Settings, Team.');
}
if (($_GET['done'] ?? '') === 'number') {
    page(200, 'Ευχαριστούμε!', 'Η πληρωμή ολοκληρώθηκε. Η BlackArk ετοιμάζει τον νέο αριθμό μέσα σε 1 εργάσιμη ημέρα. Το ArkAgent δείχνει πότε είναι έτοιμος, στις Ρυθμίσεις, στην Τηλεφωνική γραμμή, όπου επιλέγετε ποιοι ψηφιακοί υπάλληλοι απαντούν.', 'Thank you. BlackArk sets up the new number within 1 working day. ArkAgent shows when it is ready, in Settings, Phone line, where you choose which digital employees answer it.');
}
if (($_GET['done'] ?? '') === 'support') {
    page(200, 'Ευχαριστούμε!', 'Η πληρωμή ολοκληρώθηκε. Η υποστήριξη 24/7 είναι ενεργή μόλις το επιβεβαιώσει η Stripe, σε λίγα λεπτά. Το ArkAgent το δείχνει στις Ρυθμίσεις, Βοήθεια και υποστήριξη.', 'Thank you. 24/7 support is active as soon as Stripe confirms the payment, within a few minutes. ArkAgent shows it in Settings, Help & support.');
}
if (isset($_GET['done'])) {
    page(200, 'Ευχαριστούμε!', 'Η πληρωμή ολοκληρώθηκε. Τα 23,40 € χρόνου ομιλίας προστίθενται στο υπόλοιπο τηλεφωνίας σε λίγα λεπτά και εμφανίζονται στο ArkAgent.', 'Thank you. The €23.40 of phone time is added to the phone balance within a few minutes and shows in ArkAgent.');
}

$customer = strtolower(trim((string) ($_GET['customer'] ?? '')));
if (preg_match('/^[a-z0-9][a-z0-9-]{1,63}$/', $customer) !== 1) {
    page(400, 'ArkAgent', 'Λείπει ο κωδικός πελάτη από τον σύνδεσμο. Επικοινωνήστε με την BlackArk.', 'The link is missing the customer id. Contact BlackArk.');
}
$base = rtrim((string) ark_config('public_base_url', 'https://blackark.uk/checkin'), '/');

/*
 * Whose checkout this is (v0.1.57, F1). The licence key is made for the customer id in the link, so
 * the link must come from blackark.uk after it checked that install's proof (buy/link/, servers/,
 * support/priority/). Links from ArkAgent v0.1.56 and earlier carry no token: they work only while
 * `buy_requires_token` is false, and the webhook holds a purchase made under another payer's id.
 */
$proven = ark_buy_token_ok($customer, $_GET['e'] ?? null, $_GET['t'] ?? null);
// Only a real top-up is exempt: `topup` beside `support` or `server` is not one (F-E).
$topupOnly = isset($_GET['topup']) && !isset($_GET['support']) && !isset($_GET['server']) && !isset($_GET['number']);
if (!$proven && !$topupOnly && ark_config('buy_requires_token', true)) {
    page(403, 'ArkAgent', 'Αυτός ο σύνδεσμος αγοράς έληξε ή δεν προέρχεται από το ArkAgent. Ενημερώστε το ArkAgent στην τελευταία έκδοση και ανοίξτε ξανά την «Αγορά άδειας» μέσα στο ArkAgent.', 'This buy link has run out or did not come from ArkAgent. Update ArkAgent to the latest version, then open "Buy a licence" in ArkAgent again.');
}
$signed = $proven ? '&e=' . rawurlencode((string) $_GET['e']) . '&t=' . rawurlencode((string) $_GET['t']) : '';

if (($_GET['support'] ?? '') === '247') {
    $price = ark_support_247_price();
    if ($price === null) {
        page(503, 'ArkAgent', 'Οι αγορές δεν είναι ακόμη διαθέσιμες.', 'Buying is not available yet.');
    }
    $meta = ['kind' => 'support_247', 'customer_id' => $customer, 'proven' => $proven ? '1' : '0'];
    $form = [
        'mode' => 'subscription',
        'client_reference_id' => $customer,
        'success_url' => $base . '/buy/?done=support',
        'cancel_url' => (string) ark_config('buy_cancel_url', 'https://blackark.uk/'),
        'locale' => 'el',
        'metadata' => $meta,
        'subscription_data' => ['metadata' => $meta],
        'line_items' => [['price' => $price, 'quantity' => 1]],
        // The name (with the billing address) and the email, for the board's order and the invoice.
        'billing_address_collection' => 'required',
        'custom_fields' => [[
            'key' => 'company',
            'label' => ['type' => 'custom', 'custom' => 'Εταιρεία / Company'],
            'type' => 'text',
            'optional' => 'true',
        ]],
    ];
    if (ark_config('stripe_automatic_tax', false)) {
        $form['automatic_tax'] = ['enabled' => 'true'];
    }
    $session = ark_stripe_api('/v1/checkout/sessions', $form);
    $url = is_array($session) ? (string) ($session['url'] ?? '') : '';
    if (strpos($url, 'https://checkout.stripe.com/') !== 0) {
        error_log('ark-buy: Stripe did not open a 24/7 support checkout: ' . json_encode($session['error']['message'] ?? 'no answer'));
        page(502, 'ArkAgent', 'Η σελίδα πληρωμής δεν άνοιξε. Δοκιμάστε ξανά σε λίγο.', 'The payment page did not open. Try again shortly.');
    }
    header('Location: ' . $url, true, 303);
    exit;
}

if (isset($_GET['number'])) {
    // One more phone number (Amgad, 4 Dec 2026): only for a customer who already has the phone add-on,
    // whose balance pays its calls; one number per checkout, in a subscription of its own.
    $db = ark_db();
    if (!ark_has_phone_addon($db, $customer)) {
        page(404, 'ArkAgent', 'Δεν βρέθηκε πρόσθετο τηλεφωνίας για αυτόν τον πελάτη.', 'No phone add-on was found for this customer.');
    }
    $price = ark_phone_number_price();
    if ($price === null || ark_phone_number_cents() === null) {
        page(503, 'ArkAgent', 'Οι αγορές δεν είναι ακόμη διαθέσιμες.', 'Buying is not available yet.');
    }
    $meta = ['kind' => 'phone_number', 'customer_id' => $customer, 'proven' => $proven ? '1' : '0'];
    $form = [
        'mode' => 'subscription',
        'client_reference_id' => $customer,
        'success_url' => $base . '/buy/?done=number',
        'cancel_url' => (string) ark_config('buy_cancel_url', 'https://blackark.uk/'),
        'locale' => 'el',
        'metadata' => $meta,
        // On the subscription too, so its invoices and its end are known for what they are.
        'subscription_data' => ['metadata' => $meta],
        'line_items' => [['price' => $price, 'quantity' => 1]],
    ];
    if (ark_config('stripe_automatic_tax', false)) {
        $form['automatic_tax'] = ['enabled' => 'true'];
    }
    $session = ark_stripe_api('/v1/checkout/sessions', $form);
    $url = is_array($session) ? (string) ($session['url'] ?? '') : '';
    if (strpos($url, 'https://checkout.stripe.com/') !== 0) {
        error_log('ark-buy: Stripe did not open a phone number checkout: ' . json_encode($session['error']['message'] ?? 'no answer'));
        page(502, 'ArkAgent', 'Η σελίδα πληρωμής δεν άνοιξε. Δοκιμάστε ξανά σε λίγο.', 'The payment page did not open. Try again shortly.');
    }
    header('Location: ' . $url, true, 303);
    exit;
}

if (isset($_GET['server'])) {
    $serverTier = (string) $_GET['server'];
    if (!isset(ark_server_catalogue()[$serverTier])) {
        page(400, 'ArkAgent', 'Αυτή η επιλογή δεν διατίθεται.', 'This choice is not available.');
    }
    $ids = ark_server_prices($serverTier);
    if ($ids === null) {
        page(503, 'ArkAgent', 'Οι αγορές δεν είναι ακόμη διαθέσιμες.', 'Buying is not available yet.');
    }
    $meta = ['kind' => 'private_server', 'server_tier' => $serverTier, 'customer_id' => $customer, 'proven' => $proven ? '1' : '0'];
    $form = [
        'mode' => 'subscription',
        'client_reference_id' => $customer,
        'success_url' => $base . '/buy/?done=server',
        'cancel_url' => (string) ark_config('buy_cancel_url', 'https://blackark.uk/'),
        'locale' => 'el',
        'metadata' => $meta,
        // On the subscription too, so its invoices and its end are known for what they are.
        'subscription_data' => ['metadata' => $meta],
        'line_items' => [['price' => $ids['monthly'], 'quantity' => 1]],
    ];
    if ($ids['activation'] !== null) {
        // The GPU tiers' one-time activation, on the first invoice of the same subscription (COO).
        $form['line_items'][] = ['price' => $ids['activation'], 'quantity' => 1];
    }
    if (ark_config('stripe_automatic_tax', false)) {
        $form['automatic_tax'] = ['enabled' => 'true'];
    }
    $session = ark_stripe_api('/v1/checkout/sessions', $form);
    $url = is_array($session) ? (string) ($session['url'] ?? '') : '';
    if (strpos($url, 'https://checkout.stripe.com/') !== 0) {
        error_log('ark-buy: Stripe did not open a server checkout: ' . json_encode($session['error']['message'] ?? 'no answer'));
        page(502, 'ArkAgent', 'Η σελίδα πληρωμής δεν άνοιξε. Δοκιμάστε ξανά σε λίγο.', 'The payment page did not open. Try again shortly.');
    }
    header('Location: ' . $url, true, 303);
    exit;
}

$prices = (array) ark_config('stripe_buy', []);
$topup = isset($_GET['topup']);
$phone = $topup || isset($_GET['phone']);

if ($topup) {
    // Only for a customer who has the phone add-on: a balance nobody can use helps no one.
    $db = ark_db();
    $known = $db->prepare("SELECT 1 FROM phone_accounts WHERE customer_id = ?
        UNION SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND (',' || addons || ',') LIKE '%,phone,%'");
    $known->execute([$customer, $customer]);
    if (!$known->fetchColumn()) {
        page(404, 'ArkAgent', 'Δεν βρέθηκε πρόσθετο τηλεφωνίας για αυτόν τον πελάτη.', 'No phone add-on was found for this customer.');
    }
}

// Ark Team's tier (v0.1.49): the customer chooses 5, 10 or 20 digital employees per person. The old
// single price is never offered here; existing subscribers keep it.
$tiers = [5 => 10000, 10 => 14000, 20 => 20000];
$tier = null;
// ArkAgent (Amgad, 4 Dec 2026): one digital employee, EUR 50 a month, offered beside Ark Team's tiers.
$arkAgentCents = 5000;
$arkAgent = false;
if (!$topup && isset($_GET['plan'])) {
    if ($_GET['plan'] !== 'agent') {
        page(400, 'ArkAgent', 'Αυτή η επιλογή δεν διατίθεται.', 'This choice is not available.');
    }
    $arkAgent = true;
}
if (!$topup && !$arkAgent) {
    if (!isset($_GET['tier'])) {
        $links = '';
        if (preg_match('/^price_[A-Za-z0-9]{1,80}$/', (string) ($prices['agent'] ?? '')) === 1) {
            $href = '?customer=' . rawurlencode($customer) . $signed . '&plan=agent' . ($phone ? '&phone=1' : '');
            $euro = '€' . intdiv($arkAgentCents, 100);
            $links .= '<li><a href="' . h($href) . '"><strong>ArkAgent: 1 ψηφιακός υπάλληλος</strong>'
                . '<span class="price">' . h($euro) . '</span> τον μήνα'
                . '<span class="en" lang="en">ArkAgent: 1 digital employee · ' . h($euro) . ' a month</span></a></li>';
        }
        foreach ($tiers as $agents => $cents) {
            $href = '?customer=' . rawurlencode($customer) . $signed . '&tier=' . $agents . ($phone ? '&phone=1' : '');
            $euro = '€' . intdiv($cents, 100);
            $links .= '<li><a href="' . h($href) . '"><strong>' . $agents . ' ψηφιακοί υπάλληλοι ανά άτομο</strong>'
                . '<span class="price">' . h($euro) . '</span> ανά άτομο τον μήνα'
                . '<span class="en" lang="en">' . $agents . ' digital employees per person · ' . h($euro) . ' per person a month</span></a></li>';
        }
        http_response_code(200);
        header('Content-Type: text/html; charset=utf-8');
        echo ark_page_open('Ark Team')
            . '<h1>Ark Team</h1>'
            . '<p>Επιλέξτε πόσους ψηφιακούς υπαλλήλους χρειάζεται κάθε άτομο. Τιμές χωρίς ΦΠΑ. Το πλήθος των ατόμων το ορίζετε στη σελίδα πληρωμής και το αλλάζετε αργότερα.</p>'
            . '<p lang="en">Choose how many digital employees each person needs. Prices before VAT. You set the number of people on the payment page and can change it later.</p>'
            . '<p>Για ένα άτομο με έναν ψηφιακό υπάλληλο: ArkAgent.</p>'
            . '<p lang="en">For one person with one digital employee: ArkAgent.</p>'
            . '<ul class="choices">' . $links . '</ul>' . ark_page_close();
        exit;
    }
    $tier = (int) $_GET['tier'];
    if (!isset($tiers[$tier]) || (string) $tier !== (string) $_GET['tier']) {
        page(400, 'ArkAgent', 'Αυτή η επιλογή δεν διατίθεται.', 'This choice is not available.');
    }
}

$items = [];
if ($arkAgent) {
    $items[] = (string) ($prices['agent'] ?? '');
} elseif (!$topup) {
    $items[] = (string) ($prices['tiers'][$tier] ?? '');
}
if ($phone && !$topup) {
    $items[] = (string) ($prices['phone'] ?? '');
}
if ($phone) {
    $items[] = (string) ($prices['block'] ?? '');
}
foreach ($items as $price) {
    if (preg_match('/^price_[A-Za-z0-9]{1,80}$/', $price) !== 1) {
        page(503, 'ArkAgent', 'Οι αγορές δεν είναι ακόμη διαθέσιμες.', 'Buying is not available yet.');
    }
}

$form = [
    'mode' => $topup ? 'payment' : 'subscription',
    'client_reference_id' => $customer,
    'success_url' => $topup ? $base . '/buy/?done=1' : $base . '/key/?session_id={CHECKOUT_SESSION_ID}',
    'cancel_url' => (string) ark_config('buy_cancel_url', 'https://blackark.uk/'),
    'locale' => 'el',
    'metadata' => ['kind' => $topup ? 'phone_topup' : 'subscription', 'phone_blocks' => $phone ? '1' : '0', 'proven' => $proven ? '1' : '0'],
];
foreach (array_values($items) as $index => $price) {
    $form['line_items'][$index] = ['price' => $price, 'quantity' => 1];
}
if (!$topup && !$arkAgent) {
    // The tier is per seat (one per person): the customer sets how many on Stripe's page.
    $form['line_items'][0]['adjustable_quantity'] = ['enabled' => 'true', 'minimum' => 1, 'maximum' => 100];
    $form['metadata']['max_agents'] = (string) $tier;
}
if ($phone && !$topup) {
    // Automatic top-up is the customer's choice, off unless they pick yes (Amgad, 17 Nov).
    $form['custom_fields'][0] = [
        'key' => 'autotopup',
        'label' => ['type' => 'custom', 'custom' => 'Αυτόματη προσθήκη 23,40 € χρόνου ομιλίας'],
        'type' => 'dropdown',
        'optional' => 'true',
        'dropdown' => ['options' => [
            ['label' => 'Όχι', 'value' => 'no'],
            ['label' => 'Ναι, όταν απομένει 1 ώρα', 'value' => 'yes'],
        ]],
    ];
}
if (ark_config('stripe_automatic_tax', false)) {
    $form['automatic_tax'] = ['enabled' => 'true'];
}
$session = ark_stripe_api('/v1/checkout/sessions', $form);
$url = is_array($session) ? (string) ($session['url'] ?? '') : '';
if (strpos($url, 'https://checkout.stripe.com/') !== 0) {
    error_log('ark-buy: Stripe did not open a checkout: ' . json_encode($session['error']['message'] ?? 'no answer'));
    page(502, 'ArkAgent', 'Η σελίδα πληρωμής δεν άνοιξε. Δοκιμάστε ξανά σε λίγο.', 'The payment page did not open. Try again shortly.');
}
header('Location: ' . $url, true, 303);
