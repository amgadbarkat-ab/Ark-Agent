/**
 * The board in English and Greek. As in the app (app/src/lib/i18n.ts, shared/i18n): the English is
 * the key, and the Greek is polite plural, short on buttons. A word with no Greek here shows in
 * English; `i18n.test.ts` fails when a phrase the pages use has no Greek.
 */
export type Lang = "en" | "el";

export const EL: Record<string, string> = {
  // Request links (27 Dec 2026).
  "Last heard from": "Τελευταία επικοινωνία",
  "Earlier licences that ended or were stopped":
    "Προηγούμενες άδειες που έληξαν ή διακόπηκαν",
  "Another customer has nearly the same id. Check that this is the right one:":
    "Ένας άλλος πελάτης έχει σχεδόν το ίδιο αναγνωριστικό. Ελέγξτε ότι είναι ο σωστός:",
  Requests: "Αιτήματα",
  "A request for you": "Ένα αίτημα για εσάς",
  "Somebody asks you to approve a change on this board. Nothing is changed by opening it.":
    "Κάποιος σας ζητά να εγκρίνετε μια αλλαγή σε αυτόν τον πίνακα. Το άνοιγμα του αιτήματος δεν αλλάζει τίποτα.",
  "Open the request": "Άνοιγμα του αιτήματος",
  "Request for approval": "Αίτημα προς έγκριση",
  "The reason given": "Ο λόγος που δόθηκε",
  "Most likely written by an AI: check it.":
    "Πιθανότατα το έγραψε τεχνητή νοημοσύνη: ελέγξτε το.",
  "The table above is the board's own.":
    "Ο παραπάνω πίνακας προέρχεται από τα δικά μας στοιχεία.",
  "No reason was given.": "Δεν δόθηκε λόγος.",
  "Open the customer's page": "Άνοιγμα της σελίδας του πελάτη",
  "Nothing was changed. If you want this change, make it on the customer's page.":
    "Δεν άλλαξε τίποτα. Αν θέλετε αυτή την αλλαγή, κάντε την από τη σελίδα του πελάτη.",
  "The customer id is not valid.": "Το αναγνωριστικό πελάτη δεν είναι έγκυρο.",
  "The request is outside what a link may ask for.":
    "Το αίτημα ξεπερνά όσα μπορεί να ζητήσει ένας σύνδεσμος.",
  "A link cannot ask for this change.":
    "Ένας σύνδεσμος δεν μπορεί να ζητήσει αυτή την αλλαγή.",
  "The end date is not a day in the future.":
    "Η ημερομηνία λήξης δεν είναι μελλοντική ημέρα.",
  "A link may give at most {n} days more.":
    "Ένας σύνδεσμος μπορεί να δώσει το πολύ {n} ημέρες ακόμη.",
  "This customer has no licence, or more than one, that was given by hand. A paid licence follows its payments.":
    "Ο πελάτης δεν έχει άδεια που δόθηκε με το χέρι ή έχει περισσότερες από μία. Μια πληρωμένη άδεια ακολουθεί τις πληρωμές της.",
  "The licence already runs to that day or longer.":
    "Η άδεια ισχύει ήδη ως εκείνη την ημέρα ή περισσότερο.",
  "Extend a licence": "Παράταση άδειας",
  "the same": "η ίδια",
  "This customer is not on the board yet. Check the customer id.":
    "Ο πελάτης δεν υπάρχει ακόμη στον πίνακα. Ελέγξτε το αναγνωριστικό πελάτη.",
  "This customer already has a licence. Ask to extend it.":
    "Ο πελάτης έχει ήδη άδεια. Ζητήστε την παράτασή της.",
  "Links may make this customer's licence longer by {a} days in {b}, and {c} are used.":
    "Οι σύνδεσμοι μπορούν να παρατείνουν την άδεια αυτού του πελάτη κατά {a} ημέρες μέσα σε {b}, και έχουν χρησιμοποιηθεί {c}.",
  "Links may give or extend two licences a day, and two were done.":
    "Οι σύνδεσμοι μπορούν να δώσουν ή να παρατείνουν δύο άδειες την ημέρα, και έγιναν ήδη δύο.",
  "The customer already has this many free sub-profiles, for as long or longer.":
    "Ο πελάτης έχει ήδη τόσα δωρεάν υποπροφίλ, για το ίδιο ή μεγαλύτερο διάστημα.",
  Now: "Τώρα",
  After: "Μετά",
  "Approve with a passkey": "Έγκριση με passkey",
  Approve: "Έγκριση",
  "Do not approve: open the customer's page":
    "Χωρίς έγκριση: άνοιγμα της σελίδας του πελάτη",
  "You are not named to approve requests. An owner names people on the Requests page.":
    "Δεν έχετε οριστεί για έγκριση αιτημάτων. Ο ιδιοκτήτης ορίζει τα άτομα στη σελίδα «Αιτήματα».",
  "The last request for this customer had no clear answer: look at the customer before you approve another.":
    "Το τελευταίο αίτημα για αυτόν τον πελάτη δεν πήρε σαφή απάντηση: δείτε τον πελάτη πριν εγκρίνετε άλλο.",
  "Requests for this customer in the last 7 days":
    "Αιτήματα για αυτόν τον πελάτη τις τελευταίες 7 ημέρες",
  "The customer has changed since you opened this page. Nothing was done. Look again, and approve again if it is still right.":
    "Τα στοιχεία του πελάτη άλλαξαν από τη στιγμή που ανοίξατε τη σελίδα. Δεν έγινε τίποτα. Δείτε τα ξανά και εγκρίνετε πάλι, αν είναι ακόμη σωστό.",
  "Another request for this customer has no answer yet. Nothing was done with this one. Look at the customer, and try again in 10 minutes.":
    "Ένα άλλο αίτημα για αυτόν τον πελάτη δεν έχει απαντηθεί ακόμη. Με αυτό δεν έγινε τίποτα. Δείτε τον πελάτη και δοκιμάστε ξανά σε 10 λεπτά.",
  "no answer yet": "χωρίς απάντηση ακόμη",
  done: "έγινε",
  "not done": "δεν έγινε",
  "unclear: look first": "ασαφές: ελέγξτε πρώτα",
  "There is no such request.": "Δεν υπάρχει τέτοιο αίτημα.",
  "There is no clear answer. It may have been done: look at the customer before you do anything again.":
    "Δεν υπάρχει σαφής απάντηση. Μπορεί να έγινε: δείτε τον πελάτη πριν κάνετε οτιδήποτε ξανά.",
  "Copy this line to whoever asked":
    "Αντιγράψτε αυτή τη γραμμή σε όποιον το ζήτησε",
  "Somebody without access to this board asks for a change with a link. A person named here opens it, signs in and approves it with their passkey. The board then does it once.":
    "Κάποιος χωρίς πρόσβαση σε αυτόν τον πίνακα ζητά μια αλλαγή με έναν σύνδεσμο. Ένα άτομο που ορίζεται εδώ τον ανοίγει, συνδέεται και την εγκρίνει με το passkey του. Ο πίνακας την κάνει τότε μία φορά.",
  "Who may approve": "Ποιος μπορεί να εγκρίνει",
  "Name only people whose passkey is on their own device. While nobody is named, no request can be approved.":
    "Ορίστε μόνο άτομα που έχουν το passkey στη δική τους συσκευή. Όσο δεν έχει οριστεί κανείς, κανένα αίτημα δεν εγκρίνεται.",
  "May approve": "Μπορεί να εγκρίνει",
  "Switch off": "Απενεργοποίηση",
  "Name to approve": "Ορισμός για έγκριση",
  "Approved from links": "Εγκρίσεις από συνδέσμους",
  Change: "Αλλαγή",
  By: "Από",
  Time: "Ώρα",
  "Only an active owner or administrator can be named.":
    "Μπορεί να οριστεί μόνο ενεργός ιδιοκτήτης ή διαχειριστής.",
  "Request links are not ready: run the schema step first (README, Request links).":
    "Οι σύνδεσμοι αιτημάτων δεν είναι έτοιμοι: εκτελέστε πρώτα το βήμα του σχήματος (README, Request links).",
  "Digital employees per person": "Ψηφιακοί υπάλληλοι ανά άτομο",
  // Train your agents (22 Dec 2026).
  Training: "Εκπαίδευση",
  '"Train your agents": digital employees that customers pay BlackArk to train, by the month.':
    "«Εκπαίδευση»: ψηφιακοί υπάλληλοι που οι πελάτες αναθέτουν στην BlackArk να εκπαιδεύσει, με μηνιαία πληρωμή.",
  Save: "Αποθήκευση",
  Delete: "Διαγραφή",
  Stage: "Στάδιο",
  Payment: "Πληρωμή",
  "No training orders.": "Δεν υπάρχουν παραγγελίες εκπαίδευσης.",
  "Waiting for the package": "Αναμονή του πακέτου",
  "Package received": "Το πακέτο παραλήφθηκε",
  "In training": "Σε εκπαίδευση",
  Delivered: "Παραδόθηκε",
  "payment failed": "η πληρωμή απέτυχε",
  "cancelled, runs to the end of the paid month":
    "ακυρώθηκε, ισχύει ως το τέλος του πληρωμένου μήνα",
  "Target date": "Ημερομηνία στόχος",
  Goal: "Στόχος",
  "Business context": "Στοιχεία επιχείρησης",
  "The package was deleted.": "Το πακέτο διαγράφηκε.",
  "The customer's computer sends the package within an hour of the payment, when ArkAgent is open.":
    "Ο υπολογιστής του πελάτη στέλνει το πακέτο μέσα σε μία ώρα από την πληρωμή, όταν το ArkAgent είναι ανοιχτό.",
  "Only an owner or admin can download the package or change the order.":
    "Μόνο ιδιοκτήτης ή διαχειριστής μπορεί να κατεβάσει το πακέτο ή να αλλάξει την παραγγελία.",
  "Download the package": "Λήψη του πακέτου",
  "Each download is in the audit log. Names can remain in it. Delete your copy when the training ends, and never give it to an agent that can reach our systems.":
    "Κάθε λήψη γράφεται στο αρχείο ενεργειών. Μπορεί να περιέχει ονόματα. Διαγράψτε το αντίγραφό σας όταν λήξει η εκπαίδευση και μην το δώσετε ποτέ σε βοηθό που έχει πρόσβαση στα συστήματά μας.",
  "Agreed to": "Συμφωνήθηκε",
  wording: "διατύπωση",
  "Two trainings are being paid at once: cancel one and refund it.":
    "Πληρώνονται δύο εκπαιδεύσεις ταυτόχρονα: ακυρώστε τη μία και επιστρέψτε τα χρήματα.",
  "Cancel or refund the subscription": "Ακύρωση ή επιστροφή χρημάτων",
  "Delete the package, the goal and the context for good":
    "Οριστική διαγραφή του πακέτου, του στόχου και των στοιχείων επιχείρησης",
  "Not deleted: the package store could not be reached.":
    "Δεν διαγράφηκε: ο χώρος αποθήκευσης των πακέτων δεν ήταν διαθέσιμος.",
  // Live chat (19 Dec 2026).
  "Live chat": "Ζωντανή συνομιλία",
  "automatic reply": "αυτόματη απάντηση",
  "Has not asked for a person": "Δεν ζήτησε άνθρωπο",
  "The customer got the automatic reply and has not asked for a person yet. If they do, you get an email, and you can answer here.":
    "Ο πελάτης έλαβε την αυτόματη απάντηση και δεν έχει ζητήσει ακόμη άνθρωπο. Αν ζητήσει, λαμβάνετε email και μπορείτε να απαντήσετε εδώ.",
  "Open live chats": "Ανοιχτές ζωντανές συνομιλίες",
  "Open support cases": "Ανοιχτές υποθέσεις υποστήριξης",
  "No chats.": "Δεν υπάρχουν συνομιλίες.",
  Updated: "Ενημερώθηκε",
  "Last message": "Τελευταίο μήνυμα",
  "The email that a customer waits for a person is not going out. Answer the chats below, and check the board's mail settings.":
    "Το email ότι ένας πελάτης περιμένει άνθρωπο δεν στέλνεται. Απαντήστε στις παρακάτω συνομιλίες και ελέγξτε τις ρυθμίσεις email του πίνακα.",
  "Waiting for a person": "Περιμένει άνθρωπο",
  "This chat is closed.": "Η συνομιλία έκλεισε.",
  "Your reply was sent. The customer wrote meanwhile: read the chat and answer again.":
    "Η απάντησή σας στάλθηκε. Ο πελάτης έγραψε στο μεταξύ: διαβάστε τη συνομιλία και απαντήστε ξανά.",
  "Still open: the customer wrote meanwhile. Read the chat and answer.":
    "Μένει ανοιχτή: ο πελάτης έγραψε στο μεταξύ. Διαβάστε τη συνομιλία και απαντήστε.",
  Answered: "Απαντήθηκε",
  "Your answer (the customer sees it in the chat)":
    "Η απάντησή σας (ο πελάτης τη βλέπει στη συνομιλία)",
  "No number yet": "Χωρίς αριθμό ακόμη",
  "Close the chat": "Κλείσιμο της συνομιλίας",
  "The customer can read a closed chat for 1 week; then their messages are deleted. If they write again, a new chat starts.":
    "Ο πελάτης μπορεί να διαβάζει μια κλειστή συνομιλία για 1 εβδομάδα· μετά τα μηνύματά του διαγράφονται. Αν γράψει ξανά, αρχίζει νέα συνομιλία.",
  "Not sent. This is a live chat, which has its own page now:":
    "Δεν στάλθηκε. Αυτή είναι ζωντανή συνομιλία και έχει πλέον δική της σελίδα:",
  "This chat is closed. The customer starts a new one by writing again.":
    "Η συνομιλία έκλεισε. Ο πελάτης ξεκινά νέα γράφοντας ξανά.",
  "Your role can read chats but not change them.":
    "Ο ρόλος σας μπορεί να διαβάζει τις συνομιλίες, αλλά όχι να τις αλλάζει.",
  // The licence signer (Move 1, 17 Dec 2026).
  "Licence signer": "Υπογραφή αδειών",
  "The licence signer's record could not be read.":
    "Δεν ήταν δυνατή η ανάγνωση του αρχείου της υπηρεσίας υπογραφής αδειών.",
  "Active installs (seen in 7 days) still on the old licence key: {count}":
    "Ενεργές εγκαταστάσεις (εμφανίστηκαν τις τελευταίες 7 ημέρες) ακόμη με το παλιό κλειδί άδειας: {count}",
  "Active installs on the new licence key: {count}":
    "Ενεργές εγκαταστάσεις με το νέο κλειδί άδειας: {count}",
  "The app stops trusting the old key in v0.1.78 (29 Dec 2026). An install still on it then renews onto the new key the next time it reaches blackark.uk.":
    "Η εφαρμογή παύει να εμπιστεύεται το παλιό κλειδί στην έκδοση v0.1.78 (29 Δεκ 2026). Μια εγκατάσταση που το έχει ακόμη ανανεώνεται τότε με το νέο κλειδί μόλις συνδεθεί ξανά με το blackark.uk.",
  How: "Πώς",
  Seats: "Θέσεις",
  "Add-ons": "Πρόσθετα",
  "Valid until": "Ισχύει έως",
  "Asked by": "Ζητήθηκε από",
  Outcome: "Αποτέλεσμα",
  "Confirmations and add-on grants, last 24 hours":
    "Επιβεβαιώσεις και πρόσθετα, τελευταίες 24 ώρες",
  Kind: "Είδος",
  Signed: "Υπογράφηκε",
  Refused: "Απορρίφθηκε",
  Sent: "Στάλθηκαν",
  Last: "Τελευταία",
  "Read-only. The signer signs a licence only when Stripe says it is paid, or by hand with its admin token; a licence is changed with the customer's licence actions.":
    "Μόνο για ανάγνωση. Η υπηρεσία υπογράφει άδεια μόνο όταν το Stripe λέει ότι έχει πληρωθεί, ή χειροκίνητα με το κλειδί διαχειριστή της· μια άδεια αλλάζει με τις ενέργειες άδειας του πελάτη.",
  "Emails with a code for a new password, last 24 hours":
    "Email με κωδικό για νέο κωδικό πρόσβασης, τελευταίες 24 ώρες",
  "Sent: {sent} of at most {limit}.": "Στάλθηκαν: {sent} από το πολύ {limit}.",
  "The last {count} of a day are kept for paying customers.":
    "Τα τελευταία {count} της ημέρας κρατούνται για πελάτες που πληρώνουν.",
  "Read-only. blackark.uk keeps the count for a day, and never the address or the code.":
    "Μόνο για ανάγνωση. Το blackark.uk κρατά τον αριθμό για μία ημέρα, και ποτέ τη διεύθυνση ή τον κωδικό.",
  "blackark.uk does not send this count yet.":
    "Το blackark.uk δεν στέλνει ακόμη αυτόν τον αριθμό.",
  "The licence signer's record has not been read yet.":
    "Το αρχείο της υπηρεσίας υπογραφής αδειών δεν έχει διαβαστεί ακόμη.",
  "The licence signer is not connected: set SIGNER_SIGNINGS_URL and SIGNER_BOARD_TOKEN.":
    "Η υπηρεσία υπογραφής αδειών δεν έχει συνδεθεί: ορίστε τα SIGNER_SIGNINGS_URL και SIGNER_BOARD_TOKEN.",
  "Checked with Stripe": "Ελέγχθηκε με το Stripe",
  "Signed by hand": "Υπογράφηκε χειροκίνητα",
  "Over the limit": "Πάνω από το όριο",
  "Stripe unreachable": "Το Stripe δεν απάντησε",
  Pending: "Σε εκκρεμότητα",
  Confirmations: "Επιβεβαιώσεις",
  "Add-on grants": "Πρόσθετα",
  // Managing customers (Amgad, 4 Dec 2026).
  "Phone numbers": "Τηλεφωνικοί αριθμοί",
  // The phone relay's lines, with each one's carrier (#109).
  "Lines on the phone relay": "Γραμμές στον αναμεταδότη τηλεφωνίας",
  "Phone relay lines": "Γραμμές αναμεταδότη τηλεφωνίας",
  Line: "Γραμμή",
  Carrier: "Πάροχος",
  SIP: "SIP",
  "SIP on {domain}": "SIP στο {domain}",
  "Billed to": "Χρεώνεται σε",
  "Not billed": "Χωρίς χρέωση",
  Fallback: "Εναλλακτικός αριθμός",
  "Read-only. A line's carrier is changed on the relay with its CLI (cli.ts provider-line), which refuses the change during a live call.":
    "Μόνο για ανάγνωση. Ο πάροχος μιας γραμμής αλλάζει στον αναμεταδότη με το CLI του (cli.ts provider-line), που αρνείται την αλλαγή όσο μια κλήση είναι σε εξέλιξη.",
  "The phone relay's lines are not connected: set RELAY_LINES_URL and RELAY_BOARD_TOKEN.":
    "Οι γραμμές του αναμεταδότη τηλεφωνίας δεν έχουν συνδεθεί: ορίστε τα RELAY_LINES_URL και RELAY_BOARD_TOKEN.",
  "The phone relay's lines have not been read yet.":
    "Οι γραμμές του αναμεταδότη τηλεφωνίας δεν έχουν διαβαστεί ακόμη.",
  "The phone relay's lines could not be read.":
    "Δεν ήταν δυνατή η ανάγνωση των γραμμών του αναμεταδότη τηλεφωνίας.",
  "Private servers": "Ιδιωτικοί διακομιστές",
  Manage: "Διαχείριση",
  "Open the customer's whole record and actions":
    "Ολόκληρος ο φάκελος του πελάτη και οι ενέργειες",
  "Tick that you are sure first.": "Πρώτα επιβεβαιώστε ότι είστε σίγουροι.",
  "This form was already sent. Open the page again to do it once more.":
    "Η φόρμα έχει ήδη σταλεί. Ανοίξτε ξανά τη σελίδα για να το κάνετε άλλη μία φορά.",
  "This form is old: open the page again.":
    "Η φόρμα είναι παλιά: ανοίξτε ξανά τη σελίδα.",
  "That is not this customer's.": "Αυτό δεν ανήκει σε αυτόν τον πελάτη.",
  "I am sure": "Είμαι σίγουρος/η",
  ends: "λήγει",
  "blackark.uk is not connected for changes: set BOARD_SECRET.":
    "Το blackark.uk δεν είναι συνδεδεμένο για αλλαγές: ορίστε το BOARD_SECRET.",
  "Stripe is not connected for changes: set STRIPE_WRITE_KEY.":
    "Η Stripe δεν είναι συνδεδεμένη για αλλαγές: ορίστε το STRIPE_WRITE_KEY.",
  "blackark.uk could not be read": "Δεν ήταν δυνατή η ανάγνωση του blackark.uk",
  "Licences and subscriptions": "Άδειες και συνδρομές",
  Until: "Έως",
  None: "Κανένα",
  people: "άτομα",
  held: "σε αναμονή",
  "no key": "χωρίς κλειδί",
  Balance: "Υπόλοιπο",
  "Automatic top-up": "Αυτόματη ανανέωση υπολοίπου",
  "Automatic top-up last failed":
    "Τελευταία αποτυχία αυτόματης ανανέωσης υπολοίπου",
  on: "ενεργή",
  off: "ανενεργή",
  "No phone balance.": "Δεν υπάρχει υπόλοιπο τηλεφωνίας.",
  "Calls this month": "Κλήσεις αυτόν τον μήνα",
  "Last entries": "Τελευταίες κινήσεις",
  Numbers: "Αριθμοί",
  Number: "Αριθμός",
  "Paid until": "Πληρωμένο έως",
  "needs setting up": "χρειάζεται ρύθμιση",
  "remove its line at the relay": "αφαιρέστε τη γραμμή του από το relay",
  "taken by a computer": "δεσμευμένος από υπολογιστή",
  "Ark Private Server": "Ark Private Server",
  Tier: "Βαθμίδα",
  Server: "Διακομιστής",
  "Team and support": "Ομάδα και υποστήριξη",
  "Sub-profiles paid": "Πληρωμένα υποπροφίλ",
  "free now": "δωρεάν τώρα",
  until: "έως",
  "Bound to computer": "Δεσμευμένα σε υπολογιστή",
  "24/7 support": "Υποστήριξη 24/7",
  "Self-serve trials": "Δοκιμές αυτοεξυπηρέτησης",
  "Back to the customer": "Πίσω στον πελάτη",
  "Only an owner or an admin can take these actions.":
    "Μόνο ιδιοκτήτης ή διαχειριστής μπορεί να κάνει αυτές τις ενέργειες.",
  Ordered: "Παραγγελία",
  "Issue a licence": "Έκδοση άδειας",
  "Digital employees per person (Ark Team)":
    "Ψηφιακοί υπάλληλοι ανά άτομο (Ark Team)",
  "Phone add-on": "Πρόσθετο τηλεφωνίας",
  Extend: "Παράταση",
  "Stop renewing": "Διακοπή ανανέωσης",
  "Release the held purchase": "Αποδέσμευση της αγοράς",
  "Refuse the held purchase": "Απόρριψη της αγοράς",
  "Credit or correct the phone balance":
    "Πίστωση ή διόρθωση υπολοίπου τηλεφωνίας",
  "Euros (minus to take off)": "Ευρώ (με μείον για αφαίρεση)",
  Why: "Αιτία",
  "Attach the number": "Σύνδεση του αριθμού",
  "Number (+30…)": "Αριθμός (+30…)",
  "Line token": "Κλειδί γραμμής",
  "Free it for another computer": "Αποδέσμευση για άλλον υπολογιστή",
  "Removed at the relay": "Αφαιρέθηκε από το relay",
  "Attach the server": "Σύνδεση του διακομιστή",
  "Address (https://…/v1)": "Διεύθυνση (https://…/v1)",
  Model: "Μοντέλο",
  Key: "Κλειδί",
  "Mark stopped": "Σήμανση ως σταματημένος",
  "Free the sub-profiles from their computer":
    "Αποδέσμευση των υποπροφίλ από τον υπολογιστή τους",
  "Free sub-profiles": "Δωρεάν υποπροφίλ",
  "How many (0 to stop)": "Πόσα (0 για διακοπή)",
  "Cancel at the end of the period": "Ακύρωση στο τέλος της περιόδου",
  "Cancel now": "Ακύρωση τώρα",
  "Keep it (undo the cancellation)": "Διατήρηση (αναίρεση ακύρωσης)",
  "Pause payments": "Παύση πληρωμών",
  "Resume payments": "Συνέχιση πληρωμών",
  "Change the number": "Αλλαγή ποσότητας",
  Quantity: "Ποσότητα",
  "Move to another plan": "Μετάβαση σε άλλο πρόγραμμα",
  "Retry the unpaid invoice": "Νέα χρέωση του απλήρωτου τιμολογίου",
  Refund: "Επιστροφή χρημάτων",
  "Euros (empty: the whole last payment)":
    "Ευρώ (κενό: όλη η τελευταία πληρωμή)",
  "BlackArk Control Board": "Πίνακας ελέγχου BlackArk",
  Overview: "Επισκόπηση",
  Customers: "Πελάτες",
  Customer: "Πελάτης",
  Cases: "Υποθέσεις",
  Case: "Υπόθεση",
  Services: "Υπηρεσίες",
  Service: "Υπηρεσία",
  "Issues and fixes": "Προβλήματα και διορθώσεις",
  "Audit log": "Αρχείο ενεργειών",
  Accounts: "Λογαριασμοί",
  Account: "Λογαριασμός",
  "Sign out": "Αποσύνδεση",
  "Sign in": "Σύνδεση",
  "User name": "Όνομα χρήστη",
  "Sign in with a passkey": "Σύνδεση με κλειδί πρόσβασης",
  "The passkey did not work. Try again.":
    "Το κλειδί πρόσβασης δεν λειτούργησε. Δοκιμάστε ξανά.",
  "The passkey was not made. Try again.":
    "Το κλειδί πρόσβασης δεν δημιουργήθηκε. Δοκιμάστε ξανά.",
  "Type the code your app shows now, then make a passkey for this board when your browser asks.":
    "Πληκτρολογήστε τον κωδικό που δείχνει τώρα η εφαρμογή σας και, όταν το ζητήσει το πρόγραμμα περιήγησης, δημιουργήστε κλειδί πρόσβασης για αυτόν τον πίνακα.",
  "Type the code your app shows now. You sign in through Cloudflare Access with the email above.":
    "Πληκτρολογήστε τον κωδικό που δείχνει τώρα η εφαρμογή σας. Συνδέεστε μέσω Cloudflare Access με το παραπάνω email.",
  "This Cloudflare Access sign-in has no board account. Ask an admin.":
    "Αυτή η σύνδεση Cloudflare Access δεν έχει λογαριασμό στον πίνακα. Ρωτήστε έναν διαχειριστή.",
  "That did not work. Check your passkey or code and try again.":
    "Δεν έγινε. Ελέγξτε το κλειδί πρόσβασης ή τον κωδικό και δοκιμάστε ξανά.",
  "The chain of entries is checked every night; it has not been checked yet.":
    "Η αλυσίδα των εγγραφών ελέγχεται κάθε βράδυ· δεν έχει ελεγχθεί ακόμη.",
  "The chain of entries was intact at {time}.":
    "Η αλυσίδα των εγγραφών ήταν ακέραιη στις {time}.",
  "Cloudflare Access email": "Email του Cloudflare Access",
  "That email already has an account.": "Αυτό το email έχει ήδη λογαριασμό.",
  "That email address is not valid.":
    "Αυτή η διεύθυνση email δεν είναι έγκυρη.",
  "not checked yet": "δεν έχει ελεγχθεί ακόμη",
  "Code from your authenticator app": "Κωδικός από την εφαρμογή επαλήθευσης",
  "Too many attempts. Try again in 15 minutes.":
    "Πάρα πολλές προσπάθειες. Δοκιμάστε ξανά σε 15 λεπτά.",
  "The form expired. Please try again.": "Η φόρμα έληξε. Δοκιμάστε ξανά.",
  "Your session ended. Please sign in again.":
    "Η σύνδεσή σας έληξε. Συνδεθείτε ξανά.",
  Keys: "Κλειδιά",
  "BlackArk's AI assistant": "Βοηθός τεχνητής νοημοσύνης της BlackArk",
  "Read-only key": "Κλειδί μόνο για ανάγνωση",
  "Support cases key": "Κλειδί για υποθέσεις υποστήριξης",
  "Customer Support's assistant may read cases and write drafts":
    "Ο βοηθός της Υποστήριξης Πελατών μπορεί να διαβάζει υποθέσεις και να γράφει προσχέδια",
  "On: with a key for support cases, the assistant reads them and writes drafts. A person sends each answer.":
    "Ανοιχτό: με κλειδί για υποθέσεις υποστήριξης, ο βοηθός τις διαβάζει και γράφει προσχέδια. Κάθε απάντηση τη στέλνει άνθρωπος.",
  "Off: the assistant can read and write nothing.":
    "Κλειστό: ο βοηθός δεν μπορεί να διαβάσει ούτε να γράψει τίποτα.",
  "A draft waits for you": "Ένα προσχέδιο σας περιμένει",
  "Draft: nothing was sent yet.": "Προσχέδιο: δεν στάλθηκε τίποτα ακόμη.",
  "Read it, change it if needed, then send it or discard it.":
    "Διαβάστε το, αλλάξτε το αν χρειάζεται και μετά στείλτε το ή απορρίψτε το.",
  "The assistant had not read the customer's last message when it wrote this draft. Read it first.":
    "Ο βοηθός δεν είχε διαβάσει το τελευταίο μήνυμα του πελάτη όταν έγραψε αυτό το προσχέδιο. Διαβάστε το πρώτα.",
  "Discard the draft": "Απόρριψη προσχεδίου",
  "Switch it on": "Ενεργοποίηση",
  "Switch it off now": "Απενεργοποίηση τώρα",
  "The customer asks for a person": "Ο πελάτης ζητά άνθρωπο",
  "Mail waits for a person": "Μήνυμα περιμένει άνθρωπο",
  "Not given to the assistant": "Δεν δόθηκε στον βοηθό",
  "from another address": "από άλλη διεύθυνση",
  "failed the sender check": "απέτυχε στον έλεγχο αποστολέα",
  "not clearly from this address": "όχι σίγουρα από αυτή τη διεύθυνση",
  "arrived before the sender check": "ήρθε πριν από τον έλεγχο αποστολέα",
  "Only an owner can switch it on.":
    "Μόνο ένας κάτοχος μπορεί να τον ενεργοποιήσει.",
  "Run the schema step first (the board's README): the support assistant has no tables yet.":
    "Εκτελέστε πρώτα το βήμα του σχήματος (στο README του πίνακα): ο βοηθός υποστήριξης δεν έχει ακόμη πίνακες στη βάση.",
  "Only for the program that runs BlackArk's own Customer Support assistant, and only while the switch above is on. It lists the support cases without their text, and opens one case at a time to the assistant, for an hour: what the customer wrote, without their email address, and to write drafts and notes. It sends nothing to a customer and opens nothing else. It runs out after 90 days, or when its owner's account is disabled.":
    "Μόνο για το πρόγραμμα που τρέχει τον βοηθό της Υποστήριξης Πελατών της BlackArk, και μόνο όσο ο διακόπτης από πάνω είναι ανοιχτός. Δείχνει ποιες υποθέσεις υποστήριξης υπάρχουν, χωρίς το κείμενό τους, και ανοίγει στον βοηθό μία υπόθεση τη φορά, για μία ώρα: όσα έγραψε ο πελάτης, χωρίς τη διεύθυνση email του, και για να γράψει προσχέδια και σημειώσεις. Δεν στέλνει τίποτα σε πελάτη και δεν ανοίγει τίποτε άλλο. Λήγει μετά από 90 ημέρες ή όταν απενεργοποιηθεί ο λογαριασμός του ιδιοκτήτη του.",
  "The key for {name}. It is shown only now: put it in the helper's own secret store, never in a chat, an email or GitHub.":
    "Το κλειδί για {name}. Εμφανίζεται μόνο τώρα: βάλτε το στον χώρο μυστικών του βοηθού, ποτέ σε συνομιλία, email ή GitHub.",
  "A key reads the board's numbers: open cases, trials, phone balances and which service is up. It says which customers are on trial or have a phone balance, by their customer id, which can hold a company's or a person's name. It cannot read what a customer wrote, and it cannot change anything. It runs out after 90 days, or when its owner's account is disabled.":
    "Ένα κλειδί διαβάζει τους αριθμούς του πίνακα: ανοιχτές υποθέσεις, δοκιμές, υπόλοιπα τηλεφώνου και ποια υπηρεσία λειτουργεί. Δείχνει ποιοι πελάτες είναι σε δοκιμή ή έχουν υπόλοιπο τηλεφώνου, με τον κωδικό πελάτη, που μπορεί να περιέχει όνομα εταιρείας ή προσώπου. Δεν διαβάζει όσα έγραψε ένας πελάτης και δεν αλλάζει τίποτα. Λήγει μετά από 90 ημέρες ή όταν απενεργοποιηθεί ο λογαριασμός του ιδιοκτήτη του.",
  Ended: "Έληξε από εσάς",
  "Run out": "Έληξε",
  "Runs out": "Λήγει",
  "Last used": "Τελευταία χρήση",
  "End this key": "Τερματισμός κλειδιού",
  "Make a key": "Δημιουργία κλειδιού",
  "Who or what it is for": "Για ποιον ή για τι είναι",
  "That name is not valid.": "Αυτό το όνομα δεν είναι έγκυρο.",
  "Confirm it is you": "Επιβεβαιώστε ότι είστε εσείς",
  "This action needs a fresh check, because your last one is more than 15 minutes old. Nothing has been changed yet. After it you go back to the page, where you press the button again.":
    "Αυτή η ενέργεια χρειάζεται νέο έλεγχο, γιατί ο τελευταίος έγινε πριν από περισσότερα από 15 λεπτά. Δεν έχει αλλάξει τίποτα ακόμη. Μετά επιστρέφετε στη σελίδα και πατάτε ξανά το κουμπί.",
  "Confirm with a passkey": "Επιβεβαίωση με passkey",
  Confirm: "Επιβεβαίωση",
  "Go back without doing it": "Επιστροφή χωρίς την ενέργεια",
  "Set up your account": "Ρύθμιση λογαριασμού",
  "Add this key to your authenticator app (time-based, 6 digits, 30 seconds):":
    "Προσθέστε αυτό το κλειδί στην εφαρμογή επαλήθευσης (με βάση τον χρόνο, 6 ψηφία, 30 δευτερόλεπτα):",
  "Finish setup": "Ολοκλήρωση ρύθμισης",
  "That code is not right. Check your app's time and try the next code.":
    "Ο κωδικός δεν είναι σωστός. Ελέγξτε την ώρα της εφαρμογής σας και δοκιμάστε τον επόμενο κωδικό.",
  "This setup link is not valid. Ask an admin for a new one.":
    "Αυτός ο σύνδεσμος ρύθμισης δεν ισχύει. Ζητήστε νέο από έναν διαχειριστή.",
  "Setup is done. You can sign in now.":
    "Η ρύθμιση ολοκληρώθηκε. Μπορείτε να συνδεθείτε.",
  "Not allowed": "Δεν επιτρέπεται",
  "Your role does not allow this.": "Ο ρόλος σας δεν το επιτρέπει.",
  "Not found": "Δεν βρέθηκε",
  "There is no such page.": "Δεν υπάρχει τέτοια σελίδα.",
  Owner: "Κάτοχος",
  Admin: "Διαχειριστής",
  Support: "Υποστήριξη",
  "Read-only": "Μόνο ανάγνωση",
  "Could not refresh. Showing data from {time}.":
    "Η ανανέωση απέτυχε. Εμφανίζονται στοιχεία από {time}.",
  "The check-in service could not be reached.":
    "Η υπηρεσία check-in δεν απάντησε.",
  "No check-in data yet.": "Δεν υπάρχουν ακόμη στοιχεία check-in.",
  "The check-in data is more than a day old: last updated {time}.":
    "Τα στοιχεία check-in είναι παλαιότερα από μία ημέρα: τελευταία ενημέρωση {time}.",
  "Payment messages from Stripe that stopped half-way: {count}. Look for failed webhook events in Stripe and send them again.":
    "Μηνύματα πληρωμής από το Stripe που σταμάτησαν στη μέση: {count}. Δείτε στο Stripe τα συμβάντα webhook που απέτυχαν και στείλτε τα ξανά.",
  "Automatic phone top-ups that stopped half-way: {count}. Look at the customer's invoices in Stripe before you add any credit by hand.":
    "Αυτόματες ανανεώσεις χρόνου τηλεφώνου που σταμάτησαν στη μέση: {count}. Δείτε τα τιμολόγια του πελάτη στο Stripe πριν προσθέσετε υπόλοιπο με το χέρι.",
  "Emails not sent today: {count} (trial codes, password codes or low phone balance, last 24 hours). Check the settings and the secret blackark.uk sends its emails with.":
    "Email που δεν στάλθηκαν σήμερα: {count} (κωδικοί δοκιμής, κωδικοί πρόσβασης ή χαμηλό υπόλοιπο τηλεφώνου, τελευταίες 24 ώρες). Ελέγξτε τις ρυθμίσεις και το μυστικό με το οποίο το blackark.uk στέλνει τα email του.",
  "blackark.uk reached the most emails it may send today: {count} were not sent (20 a minute, 300 an hour and 1,500 a day, trial codes at most half; last 24 hours). See who asks for so many.":
    "Το blackark.uk έφτασε το ανώτατο όριο email που μπορεί να στείλει σήμερα: {count} δεν στάλθηκαν (20 το λεπτό, 300 την ώρα και 1.500 την ημέρα, οι κωδικοί δοκιμής το πολύ τα μισά· τελευταίες 24 ώρες). Δείτε ποιος ζητά τόσα πολλά.",
  "Emails refused for their address today: {count} (last 24 hours). The address was most likely written wrong; the settings are not the cause.":
    "Email που απορρίφθηκαν για τη διεύθυνσή τους σήμερα: {count} (τελευταίες 24 ώρες). Η διεύθυνση γράφτηκε πιθανότατα λάθος· δεν φταίνε οι ρυθμίσεις.",
  "Emails with no clear answer today: {count} (last 24 hours). They may have arrived, so they are not sent again.":
    "Email χωρίς σαφή απάντηση σήμερα: {count} (τελευταίες 24 ώρες). Ίσως έφτασαν, γι' αυτό δεν στέλνονται ξανά.",
  "Last updated": "Τελευταία ενημέρωση",
  Installs: "Εγκαταστάσεις",
  Install: "Εγκατάσταση",
  "On trial": "Σε δοκιμή",
  Paid: "Πληρωμένοι",
  "Trial ends within 7 days": "Η δοκιμή λήγει σε 7 ημέρες",
  "Installs silent for 2 days": "Εγκαταστάσεις σιωπηλές 2 ημέρες",
  "Phone balances low": "Χαμηλά υπόλοιπα τηλεφωνίας",
  "Not connected": "Δεν έχει συνδεθεί",
  Up: "Λειτουργεί",
  Down: "Εκτός λειτουργίας",
  Trial: "Δοκιμή",
  "Trial ended": "Η δοκιμή έληξε",
  Low: "Χαμηλό",
  Empty: "Άδειο",
  All: "Όλοι",
  "Ending within 7 days": "Λήγει σε 7 ημέρες",
  "Silent for 2 days": "Σιωπηλοί 2 ημέρες",
  "Phone balance low": "Χαμηλό υπόλοιπο τηλεφωνίας",
  Version: "Έκδοση",
  Plan: "Πρόγραμμα",
  "Days left": "Ημέρες που απομένουν",
  "Phone balance": "Υπόλοιπο τηλεφωνίας",
  "Last seen": "Τελευταία επαφή",
  "First seen": "Πρώτη επαφή",
  "No customers.": "Κανένας πελάτης.",
  "several installs": "πολλές εγκαταστάσεις",
  "{n} silent": "{n} σιωπηλές",
  trial: "δοκιμή",
  none: "κανένα",
  paid: "πληρωμένο",
  ended: "έληξε",
  "First check-in from install {id}": "Πρώτο check-in από την εγκατάσταση {id}",
  "Licence key seen at check-in": "Κλειδί άδειας που φάνηκε σε check-in",
  "Trial activation code seen at check-in":
    "Κωδικός ενεργοποίησης δοκιμής που φάνηκε σε check-in",
  "{n} digital employees": "{n} ψηφιακοί υπάλληλοι",
  "valid until {date}": "ισχύει έως {date}",
  "Last check-in from install {id}":
    "Τελευταίο check-in από την εγκατάσταση {id}",
  "{n} days left": "απομένουν {n} ημέρες",
  verified: "επαληθευμένο",
  unverified: "χωρίς επαλήθευση",
  "Trial ends on install {id}": "Η δοκιμή λήγει στην εγκατάσταση {id}",
  Licence: "Άδεια",
  active: "ενεργή",
  cancelled: "ακυρώθηκε",
  "{n} seats": "{n} θέσεις",
  "period ends {date}": "η περίοδος λήγει {date}",
  "Phone: €23.40 block credited":
    "Τηλεφωνία: πιστώθηκαν 23,40 € χρόνου ομιλίας",
  "Phone call": "Κλήση",
  incoming: "εισερχόμενη",
  "put through to a landline": "προώθηση σε σταθερό",
  "put through to a mobile": "προώθηση σε κινητό",
  "{n} min": "{n} λεπτά",
  "written off {amount}": "διαγράφηκαν {amount}",
  Status: "Κατάσταση",
  "Trial employees": "Υπάλληλοι δοκιμής",
  Proof: "Απόδειξη",
  "Check-ins": "Check-in",
  "No check-in data for this customer.":
    "Δεν υπάρχουν στοιχεία check-in για αυτόν τον πελάτη.",
  "Open a case": "Νέα υπόθεση",
  Timeline: "Χρονολόγιο",
  "Nothing yet.": "Τίποτα ακόμη.",
  State: "Κατάσταση",
  Detail: "Λεπτομέρειες",
  "Answered in": "Χρόνος απάντησης",
  "Checked when this page opens, at most once a minute.":
    "Ελέγχεται όταν ανοίγει η σελίδα, το πολύ μία φορά το λεπτό.",
  "Check-in service (blackark.uk)": "Υπηρεσία check-in (blackark.uk)",
  "Phone relay": "Αναμεταδότης τηλεφωνίας",
  GitHub: "GitHub",
  Stripe: "Stripe",
  ok: "εντάξει",
  "not connected": "δεν έχει συνδεθεί",
  unreachable: "δεν απαντά",
  "GitHub is not connected yet. It needs a read-only token, after Amgad's yes.":
    "Το GitHub δεν έχει συνδεθεί ακόμη. Χρειάζεται διακριτικό μόνο για ανάγνωση, μετά το ναι του Amgad.",
  "No label": "Χωρίς ετικέτα",
  Open: "Ανοιχτά",
  Merged: "Συγχωνευμένα",
  Closed: "Κλειστά",
  "No issues.": "Κανένα θέμα.",
  "Entry {n} does not follow from the one before: the log was changed outside the board.":
    "Η εγγραφή {n} δεν ακολουθεί την προηγούμενη: το αρχείο άλλαξε εκτός του πίνακα.",
  When: "Πότε",
  Who: "Ποιος",
  Action: "Ενέργεια",
  On: "Σε",
  Result: "Αποτέλεσμα",
  refused: "απορρίφθηκε",
  Newer: "Νεότερα",
  Older: "Παλαιότερα",
  "Page {n} of {m}": "Σελίδα {n} από {m}",
  "Waiting for setup": "Περιμένει ρύθμιση",
  Active: "Ενεργός",
  Disabled: "Απενεργοποιημένος",
  "Setup link for {name}, valid for 24 hours. It is shown only now: give it to that person yourself, not by email or chat in the clear.":
    "Σύνδεσμος ρύθμισης για {name}, ισχύει 24 ώρες. Εμφανίζεται μόνο τώρα: δώστε τον στο άτομο εσείς, όχι με email ή μήνυμα χωρίς προστασία.",
  Role: "Ρόλος",
  Added: "Προστέθηκε",
  "Reset passkey and 2FA": "Επαναφορά κλειδιού πρόσβασης και 2FA",
  Disable: "Απενεργοποίηση",
  "Add an account": "Νέος λογαριασμός",
  "lower-case letters, digits, dot, dash":
    "πεζά γράμματα, ψηφία, τελεία, παύλα",
  "Add and make a setup link": "Προσθήκη και σύνδεσμος ρύθμισης",
  "That user name is not valid.": "Αυτό το όνομα χρήστη δεν είναι έγκυρο.",
  "That user name is taken.": "Αυτό το όνομα χρήστη υπάρχει ήδη.",
  "The last active owner cannot be disabled or reset.":
    "Ο τελευταίος ενεργός κάτοχος δεν μπορεί να απενεργοποιηθεί ή να επαναφερθεί.",
  "No such account.": "Δεν υπάρχει τέτοιος λογαριασμός.",
  Error: "Σφάλμα",
  "Something went wrong. It is in the server log.":
    "Κάτι πήγε στραβά. Έχει καταγραφεί στο αρχείο του διακομιστή.",
  // Milestone 3: Stripe, read-only.
  Billing: "Χρεώσεις",
  "Failed payments": "Αποτυχημένες πληρωμές",
  "Stripe is not connected yet. It needs a restricted read-only key, made by COO.":
    "Το Stripe δεν έχει συνδεθεί ακόμη. Χρειάζεται περιορισμένο κλειδί μόνο για ανάγνωση, από τον COO.",
  "No failed payments.": "Καμία αποτυχημένη πληρωμή.",
  "Amount due": "Οφειλόμενο ποσό",
  Attempts: "Προσπάθειες",
  "Next attempt": "Επόμενη προσπάθεια",
  Since: "Από",
  Subscriptions: "Συνδρομές",
  "Renews or ends": "Ανανέωση ή λήξη",
  Amount: "Ποσό",
  "From Stripe with a read-only key, at most once a minute. No names, emails or cards are read.":
    "Από το Stripe με κλειδί μόνο για ανάγνωση, το πολύ μία φορά το λεπτό. Δεν διαβάζονται ονόματα, email ή κάρτες.",
  "ends at period end": "λήγει στο τέλος της περιόδου",
  "past due": "ληξιπρόθεσμη",
  canceled: "ακυρώθηκε",
  trialing: "σε δοκιμή",
  unpaid: "απλήρωτη",
  incomplete: "ημιτελής",
  "incomplete expired": "ημιτελής, έληξε",
  paused: "σε παύση",
  month: "μήνα",
  year: "έτος",
  // Milestone 3: counts from the check-in.
  People: "Άτομα",
  "Active in 7 days": "Ενεργοί σε 7 ημέρες",
  "Conversations in 7 days": "Συνομιλίες σε 7 ημέρες",
  "Phone line": "Γραμμή τηλεφώνου",
  System: "Σύστημα",
  yes: "ναι",
  no: "όχι",
  // Milestone 2: support cases.
  "New case": "Νέα υπόθεση",
  Subject: "Θέμα",
  Channel: "Κανάλι",
  Language: "Γλώσσα",
  Priority: "Προτεραιότητα",
  "Assigned to": "Ανατέθηκε σε",
  "Nobody yet": "Σε κανέναν ακόμη",
  "Due by": "Προθεσμία",
  "GitHub issue": "Θέμα GitHub",
  "Internal notes": "Εσωτερικές σημειώσεις",
  "Add a note": "Προσθήκη σημείωσης",
  "Save changes": "Αποθήκευση αλλαγών",
  "Open the case": "Άνοιγμα υπόθεσης",
  "In the app": "Μέσα από την εφαρμογή",
  Email: "Email",
  Phone: "Τηλέφωνο",
  Greek: "Ελληνικά",
  English: "Αγγλικά",
  urgent: "επείγον",
  high: "υψηλή",
  normal: "κανονική",
  low: "χαμηλή",
  new: "νέα",
  open: "ανοιχτή",
  waiting: "σε αναμονή",
  solved: "λύθηκε",
  closed: "κλειστή",
  overdue: "εκπρόθεσμη",
  "No cases.": "Καμία υπόθεση.",
  "Only open": "Μόνο ανοιχτές",
  "Notes are internal: the customer never sees them. Do not paste passwords, keys or a customer's personal data.":
    "Οι σημειώσεις είναι εσωτερικές: ο πελάτης δεν τις βλέπει ποτέ. Μην επικολλάτε κωδικούς, κλειδιά ή προσωπικά δεδομένα πελάτη.",
  "That customer id is not valid.":
    "Αυτό το αναγνωριστικό πελάτη δεν είναι έγκυρο.",
  "Give the case a subject.": "Δώστε θέμα στην υπόθεση.",
  "No notes yet.": "Καμία σημείωση ακόμη.",
  "Replies to the customer": "Απαντήσεις στον πελάτη",
  "24/7 Priority Support": "Υποστήριξη προτεραιότητας 24/7",
  Team: "Ομάδα",
  Name: "Όνομα",
  Created: "Δημιουργήθηκε",
  "Digital employees": "Ψηφιακοί υπάλληλοι",
  Administrator: "Διαχειριστής",
  "Sub-profile": "Προφίλ προσωπικού",
  "waiting for payment": "αναμονή πληρωμής",
  suspended: "σε αναστολή",
  "renewal payment failed (past due)": "η πληρωμή ανανέωσης απέτυχε",
  "As the customer's app last sent it":
    "Όπως το έστειλε τελευταία η εφαρμογή του πελάτη",
  "Sub-profile orders": "Παραγγελίες προφίλ προσωπικού",
  "Phone answering add-on": "Πρόσθετο τηλεφωνικής απάντησης",
  "Bought in the app": "Αγοράστηκε στην εφαρμογή",
  "on the licence subscription": "στη συνδρομή της άδειας",
  "on its own subscription": "σε δική του συνδρομή",
  "paid, not added: add it by hand":
    "πληρώθηκε, δεν προστέθηκε: προσθέστε το χειροκίνητα",
  "Active: answer within 1 hour, any day, any time":
    "Ενεργή: απάντηση μέσα σε 1 ώρα, κάθε μέρα, οποιαδήποτε ώρα",
  "Renewal payment failed: not active":
    "Η πληρωμή ανανέωσης απέτυχε: μη ενεργή",
  "Cancelled: not active": "Ακυρώθηκε: μη ενεργή",
  since: "από",
  order: "παραγγελία",
  "No replies yet.": "Καμία απάντηση ακόμη.",
  Emailed: "Στάλθηκε με email",
  "Email failed": "Το email δεν στάλθηκε",
  "In the app only": "Μόνο στην εφαρμογή",
  "and in the app": "και στην εφαρμογή",
  "English copy": "Αγγλικό αντίγραφο",
  "by email to": "με email στο",
  "in the customer's app (Help & support)":
    "στην εφαρμογή του πελάτη (Βοήθεια και υποστήριξη)",
  and: "και",
  "Reply in Greek": "Απάντηση στα ελληνικά",
  "Reply in English": "Απάντηση στα αγγλικά",
  "English copy (comes first in the email)":
    "Αγγλικό αντίγραφο (μπαίνει πρώτο στο email)",
  "The customer sees this reply": "Ο πελάτης βλέπει αυτή την απάντηση",
  "Write in plain words, in GCC English for the English. Never paste passwords, keys or another customer's data.":
    "Γράψτε απλά, και στα αγγλικά με αγγλικά GCC. Μην επικολλάτε ποτέ κωδικούς, κλειδιά ή δεδομένα άλλου πελάτη.",
  "Send the reply": "Αποστολή απάντησης",
  Send: "Αποστολή",
  "Replies by email are not switched on for this board yet, and this case did not come from the app. Answer the customer another way and add a note.":
    "Οι απαντήσεις με email δεν έχουν ενεργοποιηθεί ακόμη σε αυτόν τον πίνακα, και η υπόθεση δεν ήρθε από την εφαρμογή. Απαντήστε στον πελάτη με άλλον τρόπο και προσθέστε σημείωση.",
  "This case has no email address and did not come from the app, so the board cannot reply. Answer the customer another way and add a note.":
    "Η υπόθεση δεν έχει διεύθυνση email και δεν ήρθε από την εφαρμογή, οπότε ο πίνακας δεν μπορεί να απαντήσει. Απαντήστε στον πελάτη με άλλον τρόπο και προσθέστε σημείωση.",
  "Write the reply in Greek and its English copy.":
    "Γράψτε την απάντηση στα ελληνικά και το αγγλικό της αντίγραφο.",
  "Write the reply.": "Γράψτε την απάντηση.",
  "The board has no way to reach this customer.":
    "Ο πίνακας δεν έχει τρόπο να φτάσει σε αυτόν τον πελάτη.",
  "The email could not be sent. The reply is kept and shown in the app if the case came from there; check the board's mail settings, then answer the customer another way if needed.":
    "Το email δεν στάλθηκε. Η απάντηση κρατήθηκε και εμφανίζεται στην εφαρμογή, αν η υπόθεση ήρθε από εκεί· ελέγξτε τις ρυθμίσεις email του πίνακα και, αν χρειάζεται, απαντήστε στον πελάτη με άλλον τρόπο.",
  "Linked to GitHub issue #{n}": "Συνδέθηκε με το θέμα GitHub #{n}",
  "Issue number, or empty": "Αριθμός θέματος, ή κενό",
  "Customer id": "Αναγνωριστικό πελάτη",
  Opened: "Άνοιξε",
  "Your role can read cases but not change them.":
    "Ο ρόλος σας μπορεί να διαβάζει υποθέσεις αλλά όχι να τις αλλάζει.",
};

export function t(
  lang: Lang,
  english: string,
  vars?: Record<string, string | number>,
): string {
  let text = lang === "el" ? (EL[english] ?? english) : english;
  if (vars) {
    for (const [name, value] of Object.entries(vars))
      text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

const DATE = {
  en: new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Athens",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }),
  el: new Intl.DateTimeFormat("el-GR", {
    timeZone: "Europe/Athens",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }),
};

/** A time in Athens, dd/mm/yyyy hh:mm, as the check-in status page shows it. */
export function when(lang: Lang, iso: string): string {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? iso : DATE[lang].format(time).replace(",", "");
}

/** Mils (1/1000 euro) as euros: "EUR 23.40", or "23,40 €" in Greek. */
export function money(lang: Lang, mils: number): string {
  const euros = (mils / 1000).toFixed(2);
  return lang === "el" ? `${euros.replace(".", ",")} €` : `EUR ${euros}`;
}
