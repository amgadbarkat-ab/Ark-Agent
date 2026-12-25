/**
 * What an outgoing call is for, when that is a medical result.
 *
 * Nobody hears a medical result from a digital employee, least of all whoever happens to pick up the
 * phone. What the call is for is written by the employee that asks for it and is normally said in the
 * first sentence, so it is read here first. When it looks like a result, the call opens with a request
 * to phone the business, the employee on the call is not given the text at all, and the person who
 * approves the call is told both before they do.
 *
 * BY WORDS, so it is a careful guess and not a judgement. It leans towards caution, since the cost of
 * a wrong yes is a call that only asks somebody to phone back, which the person reads before they
 * approve. A result in other words, or in another language, is not recognised: the employee's own
 * rule about results (`bridge.ts`) and the person who approves are what is left for those.
 */

/** Words that speak of a result by themselves. */
const RESULT =
  /\b(results?|diagnos(is|es|ed)|biops(y|ies)|malignan\w*|benign|cancer\w*|tumou?rs?)\b|αποτελεσμα(?!τικ)|πορισμα|ευρημα|διαγνωσ(η|ησ|εισ|εων)(?!\p{L})|βιοψι|καρκιν|κακοηθ|καλοηθ|\bapotelesma/u;
/** The same words where they only join two halves of a sentence. */
const AS_A_RESULT = /\bas a result\b|(με|ωσ) αποτελεσμα(?!\p{L})/gu;

/** A test or a sample, which is ordinary work until an outcome stands beside it. */
const TEST =
  /\b(tests?|blood|urine|samples?|swab|smear|scan|mri|x-?rays?|ultrasound|mammogra\w*|covid|hiv|hepatitis|pregnancy)\b|τεστ|εξετασ|αναλυσ|αιμα(τοσ)?(?!\p{L})|δειγμα|μαστογραφ|ακτινογραφ|υπερηχ|μαγνητικ|αξονικ|κυτταρολογ|ηπατιτιδ/u;
const OUTCOME =
  /\b(positive|negative|abnormal|normal|clear|high|low|raised|elevated)\b|θετικ|αρνητικ|φυσιολογικ|καθαρ(η|εσ|ο|α)(?!\p{L})|υψηλ|χαμηλ|αυξημεν|ανεβασμεν/u;

/** Something a laboratory measures: with a value or a level beside it, it is a result. */
const MEASURED =
  /\b(cholesterol|triglycerides?|glucose|blood sugar|hba1c|h(a)?emoglobin|creatinine|ferritin|tsh|psa|ldl|hdl|crp|vitamin [bd]\d*)\b|χοληστερ|τριγλυκεριδ|γλυκοζ|σακχαρ|ζαχαρο|αιμοσφαιριν|κρεατινιν|φερριτιν/u;
/** Dates and times, which are not values. */
const WHEN =
  /\d{1,2}[:.]\d{2}(?!\d)|\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?|\d{1,2}(st|nd|rd|th|η)(?!\p{L})|(\bat|\bon|στισ) \d{1,2}(?![\d.,:])/gu;

/** Lower case, without accents, and with one kind of sigma, so a word is found however it is typed. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ς", "σ");
}

export function soundsLikeMedicalResult(purpose: string): boolean {
  const text = plain(purpose).replace(AS_A_RESULT, " ");
  if (RESULT.test(text)) return true;
  if (OUTCOME.test(text) && (TEST.test(text) || MEASURED.test(text))) {
    return true;
  }
  const measured = MEASURED.exec(text);
  if (!measured) return false;
  // The value stands after the name; a digit that is part of the name (HbA1c, D3) is not one.
  const after = text.slice(measured.index + measured[0].length);
  return /\d/.test(after.replace(WHEN, " "));
}

/** How the call opens, and what the employee on it is told the call is for. */
export function outgoingOpening(input: {
  business: string;
  employee: string;
  purpose: string;
}): { greeting: string; purpose: string } {
  const who = `Καλημέρα σας, είμαι ${input.employee} από ${input.business} και σας καλώ εκ μέρους της επιχείρησης.`;
  if (!soundsLikeMedicalResult(input.purpose)) {
    return { greeting: `${who} ${input.purpose}`, purpose: input.purpose };
  }
  return {
    greeting: `${who} Σας παρακαλώ να μας τηλεφωνήσετε, για να μιλήσετε με το αρμόδιο προσωπικό μας.`,
    purpose: `To ask them to phone ${input.business} and speak with its authorised staff. You were not told what it is about: say so if they ask, and do not guess.`,
  };
}

/** What the person reads before they approve the call. */
export function phoneCallSummary(number: string, purpose: string): string {
  const careful = soundsLikeMedicalResult(purpose)
    ? " This looks like a medical result, so it is not said on the call and the employee only asks them to phone you."
    : "";
  return `Phone ${number}.${careful} What for: ${purpose}`;
}
