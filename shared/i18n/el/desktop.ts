/**
 * The desktop setup window, and the sentences its engine (desktop/src-tauri) sends: steps, progress
 * and every Problem a person can be shown. Placeholders stand where the engine fills in a value.
 */
export const EL_DESKTOP: Record<string, string> = {
  // The opening screens: Welcome, Preparing, and the cards on the way (v0.1.81).
  "Your digital workforce": "Η ψηφιακή σας ομάδα εργασίας",
  "Meet your {product}.": "Γνωρίστε το {product} σας.",
  "A digital team, built around the way you work. One place to start something remarkable.":
    "Μια ψηφιακή ομάδα, φτιαγμένη γύρω από τον τρόπο που δουλεύετε. Ένα μέρος για να ξεκινήσετε κάτι ξεχωριστό.",
  "Trained for the role": "Εκπαιδευμένο για τον ρόλο",
  "You choose your AI first. Then ArkAgent installs what it needs and starts by itself.":
    "Πρώτα επιλέγετε το AI σας. Μετά το ArkAgent εγκαθιστά ό,τι χρειάζεται και ξεκινά μόνο του.",
  "Getting ArkAgent ready": "Ετοιμάζουμε το ArkAgent",
  "Opening your workspace automatically…":
    "Ο χώρος εργασίας σας ανοίγει μόνος του…",
  "No action required": "Δεν χρειάζεται να κάνετε κάτι",
  "ArkAgent is installed and is starting. One test question comes next.":
    "Το ArkAgent εγκαταστάθηκε και ξεκινά. Ακολουθεί μία δοκιμαστική ερώτηση.",
  "ArkAgent is installed. It starts by itself when the model is here.":
    "Το ArkAgent εγκαταστάθηκε. Ξεκινά μόνο του μόλις κατέβει το μοντέλο.",
  "Downloading the AI model": "Λήψη του μοντέλου AI",
  "{amount} downloaded so far": "Έχουν ληφθεί {amount}",
  "This part can take up to 15 minutes, or longer on a slow connection. The numbers can stand still while the software is being unpacked.":
    "Αυτό το μέρος μπορεί να διαρκέσει έως 15 λεπτά, ή περισσότερο με αργή σύνδεση. Οι αριθμοί μπορεί να μένουν ίδιοι όσο αποσυμπιέζεται το λογισμικό.",
  "less than a minute left": "λιγότερο από ένα λεπτό ακόμη",
  "about {minutes} min left": "περίπου {minutes} λεπτά ακόμη",
  "about {hours} h left": "περίπου {hours} ώρες ακόμη",
  "about {hours} h {minutes} min left":
    "περίπου {hours} ώρες και {minutes} λεπτά ακόμη",
  "What was done": "Τι έγινε",
  "Before you start": "Πριν ξεκινήσετε",
  "Your workspace": "Ο χώρος εργασίας σας",
  Ask: "Ρωτήστε",
  "Asking…": "Γίνεται η ερώτηση…",
  "Need help?": "Χρειάζεστε βοήθεια;",
  "Write to us at:": "Γράψτε μας στο:",
  "Say what this window shows. Nothing is sent by itself. Never send a password.":
    "Πείτε μας τι δείχνει αυτό το παράθυρο. Τίποτα δεν στέλνεται μόνο του. Μη στέλνετε ποτέ κωδικό πρόσβασης.",
  "Copy the address": "Αντιγραφή της διεύθυνσης",
  "Select the address and copy it.":
    "Επιλέξτε τη διεύθυνση και αντιγράψτε την.",
  // A staff computer joins the company's ArkAgent (24 Nov 2026, option A).
  "Join my company's ArkAgent": "Σύνδεση στο ArkAgent της εταιρείας μου",
  "Your administrator finds the join code in ArkAgent, under Settings, then Team, once the office network is switched on. Everything stays on their computer: you sign in with your own sub-profile.":
    "Ο διαχειριστής σας βρίσκει τον κωδικό σύνδεσης στο ArkAgent, στις Ρυθμίσεις και μετά Ομάδα, μόλις ενεργοποιήσει το δίκτυο γραφείου. Όλα μένουν στον υπολογιστή του: συνδέεστε με το δικό σας υποπροφίλ.",
  "Connecting to your company's ArkAgent…":
    "Σύνδεση στο ArkAgent της εταιρείας σας…",
  Join: "Σύνδεση",
  "Set up ArkAgent on this computer instead":
    "Ρύθμιση του ArkAgent σε αυτόν τον υπολογιστή",
  "That is not a join code. Copy it again from your administrator's Settings, then Team.":
    "Αυτός δεν είναι κωδικός σύνδεσης. Αντιγράψτε τον ξανά από τις Ρυθμίσεις του διαχειριστή σας, και μετά Ομάδα.",
  "ArkAgent could not start its connection to your company.":
    "Το ArkAgent δεν μπόρεσε να ξεκινήσει τη σύνδεση με την εταιρεία σας.",
  "Your company's ArkAgent did not answer. Check that the administrator's computer is on and on this network, that the office network is switched on in its Settings, then Team, and that this is the join code it shows now.":
    "Το ArkAgent της εταιρείας σας δεν απάντησε. Ελέγξτε ότι ο υπολογιστής του διαχειριστή είναι ανοιχτός και σε αυτό το δίκτυο, ότι το δίκτυο γραφείου είναι ενεργό στις Ρυθμίσεις του και μετά Ομάδα, και ότι αυτός είναι ο κωδικός σύνδεσης που δείχνει τώρα.",
  "ArkAgent could not start its connection to your company. Try again.":
    "Το ArkAgent δεν μπόρεσε να ξεκινήσει τη σύνδεση με την εταιρεία σας. Δοκιμάστε ξανά.",
  "ArkAgent could not keep the join code.":
    "Το ArkAgent δεν μπόρεσε να κρατήσει τον κωδικό σύνδεσης.",
  "The ArkAgent window is not there to show it in.":
    "Το παράθυρο του ArkAgent δεν είναι εκεί για να το δείξει.",
  "ArkAgent could not open your company's ArkAgent.":
    "Το ArkAgent δεν μπόρεσε να ανοίξει το ArkAgent της εταιρείας σας.",
  "ArkAgent could not join your company.":
    "Το ArkAgent δεν μπόρεσε να συνδεθεί με την εταιρεία σας.",
  "ArkAgent could not forget the join code.":
    "Το ArkAgent δεν μπόρεσε να ξεχάσει τον κωδικό σύνδεσης.",
  "ArkAgent could not check Windows setup":
    "Το ArkAgent δεν μπόρεσε να ελέγξει τη ρύθμιση των Windows",
  "ArkAgent needs one thing first": "Το ArkAgent χρειάζεται πρώτα ένα πράγμα",
  "Checking your saved setup…": "Έλεγχος της αποθηκευμένης ρύθμισης…",
  "Step 2 of 2": "Βήμα 2 από 2",
  "ArkAgent is not ready yet": "Το ArkAgent δεν είναι ακόμη έτοιμο",
  "Nothing you chose is lost. Try again, or go back and change the AI.":
    "Δεν χάθηκε τίποτα από όσα επιλέξατε. Δοκιμάστε ξανά ή επιστρέψτε και αλλάξτε το AI.",
  "ArkAgent is installing what it needs and downloading the model beside it. It starts by itself when both are done.":
    "Το ArkAgent εγκαθιστά ό,τι χρειάζεται και κατεβάζει παράλληλα το μοντέλο. Ξεκινά μόνο του όταν τελειώσουν και τα δύο.",
  "ArkAgent is installing what it needs. It starts by itself when that is done.":
    "Το ArkAgent εγκαθιστά ό,τι χρειάζεται. Ξεκινά μόνο του όταν τελειώσει.",
  "Change the AI": "Αλλαγή του AI",
  "Where ArkAgent is installed": "Πού είναι εγκατεστημένο το ArkAgent",
  "Installation folder": "Φάκελος εγκατάστασης",
  "ArkAgent is stopped": "Το ArkAgent έχει σταματήσει",
  "Your installation and saved connections are ready to reopen.":
    "Η εγκατάσταση και οι αποθηκευμένες συνδέσεις σας είναι έτοιμες να ανοίξουν ξανά.",
  "Update and start": "Ενημέρωση και εκκίνηση",
  "Start ArkAgent": "Εκκίνηση του ArkAgent",
  "Change AI connection": "Αλλαγή σύνδεσης AI",
  "Repair installation": "Επιδιόρθωση εγκατάστασης",
  "Installation options": "Επιλογές εγκατάστασης",
  "Change installation": "Αλλαγή εγκατάστασης",
  "ArkAgent needs attention": "Το ArkAgent χρειάζεται την προσοχή σας",
  "ArkAgent is running": "Το ArkAgent εκτελείται",
  "ArkAgent opens in this window. You can also open or stop it from the ArkAgent icon in the menu bar.":
    "Το ArkAgent ανοίγει σε αυτό το παράθυρο. Μπορείτε επίσης να το ανοίξετε ή να το σταματήσετε από το εικονίδιο του ArkAgent στη γραμμή μενού.",
  "Show ArkAgent": "Εμφάνιση του ArkAgent",
  "Stop ArkAgent": "Διακοπή του ArkAgent",
  "Setup progress": "Πρόοδος ρύθμισης",
  Complete: "Ολοκληρώθηκε",
  Failed: "Απέτυχε",
  "{seconds}s elapsed": "Πέρασαν {seconds} δ",
  "{minutes}m {seconds}s elapsed": "Πέρασαν {minutes} λ {seconds} δ",
  "Windows Subsystem for Linux is not installed":
    "Το Windows Subsystem for Linux δεν είναι εγκατεστημένο",
  "Windows Subsystem for Linux is at version 1":
    "Το Windows Subsystem for Linux είναι στην έκδοση 1",
  "Virtual Machine Platform is switched off":
    "Η Πλατφόρμα εικονικής μηχανής είναι απενεργοποιημένη",
  "Virtualization is off in this machine's firmware":
    "Η εικονικοποίηση είναι απενεργοποιημένη στο υλικολογισμικό του υπολογιστή",
  "This account cannot install Windows components":
    "Αυτός ο λογαριασμός δεν μπορεί να εγκαταστήσει στοιχεία των Windows",
  "Container engine": "Μηχανή κοντέινερ",
  "Engine machine": "Εικονική μηχανή",
  "Starting the machine": "Εκκίνηση της μηχανής",
  "Engine answering": "Η μηχανή απαντά",
  Deployment: "Ανάπτυξη",
  Ports: "Θύρες",
  Dependencies: "Εξαρτήσεις",
  "Local software": "Τοπικό λογισμικό",
  Installation: "Εγκατάσταση",
  Answering: "Απόκριση",
  Containers: "Κοντέινερ",
  Database: "Βάση δεδομένων",
  "Model on this computer": "Μοντέλο σε αυτόν τον υπολογιστή",
  "Database check": "Έλεγχος βάσης δεδομένων",
  "Two entries in the database hold a value only one may have, so a search can miss one of them. Nothing was deleted and ArkAgent works as usual. Contact support to put it right.":
    "Δύο εγγραφές στη βάση δεδομένων έχουν μια τιμή που επιτρέπεται μόνο σε μία, οπότε μια αναζήτηση μπορεί να μη βρει κάποια από τις δύο. Δεν διαγράφηκε τίποτα και το ArkAgent λειτουργεί κανονικά. Επικοινωνήστε με την υποστήριξη για να διορθωθεί.",
  "The database's search order could not be checked to the end. Nothing was lost, and ArkAgent tries again at the next start.":
    "Ο έλεγχος της σειράς αναζήτησης στη βάση δεδομένων δεν ολοκληρώθηκε. Δεν χάθηκε τίποτα και το ArkAgent θα δοκιμάσει ξανά στην επόμενη εκκίνηση.",
  "Gemma 4 E4B tuned by NVIDIA for tool use, only if you choose it":
    "Gemma 4 E4B ρυθμισμένο από τη NVIDIA για χρήση εργαλείων, μόνο αν το επιλέξετε",
  "Best for agents: plans and uses tools well":
    "Το καλύτερο για πράκτορες: σχεδιάζει και χρησιμοποιεί εργαλεία καλά",
  "Strong at tools and long tasks": "Δυνατό σε εργαλεία και μεγάλες εργασίες",
  "Everyday writing and replies": "Καθημερινό γράψιμο και απαντήσεις",
  "Smallest and quickest": "Το μικρότερο και πιο γρήγορο",
  "Looking at this computer…": "Εξέταση αυτού του υπολογιστή…",
  "This computer has about {ram} GB of memory and a graphics card. Choose the model ArkAgent should run here.":
    "Αυτός ο υπολογιστής έχει περίπου {ram} GB μνήμης και κάρτα γραφικών. Επιλέξτε το μοντέλο που θα εκτελεί εδώ το ArkAgent.",
  "This computer has about {ram} GB of memory. Choose the model ArkAgent should run here.":
    "Αυτός ο υπολογιστής έχει περίπου {ram} GB μνήμης. Επιλέξτε το μοντέλο που θα εκτελεί εδώ το ArkAgent.",
  "Model to run on this computer":
    "Μοντέλο για εκτέλεση σε αυτόν τον υπολογιστή",
  "{licence} licence": "άδεια {licence}",
  "Recommended for this computer": "Προτείνεται για αυτόν τον υπολογιστή",
  "Already on this computer": "Υπάρχει ήδη σε αυτόν τον υπολογιστή",
  "It is already on this computer, so there is nothing to download.":
    "Υπάρχει ήδη σε αυτόν τον υπολογιστή, οπότε δεν χρειάζεται λήψη.",
  "ArkAgent downloads {value1} while it installs, once, and then it works without internet.":
    "Το ArkAgent κατεβάζει {value1} κατά την εγκατάσταση, μία φορά, και μετά λειτουργεί χωρίς internet.",
  "It runs only on this computer, so what you write stays here, and it uses the same tools and browser as any other AI. Bigger models plan and follow long tasks much better; smaller ones download sooner.":
    "Εκτελείται μόνο σε αυτόν τον υπολογιστή, οπότε ό,τι γράφετε μένει εδώ, και χρησιμοποιεί τα ίδια εργαλεία και τον ίδιο περιηγητή με κάθε άλλο AI. Τα μεγαλύτερα μοντέλα σχεδιάζουν και ακολουθούν πολύ καλύτερα μεγάλες εργασίες· τα μικρότερα κατεβαίνουν πιο γρήγορα.",
  "Your graphics card is used to make it faster.":
    "Η κάρτα γραφικών σας χρησιμοποιείται για να γίνει πιο γρήγορο.",
  "You can switch to your own key at any time.":
    "Μπορείτε να περάσετε στο δικό σας κλειδί όποτε θέλετε.",
  "Reset leftover database": "Επαναφορά της παλιάς βάσης δεδομένων",
  "Delete the previous installation’s data?":
    "Να διαγραφούν τα δεδομένα της προηγούμενης εγκατάστασης;",
  "This permanently deletes the local ArkAgent database, including saved chats, digital employees, and settings. Only continue if you want a fresh installation and do not need that data.":
    "Αυτό διαγράφει οριστικά την τοπική βάση δεδομένων του ArkAgent, μαζί με αποθηκευμένες συνομιλίες, ψηφιακούς υπαλλήλους και ρυθμίσεις. Συνεχίστε μόνο αν θέλετε νέα εγκατάσταση και δεν χρειάζεστε αυτά τα δεδομένα.",
  "The previous installation’s database service is stopped and removed with it. To keep your data, restore its original encryption key instead.":
    "Η υπηρεσία βάσης δεδομένων της προηγούμενης εγκατάστασης σταματά και αφαιρείται μαζί της. Για να κρατήσετε τα δεδομένα σας, επαναφέρετε αντί γι' αυτό το αρχικό κλειδί κρυπτογράφησης.",
  "Keep saved data": "Διατήρηση αποθηκευμένων δεδομένων",
  "Deleting saved data…": "Διαγραφή αποθηκευμένων δεδομένων…",
  "Delete saved data": "Διαγραφή αποθηκευμένων δεδομένων",
  "Get setup help": "Βοήθεια με τη ρύθμιση",
  "That did not finish": "Αυτό δεν ολοκληρώθηκε",
  "Technical details": "Τεχνικές λεπτομέρειες",
  "Last step": "Τελευταίο βήμα",
  "Ask it something.": "Ρωτήστε το κάτι.",
  "Your digital employee is set up. This proves it can answer before you start using it.":
    "Ο ψηφιακός σας υπάλληλος είναι έτοιμος. Αυτό δείχνει ότι μπορεί να απαντήσει πριν αρχίσετε να τον χρησιμοποιείτε.",
  "Your question": "Η ερώτησή σας",
  "Your digital employee said": "Ο ψηφιακός σας υπάλληλος είπε",
  "Start using ArkAgent": "Αρχίστε να χρησιμοποιείτε το ArkAgent",
  "Change the model": "Αλλαγή του μοντέλου",
  "Ask again": "Ρωτήστε ξανά",
  "Your question goes to the AI provider you connected.":
    "Η ερώτησή σας πηγαίνει στον πάροχο AI που συνδέσατε.",
  "The list of agent frameworks could not be read":
    "Δεν ήταν δυνατή η ανάγνωση της λίστας πλαισίων πρακτόρων",
  "Agent framework: {name}": "Πλαίσιο πρακτόρων: {name}",
  "Agent framework: ArkAgent chooses (advanced)":
    "Πλαίσιο πρακτόρων: επιλογή του ArkAgent (για προχωρημένους)",
  "ArkAgent uses LangGraph, which works with every AI, including the one on this computer. Change this only if you write code and need another framework.":
    "Το ArkAgent χρησιμοποιεί το LangGraph, που λειτουργεί με κάθε AI, και με αυτό του υπολογιστή σας. Αλλάξτε το μόνο αν γράφετε κώδικα και χρειάζεστε άλλο πλαίσιο.",
  "Agent framework": "Πλαίσιο πρακτόρων",
  Recommended: "Προτείνεται",
  "Needs Anthropic chosen above, with an API key":
    "Χρειάζεται να έχει επιλεγεί παραπάνω η Anthropic, με κλειδί API",
  "Uses your Anthropic API key": "Χρησιμοποιεί το κλειδί API σας της Anthropic",
  "For developers": "Για προγραμματιστές",
  "AG-UI endpoint": "Σημείο πρόσβασης AG-UI",
  "Step 1 of 2": "Βήμα 1 από 2",
  "Refresh your AI connection": "Ανανεώστε τη σύνδεση AI",
  "Connect your AI": "Συνδέστε το AI σας",
  "Everything about the AI is on this page: where it comes from (a free model on this computer, ArkAgent's server, or your own key), and, under Advanced, which agent framework runs it.":
    "Όλα για το AI είναι σε αυτή τη σελίδα: από πού προέρχεται (ένα δωρεάν μοντέλο σε αυτόν τον υπολογιστή, ο διακομιστής του ArkAgent ή το δικό σας κλειδί) και, στα Προχωρημένα, ποιο πλαίσιο πρακτόρων το εκτελεί.",
  "Model provider": "Πάροχος μοντέλου",
  "Use an API key": "Χρήση κλειδιού API",
  "Authorize Gemini API access using the configured Google Cloud project and its API quota.":
    "Εξουσιοδοτήστε την πρόσβαση στο Gemini API με το ρυθμισμένο έργο Google Cloud και το όριο χρήσης του API.",
  "Authorize ArkAgent to use models available to your xAI account.":
    "Εξουσιοδοτήστε το ArkAgent να χρησιμοποιεί τα μοντέλα του λογαριασμού σας xAI.",
  "Signed in to {name}.": "Συνδεθήκατε στο {name}.",
  "Waiting for you to approve sign-in in your browser.":
    "Περιμένουμε να εγκρίνετε τη σύνδεση στον περιηγητή σας.",
  "Verification code:": "Κωδικός επαλήθευσης:",
  "Open sign-in page": "Άνοιγμα σελίδας σύνδεσης",
  "Cancel sign-in": "Ακύρωση σύνδεσης",
  "Sign in again with {name}": "Νέα σύνδεση με {name}",
  "Sign in with {name}": "Σύνδεση με {name}",
  "Preparing sign-in…": "Προετοιμασία σύνδεσης…",
  "Model name": "Όνομα μοντέλου",
  "A saved {name} API key will be used.":
    "Θα χρησιμοποιηθεί ένα αποθηκευμένο κλειδί API του {name}.",
  "Use a saved {name} API key": "Χρήση αποθηκευμένου κλειδιού API του {name}",
  "{name} API key": "Κλειδί API του {name}",
  "A saved API key for this endpoint will be used.":
    "Θα χρησιμοποιηθεί ένα αποθηκευμένο κλειδί API για αυτό το σημείο πρόσβασης.",
  "Continue without the saved key": "Συνέχεια χωρίς το αποθηκευμένο κλειδί",
  "Base URL": "Βασική διεύθυνση URL",
  "Advanced compatible endpoint options":
    "Προχωρημένες επιλογές συμβατού σημείου πρόσβασης",
  "Container Base URL, if different":
    "Βασική διεύθυνση URL για τα κοντέινερ, αν διαφέρει",
  "Leave this empty unless containers need a different address for a locally hosted model. Remote endpoints usually use the same Base URL.":
    "Αφήστε το κενό εκτός αν τα κοντέινερ χρειάζονται άλλη διεύθυνση για ένα τοπικό μοντέλο. Τα απομακρυσμένα σημεία πρόσβασης συνήθως χρησιμοποιούν την ίδια βασική διεύθυνση.",
  "the name the endpoint knows it by":
    "το όνομα με το οποίο το ξέρει το σημείο πρόσβασης",
  "API key, if the endpoint needs one":
    "κλειδί API, αν το χρειάζεται το σημείο πρόσβασης",
  "Free and private. ArkAgent downloads a model once and runs it here; it works without internet and needs no account or key.":
    "Δωρεάν και ιδιωτικό. Το ArkAgent κατεβάζει ένα μοντέλο μία φορά και το τρέχει εδώ· λειτουργεί χωρίς internet και δεν χρειάζεται λογαριασμό ή κλειδί.",
  "ArkAgent's server": "Ο διακομιστής του ArkAgent",
  "Nothing to download. Answers come from a larger model that ArkAgent runs for you.":
    "Χωρίς λήψη. Οι απαντήσεις έρχονται από ένα μεγαλύτερο μοντέλο που τρέχει το ArkAgent για εσάς.",
  "Arrives with your ArkAgent account.":
    "Έρχεται με τον λογαριασμό σας στο ArkAgent.",
  "Use an OpenAI API key.": "Με κλειδί API της OpenAI.",
  "Use an Anthropic API key.": "Με κλειδί API της Anthropic.",
  "A Claude.ai plan cannot be used here. Use an API key from the Anthropic Console; it is billed to you by Anthropic.":
    "Μια συνδρομή Claude.ai δεν μπορεί να χρησιμοποιηθεί εδώ. Χρησιμοποιήστε κλειδί API από το Anthropic Console· η χρέωση γίνεται σε εσάς από την Anthropic.",
  "Use a Google AI Studio key or sign in for Gemini API access.":
    "Με κλειδί του Google AI Studio ή με σύνδεση για πρόσβαση στο Gemini API.",
  "Use an xAI API key or sign in to your xAI account.":
    "Με κλειδί API της xAI ή με σύνδεση στον λογαριασμό σας xAI.",
  "Any OpenAI-compatible endpoint":
    "Οποιοδήποτε σημείο πρόσβασης συμβατό με OpenAI",
  "Azure, Bedrock, Mistral, DeepSeek, Ollama, vLLM or your own.":
    "Azure, Bedrock, Mistral, DeepSeek, Ollama, vLLM ή δικό σας.",
  "Stop the download and choose another AI":
    "Διακοπή της λήψης και επιλογή άλλου AI",
  "Stopping the download…": "Η λήψη διακόπτεται…",
  "{size} of a model download that did not finish is kept on this computer. Choose “On this computer” again and it continues from there, or delete it to free the space.":
    "{size} από λήψη μοντέλου που δεν ολοκληρώθηκε έχουν κρατηθεί σε αυτόν τον υπολογιστή. Επιλέξτε ξανά «Σε αυτόν τον υπολογιστή» και συνεχίζει από εκεί, ή διαγράψτε τα για να ελευθερωθεί ο χώρος.",
  "Delete the unfinished download": "Διαγραφή της ημιτελούς λήψης",
  "ArkAgent could not delete the unfinished download. Close other programs and try again.":
    "Το ArkAgent δεν μπόρεσε να διαγράψει την ημιτελή λήψη. Κλείστε άλλα προγράμματα και δοκιμάστε ξανά.",
  "Get a {name} API key": "Πάρτε ένα κλειδί API του {name}",
  "What this means": "Τι σημαίνει αυτό",
  "Could not open your browser. Try the link again or open {href} manually. ({failure})":
    "Δεν ήταν δυνατό να ανοίξει ο περιηγητής σας. Δοκιμάστε ξανά τον σύνδεσμο ή ανοίξτε το {href} μόνοι σας. ({failure})",
  "Download progress": "Πρόοδος λήψης",
  "{downloaded} of {total}": "{downloaded} από {total}",
  "Front desk": "Υποδοχή",
  "What is 17 times 23?": "Πόσο κάνει 17 επί 23;",
  "The model is on this computer.": "Το μοντέλο είναι σε αυτόν τον υπολογιστή.",
  "Downloading the model. This happens once.":
    "Λήψη του μοντέλου. Γίνεται μία φορά.",
  "Checking the software ArkAgent needs.":
    "Έλεγχος του λογισμικού που χρειάζεται το ArkAgent.",
  "The model could not be downloaded.": "Δεν ήταν δυνατή η λήψη του μοντέλου.",
  "ArkAgent could not cancel the pending provider sign-in.":
    "Το ArkAgent δεν μπόρεσε να ακυρώσει τη σύνδεση με τον πάροχο που εκκρεμεί.",
  "ArkAgent could not reach the digital employee it just set up.":
    "Το ArkAgent δεν μπόρεσε να επικοινωνήσει με τον ψηφιακό υπάλληλο που μόλις ρύθμισε.",
  "The digital employee refused ArkAgent's own request. Stop ArkAgent and start it again.":
    "Ο ψηφιακός υπάλληλος αρνήθηκε το αίτημα του ίδιου του ArkAgent. Σταματήστε το ArkAgent και ξεκινήστε το ξανά.",
  "The digital employee could not answer.":
    "Ο ψηφιακός υπάλληλος δεν μπόρεσε να απαντήσει.",
  "ArkAgent cannot find the Mastra digital employee it just set up. Stop ArkAgent and start it again.":
    "Το ArkAgent δεν βρίσκει τον ψηφιακό υπάλληλο Mastra που μόλις ρύθμισε. Σταματήστε το ArkAgent και ξεκινήστε το ξανά.",
  "The digital employee started answering and then stopped. Its own record of what happened is below.":
    "Ο ψηφιακός υπάλληλος άρχισε να απαντά και μετά σταμάτησε. Το δικό του αρχείο για το τι έγινε είναι παρακάτω.",
  "ArkAgent cannot find the digital employee it just set up. Stop ArkAgent and start it again.":
    "Το ArkAgent δεν βρίσκει τον ψηφιακό υπάλληλο που μόλις ρύθμισε. Σταματήστε το ArkAgent και ξεκινήστε το ξανά.",
  "That key was refused. Go back and connect the model again, either by signing in or with a different key.":
    "Αυτό το κλειδί απορρίφθηκε. Επιστρέψτε και συνδέστε ξανά το μοντέλο, είτε με σύνδεση είτε με άλλο κλειδί.",
  "That account has no credit left with the model provider, so the digital employee cannot answer yet.":
    "Αυτός ο λογαριασμός δεν έχει υπόλοιπο στον πάροχο του μοντέλου, οπότε ο ψηφιακός υπάλληλος δεν μπορεί ακόμη να απαντήσει.",
  "The model provider is asking ArkAgent to slow down. Wait a minute and ask again.":
    "Ο πάροχος του μοντέλου ζητά από το ArkAgent να επιβραδύνει. Περιμένετε ένα λεπτό και ρωτήστε ξανά.",
  "That account cannot use the model that was chosen. Go back and choose another one.":
    "Αυτός ο λογαριασμός δεν μπορεί να χρησιμοποιήσει το μοντέλο που επιλέχθηκε. Επιστρέψτε και επιλέξτε άλλο.",
  "The digital employee could not reach the model provider. Check this machine's internet connection and ask again.":
    "Ο ψηφιακός υπάλληλος δεν μπόρεσε να επικοινωνήσει με τον πάροχο του μοντέλου. Ελέγξτε τη σύνδεση internet αυτού του υπολογιστή και ρωτήστε ξανά.",
  "ArkAgent {value1} does not include {published}.":
    "Το ArkAgent {value1} δεν περιλαμβάνει το {published}.",
  "Connection status request returned HTTP {value1}.":
    "Το αίτημα κατάστασης σύνδεσης επέστρεψε HTTP {value1}.",
  "Connection status response was invalid.":
    "Η απάντηση κατάστασης σύνδεσης δεν ήταν έγκυρη.",
  "Connection status response contained an unsupported failure.":
    "Η απάντηση κατάστασης σύνδεσης περιείχε αποτυχία που δεν υποστηρίζεται.",
  "This operation is too large for native approval. Ask the digital employee for a smaller edit or command.":
    "Αυτή η ενέργεια είναι πολύ μεγάλη για έγκριση στον υπολογιστή. Ζητήστε από τον ψηφιακό υπάλληλο μικρότερη αλλαγή ή εντολή.",
  "The local ArkAgent window is closed.":
    "Το τοπικό παράθυρο του ArkAgent είναι κλειστό.",
  "The local owner denied this operation.":
    "Ο κάτοχος του υπολογιστή αρνήθηκε αυτή την ενέργεια.",
  "No folder was approved.": "Δεν εγκρίθηκε φάκελος.",
  "Allow folder access?": "Να επιτραπεί η πρόσβαση στον φάκελο;",
  "Allow this file change?": "Να επιτραπεί αυτή η αλλαγή αρχείου;",
  "This command may edit or delete files in the approved folder. Commands cannot be undone automatically.":
    "Αυτή η εντολή μπορεί να αλλάξει ή να διαγράψει αρχεία στον εγκεκριμένο φάκελο. Οι εντολές δεν αναιρούνται αυτόματα.",
  "The approved folder stays read-only. The command can write only to its temporary workspace.":
    "Ο εγκεκριμένος φάκελος μένει μόνο για ανάγνωση. Η εντολή μπορεί να γράψει μόνο στον προσωρινό χώρο εργασίας της.",
  "Allow this command?": "Να επιτραπεί αυτή η εντολή;",
  "Could not identify the {value1} runtime selector ({value2}). Choose an explicit context or connection and try again.":
    "Δεν ήταν δυνατό να αναγνωριστεί ο επιλογέας του περιβάλλοντος {value1} ({value2}). Επιλέξτε συγκεκριμένο context ή σύνδεση και δοκιμάστε ξανά.",
  "The container runtime returned an invalid selector.":
    "Το περιβάλλον κοντέινερ επέστρεψε μη έγκυρο επιλογέα.",
  "The container runtime did not identify one connection. Choose an explicit context or connection and try again.":
    "Το περιβάλλον κοντέινερ δεν αναγνώρισε μία σύνδεση. Επιλέξτε συγκεκριμένο context ή σύνδεση και δοκιμάστε ξανά.",
  "The original {value1} runtime is not answering. Start it and try again.":
    "Το αρχικό περιβάλλον {value1} δεν απαντά. Ξεκινήστε το και δοκιμάστε ξανά.",
  "Use a named container context or connection for this endpoint.":
    "Χρησιμοποιήστε ένα ονομασμένο context ή σύνδεση κοντέινερ για αυτό το σημείο πρόσβασης.",
  "Use a named container context or connection; credentials cannot be retained in an endpoint selector.":
    "Χρησιμοποιήστε ένα ονομασμένο context ή σύνδεση κοντέινερ· τα διαπιστευτήρια δεν μπορούν να κρατηθούν σε επιλογέα σημείου πρόσβασης.",
  "No container engine yet.": "Δεν υπάρχει ακόμη μηχανή κοντέινερ.",
  "ArkAgent setting names and values must not contain line breaks.":
    "Τα ονόματα και οι τιμές ρυθμίσεων του ArkAgent δεν πρέπει να περιέχουν αλλαγές γραμμής.",
  "Enter a valid http:// or https:// address for the agent endpoint.":
    "Εισαγάγετε έγκυρη διεύθυνση http:// ή https:// για το σημείο πρόσβασης του πράκτορα.",
  "Native folder approval is not wired.":
    "Η έγκριση φακέλου στον υπολογιστή δεν είναι συνδεδεμένη.",
  "Native write approval is not wired.":
    "Η έγκριση εγγραφής στον υπολογιστή δεν είναι συνδεδεμένη.",
  "Native command approval is not wired.":
    "Η έγκριση εντολής στον υπολογιστή δεν είναι συνδεδεμένη.",
  "Host access is stopped.": "Η πρόσβαση στον υπολογιστή έχει σταματήσει.",
  "Too many host operations are already waiting.":
    "Πάρα πολλές ενέργειες στον υπολογιστή περιμένουν ήδη.",
  "That digital employee already has a host operation in progress.":
    "Αυτός ο ψηφιακός υπάλληλος έχει ήδη μια ενέργεια στον υπολογιστή σε εξέλιξη.",
  "Host operation approval expired.":
    "Η έγκριση της ενέργειας στον υπολογιστή έληξε.",
  "Host operation was canceled.": "Η ενέργεια στον υπολογιστή ακυρώθηκε.",
  "Host operation replay was refused.":
    "Η επανάληψη της ενέργειας στον υπολογιστή απορρίφθηκε.",
  "Host operation was canceled before the folder was granted.":
    "Η ενέργεια στον υπολογιστή ακυρώθηκε πριν δοθεί ο φάκελος.",
  "Host path is not a directory.":
    "Η διαδρομή στον υπολογιστή δεν είναι φάκελος.",
  "Host read missing a relative path.":
    "Η ανάγνωση στον υπολογιστή δεν έχει σχετική διαδρομή.",
  "Host path is not a file.": "Η διαδρομή στον υπολογιστή δεν είναι αρχείο.",
  "Host write missing a relative path.":
    "Η εγγραφή στον υπολογιστή δεν έχει σχετική διαδρομή.",
  "Host write missing content.":
    "Η εγγραφή στον υπολογιστή δεν έχει περιεχόμενο.",
  "Host command missing command text.":
    "Η εντολή στον υπολογιστή δεν έχει κείμενο εντολής.",
  "Host command was empty.": "Η εντολή στον υπολογιστή ήταν κενή.",
  "Host grant is unknown on this device.":
    "Η άδεια στον υπολογιστή είναι άγνωστη σε αυτή τη συσκευή.",
  "Host grant was revoked.": "Η άδεια στον υπολογιστή ανακλήθηκε.",
  "Host grant is bound to a different digital employee or actor.":
    "Η άδεια στον υπολογιστή ανήκει σε άλλον ψηφιακό υπάλληλο ή χρήστη.",
  "Host access was stopped before execution.":
    "Η πρόσβαση στον υπολογιστή σταμάτησε πριν από την εκτέλεση.",
  "Host grant was revoked before execution.":
    "Η άδεια στον υπολογιστή ανακλήθηκε πριν από την εκτέλεση.",
  "Host operation was stopped before it could start.":
    "Η ενέργεια στον υπολογιστή σταμάτησε πριν ξεκινήσει.",
  "Could not capture host stdout.":
    "Δεν ήταν δυνατή η λήψη της κανονικής εξόδου.",
  "Could not capture host stderr.":
    "Δεν ήταν δυνατή η λήψη της εξόδου σφαλμάτων.",
  "Host operation timed out and was stopped.":
    "Η ενέργεια στον υπολογιστή ξεπέρασε τον χρόνο και σταμάτησε.",
  "Host stdout reader panicked.": "Η ανάγνωση της κανονικής εξόδου απέτυχε.",
  "Host stderr reader panicked.": "Η ανάγνωση της εξόδου σφαλμάτων απέτυχε.",
  "Host access base URL is required.":
    "Απαιτείται η βασική διεύθυνση URL πρόσβασης στον υπολογιστή.",
  "Host access token is required.":
    "Απαιτείται το διακριτικό πρόσβασης στον υπολογιστή.",
  "Host access container image is required.":
    "Απαιτείται η εικόνα κοντέινερ για την πρόσβαση στον υπολογιστή.",
  "Local host access is not configured.":
    "Η τοπική πρόσβαση στον υπολογιστή δεν έχει ρυθμιστεί.",
  "The desktop lost its host access connection.":
    "Η εφαρμογή υπολογιστή έχασε τη σύνδεση πρόσβασης.",
  "The host operation timed out and was stopped.":
    "Η ενέργεια στον υπολογιστή ξεπέρασε τον χρόνο και σταμάτησε.",
  "The host operation produced too much output and was stopped.":
    "Η ενέργεια στον υπολογιστή έβγαλε υπερβολικά πολλή έξοδο και σταμάτησε.",
  "The local sandbox could not complete the operation.":
    "Το τοπικό απομονωμένο περιβάλλον δεν μπόρεσε να ολοκληρώσει την ενέργεια.",
  "The local file operation failed.": "Η τοπική ενέργεια αρχείου απέτυχε.",
  "The requested path is outside the approved folder.":
    "Η διαδρομή που ζητήθηκε είναι έξω από τον εγκεκριμένο φάκελο.",
  "The requested path is unavailable.":
    "Η διαδρομή που ζητήθηκε δεν είναι διαθέσιμη.",
  "That folder cannot be granted to a digital employee.":
    "Αυτός ο φάκελος δεν μπορεί να δοθεί σε ψηφιακό υπάλληλο.",
  "Host operation missing grant id.":
    "Η ενέργεια στον υπολογιστή δεν έχει αναγνωριστικό άδειας.",
  "The filesystem root cannot be granted.":
    "Η ρίζα του συστήματος αρχείων δεν μπορεί να δοθεί.",
  "Host path escaped the approved folder.":
    "Η διαδρομή βγήκε έξω από τον εγκεκριμένο φάκελο.",
  "Host write has no parent directory.": "Η εγγραφή δεν έχει γονικό φάκελο.",
  "Host write escaped the approved folder.":
    "Η εγγραφή βγήκε έξω από τον εγκεκριμένο φάκελο.",
  "Host write target escaped through a link.":
    "Ο στόχος της εγγραφής βγήκε έξω μέσω συνδέσμου.",
  "Host path must be relative.": "Η διαδρομή πρέπει να είναι σχετική.",
  "Host path cannot traverse upward.":
    "Η διαδρομή δεν μπορεί να ανεβαίνει σε γονικό φάκελο.",
  "Host path is unavailable.": "Η διαδρομή δεν είναι διαθέσιμη.",
  "Host operation output exceeded {limit} bytes.":
    "Η έξοδος της ενέργειας ξεπέρασε τα {limit} byte.",
  "Host operation returned non-UTF-8 output.":
    "Η ενέργεια επέστρεψε έξοδο που δεν είναι UTF-8.",
  "ArkAgent could not start the installer for the software it needs.":
    "Το ArkAgent δεν μπόρεσε να ξεκινήσει το πρόγραμμα εγκατάστασης για το λογισμικό που χρειάζεται.",
  "ArkAgent could not find a free port to run the model on.":
    "Το ArkAgent δεν βρήκε ελεύθερη θύρα για να εκτελέσει το μοντέλο.",
  "ArkAgent could not start the model on this computer.":
    "Το ArkAgent δεν μπόρεσε να ξεκινήσει το μοντέλο σε αυτόν τον υπολογιστή.",
  "ArkAgent does not know that model.":
    "Το ArkAgent δεν γνωρίζει αυτό το μοντέλο.",
  "ArkAgent could not save a note about the model it downloaded.":
    "Το ArkAgent δεν μπόρεσε να αποθηκεύσει σημείωση για το μοντέλο που κατέβασε.",
  "ArkAgent is already starting or finishing a cancelled startup. Wait for it to finish, then try again.":
    "Το ArkAgent ήδη ξεκινά ή ολοκληρώνει μια ακυρωμένη εκκίνηση. Περιμένετε να τελειώσει και δοκιμάστε ξανά.",
  "ArkAgent startup was cancelled by Stop. Start again when you are ready.":
    "Η εκκίνηση του ArkAgent ακυρώθηκε με Διακοπή. Ξεκινήστε ξανά όταν είστε έτοιμοι.",
  "ArkAgent installed the container software, but the engine is not answering. Try again.":
    "Το ArkAgent εγκατέστησε το λογισμικό κοντέινερ, αλλά η μηχανή δεν απαντά. Δοκιμάστε ξανά.",
  "ArkAgent installed Compose, but the container engine is not answering. Try again.":
    "Το ArkAgent εγκατέστησε το Compose, αλλά η μηχανή κοντέινερ δεν απαντά. Δοκιμάστε ξανά.",
  "Preparing the local runtime.":
    "Προετοιμασία του τοπικού περιβάλλοντος εκτέλεσης.",
  "Installing the app's packages.": "Εγκατάσταση των πακέτων της εφαρμογής.",
  "Downloading and unpacking the software ({value1} of {value2} parts done).":
    "Λήψη και αποσυμπίεση του λογισμικού (έτοιμα {value1} από {value2} μέρη).",
  "Stop ArkAgent before changing its local installation.":
    "Σταματήστε το ArkAgent πριν αλλάξετε την τοπική του εγκατάσταση.",
  "Local software is already installed.":
    "Το τοπικό λογισμικό είναι ήδη εγκατεστημένο.",
  "Checking which local software to download.":
    "Έλεγχος του τοπικού λογισμικού για λήψη.",
  "Preparing the app's dependencies.":
    "Προετοιμασία των εξαρτήσεων της εφαρμογής.",
  "The app's dependencies are installed.":
    "Οι εξαρτήσεις της εφαρμογής εγκαταστάθηκαν.",
  "Local software is downloaded ({value1}/{value2}).":
    "Το τοπικό λογισμικό κατέβηκε ({value1}/{value2}).",
  "Local software is installed. Continue to sign in.":
    "Το τοπικό λογισμικό εγκαταστάθηκε. Συνεχίστε στη σύνδεση.",
  "The local installation did not finish. Try again.":
    "Η τοπική εγκατάσταση δεν ολοκληρώθηκε. Δοκιμάστε ξανά.",
  "ArkAgent could not check the software it runs on. Try again.":
    "Το ArkAgent δεν μπόρεσε να ελέγξει το λογισμικό στο οποίο εκτελείται. Δοκιμάστε ξανά.",
  "ArkAgent could not start its container service.":
    "Το ArkAgent δεν μπόρεσε να ξεκινήσει την υπηρεσία κοντέινερ.",
  "Looking for the software ArkAgent runs on.":
    "Αναζήτηση του λογισμικού στο οποίο εκτελείται το ArkAgent.",
  "ArkAgent could not install the software it needs. Try again.":
    "Το ArkAgent δεν μπόρεσε να εγκαταστήσει το λογισμικό που χρειάζεται. Δοκιμάστε ξανά.",
  "Preparing the engine machine.": "Προετοιμασία της εικονικής μηχανής.",
  "Starting the engine machine.": "Εκκίνηση της εικονικής μηχανής.",
  "Waiting for the engine to answer.": "Αναμονή να απαντήσει η μηχανή.",
  "ArkAgent set up the software it runs on, but it is still not answering. Try again.":
    "Το ArkAgent ρύθμισε το λογισμικό στο οποίο εκτελείται, αλλά ακόμη δεν απαντά. Δοκιμάστε ξανά.",
  "The container engine is answering.": "Η μηχανή κοντέινερ απαντά.",
  "ArkAgent is quitting. Start it again to continue.":
    "Το ArkAgent κλείνει. Ξεκινήστε το ξανά για να συνεχίσετε.",
  "Checking the ArkAgent release.": "Έλεγχος της έκδοσης του ArkAgent.",
  "Downloading ArkAgent {version}.": "Λήψη του ArkAgent {version}.",
  "Device control on Windows needs the Node that comes with ArkAgent, and it is missing from this installation. Install ArkAgent again to repair it.":
    "Ο έλεγχος συσκευής στα Windows χρειάζεται το Node που συνοδεύει το ArkAgent, και λείπει από αυτή την εγκατάσταση. Εγκαταστήστε ξανά το ArkAgent για να επιδιορθωθεί.",
  "This installation of ArkAgent does not include the part that drives your browser. Update ArkAgent and try again.":
    "Αυτή η εγκατάσταση του ArkAgent δεν περιλαμβάνει το μέρος που χειρίζεται τον περιηγητή σας. Ενημερώστε το ArkAgent και δοκιμάστε ξανά.",
  "Finish installing ArkAgent's local software before signing in or starting. Return to Install and try again.":
    "Ολοκληρώστε την εγκατάσταση του τοπικού λογισμικού του ArkAgent πριν συνδεθείτε ή ξεκινήσετε. Επιστρέψτε στην Εγκατάσταση και δοκιμάστε ξανά.",
  "The completed installation record is unavailable.":
    "Το αρχείο της ολοκληρωμένης εγκατάστασης δεν είναι διαθέσιμο.",
  "ArkAgent could not remember this installation for next time.":
    "Το ArkAgent δεν μπόρεσε να θυμηθεί αυτή την εγκατάσταση για την επόμενη φορά.",
  "The provider returned an unreadable sign-in response.":
    "Ο πάροχος επέστρεψε μη αναγνώσιμη απάντηση σύνδεσης.",
  "The provider omitted {field} from its sign-in response.":
    "Ο πάροχος παρέλειψε το {field} από την απάντηση σύνδεσης.",
  "Google sign-in needs this ArkAgent build's registered desktop OAuth client. Use an API key until it is configured.":
    "Η σύνδεση Google χρειάζεται τον καταχωρισμένο πελάτη OAuth υπολογιστή αυτής της έκδοσης του ArkAgent. Χρησιμοποιήστε κλειδί API μέχρι να ρυθμιστεί.",
  "Google sign-in needs a Google Cloud quota project with the Gemini API enabled.":
    "Η σύνδεση Google χρειάζεται ένα έργο ορίων Google Cloud με ενεργοποιημένο το Gemini API.",
  "That provider does not support this sign-in flow.":
    "Αυτός ο πάροχος δεν υποστηρίζει αυτόν τον τρόπο σύνδεσης.",
  "Sign-in was canceled.": "Η σύνδεση ακυρώθηκε.",
  "That sign-in is no longer active.": "Αυτή η σύνδεση δεν είναι πλέον ενεργή.",
  "That sign-in is already being completed.":
    "Αυτή η σύνδεση ήδη ολοκληρώνεται.",
  "Sign-in callback timed out.": "Η επιστροφή της σύνδεσης ξεπέρασε τον χρόνο.",
  "Incomplete sign-in callback.": "Ελλιπής επιστροφή σύνδεσης.",
  "Sign-in callback is too large.":
    "Η επιστροφή της σύνδεσης είναι πολύ μεγάλη.",
  "Invalid sign-in callback.": "Μη έγκυρη επιστροφή σύνδεσης.",
  "Google did not return an authorization code.":
    "Η Google δεν επέστρεψε κωδικό εξουσιοδότησης.",
  "Google sign-in timed out. Try signing in again.":
    "Η σύνδεση Google ξεπέρασε τον χρόνο. Δοκιμάστε να συνδεθείτε ξανά.",
  "The provider did not return a token expiry.":
    "Ο πάροχος δεν επέστρεψε λήξη διακριτικού.",
  "The saved provider sign-in is unavailable. Sign in again.":
    "Η αποθηκευμένη σύνδεση με τον πάροχο δεν είναι διαθέσιμη. Συνδεθείτε ξανά.",
  "The saved provider sign-in is unreadable. Sign in again.":
    "Η αποθηκευμένη σύνδεση με τον πάροχο δεν διαβάζεται. Συνδεθείτε ξανά.",
  "The saved sign-in does not match this provider. Sign in again.":
    "Η αποθηκευμένη σύνδεση δεν αντιστοιχεί σε αυτόν τον πάροχο. Συνδεθείτε ξανά.",
  "The provider credential directory must be a plain directory.":
    "Ο φάκελος διαπιστευτηρίων του παρόχου πρέπει να είναι απλός φάκελος.",
  "The provider credential directory cannot be redirected.":
    "Ο φάκελος διαπιστευτηρίων του παρόχου δεν μπορεί να ανακατευθυνθεί.",
  "Invalid credential lock directory.":
    "Μη έγκυρος φάκελος κλειδώματος διαπιστευτηρίων.",
  "Invalid credential lock file.":
    "Μη έγκυρο αρχείο κλειδώματος διαπιστευτηρίων.",
  "Credential lock is not private.":
    "Το κλείδωμα διαπιστευτηρίων δεν είναι ιδιωτικό.",
  "Credential lock cannot be redirected.":
    "Το κλείδωμα διαπιστευτηρίων δεν μπορεί να ανακατευθυνθεί.",
  "ArkAgent could not remove an old ChatGPT sign-in. Delete the .langchain folder in the deployment folder and try again.":
    "Το ArkAgent δεν μπόρεσε να αφαιρέσει μια παλιά σύνδεση ChatGPT. Διαγράψτε τον φάκελο .langchain στον φάκελο της εγκατάστασης και δοκιμάστε ξανά.",
  "ArkAgent could not remove an old sign-in from its settings.":
    "Το ArkAgent δεν μπόρεσε να αφαιρέσει μια παλιά σύνδεση από τις ρυθμίσεις του.",
  "That saved endpoint key is unavailable for this address. Enter its API key again.":
    "Αυτό το αποθηκευμένο κλειδί σημείου πρόσβασης δεν είναι διαθέσιμο για αυτή τη διεύθυνση. Εισαγάγετε ξανά το κλειδί API.",
  "ArkAgent could not prepare the endpoint key for saving.":
    "Το ArkAgent δεν μπόρεσε να προετοιμάσει το κλειδί σημείου πρόσβασης για αποθήκευση.",
  "ArkAgent could not record the saved connections. Your previous settings are kept; try Start again.":
    "Το ArkAgent δεν μπόρεσε να καταγράψει τις αποθηκευμένες συνδέσεις. Οι προηγούμενες ρυθμίσεις σας διατηρούνται· δοκιμάστε ξανά Εκκίνηση.",
  "ArkAgent could not write its settings.":
    "Το ArkAgent δεν μπόρεσε να γράψει τις ρυθμίσεις του.",
  "Compose config exited with {value1}. Output omitted because it can contain credentials.":
    "Η ρύθμιση του Compose τερμάτισε με {value1}. Η έξοδος παραλείπεται γιατί μπορεί να περιέχει διαπιστευτήρια.",
  "Volume inventory exited with {value1}.":
    "Η καταγραφή τόμων τερμάτισε με {value1}.",
  "Volume inventory was not valid UTF-8.":
    "Η καταγραφή τόμων δεν ήταν έγκυρο UTF-8.",
  "ArkAgent could not verify whether this installation has saved database data. No encryption key was created. Check the selected container engine and Compose configuration, then try again.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει αν αυτή η εγκατάσταση έχει αποθηκευμένα δεδομένα βάσης. Δεν δημιουργήθηκε κλειδί κρυπτογράφησης. Ελέγξτε την επιλεγμένη μηχανή κοντέινερ και τη ρύθμιση του Compose και δοκιμάστε ξανά.",
  "Compose config did not return valid JSON.":
    "Η ρύθμιση του Compose δεν επέστρεψε έγκυρο JSON.",
  "Database volume inspection exited with {value1}. Output omitted because it can contain credentials.":
    "Ο έλεγχος του τόμου της βάσης τερμάτισε με {value1}. Η έξοδος παραλείπεται γιατί μπορεί να περιέχει διαπιστευτήρια.",
  "Database volume inspection did not return valid JSON.":
    "Ο έλεγχος του τόμου της βάσης δεν επέστρεψε έγκυρο JSON.",
  "ArkAgent could not check what still uses the leftover database. Nothing was removed.":
    "Το ArkAgent δεν μπόρεσε να ελέγξει τι χρησιμοποιεί ακόμη την παλιά βάση δεδομένων. Δεν αφαιρέθηκε τίποτα.",
  "Container listing exited with {value1}. Output omitted because it can contain credentials.":
    "Η λίστα κοντέινερ τερμάτισε με {value1}. Η έξοδος παραλείπεται γιατί μπορεί να περιέχει διαπιστευτήρια.",
  "Something other than this ArkAgent installation still uses the leftover database, so it was not deleted. Nothing was removed. Stop whatever uses it, then try again.":
    "Κάτι άλλο εκτός από αυτή την εγκατάσταση του ArkAgent χρησιμοποιεί ακόμη την παλιά βάση δεδομένων, οπότε δεν διαγράφηκε. Δεν αφαιρέθηκε τίποτα. Σταματήστε ό,τι τη χρησιμοποιεί και δοκιμάστε ξανά.",
  "ArkAgent could not remove the previous installation's database service. Nothing else was removed.":
    "Το ArkAgent δεν μπόρεσε να αφαιρέσει την υπηρεσία βάσης δεδομένων της προηγούμενης εγκατάστασης. Δεν αφαιρέθηκε τίποτα άλλο.",
  "Container removal exited with {value1}. Output omitted because it can contain credentials.":
    "Η αφαίρεση του κοντέινερ τερμάτισε με {value1}. Η έξοδος παραλείπεται γιατί μπορεί να περιέχει διαπιστευτήρια.",
  "The leftover database no longer matches the volume you confirmed, or ArkAgent could not verify that it owns the volume. Nothing was removed. Try Start again.":
    "Η παλιά βάση δεδομένων δεν αντιστοιχεί πλέον στον τόμο που επιβεβαιώσατε, ή το ArkAgent δεν μπόρεσε να επαληθεύσει ότι του ανήκει. Δεν αφαιρέθηκε τίποτα. Δοκιμάστε ξανά Εκκίνηση.",
  "ArkAgent could not reset the leftover database. Nothing else was removed.":
    "Το ArkAgent δεν μπόρεσε να επαναφέρει την παλιά βάση δεδομένων. Δεν αφαιρέθηκε τίποτα άλλο.",
  "ArkAgent could not reset the leftover database. It may still be attached to a container. Nothing else was removed; stop the installation using it before trying again.":
    "Το ArkAgent δεν μπόρεσε να επαναφέρει την παλιά βάση δεδομένων. Μπορεί να είναι ακόμη συνδεδεμένη σε κοντέινερ. Δεν αφαιρέθηκε τίποτα άλλο· σταματήστε την εγκατάσταση που τη χρησιμοποιεί πριν δοκιμάσετε ξανά.",
  "Volume removal exited with {value1}. Output omitted because it can contain credentials.":
    "Η αφαίρεση του τόμου τερμάτισε με {value1}. Η έξοδος παραλείπεται γιατί μπορεί να περιέχει διαπιστευτήρια.",
  "Compose did not resolve a named volume for Postgres data.":
    "Το Compose δεν βρήκε ονομασμένο τόμο για τα δεδομένα του Postgres.",
  "ArkAgent could not read the digital employee's local port.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει την τοπική θύρα του ψηφιακού υπαλλήλου.",
  "The digital employee's local port setting is invalid. Try Start again.":
    "Η ρύθμιση τοπικής θύρας του ψηφιακού υπαλλήλου δεν είναι έγκυρη. Δοκιμάστε ξανά Εκκίνηση.",
  "ArkAgent could not read the deployment's Compose settings.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει τις ρυθμίσεις Compose της εγκατάστασης.",
  "Compose returned unreadable deployment settings.":
    "Το Compose επέστρεψε μη αναγνώσιμες ρυθμίσεις εγκατάστασης.",
  "ArkAgent could not prepare its local port settings.":
    "Το ArkAgent δεν μπόρεσε να προετοιμάσει τις ρυθμίσεις τοπικών θυρών.",
  "The selected installation has no Compose file.":
    "Η επιλεγμένη εγκατάσταση δεν έχει αρχείο Compose.",
  "ArkAgent could not check which software to install.":
    "Το ArkAgent δεν μπόρεσε να ελέγξει ποιο λογισμικό να εγκαταστήσει.",
  "This deployment does not identify the software ArkAgent needs to install.":
    "Αυτή η εγκατάσταση δεν ορίζει το λογισμικό που χρειάζεται να εγκαταστήσει το ArkAgent.",
  "ArkAgent could not verify its Windows host process ownership.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει ότι του ανήκουν οι διεργασίες του στα Windows.",
  "ArkAgent could not read its recorded host processes.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει τις καταγεγραμμένες διεργασίες του.",
  "ArkAgent could not record its host processes.":
    "Το ArkAgent δεν μπόρεσε να καταγράψει τις διεργασίες του.",
  "ArkAgent could not verify its Windows replacement process ownership.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει ότι του ανήκει η διεργασία αντικατάστασης στα Windows.",
  "ArkAgent could not verify its host process ownership.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει ότι του ανήκουν οι διεργασίες του.",
  "ArkAgent could not inspect a held host process.":
    "Το ArkAgent δεν μπόρεσε να εξετάσει μια διεργασία που κρατείται.",
  "ArkAgent could not verify a held host process.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει μια διεργασία που κρατείται.",
  "ArkAgent could not stop one of its host processes.":
    "Το ArkAgent δεν μπόρεσε να σταματήσει μία από τις διεργασίες του.",
  "ArkAgent could not verify its recorded host processes.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει τις καταγεγραμμένες διεργασίες του.",
  "ArkAgent could not verify one of its recorded host processes.":
    "Το ArkAgent δεν μπόρεσε να επαληθεύσει μία από τις καταγεγραμμένες διεργασίες του.",
  "ArkAgent could not remove its recorded host processes.":
    "Το ArkAgent δεν μπόρεσε να αφαιρέσει τις καταγεγραμμένες διεργασίες του.",
  "ArkAgent could not inspect or stop its host processes.":
    "Το ArkAgent δεν μπόρεσε να εξετάσει ή να σταματήσει τις διεργασίες του.",
  "ArkAgent could not inspect its Windows host processes.":
    "Το ArkAgent δεν μπόρεσε να εξετάσει τις διεργασίες του στα Windows.",
  "ArkAgent could not inspect its Compose services.":
    "Το ArkAgent δεν μπόρεσε να εξετάσει τις υπηρεσίες Compose.",
  "Port {port} for the {name} became unavailable. Try Start again so ArkAgent can choose another local port.":
    "Η θύρα {port} για το {name} δεν είναι πλέον διαθέσιμη. Δοκιμάστε ξανά Εκκίνηση ώστε το ArkAgent να επιλέξει άλλη τοπική θύρα.",
  "No complete lines were available in the tail of {name}.log.":
    "Δεν υπήρχαν πλήρεις γραμμές στο τέλος του {name}.log.",
  "ArkAgent could not finish starting. Try Start again, or share the details below for help.":
    "Το ArkAgent δεν μπόρεσε να ολοκληρώσει την εκκίνηση. Δοκιμάστε ξανά Εκκίνηση ή στείλτε τις παρακάτω λεπτομέρειες για βοήθεια.",
  "ArkAgent could not finish stopping. Try Stop ArkAgent again.":
    "Το ArkAgent δεν μπόρεσε να ολοκληρώσει τη διακοπή. Δοκιμάστε ξανά Διακοπή του ArkAgent.",
  "ArkAgent could not read its settings.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει τις ρυθμίσεις του.",
  "ArkAgent could not access its credential cache. Restart ArkAgent and try again.":
    "Το ArkAgent δεν μπόρεσε να έχει πρόσβαση στη μνήμη διαπιστευτηρίων. Επανεκκινήστε το ArkAgent και δοκιμάστε ξανά.",
  "ArkAgent could not save your sign-in details to this computer's protected storage.":
    "Το ArkAgent δεν μπόρεσε να αποθηκεύσει τα στοιχεία σύνδεσής σας στον προστατευμένο χώρο αυτού του υπολογιστή.",
  "ArkAgent could not read your sign-in details from this computer's protected storage.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει τα στοιχεία σύνδεσής σας από τον προστατευμένο χώρο αυτού του υπολογιστή.",
  "ArkAgent could not save your sign-in details on this computer.":
    "Το ArkAgent δεν μπόρεσε να αποθηκεύσει τα στοιχεία σύνδεσής σας σε αυτόν τον υπολογιστή.",
  "ArkAgent could not read your saved sign-in details on this computer.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει τα αποθηκευμένα στοιχεία σύνδεσής σας σε αυτόν τον υπολογιστή.",
  "ArkAgent could not remove a saved credential on this computer.":
    "Το ArkAgent δεν μπόρεσε να αφαιρέσει ένα αποθηκευμένο διαπιστευτήριο σε αυτόν τον υπολογιστή.",
  "ArkAgent could not access the place it keeps your sign-in details.":
    "Το ArkAgent δεν μπόρεσε να έχει πρόσβαση στο σημείο όπου κρατά τα στοιχεία σύνδεσής σας.",
  "ArkAgent could not make your saved sign-in details private to your account.":
    "Το ArkAgent δεν μπόρεσε να κάνει τα αποθηκευμένα στοιχεία σύνδεσής σας ιδιωτικά για τον λογαριασμό σας.",
  "ArkAgent needs permission to read saved credentials for this action.":
    "Το ArkAgent χρειάζεται άδεια για να διαβάσει αποθηκευμένα διαπιστευτήρια για αυτή την ενέργεια.",
  "Windows virtualization support (powershell)":
    "Υποστήριξη εικονικοποίησης των Windows (powershell)",
  "An earlier set-up on this computer was closed before it finished, and what it left is in the way. ArkAgent can clear it and go on.":
    "Μια προηγούμενη εγκατάσταση σε αυτόν τον υπολογιστή έκλεισε πριν ολοκληρωθεί και ό,τι άφησε εμποδίζει τη συνέχεια. Το ArkAgent μπορεί να το καθαρίσει και να συνεχίσει.",
  "ArkAgent is closing. Open it again to go on with the set-up.":
    "Το ArkAgent κλείνει. Ανοίξτε το ξανά για να συνεχίσετε την εγκατάσταση.",
  "Closing ArkAgent": "Κλείσιμο του ArkAgent",
  "Finishing one step of the set-up first, so that it is not left half done. ArkAgent closes by itself after it. Leave the computer on.":
    "Πρώτα ολοκληρώνεται ένα βήμα της εγκατάστασης, ώστε να μη μείνει στη μέση. Μετά το ArkAgent κλείνει μόνο του. Αφήστε τον υπολογιστή ανοιχτό.",
  Repair: "Επιδιόρθωση",
  "Clear what the earlier set-up left?":
    "Να καθαριστεί ό,τι άφησε η προηγούμενη εγκατάσταση;",
  "Delete it without a copy?": "Να διαγραφεί χωρίς αντίγραφο;",
  "If ArkAgent has never worked on this computer, there is nothing of yours in it. If it has, your chats and digital employees may be in it.":
    "Αν το ArkAgent δεν έχει λειτουργήσει ποτέ σε αυτόν τον υπολογιστή, δεν περιέχει τίποτα δικό σας. Αν έχει λειτουργήσει, μπορεί να περιέχει τις συνομιλίες και τους ψηφιακούς υπαλλήλους σας.",
  "Without a copy this cannot be undone. To keep one, free some disk space and choose Try again.":
    "Χωρίς αντίγραφο αυτό δεν αναιρείται. Για να κρατήσετε αντίγραφο, ελευθερώστε χώρο στον δίσκο και επιλέξτε «Δοκιμάστε ξανά».",
  "ArkAgent keeps a copy in a folder on this computer first, then clears it and goes on with the set-up. If it cannot keep a copy, it deletes nothing and asks you again. Nothing else on this computer is touched.":
    "Το ArkAgent κρατά πρώτα αντίγραφο σε φάκελο σε αυτόν τον υπολογιστή, μετά το καθαρίζει και συνεχίζει την εγκατάσταση. Αν δεν μπορεί να κρατήσει αντίγραφο, δεν διαγράφει τίποτα και σας ρωτά ξανά. Τίποτα άλλο σε αυτόν τον υπολογιστή δεν αλλάζει.",
  "Leave it as it is": "Να μείνει όπως είναι",
  "Clearing it…": "Γίνεται καθαρισμός…",
  "Delete it without a copy": "Διαγραφή χωρίς αντίγραφο",
  "Keep a copy and clear it": "Κράτηση αντιγράφου και καθαρισμός",
  "A copy of what the earlier set-up left is in {path}. Delete it when you are sure you do not need it.":
    "Αντίγραφο όσων άφησε η προηγούμενη εγκατάσταση υπάρχει στο {path}. Διαγράψτε το όταν είστε βέβαιοι ότι δεν το χρειάζεστε.",
  "ArkAgent could not check the engine's machines, so it left everything as it is. Nothing was deleted.":
    "Το ArkAgent δεν μπόρεσε να ελέγξει τις εικονικές μηχανές του λογισμικού κοντέινερ και άφησε τα πάντα όπως είναι. Δεν διαγράφηκε τίποτα.",
  "ArkAgent could not read the engine's machines, so it left everything as it is. Nothing was deleted.":
    "Το ArkAgent δεν μπόρεσε να διαβάσει τις εικονικές μηχανές του λογισμικού κοντέινερ και άφησε τα πάντα όπως είναι. Δεν διαγράφηκε τίποτα.",
  "The engine knows this machine after all, so there is nothing to clear. Try again. Nothing was deleted.":
    "Τελικά το λογισμικό κοντέινερ αναγνωρίζει αυτή την εικονική μηχανή, οπότε δεν υπάρχει κάτι να καθαριστεί. Δοκιμάστε ξανά. Δεν διαγράφηκε τίποτα.",
  "ArkAgent could not look at Windows Subsystem for Linux, so it left everything as it is. Nothing was deleted.":
    "Το ArkAgent δεν μπόρεσε να ελέγξει το Windows Subsystem for Linux και άφησε τα πάντα όπως είναι. Δεν διαγράφηκε τίποτα.",
  "The unfinished part is not there any more. Try again. Nothing was deleted.":
    "Το μισοτελειωμένο μέρος δεν υπάρχει πια. Δοκιμάστε ξανά. Δεν διαγράφηκε τίποτα.",
  "ArkAgent could not clear the unfinished part's connections. Nothing was deleted.":
    "Το ArkAgent δεν μπόρεσε να καθαρίσει τις συνδέσεις του μισοτελειωμένου μέρους. Δεν διαγράφηκε τίποτα.",
  "ArkAgent could not keep a copy. Nothing was deleted.":
    "Το ArkAgent δεν μπόρεσε να κρατήσει αντίγραφο. Δεν διαγράφηκε τίποτα.",
  "There is not enough free disk space to keep a copy. Nothing was deleted.":
    "Δεν υπάρχει αρκετός ελεύθερος χώρος στον δίσκο για αντίγραφο. Δεν διαγράφηκε τίποτα.",
  "Windows did not let ArkAgent clear the unfinished part. Restart the computer and try again.":
    "Τα Windows δεν επέτρεψαν στο ArkAgent να καθαρίσει το μισοτελειωμένο μέρος. Επανεκκινήστε τον υπολογιστή και δοκιμάστε ξανά.",
  "Checking what the unfinished set-up left.":
    "Έλεγχος όσων άφησε η μισοτελειωμένη εγκατάσταση.",
  "Keeping a copy first. This can take several minutes.":
    "Πρώτα κρατιέται αντίγραφο. Μπορεί να πάρει αρκετά λεπτά.",
  "Clearing the unfinished part.": "Καθαρισμός του μισοτελειωμένου μέρους.",
  "Confirm that ArkAgent may clear the unfinished set-up first.":
    "Επιβεβαιώστε πρώτα ότι το ArkAgent μπορεί να καθαρίσει τη μισοτελειωμένη εγκατάσταση.",
  "ArkAgent is running. Choose Stop ArkAgent before clearing an unfinished set-up.":
    "Το ArkAgent λειτουργεί. Επιλέξτε Διακοπή του ArkAgent πριν καθαρίσετε μια μισοτελειωμένη εγκατάσταση.",
  "There is no unfinished set-up to clear now. Try again.":
    "Δεν υπάρχει τώρα μισοτελειωμένη εγκατάσταση για καθαρισμό. Δοκιμάστε ξανά.",
  "This copy is not protected and may hold your chats and sign-ins.":
    "Αυτό το αντίγραφο δεν είναι προστατευμένο και μπορεί να περιέχει τις συνομιλίες και τα στοιχεία σύνδεσής σας.",
  "Delete the copy for good? If your chats and digital employees were in it, this cannot be undone.":
    "Να διαγραφεί οριστικά το αντίγραφο; Αν περιείχε τις συνομιλίες και τους ψηφιακούς υπαλλήλους σας, αυτό δεν αναιρείται.",
  "Delete it for good": "Οριστική διαγραφή",
  "Delete this copy": "Διαγραφή αυτού του αντιγράφου",
  "Your work may be in the way": "Ίσως πρόκειται για τη δουλειά σας",
  "ArkAgent has worked on this computer before, so your chats and digital employees may be in what the earlier set-up left. Our support can help you keep them.":
    "Το ArkAgent έχει λειτουργήσει ξανά σε αυτόν τον υπολογιστή, οπότε οι συνομιλίες και οι ψηφιακοί υπάλληλοί σας μπορεί να βρίσκονται σε όσα άφησε η προηγούμενη εγκατάσταση. Η υποστήριξή μας μπορεί να σας βοηθήσει να τα κρατήσετε.",
  "Write to {address} from your registered email and say what this window shows. Until you have an answer, leave ArkAgent and its folder on this computer as they are.":
    "Γράψτε στο {address} από το εγγεγραμμένο email σας και πείτε τι δείχνει αυτό το παράθυρο. Μέχρι να πάρετε απάντηση, αφήστε το ArkAgent και τον φάκελό του σε αυτόν τον υπολογιστή όπως είναι.",
  "Repair without support": "Επιδιόρθωση χωρίς υποστήριξη",
  "Contact support first": "Πρώτα επικοινωνία με την υποστήριξη",
  "ArkAgent could not delete the copy. Delete it yourself in the folder shown.":
    "Το ArkAgent δεν μπόρεσε να διαγράψει το αντίγραφο. Διαγράψτε το εσείς από τον φάκελο που φαίνεται.",
  "ArkAgent tries to keep a copy first. Nothing was deleted.":
    "Το ArkAgent προσπαθεί πρώτα να κρατήσει αντίγραφο. Δεν διαγράφηκε τίποτα.",
};
