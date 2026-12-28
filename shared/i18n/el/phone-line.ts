/**
 * The business's phone line (#109): Settings, then Connect your Data, then Phone line, and every
 * sentence the server says about it.
 */
export const EL_PHONE_LINE: Record<string, string> = {
  "Phone line": "Τηλεφωνική γραμμή",
  "Not set up.": "Δεν έχει ρυθμιστεί.",
  "Answering calls.": "Απαντά στις κλήσεις.",
  "Phone balance: {amount}, at least {minutes} minutes.":
    "Υπόλοιπο τηλεφωνίας: {amount}, τουλάχιστον {minutes} λεπτά.",
  "Less than one hour of phone balance is left ({amount}, at least {minutes} minutes). Add €23.40 of phone time so the employee keeps answering.":
    "Απομένει λιγότερο από μία ώρα υπολοίπου τηλεφωνίας ({amount}, τουλάχιστον {minutes} λεπτά). Προσθέστε 23,40 € χρόνου ομιλίας για να συνεχίσει ο υπάλληλος να απαντά.",
  "The phone balance is used up, so calls are not answered. Add €23.40 of phone time to start again.":
    "Το υπόλοιπο τηλεφωνίας εξαντλήθηκε, οπότε οι κλήσεις δεν απαντώνται. Προσθέστε 23,40 € χρόνου ομιλίας για να ξεκινήσει ξανά.",
  "This month: {minutes} charged minutes, {amount}. Prices are excl. VAT.":
    "Αυτόν τον μήνα: {minutes} χρεωμένα λεπτά, {amount}. Οι τιμές είναι χωρίς ΦΠΑ.",
  "Each call is charged by the started minute. Prices are excl. VAT.":
    "Κάθε κλήση χρεώνεται ανά λεπτό που ξεκινά. Οι τιμές είναι χωρίς ΦΠΑ.",
  "No phone balance pays for this number, so there is no balance, cost or top-up to show here.":
    "Κανένα υπόλοιπο τηλεφωνίας δεν πληρώνει για αυτόν τον αριθμό, οπότε εδώ δεν υπάρχει υπόλοιπο, κόστος ή ανανέωση για εμφάνιση.",
  "{seconds} s": "{seconds} δ.",
  "{minutes} min {seconds} s": "{minutes} λ. {seconds} δ.",
  "Add €23.40 of phone time": "Προσθήκη 23,40 € χρόνου ομιλίας",
  "Connecting to the relay…": "Σύνδεση με τον αναμεταδότη…",
  "Not answering.": "Δεν απαντά.",
  "Switched off.": "Απενεργοποιημένη.",
  "One digital employee answers the business's line: it greets the caller, answers within its instructions, takes callbacks and puts the caller through to a person. It makes no calls, and nothing is recorded.":
    "Ένας ψηφιακός υπάλληλος απαντά στη γραμμή της επιχείρησης: χαιρετά τον καλούντα, απαντά μέσα στις οδηγίες του, σημειώνει επανακλήσεις και συνδέει τον καλούντα με άνθρωπο. Δεν κάνει κλήσεις και δεν ηχογραφείται τίποτα.",
  "Relay address": "Διεύθυνση αναμεταδότη",
  "Line token": "Κλειδί γραμμής",
  "Line token (leave empty to keep)":
    "Κλειδί γραμμής (αφήστε κενό για να διατηρηθεί)",
  "Speech key (OpenAI)": "Κλειδί ομιλίας (OpenAI)",
  "Speech key (leave empty to keep)":
    "Κλειδί ομιλίας (αφήστε κενό για να διατηρηθεί)",
  "Who answers": "Ποιος απαντά",
  "Choose a digital employee": "Επιλέξτε ψηφιακό υπάλληλο",
  "Speech model": "Μοντέλο ομιλίας",
  Voice: "Φωνή",
  Greeting: "Χαιρετισμός",
  "Monday to Friday, from": "Δευτέρα έως Παρασκευή, από",
  "Monday to Friday, until": "Δευτέρα έως Παρασκευή, έως",
  "Saturday, from": "Σάββατο, από",
  "Saturday, until": "Σάββατο, έως",
  "Answer calls": "Απάντηση κλήσεων",
  "Outside the hours, the employee opens with the after-hours greeting, says the business is closed and takes a callback. Leave the hours empty to answer at any time. The line token comes from BlackArk; the speech key is the business's own.":
    "Εκτός ωραρίου, ο υπάλληλος ξεκινά με τον χαιρετισμό εκτός ωραρίου, λέει ότι η επιχείρηση είναι κλειστή και σημειώνει επανάκληση. Αφήστε το ωράριο κενό για απάντηση οποιαδήποτε ώρα. Το κλειδί γραμμής το δίνει η BlackArk· το κλειδί ομιλίας είναι της επιχείρησης.",
  Calls: "Κλήσεις",
  "No calls yet.": "Καμία κλήση ακόμη.",
  "Unknown number": "Άγνωστος αριθμός",
  "Call back {name} on {number}: {reason}":
    "Επανάκληση {name} στο {number}: {reason}",
  "Mark as done": "Σήμανση ως ολοκληρωμένη",

  // The call log's outcomes.
  Answered: "Απαντήθηκε",
  Callback: "Επανάκληση",
  "Put through": "Συνδέθηκε με άνθρωπο",
  "After hours": "Εκτός ωραρίου",
  Failed: "Απέτυχε",
  "In progress": "Σε εξέλιξη",

  // What the server says.
  "Phone answering is a paid add-on. BlackArk switches it on for this business once it is ordered.":
    "Η τηλεφωνική απάντηση είναι πρόσθετη υπηρεσία με χρέωση. Η BlackArk την ενεργοποιεί για την επιχείρηση μόλις παραγγελθεί.",
  "Another computer is answering this line now.":
    "Αυτή τη γραμμή την απαντά τώρα άλλος υπολογιστής.",
  "The relay could not be reached, or it refused this line token. Trying again.":
    "Δεν ήταν δυνατή η σύνδεση με τον αναμεταδότη ή απέρριψε το κλειδί γραμμής. Νέα προσπάθεια.",
  "The relay address must start with https://.":
    "Η διεύθυνση του αναμεταδότη πρέπει να ξεκινά με https://.",
  "That digital employee is not one of yours.":
    "Αυτός ο ψηφιακός υπάλληλος δεν είναι δικός σας.",
  "Enter the line token and the speech key.":
    "Εισαγάγετε το κλειδί γραμμής και το κλειδί ομιλίας.",
  "Check the relay address, the employee, the voice, the greeting and the hours.":
    "Ελέγξτε τη διεύθυνση του αναμεταδότη, τον υπάλληλο, τη φωνή, τον χαιρετισμό και το ωράριο.",
  "No such callback, or it is already done.":
    "Δεν υπάρχει τέτοια επανάκληση ή έχει ήδη ολοκληρωθεί.",
  "The phone line could not be saved":
    "Δεν ήταν δυνατή η αποθήκευση της τηλεφωνικής γραμμής",
  "The phone line could not be removed":
    "Δεν ήταν δυνατή η αφαίρεση της τηλεφωνικής γραμμής",
  "Could not mark the callback as done":
    "Δεν ήταν δυνατή η σήμανση της επανάκλησης ως ολοκληρωμένης",
  "Could not load the phone line":
    "Δεν ήταν δυνατή η φόρτωση της τηλεφωνικής γραμμής",
  "Could not load the call log":
    "Δεν ήταν δυνατή η φόρτωση του αρχείου κλήσεων",
  // A call centre on the phone lines (Amgad, 4 Dec 2026).
  "Answered by {names}": "Απαντούν: {names}",
  "Digital employees answer the business's numbers: they greet the caller, answer within their instructions, take callbacks and put the caller through to a person. They call out only when you allow it below, and each call only once a person approves it. Nothing is recorded. When several answer one number, each new call goes to the one with the fewest calls.":
    "Ψηφιακοί υπάλληλοι απαντούν στους αριθμούς της επιχείρησης: χαιρετούν όποιον καλεί, απαντούν μέσα στις οδηγίες τους, κρατούν αιτήματα επανάκλησης και μεταφέρουν την κλήση σε άνθρωπο. Καλούν μόνο όταν το επιτρέψετε παρακάτω, και κάθε κλήση μόνο αφού την εγκρίνει ένας άνθρωπος. Τίποτα δεν ηχογραφείται. Όταν απαντούν περισσότεροι σε έναν αριθμό, κάθε νέα κλήση πηγαίνει σε αυτόν με τις λιγότερες κλήσεις.",
  "Name of this number": "Όνομα αυτού του αριθμού",
  "New number": "Νέος αριθμός",
  "Number {n}": "Αριθμός {n}",
  Reception: "Υποδοχή",
  "Tick one or more. Each new call goes to the one with the fewest calls at that moment.":
    "Επιλέξτε έναν ή περισσότερους. Κάθε νέα κλήση πηγαίνει σε αυτόν με τις λιγότερες κλήσεις εκείνη τη στιγμή.",
  "Your number": "Ο αριθμός σας",
  "Choose at least one digital employee to answer.":
    "Επιλέξτε τουλάχιστον έναν ψηφιακό υπάλληλο να απαντά.",
  "At most 20 digital employees answer one number.":
    "Σε έναν αριθμό απαντούν το πολύ 20 ψηφιακοί υπάλληλοι.",
  "This computer answers at most 20 numbers.":
    "Αυτός ο υπολογιστής απαντά σε το πολύ 20 αριθμούς.",
  "Enter the line token BlackArk gave for this number.":
    "Συμπληρώστε το κλειδί γραμμής που έδωσε η BlackArk για αυτόν τον αριθμό.",
  "No such line.": "Δεν υπάρχει τέτοια γραμμή.",
  "A number ordered on {date}: BlackArk is setting it up, within 1 working day.":
    "Αριθμός που παραγγέλθηκε στις {date}: η BlackArk τον ετοιμάζει, μέσα σε 1 εργάσιμη ημέρα.",
  "Add a number with a line token": "Προσθήκη αριθμού με κλειδί γραμμής",
  "For a number BlackArk gave you its line token for by hand.":
    "Για αριθμό του οποίου το κλειδί γραμμής σάς έδωσε η BlackArk χειροκίνητα.",
  "Order another number": "Παραγγελία άλλου αριθμού",
  "Set it up": "Ρύθμιση",
  "Your new number": "Ο νέος σας αριθμός",
  "{number} is ready. Choose who answers it.":
    "Ο αριθμός {number} είναι έτοιμος. Επιλέξτε ποιοι απαντούν.",
  "{price} a month per number, excl. VAT, paid on BlackArk's page. Calls use the same phone balance.":
    "{price} τον μήνα ανά αριθμό, χωρίς ΦΠΑ, με πληρωμή στη σελίδα της BlackArk. Οι κλήσεις χρησιμοποιούν το ίδιο υπόλοιπο τηλεφωνίας.",
  "Could not load the phone numbers":
    "Δεν ήταν δυνατή η φόρτωση των τηλεφωνικών αριθμών",
  "The phone number could not be set up":
    "Δεν ήταν δυνατή η ρύθμιση του τηλεφωνικού αριθμού",
  "This number is not ready yet. BlackArk sets it up within 1 working day of payment.":
    "Ο αριθμός δεν είναι ακόμη έτοιμος. Η BlackArk τον ετοιμάζει μέσα σε 1 εργάσιμη ημέρα από την πληρωμή.",
  "No such number.": "Δεν υπάρχει τέτοιος αριθμός.",
  "{number} is answered by another computer of your business.":
    "Στον αριθμό {number} απαντά άλλος υπολογιστής της επιχείρησής σας.",
  "This number is answered by another computer of your business. Set it up there.":
    "Σε αυτόν τον αριθμό απαντά άλλος υπολογιστής της επιχείρησής σας. Ρυθμίστε τον εκεί.",
  // Outgoing calls (v0.1.72).
  "Allow outgoing calls": "Να επιτρέπονται εξερχόμενες κλήσεις",
  "Digital employees may phone Greek landlines and mobiles for the business. Each call is placed only after the person it is for approves it, and is paid from the phone balance.":
    "Οι ψηφιακοί υπάλληλοι μπορούν να καλούν ελληνικά σταθερά και κινητά για λογαριασμό της επιχείρησης. Κάθε κλήση γίνεται μόνο αφού την εγκρίνει ο άνθρωπος για τον οποίο γίνεται, και πληρώνεται από το υπόλοιπο τηλεφώνου.",
  "Outgoing calls could not be switched.":
    "Δεν ήταν δυνατή η αλλαγή για τις εξερχόμενες κλήσεις.",
  "Not answered": "Δεν απάντησε",
  "Outgoing call": "Εξερχόμενη κλήση",
  "This looks like a medical result, so it is not said on the call and the employee only asks them to phone you.":
    "Αυτό μοιάζει με ιατρικό αποτέλεσμα, γι' αυτό δεν λέγεται στην κλήση και ο υπάλληλος ζητά μόνο να σας τηλεφωνήσουν.",
  // Refusals an employee passes on as they are (#53)
  'Outgoing calls are not allowed here. An administrator allows them with "Allow outgoing calls" under Settings, then Connect your Data, then Phone line.':
    "Οι εξερχόμενες κλήσεις δεν επιτρέπονται εδώ. Τις επιτρέπει ένας διαχειριστής με το «Να επιτρέπονται εξερχόμενες κλήσεις» στις Ρυθμίσεις, μετά Σύνδεση δεδομένων, μετά Τηλεφωνική γραμμή.",
  'Outgoing calls are switched off. An administrator allows them with "Allow outgoing calls" under Settings, then Connect your Data, then Phone line.':
    "Οι εξερχόμενες κλήσεις είναι απενεργοποιημένες. Τις επιτρέπει ένας διαχειριστής με το «Να επιτρέπονται εξερχόμενες κλήσεις» στις Ρυθμίσεις, μετά Σύνδεση δεδομένων, μετά Τηλεφωνική γραμμή.",
  "The phone balance cannot pay for a call. An administrator adds phone time under Settings, then Connect your Data, then Phone line.":
    "Το υπόλοιπο τηλεφώνου δεν επαρκεί για κλήση. Ένας διαχειριστής προσθέτει χρόνο ομιλίας στις Ρυθμίσεις, μετά Σύνδεση δεδομένων, μετά Τηλεφωνική γραμμή.",
  // v0.1.74 (Amgad 18 Dec 2026): the centre information and the after-hours greeting.
  "After-hours greeting": "Χαιρετισμός εκτός ωραρίου",
  "Leave empty to use the greeting above":
    "Αφήστε το κενό για να χρησιμοποιείται ο παραπάνω χαιρετισμός",
  "Centre information": "Πληροφορίες κέντρου",
  "Branches and addresses, opening hours, how results are collected, preparation for common tests, approved answers to usual questions.":
    "Καταστήματα και διευθύνσεις, ωράριο, πώς παραλαμβάνονται τα αποτελέσματα, προετοιμασία για τις συνηθισμένες εξετάσεις, εγκεκριμένες απαντήσεις στις συνηθισμένες ερωτήσεις.",
  "The phone agents read this on every call, as facts for answering callers. Write facts and answers, not orders, and only what any caller may hear: no personal details, passwords or keys. {count} of {max} characters.":
    "Οι τηλεφωνικοί υπάλληλοι τα διαβάζουν σε κάθε κλήση, ως στοιχεία για να απαντούν στους καλούντες. Γράψτε στοιχεία και απαντήσεις, όχι εντολές, και μόνο ό,τι μπορεί να ακούσει οποιοσδήποτε καλών: χωρίς προσωπικά στοιχεία, κωδικούς ή κλειδιά. {count} από {max} χαρακτήρες.",
  "The centre information is at most 4,000 characters.":
    "Οι πληροφορίες κέντρου είναι έως 4.000 χαρακτήρες.",
  "The after-hours greeting is at most 300 characters.":
    "Ο χαιρετισμός εκτός ωραρίου είναι έως 300 χαρακτήρες.",
  "Remove the hidden characters from the greeting, the after-hours greeting or the centre information.":
    "Αφαιρέστε τους κρυφούς χαρακτήρες από τον χαιρετισμό, τον χαιρετισμό εκτός ωραρίου ή τις πληροφορίες κέντρου.",
  "Remove the AMKA-like number: the greetings and the centre information are read to any caller.":
    "Αφαιρέστε τον αριθμό που μοιάζει με ΑΜΚΑ: οι χαιρετισμοί και οι πληροφορίες κέντρου διαβάζονται σε οποιονδήποτε καλεί.",
};
