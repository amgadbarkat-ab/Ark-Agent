/**
 * The team (Amgad, 24 Nov 2026): signing in as yourself, the administrator's account, staff
 * sub-profiles at EUR 15 a month on top of Ark Team, and which digital employees each one uses.
 * Polite plural, short on buttons, as everywhere else in the app. The server's sentences are here
 * too, so a refusal reads in Greek.
 */
export const EL_TEAM: Record<string, string> = {
  // The sign-in page in the opening look (v0.1.81).
  "Welcome back": "Καλώς ήρθατε ξανά",
  "Your first account": "Ο πρώτος σας λογαριασμός",
  "Account access": "Πρόσβαση στον λογαριασμό",
  "Forgot your password?": "Ξεχάσατε τον κωδικό σας;",
  "Open your workspace and meet your digital team.":
    "Ανοίξτε τον χώρο εργασίας σας και γνωρίστε την ψηφιακή σας ομάδα.",
  "Show password": "Εμφάνιση κωδικού",
  "Hide password": "Απόκρυψη κωδικού",
  // Signing in, and the administrator's account on a fresh ArkAgent.
  Email: "Email",
  "Make the administrator's account for this ArkAgent. The administrator adds the rest of the team later.":
    "Δημιουργήστε τον λογαριασμό του διαχειριστή για αυτό το ArkAgent. Ο διαχειριστής προσθέτει την υπόλοιπη ομάδα αργότερα.",
  "Make the account and sign in": "Δημιουργία λογαριασμού και σύνδεση",
  "The password again": "Ο κωδικός ξανά",
  "The two passwords are not the same.": "Οι δύο κωδικοί δεν είναι ίδιοι.",
  "That email and password do not match.":
    "Το email και ο κωδικός δεν ταιριάζουν.",
  "The account could not be made.": "Ο λογαριασμός δεν δημιουργήθηκε.",
  "This ArkAgent already has its administrator. Sign in with the administrator's email and password.":
    "Αυτό το ArkAgent έχει ήδη διαχειριστή. Συνδεθείτε με το email και τον κωδικό του διαχειριστή.",
  "Too many wrong passwords. Try again in 15 minutes.":
    "Πάρα πολλοί λάθος κωδικοί. Δοκιμάστε ξανά σε 15 λεπτά.",
  "Make the administrator's account in the ArkAgent window on this computer.":
    "Δημιουργήστε τον λογαριασμό του διαχειριστή στο παράθυρο του ArkAgent σε αυτόν τον υπολογιστή.",
  "Signing in did not work. Try again.": "Η σύνδεση δεν έγινε. Δοκιμάστε ξανά.",

  // A new password with a code sent to the registered email (v0.1.80).
  "Reset password": "Επαναφορά κωδικού πρόσβασης",
  "Write your registered email: the one you sign in with. We send a verification code there.":
    "Γράψτε το email με το οποίο έχετε εγγραφεί, αυτό με το οποίο συνδέεστε. Θα στείλουμε εκεί έναν κωδικό επαλήθευσης.",
  "Send the code": "Αποστολή κωδικού",
  "If {email} is registered in this ArkAgent, a code is on its way to it. The code works for 10 minutes.":
    "Αν το {email} είναι εγγεγραμμένο σε αυτό το ArkAgent, ο κωδικός επαλήθευσης είναι καθ’ οδόν. Ισχύει για 10 λεπτά.",
  "Code from the email": "Κωδικός από το email",
  "Set the new password": "Ορισμός νέου κωδικού πρόσβασης",
  "Send a new code": "Αποστολή νέου κωδικού",
  "Back to sign in": "Πίσω στη σύνδεση",
  "No email after a few minutes? Look in your spam folder. If you cannot open that mailbox, ask your administrator. If you are the administrator, write to support@blackark.uk.":
    "Δεν ήρθε email μετά από λίγα λεπτά; Κοιτάξτε στα ανεπιθύμητα. Αν δεν έχετε πρόσβαση σε αυτό το email, ρωτήστε τον διαχειριστή σας. Αν είστε ο διαχειριστής, γράψτε στο support@blackark.uk.",
  "The administrator resets the password in the ArkAgent window on the main computer.":
    "Ο διαχειριστής επαναφέρει τον κωδικό πρόσβασης στο παράθυρο του ArkAgent στον κεντρικό υπολογιστή.",
  "Your new password is set. Sign in with it.":
    "Ο νέος κωδικός πρόσβασης ορίστηκε. Συνδεθείτε με αυτόν.",
  "Could not send the code": "Ο κωδικός δεν στάλθηκε",
  "The new password could not be set": "Ο νέος κωδικός πρόσβασης δεν ορίστηκε",
  "BlackArk could not be reached, so no code was sent. Check the internet connection of the computer ArkAgent runs on, then try again.":
    "Δεν ήταν δυνατή η σύνδεση με την BlackArk, οπότε δεν στάλθηκε κωδικός. Ελέγξτε τη σύνδεση στο διαδίκτυο του υπολογιστή όπου τρέχει το ArkAgent και δοκιμάστε ξανά.",
  "Codes cannot be sent by email right now. Try again later, or contact BlackArk support.":
    "Αυτή τη στιγμή δεν είναι δυνατή η αποστολή κωδικών με email. Δοκιμάστε αργότερα ή επικοινωνήστε με την υποστήριξη της BlackArk.",
  "This ArkAgent is not activated yet, so it cannot send codes by email. Contact BlackArk support.":
    "Αυτό το ArkAgent δεν έχει ενεργοποιηθεί ακόμη, οπότε δεν μπορεί να στείλει κωδικούς με email. Επικοινωνήστε με την υποστήριξη της BlackArk.",
  "Too many codes for this email today. Use the last one you received, or try again tomorrow.":
    "Πάρα πολλοί κωδικοί για αυτό το email σήμερα. Χρησιμοποιήστε τον τελευταίο που λάβατε ή δοκιμάστε ξανά αύριο.",

  // The first sign-in of a sub-profile.
  "Choose your password": "Επιλέξτε τον κωδικό σας",
  "Your administrator gave you a first password. Choose your own now: only you will know it.":
    "Ο διαχειριστής σας σάς έδωσε έναν πρώτο κωδικό. Επιλέξτε τώρα τον δικό σας: θα τον ξέρετε μόνο εσείς.",
  "Your administrator set a new first password for you on {date}. Choose your own now: only you will know it. If you did not ask for this, ask your administrator why.":
    "Ο διαχειριστής σας όρισε νέο πρώτο κωδικό για εσάς στις {date}. Επιλέξτε τώρα τον δικό σας: θα τον ξέρετε μόνο εσείς. Αν δεν το ζητήσατε, ρωτήστε τον διαχειριστή σας γιατί.",
  "The password you were given": "Ο κωδικός που σας δόθηκε",
  "Your new password (at least 10 characters)":
    "Ο νέος σας κωδικός (τουλάχιστον 10 χαρακτήρες)",
  "Choose a password that is not the one you were given.":
    "Επιλέξτε κωδικό διαφορετικό από αυτόν που σας δόθηκε.",
  "Save and continue": "Αποθήκευση και συνέχεια",

  // Settings, then Team.
  "Add the people who work with you. Each signs in as themselves, on any computer, and uses only the digital employees you give them. Each sub-profile is €15 a month excl. VAT, on top of your Ark Team plan, and can sign in once it is paid.":
    "Προσθέστε τους ανθρώπους που δουλεύουν μαζί σας. Ο καθένας συνδέεται με τον δικό του λογαριασμό, από οποιονδήποτε υπολογιστή, και χρησιμοποιεί μόνο τους ψηφιακούς υπαλλήλους που του δίνετε. Κάθε υποπροφίλ κοστίζει €15 τον μήνα χωρίς ΦΠΑ, επιπλέον του πλάνου σας Ark Team, και μπορεί να συνδεθεί μόλις πληρωθεί.",
  "Add a sub-profile": "Προσθήκη υποπροφίλ",
  "Add and pay €15 a month": "Προσθήκη και πληρωμή €15 τον μήνα",
  "Pay for the new sub-profile": "Πληρωμή για το νέο υποπροφίλ",
  "Administrator: every digital employee":
    "Διαχειριστής: όλοι οι ψηφιακοί υπάλληλοι",
  "Waiting for payment": "Αναμονή πληρωμής",
  "Suspended: payment did not go through":
    "Σε αναστολή: η πληρωμή δεν ολοκληρώθηκε",
  Removed: "Αφαιρέθηκε",
  "The team could not be loaded.": "Η ομάδα δεν φορτώθηκε.",
  "Remove this sub-profile?": "Αφαίρεση αυτού του υποπροφίλ;",
  "They are signed out at once, their digital employees are free to give to somebody else, and the €15 a month stops (prorated).":
    "Αποσυνδέεται αμέσως, οι ψηφιακοί υπάλληλοί του μένουν ελεύθεροι για κάποιον άλλο και η χρέωση των €15 τον μήνα σταματά (αναλογικά).",
  "ArkAgent's access to the Google account they connected ends too, on every computer where they use it.":
    "Τερματίζεται και η πρόσβαση του ArkAgent στον λογαριασμό Google που σύνδεσε, σε κάθε υπολογιστή όπου τον χρησιμοποιεί.",
  Keep: "Διατήρηση",
  "Digital employees for {name}": "Ψηφιακοί υπάλληλοι για {name}",
  "Choose exactly which digital employees this person can use and chat with. A digital employee belongs to one sub-profile at a time.":
    "Επιλέξτε ακριβώς ποιους ψηφιακούς υπαλλήλους μπορεί να χρησιμοποιεί και να συνομιλεί αυτό το άτομο. Ένας ψηφιακός υπάλληλος ανήκει σε ένα υποπροφίλ κάθε φορά.",
  "First password (they choose their own at first sign-in)":
    "Πρώτος κωδικός (επιλέγει τον δικό του στην πρώτη σύνδεση)",
  "Set a new first password": "Νέος πρώτος κωδικός",
  "A new first password for {name}": "Νέος πρώτος κωδικός για {name}",
  "For somebody who cannot get in. When you save it, they are signed out everywhere. At their next sign-in they read that you set it, and choose their own. Their chats and digital employees stay.":
    "Για κάποιον που δεν μπορεί να συνδεθεί. Μόλις τον αποθηκεύσετε, το άτομο αποσυνδέεται από παντού. Στην επόμενη σύνδεση διαβάζει ότι τον ορίσατε εσείς και επιλέγει τον δικό του. Οι συνομιλίες και οι ψηφιακοί υπάλληλοί του μένουν.",
  "You will know this password: until they choose their own, you could sign in as them with it.":
    "Θα γνωρίζετε αυτόν τον κωδικό: μέχρι να επιλέξει τον δικό του, θα μπορούσατε να συνδεθείτε με αυτόν στη θέση του.",
  "The new first password for {name} is set. Give it to them yourself.":
    "Ο νέος πρώτος κωδικός για {name} ορίστηκε. Δώστε τον εσείς στο άτομο αυτό.",
  "Move these digital employees?": "Μεταφορά αυτών των ψηφιακών υπαλλήλων;",
  "{agent}: from {person}": "{agent}: από {person}",
  "They lose these digital employees when you confirm.":
    "Χάνει αυτούς τους ψηφιακούς υπαλλήλους μόλις επιβεβαιώσετε.",
  "Move them and save": "Μεταφορά και αποθήκευση",

  // The office network.
  "Office network": "Δίκτυο γραφείου",
  "Let my staff sign in from this office network":
    "Οι υπάλληλοί μου να συνδέονται από αυτό το δίκτυο γραφείου",
  'Your staff install ArkAgent on their own computers, choose "Join my company\'s ArkAgent", enter the join code below and sign in with their own sub-profile. Everything stays on this computer, so it must be on and connected while they work. Only over HTTPS, and nobody gets in without signing in.':
    "Οι υπάλληλοί σας εγκαθιστούν το ArkAgent στους δικούς τους υπολογιστές, επιλέγουν «Σύνδεση στο ArkAgent της εταιρείας μου», εισάγουν τον κωδικό σύνδεσης παρακάτω και συνδέονται με το δικό τους υποπροφίλ. Όλα μένουν σε αυτόν τον υπολογιστή, οπότε πρέπει να είναι ανοιχτός και συνδεδεμένος όσο δουλεύουν. Μόνο μέσω HTTPS, και κανείς δεν μπαίνει χωρίς σύνδεση.",
  "Join code": "Κωδικός σύνδεσης",
  Copied: "Αντιγράφηκε",
  "This computer: {addresses}, port {port}.":
    "Αυτός ο υπολογιστής: {addresses}, θύρα {port}.",
  "This computer is not connected to a network, so staff cannot reach it. Connect it, then come back here.":
    "Αυτός ο υπολογιστής δεν είναι συνδεδεμένος σε δίκτυο, οπότε οι υπάλληλοι δεν μπορούν να τον βρουν. Συνδέστε τον και επιστρέψτε εδώ.",
  "Say whether it is on or off.": "Πείτε αν είναι ενεργό ή ανενεργό.",
  "Another program on this computer is using the office network port, so staff cannot reach it. Close that program, then switch this on again.":
    "Ένα άλλο πρόγραμμα σε αυτόν τον υπολογιστή χρησιμοποιεί τη θύρα του δικτύου γραφείου, οπότε οι υπάλληλοι δεν μπορούν να τον βρουν. Κλείστε εκείνο το πρόγραμμα και ενεργοποιήστε ξανά.",

  "Another sign-in for this account is still being checked. Wait a moment, then try again.":
    "Μια άλλη σύνδεση για αυτόν τον λογαριασμό ελέγχεται ακόμα. Περιμένετε λίγο και δοκιμάστε ξανά.",
  "Set-up is closed: this ArkAgent has no set-up secret. Set ARK_SETUP_TOKEN, then open ArkAgent with it.":
    "Η ρύθμιση είναι κλειστή: αυτό το ArkAgent δεν έχει μυστικό ρύθμισης. Ορίστε το ARK_SETUP_TOKEN και ανοίξτε το ArkAgent με αυτό.",
  "ArkAgent answers staff over HTTPS on the office network, not here.":
    "Το ArkAgent απαντά στους υπαλλήλους μέσω HTTPS στο δίκτυο γραφείου, όχι εδώ.",
  "No longer allowed to use this ArkAgent.":
    "Δεν επιτρέπεται πλέον η χρήση αυτού του ArkAgent.",

  "Sign in from the ArkAgent app.": "Συνδεθείτε από την εφαρμογή ArkAgent.",
  "Write your email and password.": "Γράψτε το email και τον κωδικό σας.",

  // Remote staff through BlackArk's staff relay (v0.1.56).
  "Let my staff sign in from outside the office":
    "Οι υπάλληλοί μου να συνδέονται εκτός γραφείου",
  "Through BlackArk's relay, for staff working from home or on the road. The relay passes their encrypted connection to this computer and cannot read it: passwords, chats and files stay between their computer and this one. This computer must be on and connected to the internet while they work.":
    "Μέσω του αναμεταδότη της BlackArk, για υπαλλήλους που δουλεύουν από το σπίτι ή εν κινήσει. Ο αναμεταδότης περνά την κρυπτογραφημένη σύνδεσή τους σε αυτόν τον υπολογιστή και δεν μπορεί να τη διαβάσει: κωδικοί, συνομιλίες και αρχεία μένουν ανάμεσα στον υπολογιστή τους και σε αυτόν. Αυτός ο υπολογιστής πρέπει να είναι ανοιχτός και συνδεδεμένος στο διαδίκτυο όσο δουλεύουν.",
  "Connected to BlackArk's relay.":
    "Συνδεδεμένο στον αναμεταδότη της BlackArk.",
  "Connecting to BlackArk's relay…": "Σύνδεση στον αναμεταδότη της BlackArk…",
  "Make a new join code": "Νέος κωδικός σύνδεσης",
  "The old code then stops working outside the office. Give the new one to your staff.":
    "Ο παλιός κωδικός τότε σταματά να λειτουργεί εκτός γραφείου. Δώστε τον νέο στους υπαλλήλους σας.",
  "This ArkAgent cannot use BlackArk's staff relay.":
    "Αυτό το ArkAgent δεν μπορεί να χρησιμοποιήσει τον αναμεταδότη υπαλλήλων της BlackArk.",
  "BlackArk's relay did not accept this ArkAgent's licence. Remote staff needs a licence key or trial activation code that is still valid.":
    "Ο αναμεταδότης της BlackArk δεν δέχτηκε την άδεια αυτού του ArkAgent. Η σύνδεση εκτός γραφείου χρειάζεται κλειδί άδειας ή κωδικό ενεργοποίησης δοκιμής που ισχύει ακόμα.",
  "BlackArk's relay refused this ArkAgent. Make a new join code, then give it to your staff again.":
    "Ο αναμεταδότης της BlackArk απέρριψε αυτό το ArkAgent. Φτιάξτε νέο κωδικό σύνδεσης και δώστε τον ξανά στους υπαλλήλους σας.",
  "BlackArk's relay refused the connection. Update ArkAgent, then switch remote staff on again.":
    "Ο αναμεταδότης της BlackArk απέρριψε τη σύνδεση. Ενημερώστε το ArkAgent και ενεργοποιήστε ξανά τη σύνδεση εκτός γραφείου.",
  "Remote staff needs this ArkAgent's licence key or trial activation code. Activate ArkAgent first.":
    "Η σύνδεση εκτός γραφείου χρειάζεται το κλειδί άδειας ή τον κωδικό ενεργοποίησης δοκιμής αυτού του ArkAgent. Ενεργοποιήστε πρώτα το ArkAgent.",
  "BlackArk's relay cannot be reached from this computer. Staff on the office network are not affected.":
    "Ο αναμεταδότης της BlackArk δεν είναι προσβάσιμος από αυτόν τον υπολογιστή. Οι υπάλληλοι στο δίκτυο γραφείου δεν επηρεάζονται.",

  // The server's answers.
  "Your browser here is your administrator's. Digital employees cannot use it from a sub-profile.":
    "Ο φυλλομετρητής εδώ είναι του διαχειριστή σας. Οι ψηφιακοί υπάλληλοι δεν μπορούν να τον χρησιμοποιήσουν από υποπροφίλ.",
  "This digital employee belongs to a sub-profile, who works from another computer, so it cannot use this computer's browser.":
    "Αυτός ο ψηφιακός υπάλληλος ανήκει σε υποπροφίλ που δουλεύει από άλλον υπολογιστή, οπότε δεν μπορεί να χρησιμοποιήσει τον φυλλομετρητή αυτού του υπολογιστή.",
  "The folders on this computer are your administrator's. A sub-profile cannot give them to a digital employee.":
    "Οι φάκελοι σε αυτόν τον υπολογιστή είναι του διαχειριστή σας. Ένα υποπροφίλ δεν μπορεί να τους δώσει σε ψηφιακό υπάλληλο.",
  "Choose at least one digital employee for this person.":
    "Επιλέξτε τουλάχιστον έναν ψηφιακό υπάλληλο για αυτό το άτομο.",
  "No such sub-profile.": "Δεν υπάρχει τέτοιο υποπροφίλ.",
  "One of those digital employees is not the company's.":
    "Ένας από αυτούς τους ψηφιακούς υπαλλήλους δεν ανήκει στην εταιρεία.",
  "Only the administrator can do this.":
    "Μόνο ο διαχειριστής μπορεί να το κάνει αυτό.",
  "Some of these digital employees belong to another person. Confirm to move them.":
    "Κάποιοι από αυτούς τους ψηφιακούς υπαλλήλους ανήκουν σε άλλο άτομο. Επιβεβαιώστε για να τους μεταφέρετε.",
  "That email address is already used here.":
    "Αυτή η διεύθυνση email χρησιμοποιείται ήδη εδώ.",
  "The current password is not right.": "Ο τρέχων κωδικός δεν είναι σωστός.",
  "The password must be 10 to 128 characters.":
    "Ο κωδικός πρέπει να έχει από 10 έως 128 χαρακτήρες.",
  "This ArkAgent already has its administrator.":
    "Αυτό το ArkAgent έχει ήδη διαχειριστή.",
  "Write a name.": "Γράψτε ένα όνομα.",
  "At most 50 sub-profiles.": "Το πολύ 50 υποπροφίλ.",
  "Write a valid email address.": "Γράψτε μια έγκυρη διεύθυνση email.",
  "Only your administrator can add digital employees. Ask them to give you one.":
    "Μόνο ο διαχειριστής σας μπορεί να προσθέσει ψηφιακούς υπαλλήλους. Ζητήστε του να σας δώσει έναν.",
  "Only your administrator can change the plan or billing.":
    "Μόνο ο διαχειριστής σας μπορεί να αλλάξει το πλάνο ή τη χρέωση.",
  "This sub-profile is not active yet: your administrator's payment for it has not gone through.":
    "Αυτό το υποπροφίλ δεν είναι ακόμη ενεργό: η πληρωμή του διαχειριστή σας γι' αυτό δεν έχει ολοκληρωθεί.",
  "This sub-profile is suspended: the last payment for it did not go through. Ask your administrator.":
    "Αυτό το υποπροφίλ είναι σε αναστολή: η τελευταία πληρωμή του δεν ολοκληρώθηκε. Ρωτήστε τον διαχειριστή σας.",
  "This sub-profile was removed by your administrator.":
    "Αυτό το υποπροφίλ αφαιρέθηκε από τον διαχειριστή σας.",
};
