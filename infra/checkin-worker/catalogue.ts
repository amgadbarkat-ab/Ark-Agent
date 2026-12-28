/**
 * Ark Private Server's tiers (servers-catalogue.php; COO's table, prices approved by Amgad 19 Nov
 * 17:45), in the order the app shows them. EUR, excluding VAT, monthly; the GPU tiers add a one-time
 * activation. What Stripe charges is looked up by the lookup keys at checkout and checked against
 * these amounts first (lib.ts serverPrices).
 */
export type ServerTier = {
  name: string;
  cpu: string | null;
  memory: string;
  gpu: string | null;
  storage: string;
  modelSize: string;
  models: string[];
  monthlyCents: number;
  activationCents: number;
  lookupKeys: { monthly: string; activation?: string };
};

export const SERVER_CATALOGUE: Record<string, ServerTier> = {
  small: {
    name: "Ark Private Server — Small",
    cpu: "4 vCPU",
    memory: "8 GB RAM",
    gpu: null,
    storage: "100 GB",
    modelSize: "3B",
    models: ["Llama 3.2 3B", "Qwen 2.5 3B"],
    monthlyCents: 950,
    activationCents: 0,
    lookupKeys: { monthly: "private_server_small_monthly" },
  },
  medium: {
    name: "Ark Private Server — Medium",
    cpu: "8 vCPU",
    memory: "24 GB RAM",
    gpu: null,
    storage: "300 GB SSD or 150 GB NVMe",
    modelSize: "7–8B",
    models: ["Llama 3.1 8B", "Qwen 2.5 7B", "Mistral 7B"],
    monthlyCents: 2350,
    activationCents: 0,
    lookupKeys: { monthly: "private_server_medium_monthly" },
  },
  large: {
    name: "Ark Private Server — Large",
    cpu: "12 vCPU",
    memory: "48 GB RAM",
    gpu: null,
    storage: "400 GB SSD or 200 GB NVMe",
    modelSize: "14B",
    models: ["Qwen 2.5 14B"],
    monthlyCents: 4200,
    activationCents: 0,
    lookupKeys: { monthly: "private_server_large_monthly" },
  },
  gpu_entry: {
    name: "Ark Private Server — GPU Entry",
    cpu: null,
    memory: "64 GB RAM",
    gpu: "24 GB GPU",
    storage: "~1 TB NVMe",
    modelSize: "14–32B",
    models: [],
    monthlyCents: 35700,
    activationCents: 34800,
    lookupKeys: {
      monthly: "private_server_gpu_entry_monthly",
      activation: "private_server_gpu_entry_activation",
    },
  },
  gpu_high: {
    name: "Ark Private Server — GPU High",
    cpu: null,
    memory: "128 GB RAM",
    gpu: "96 GB GPU",
    storage: "~3.8 TB NVMe",
    modelSize: "70B",
    models: ["Llama 3.3 70B"],
    monthlyCents: 166500,
    activationCents: 166500,
    lookupKeys: {
      monthly: "private_server_gpu_high_monthly",
      activation: "private_server_gpu_high_activation",
    },
  },
};

/**
 * The low-balance email as Amgad approved it (phone-emails.php; 17 Nov, the top-up sentence 1 Dec).
 * One email, English first and the country's language below it (28 Dec 2026); GCC countries English only; a
 * country not listed gets the English text, and the log names it.
 */
export const PHONE_EMAIL_COUNTRIES: Record<string, string> = {
  GR: "el",
  CY: "el",
  AE: "en",
  SA: "en",
  QA: "en",
  KW: "en",
  BH: "en",
  OM: "en",
};

const ENGLISH =
  "Dear customer,\n\n" +
  "Your ArkAgent phone balance has about {minutes} minutes left. When it reaches zero, your digital employee stops answering calls and callers hear a busy tone.\n\n" +
  "To keep it running without a break, add €23.40 of phone time (excl. VAT) here:\n{link}\n\n" +
  "Best regards,\nSupport Team\nBlackArk Technologies\n";

export const PHONE_EMAIL_TEXTS: Record<
  string,
  { subject: string; body: string }
> = {
  el: {
    subject:
      "ArkAgent: less than one hour of phone time left / απομένει λιγότερο από μία ώρα τηλεφωνίας",
    body:
      `${ENGLISH}\n---\n\n` +
      "Αγαπητέ πελάτη,\n\n" +
      "Στο υπόλοιπο τηλεφωνίας του ArkAgent απομένουν περίπου {minutes} λεπτά. Όταν το υπόλοιπο μηδενιστεί, ο ψηφιακός υπάλληλος σταματά να απαντά στις κλήσεις και οι καλούντες ακούν σήμα κατειλημμένου.\n\n" +
      "Για να συνεχίσει χωρίς διακοπή, προσθέστε 23,40 € χρόνου ομιλίας (χωρίς ΦΠΑ) εδώ:\n{link}\n\n" +
      "Με εκτίμηση,\nΟμάδα Υποστήριξης\nBlackArk Technologies\n",
  },
  en: {
    subject: "ArkAgent: less than one hour of phone time left",
    body: ENGLISH,
  },
};
