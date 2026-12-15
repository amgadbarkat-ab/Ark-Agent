/**
 * Live voice in Settings, then Models (v0.1.72): switching it on, the speech model and its key, and
 * every sentence the server says about them. Polite plural, short on buttons. The function is named,
 * never the outside provider.
 */
export const EL_VOICE_SETTINGS: Record<string, string> = {
  "Live voice": "Ζωντανή φωνή",
  "Talk with a digital employee by voice, in Greek or English. The key's owner is billed for speech by the speech service directly.":
    "Μιλήστε με έναν ψηφιακό υπάλληλο με τη φωνή σας, στα ελληνικά ή στα αγγλικά. Την ομιλία τη χρεώνει απευθείας η υπηρεσία ομιλίας στον κάτοχο του κλειδιού.",
  "Speech model": "Μοντέλο ομιλίας",
  Key: "Κλειδί",
  "Choose…": "Επιλέξτε…",
  "Enter a key": "Εισαγωγή κλειδιού",
  "Another administrator's model": "Μοντέλο άλλου διαχειριστή",
  "Speech service key": "Κλειδί υπηρεσίας ομιλίας",
  "Save key": "Αποθήκευση κλειδιού",
  "A key is stored.": "Έχει αποθηκευτεί κλειδί.",
  "Set by this deployment's own configuration.":
    "Ορίζεται από τις ρυθμίσεις αυτής της εγκατάστασης.",
  "Off.": "Ανενεργή.",
  "On. Digital employees can take calls.":
    "Ενεργή. Οι ψηφιακοί υπάλληλοι μπορούν να δέχονται κλήσεις.",
  "On, but the key cannot be used. Choose a model connection or enter a key.":
    "Ενεργή, αλλά το κλειδί δεν μπορεί να χρησιμοποιηθεί. Επιλέξτε σύνδεση μοντέλου ή εισαγάγετε κλειδί.",
  "Could not load the live voice settings":
    "Δεν ήταν δυνατή η φόρτωση των ρυθμίσεων ζωντανής φωνής",
  "Could not save the live voice settings":
    "Δεν ήταν δυνατή η αποθήκευση των ρυθμίσεων ζωντανής φωνής",
  "Live voice is off. An administrator can switch it on in Settings, Models.":
    "Η ζωντανή φωνή είναι ανενεργή. Ένας διαχειριστής μπορεί να την ενεργοποιήσει στις Ρυθμίσεις, Μοντέλα.",
  // What the server says (voice/settings.ts, voice/routes.ts).
  "Choose one of the speech models listed.":
    "Επιλέξτε ένα από τα μοντέλα ομιλίας της λίστας.",
  "That model connection cannot be used for live voice. Choose one of yours that has a key.":
    "Αυτή η σύνδεση μοντέλου δεν μπορεί να χρησιμοποιηθεί για ζωντανή φωνή. Επιλέξτε μία δική σας που έχει κλειδί.",
  "Choose a model connection or enter a key before switching live voice on.":
    "Επιλέξτε σύνδεση μοντέλου ή εισαγάγετε κλειδί πριν ενεργοποιήσετε τη ζωντανή φωνή.",
  "A voice settings change is required.":
    "Απαιτείται μια αλλαγή στις ρυθμίσεις φωνής.",
  "Say whether live voice is on.": "Ορίστε αν η ζωντανή φωνή είναι ενεργή.",
  "Choose a speech model.": "Επιλέξτε μοντέλο ομιλίας.",
  "Choose a model connection.": "Επιλέξτε σύνδεση μοντέλου.",
  "Enter a valid key.": "Εισαγάγετε έγκυρο κλειδί.",
};
