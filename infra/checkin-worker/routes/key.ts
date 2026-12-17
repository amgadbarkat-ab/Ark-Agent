/**
 * GET /checkin/key/?session_id=cs_… (key/index.php): where Stripe sends a customer after paying.
 * Shows the licence key to copy once the webhook has signed it, for two days after payment.
 */
import { type Ctx, html, NO_INDEX, SECURITY_HEADERS } from "../ctx";
import { ARK_KEY_PAGE_SECONDS, intOf, pageClose, pageOpen } from "../lib";
import { h, type Row, str } from "../php";

export async function keyPage(request: Request, ctx: Ctx): Promise<Response> {
  const session = new URL(request.url).searchParams.get("session_id") ?? "";
  let row: Row | null = null;
  if (/^cs_[A-Za-z0-9_]{10,200}$/.test(session)) {
    row = await ctx.db.first<Row>(
      "SELECT license_key, valid_until, plan, held, session_at FROM licenses WHERE session_id = ?",
      session,
    );
  }
  const gone =
    row !== null &&
    intOf(row.session_at ?? 0) + ARK_KEY_PAGE_SECONDS < ctx.time();
  const ready = row !== null && !gone && Boolean(row.license_key);
  const held = row !== null && !ready && intOf(row.held) === 1;
  let page = pageOpen(
    "ArkAgent licence key",
    "el",
    ready || held || gone ? "" : '<meta http-equiv="refresh" content="10">',
  );
  page += "\n";
  if (gone) {
    page += `  <h1>Αυτή η σελίδα έληξε</h1>
  <p>Το ArkAgent παίρνει μόνο του το κλειδί άδειας μετά την πληρωμή. Αν χρειάζεστε το κλειδί, επικοινωνήστε με την BlackArk από τη Βοήθεια και υποστήριξη του ArkAgent.</p>
  <p lang="en">This page has expired. ArkAgent fetches its licence key by itself after payment. If you need the key, contact BlackArk from ArkAgent's Help &amp; support.</p>
`;
  } else if (ready && row) {
    page += `  <h1>Ευχαριστούμε! Το κλειδί άδειας ArkAgent</h1>
  <p>Αντιγράψτε το παρακάτω κλειδί και επικολλήστε το στο ArkAgent, στην οθόνη «Ενεργοποίηση ArkAgent» ή στις Ρυθμίσεις, Πρόγραμμα, Ενεργοποίηση.</p>
  <textarea class="key" readonly aria-label="Licence key">${h(row.license_key)}</textarea>
  <p>Ισχύει έως ${h(str(row.valid_until).slice(0, 10))}. Κάθε μήνα το ArkAgent παίρνει μόνο του το ανανεωμένο κλειδί.</p>
  <hr>
  <p lang="en">Thank you. Copy this key into ArkAgent's Activate screen, or Settings, Plan, Activation. It renews by itself each month.</p>
`;
  } else if (row && intOf(row.held) === 1) {
    page += `  <h1>Η αγορά σας ελέγχεται</h1>
  <p>Η πληρωμή ολοκληρώθηκε. Η BlackArk ελέγχει αυτή την αγορά πριν εκδοθεί το κλειδί, γιατί ο σύνδεσμος δεν επιβεβαιώθηκε από το ArkAgent ή ο κωδικός πελάτη ανήκει ήδη σε άλλο λογαριασμό. Επικοινωνεί μαζί σας, συνήθως την ίδια εργάσιμη μέρα. Αν δεν είναι δική σας η αγορά, θα επιστραφούν τα χρήματα.</p>
  <p lang="en">Your payment went through. BlackArk checks this purchase before the key is issued, because the link was not confirmed by ArkAgent or the customer id in it already belongs to another account. BlackArk contacts you, usually the same working day. If it is not yours, the payment is refunded.</p>
`;
  } else {
    page += `  <h1>Το κλειδί σας ετοιμάζεται…</h1>
  <p>Η πληρωμή ολοκληρώθηκε. Η σελίδα ανανεώνεται μόνη της σε λίγα δευτερόλεπτα. Αν δεν εμφανιστεί κλειδί σε 5 λεπτά, επικοινωνήστε με την BlackArk.</p>
  <p lang="en">Your key is being prepared. This page refreshes by itself. If no key appears within 5 minutes, contact BlackArk.</p>
`;
  }
  page += pageClose();
  return html(200, page, {
    ...SECURITY_HEADERS,
    "Cache-Control": "no-store",
    ...NO_INDEX,
  });
}
