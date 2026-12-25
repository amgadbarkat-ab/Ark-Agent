import { describe, expect, test } from "bun:test";
import { translateSentence } from "../../shared/i18n/translate";
import {
  outgoingOpening,
  phoneCallSummary,
  soundsLikeMedicalResult,
} from "../src/phone-line/medical-purpose";

const results = [
  "Tell her that her blood test results are ready",
  "Her HbA1c is 8.2%, she should come in",
  "The biopsy came back negative",
  "Tell him the COVID test was positive",
  "Your cholesterol is high",
  "Inform the patient about the diagnosis",
  "Να του πούμε ότι τα αποτελέσματα των εξετάσεων είναι έτοιμα",
  "ΕΝΗΜΕΡΩΣΗ ΓΙΑ ΤΑ ΑΠΟΤΕΛΕΣΜΑΤΑ ΣΑΣ",
  "Το τεστ της βγήκε θετικό",
  "Η μαστογραφία είναι καθαρή",
  "Η χοληστερίνη σας είναι 260",
  "Τα ευρήματα της μαγνητικής",
  "Na tis poume ta apotelesmata",
];
const ordinary = [
  "Confirm Mrs Papadopoulou's appointment on Friday at 10:00",
  "Remind him of the blood test on Friday 12/1 at 9:30, nothing to eat before it",
  "Cholesterol test on Monday at 8:00, confirm that she is coming",
  "The delivery moves to Monday as a result of the strike",
  "Tell them the order is ready",
  "Υπενθύμιση για την εξέταση αίματος την Παρασκευή στις 9:30, χωρίς φαγητό",
  "Καλώ από το Διαγνωστικό Κέντρο για το ραντεβού της Δευτέρας",
  "Ακύρωση ραντεβού, με αποτέλεσμα να χρειαζόμαστε νέα ημερομηνία",
  "Παρουσίαση του πιο αποτελεσματικού τρόπου παράδοσης",
  "Ρωτήστε αν μένουν θετικοί στην προσφορά μας",
];

describe("what an outgoing call is for, when that is a medical result", () => {
  test("a result, a diagnosis or a measured value is recognised, in Greek and English", () => {
    expect(results.filter((text) => !soundsLikeMedicalResult(text))).toEqual(
      [],
    );
  });

  test("an appointment, a preparation or an order is ordinary work", () => {
    expect(ordinary.filter(soundsLikeMedicalResult)).toEqual([]);
  });

  const who = { business: "Ιατρείο Δοκιμή", employee: "Υποδοχή" };

  test("an ordinary call opens with what it is for", () => {
    const { greeting, purpose } = outgoingOpening({
      ...who,
      purpose: "Επιβεβαίωση ραντεβού την Παρασκευή.",
    });
    expect(greeting).toBe(
      "Καλημέρα σας, είμαι Υποδοχή από Ιατρείο Δοκιμή και σας καλώ εκ μέρους της επιχείρησης. Επιβεβαίωση ραντεβού την Παρασκευή.",
    );
    expect(purpose).toBe("Επιβεβαίωση ραντεβού την Παρασκευή.");
  });

  test("the call about a result opens without it, and the employee on the call never gets it", () => {
    for (const purpose of results) {
      const opening = outgoingOpening({ ...who, purpose });
      expect(opening.greeting).toStartWith(
        "Καλημέρα σας, είμαι Υποδοχή από Ιατρείο Δοκιμή",
      );
      expect(opening.greeting).toContain("να μας τηλεφωνήσετε");
      expect(opening.greeting + opening.purpose).not.toContain(purpose);
      expect(soundsLikeMedicalResult(opening.greeting + opening.purpose)).toBe(
        false,
      );
    }
  });

  test("the person who approves the call is told, in Greek too, and still sees what it is for", () => {
    expect(phoneCallSummary("+302107654321", "Confirm the delivery")).toBe(
      "Phone +302107654321. What for: Confirm the delivery",
    );
    const summary = phoneCallSummary("+302107654321", "Η βιοψία της");
    expect(summary).toContain("What for: Η βιοψία της");
    expect(summary).toContain("not said on the call");
    expect(translateSentence("el", summary)).toContain(
      "δεν λέγεται στην κλήση",
    );
  });
});
