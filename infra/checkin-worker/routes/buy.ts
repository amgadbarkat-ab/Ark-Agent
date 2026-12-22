/**
 * GET /checkin/buy/ (buy/index.php): opens a Stripe Checkout. The tier page; ArkAgent, Ark Team's
 * tiers, monthly or annual; the phone add-on and its first block; a top-up; an Ark Private Server;
 * one more phone number; the phone add-on bought in the app; 24/7 support; and each thank-you page.
 * Only a link blackark.uk signed (buy/link/) opens a checkout for a customer id, except a top-up.
 */
import { type Ctx, html, NO_INDEX, redirect, SECURITY_HEADERS } from "../ctx";
import {
  buyTokenOk,
  checkoutForm,
  hasPhoneAddon,
  pageClose,
  pageOpen,
  phoneAddonActive,
  phoneAddonCents,
  phoneAddonPrice,
  phoneNumberCents,
  phoneNumberPrice,
  serverCatalogue,
  serverPrices,
  stripeApi,
  subscriptionInterval,
  support247Price,
} from "../lib";
import {
  CUSTOMER_ID,
  type Form,
  field,
  h,
  phpJson,
  phpTrim,
  rawurlencode,
  str,
} from "../php";
import { runningTraining, trainingFromLink, trainingPrice } from "../training";

const HEADERS = {
  ...SECURITY_HEADERS,
  "Cache-Control": "no-store",
  ...NO_INDEX,
};

function page(
  status: number,
  title: string,
  greek: string,
  english: string,
  extra: Record<string, string> = {},
): Response {
  return html(
    status,
    `${pageOpen(title)}<h1>${h(title)}</h1><p>${h(greek)}</p><p lang="en">${h(english)}</p>${pageClose()}`,
    { ...HEADERS, "Content-Type": "text/html; charset=utf-8", ...extra },
  );
}

const notAvailable = () =>
  page(
    400,
    "ArkAgent",
    "Αυτή η επιλογή δεν διατίθεται.",
    "This choice is not available.",
  );
const notYet = () =>
  page(
    503,
    "ArkAgent",
    "Οι αγορές δεν είναι ακόμη διαθέσιμες.",
    "Buying is not available yet.",
  );
const didNotOpen = () =>
  page(
    502,
    "ArkAgent",
    "Η σελίδα πληρωμής δεν άνοιξε. Δοκιμάστε ξανά σε λίγο.",
    "The payment page did not open. Try again shortly.",
  );
const thanks = (greek: string, english: string) =>
  page(200, "Ευχαριστούμε!", greek, english);

/** Opens the checkout and sends the browser there (303), or the page that says it did not open. */
async function checkout(ctx: Ctx, form: Form, what: string): Promise<Response> {
  const session = await stripeApi(
    ctx,
    "/v1/checkout/sessions",
    checkoutForm(ctx, form),
  );
  const url = session ? str(session.url ?? "") : "";
  if (!url.startsWith("https://checkout.stripe.com/")) {
    ctx.log(
      `ark-buy: Stripe did not open ${what}: ${phpJson(field(session, "error", "message") ?? "no answer")}`,
    );
    return didNotOpen();
  }
  return redirect(303, url, HEADERS);
}

/** PHP's isset($_GET[name]). */
const has = (query: URLSearchParams, name: string) => query.has(name);

export async function buy(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "GET") {
    return page(405, "ArkAgent", "Μη αποδεκτό αίτημα.", "Not accepted.", {
      Allow: "GET",
    });
  }
  const query = new URL(request.url).searchParams;
  const get = (name: string) => query.get(name);
  const done = get("done");
  if (done === "server")
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Ο ιδιωτικός σας διακομιστής θα είναι έτοιμος μέσα σε 1 εργάσιμη ημέρα. Το ArkAgent δείχνει πότε είναι έτοιμος, στις Ρυθμίσεις, Μοντέλα.",
      "Thank you. Your private server will be ready within 1 working day. ArkAgent shows when it is ready, in Settings, Models.",
    );
  if (done === "team")
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Τα νέα προφίλ προσωπικού ενεργοποιούνται μόλις το επιβεβαιώσει η Stripe, σε λίγα λεπτά. Το ArkAgent το δείχνει στις Ρυθμίσεις, Ομάδα.",
      "Thank you. The new staff sub-profiles are active as soon as Stripe confirms the payment, within a few minutes. ArkAgent shows it in Settings, Team.",
    );
  if (done === "number")
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Η BlackArk ετοιμάζει τον νέο αριθμό μέσα σε 1 εργάσιμη ημέρα. Το ArkAgent δείχνει πότε είναι έτοιμος, στις Ρυθμίσεις, στην Τηλεφωνική γραμμή, όπου επιλέγετε ποιοι ψηφιακοί υπάλληλοι απαντούν.",
      "Thank you. BlackArk sets up the new number within 1 working day. ArkAgent shows when it is ready, in Settings, Phone line, where you choose which digital employees answer it.",
    );
  if (done === "phone")
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Η τηλεφωνική απάντηση ενεργοποιείται μόλις επιβεβαιωθεί η πληρωμή, σε λίγα λεπτά, και τα 23,40 € χρόνου ομιλίας προστίθενται στο υπόλοιπο. Το ArkAgent το δείχνει μόνο του στις Ρυθμίσεις, Τηλεφωνική γραμμή.",
      "Thank you. Phone answering is switched on as soon as the payment is confirmed, within a few minutes, and the €23.40 of talk time is added to the balance. ArkAgent shows it by itself in Settings, Phone line.",
    );
  if (done === "training")
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Το ArkAgent στέλνει στην BlackArk ό,τι είδατε πριν πληρώσετε, μόλις επιβεβαιωθεί η πληρωμή, σε λίγα λεπτά. Κρατήστε το ArkAgent ανοιχτό.",
      "Thank you. ArkAgent sends BlackArk what you saw before you paid, as soon as the payment is confirmed, within a few minutes. Keep ArkAgent open.",
    );
  if (done === "support")
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Η υποστήριξη 24/7 είναι ενεργή μόλις το επιβεβαιώσει η Stripe, σε λίγα λεπτά. Το ArkAgent το δείχνει στις Ρυθμίσεις, Βοήθεια και υποστήριξη.",
      "Thank you. 24/7 support is active as soon as Stripe confirms the payment, within a few minutes. ArkAgent shows it in Settings, Help & support.",
    );
  if (done !== null)
    return thanks(
      "Η πληρωμή ολοκληρώθηκε. Τα 23,40 € χρόνου ομιλίας προστίθενται στο υπόλοιπο τηλεφωνίας σε λίγα λεπτά και εμφανίζονται στο ArkAgent.",
      "Thank you. The €23.40 of phone time is added to the phone balance within a few minutes and shows in ArkAgent.",
    );

  const customer = phpTrim(get("customer") ?? "").toLowerCase();
  if (!CUSTOMER_ID.test(customer)) {
    return page(
      400,
      "ArkAgent",
      "Λείπει ο κωδικός πελάτη από τον σύνδεσμο. Επικοινωνήστε με την BlackArk.",
      "The link is missing the customer id. Contact BlackArk.",
    );
  }
  const base = ctx.base();
  const cancelUrl = ctx.text("buy_cancel_url", "https://blackark.uk/");
  // A training link is signed for one package, not only for the customer (training.ts).
  const training = has(query, "training")
    ? await trainingFromLink(ctx, customer, query)
    : null;
  const proven = has(query, "training")
    ? training !== null
    : await buyTokenOk(ctx, customer, get("e"), get("t"));
  const topupOnly =
    has(query, "topup") &&
    !has(query, "support") &&
    !has(query, "server") &&
    !has(query, "number");
  if (!proven && !topupOnly && ctx.cfg("buy_requires_token", true)) {
    return page(
      403,
      "ArkAgent",
      "Αυτός ο σύνδεσμος αγοράς έληξε ή δεν προέρχεται από το ArkAgent. Ενημερώστε το ArkAgent στην τελευταία έκδοση και ανοίξτε ξανά την «Αγορά άδειας» μέσα στο ArkAgent.",
      'This buy link has run out or did not come from ArkAgent. Update ArkAgent to the latest version, then open "Buy a licence" in ArkAgent again.',
    );
  }
  const signed = proven
    ? `&e=${rawurlencode(get("e") ?? "")}&t=${rawurlencode(get("t") ?? "")}`
    : "";
  const prices = ctx.cfg<Record<string, unknown>>("stripe_buy", {}) ?? {};
  const priceOf = (key: string) => str(prices[key] ?? "");
  const db = ctx.db;

  if (get("support") === "247") {
    const price = await support247Price(ctx);
    if (price === null) return notYet();
    const meta = {
      kind: "support_247",
      customer_id: customer,
      proven: proven ? "1" : "0",
    };
    return checkout(
      ctx,
      {
        mode: "subscription",
        client_reference_id: customer,
        success_url: `${base}/buy/?done=support`,
        cancel_url: cancelUrl,
        metadata: meta,
        subscription_data: { metadata: meta },
        line_items: [{ price, quantity: 1 }],
        billing_address_collection: "required",
        custom_fields: [
          {
            key: "company",
            label: { type: "custom", custom: "Company" },
            type: "text",
            optional: "true",
          },
        ],
      },
      "a 24/7 support checkout",
    );
  }

  if (has(query, "training")) {
    // Only from the app's own link, whatever `buy_requires_token` says.
    if (training === null) {
      return page(
        403,
        "ArkAgent",
        "Αυτός ο σύνδεσμος αγοράς έληξε ή δεν προέρχεται από το ArkAgent. Ανοίξτε ξανά την «Εκπαίδευση» μέσα στο ArkAgent.",
        'This buy link has run out or did not come from ArkAgent. Open "Train your agents" in ArkAgent again.',
      );
    }
    if (await runningTraining(ctx, customer)) {
      return page(
        200,
        "ArkAgent",
        "Μια εκπαίδευση είναι ήδη ενεργή για αυτό το ArkAgent. Δεν χρειάζεται νέα αγορά.",
        "A training is already running for this ArkAgent. Nothing more to buy.",
      );
    }
    const found = await trainingPrice(ctx, training.agents);
    if (found === null) return notYet();
    const meta = {
      kind: "training",
      customer_id: customer,
      request_id: training.request,
      agents: String(training.agents),
      package_sha256: training.sha256,
      cancel_hash: training.cancelHash,
      proven: "1",
    };
    return checkout(
      ctx,
      {
        mode: "subscription",
        client_reference_id: customer,
        success_url: `${base}/buy/?done=training`,
        cancel_url: cancelUrl,
        metadata: meta,
        subscription_data: { metadata: meta },
        line_items: [{ price: found.price, quantity: 1 }],
        billing_address_collection: "required",
        custom_text: {
          submit: {
            message:
              "Charged every month until you cancel, in ArkAgent or by writing to BlackArk. Cancelling ends it with the paid month.",
          },
        },
      },
      "a training checkout",
    );
  }

  if (has(query, "number")) {
    if (!(await hasPhoneAddon(ctx, customer))) {
      return page(
        404,
        "ArkAgent",
        "Δεν βρέθηκε πρόσθετο τηλεφωνίας για αυτόν τον πελάτη.",
        "No phone add-on was found for this customer.",
      );
    }
    const price = phoneNumberPrice(ctx);
    if (price === null || phoneNumberCents(ctx) === null) return notYet();
    const meta = {
      kind: "phone_number",
      customer_id: customer,
      proven: proven ? "1" : "0",
    };
    return checkout(
      ctx,
      {
        mode: "subscription",
        client_reference_id: customer,
        success_url: `${base}/buy/?done=number`,
        cancel_url: cancelUrl,
        metadata: meta,
        subscription_data: { metadata: meta },
        line_items: [{ price, quantity: 1 }],
      },
      "a phone number checkout",
    );
  }

  if (has(query, "addphone")) {
    if (!proven) {
      return page(
        403,
        "ArkAgent",
        "Αυτός ο σύνδεσμος αγοράς έληξε ή δεν προέρχεται από το ArkAgent. Ανοίξτε ξανά την «Προσθήκη τηλεφωνικής απάντησης» μέσα στο ArkAgent.",
        'This buy link has run out or did not come from ArkAgent. Open "Add phone answering" in ArkAgent again.',
      );
    }
    const carried = await db.value(
      "SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND (',' || addons || ',') LIKE '%,phone,%'",
      customer,
    );
    if ((await phoneAddonActive(ctx, customer)) || carried) {
      return page(
        200,
        "ArkAgent",
        "Η τηλεφωνική απάντηση είναι ήδη ενεργή για αυτό το ArkAgent. Δεν χρειάζεται νέα αγορά.",
        "Phone answering is already on for this ArkAgent. Nothing more to buy.",
      );
    }
    const phonePrice = priceOf("phone");
    const blockPrice = priceOf("block");
    if (
      !/^price_[A-Za-z0-9_]{1,80}$/.test(phonePrice) ||
      !/^price_[A-Za-z0-9_]{1,80}$/.test(blockPrice)
    )
      return notYet();
    const licence = await db.first<{
      subscription_id: string;
      stripe_customer: string | null;
    }>(
      `SELECT subscription_id, stripe_customer FROM licenses WHERE customer_id = ? AND status = 'active' AND held IN (0, 2)
       AND plan IS NOT NULL AND subscription_id LIKE 'sub_%' ORDER BY updated_at DESC LIMIT 1`,
      customer,
    );
    const meta: Record<string, string> = {
      kind: "phone_addon",
      customer_id: customer,
      phone_blocks: "1",
      proven: "1",
    };
    let form: Form;
    if (licence !== null) {
      const interval =
        (await subscriptionInterval(ctx, str(licence.subscription_id))) ??
        "month";
      if (phoneAddonPrice(ctx, interval) === null) return notYet();
      const cents = phoneAddonCents(ctx);
      const added =
        interval === "year"
          ? "your yearly ArkAgent subscription at the add-on's yearly price (12 months less 20%) excl. VAT"
          : `your ArkAgent subscription${cents === null ? "" : ` at €${(cents / 100).toFixed(2)} a month excl. VAT`}`;
      meta.mode = "item";
      meta.subscription_id = str(licence.subscription_id);
      form = {
        mode: "payment",
        client_reference_id: customer,
        success_url: `${base}/buy/?done=phone`,
        cancel_url: cancelUrl,
        metadata: meta,
        payment_intent_data: { metadata: meta },
        line_items: [{ price: blockPrice, quantity: 1 }],
        custom_text: {
          submit: {
            message: `This pays the first €23.40 of talk time. Phone answering is then added to ${added}, one local number included; the rest of the current period is charged at once to the card on that subscription.`,
          },
        },
      };
      if (/^cus_[A-Za-z0-9]+$/.test(str(licence.stripe_customer ?? "")))
        form.customer = str(licence.stripe_customer);
    } else {
      meta.mode = "subscription";
      form = {
        mode: "subscription",
        client_reference_id: customer,
        success_url: `${base}/buy/?done=phone`,
        cancel_url: cancelUrl,
        metadata: meta,
        subscription_data: { metadata: meta },
        line_items: [
          { price: phonePrice, quantity: 1 },
          { price: blockPrice, quantity: 1 },
        ],
      };
    }
    return checkout(ctx, form, "a phone add-on checkout");
  }

  if (has(query, "server")) {
    const serverTier = get("server") ?? "";
    if (!Object.hasOwn(serverCatalogue(), serverTier)) return notAvailable();
    const ids = await serverPrices(ctx, serverTier);
    if (ids === null) return notYet();
    const meta = {
      kind: "private_server",
      server_tier: serverTier,
      customer_id: customer,
      proven: proven ? "1" : "0",
    };
    const lineItems: Form[] = [{ price: ids.monthly, quantity: 1 }];
    if (ids.activation !== null)
      lineItems.push({ price: ids.activation, quantity: 1 });
    return checkout(
      ctx,
      {
        mode: "subscription",
        client_reference_id: customer,
        success_url: `${base}/buy/?done=server`,
        cancel_url: cancelUrl,
        metadata: meta,
        subscription_data: { metadata: meta },
        line_items: lineItems,
      },
      "a server checkout",
    );
  }

  const topup = has(query, "topup");
  let phone = topup || has(query, "phone");
  if (topup) {
    const known = await db.value(
      `SELECT 1 FROM phone_accounts WHERE customer_id = ?
       UNION SELECT 1 FROM licenses WHERE customer_id = ? AND status = 'active' AND (',' || addons || ',') LIKE '%,phone,%'`,
      customer,
      customer,
    );
    if (!known) {
      return page(
        404,
        "ArkAgent",
        "Δεν βρέθηκε πρόσθετο τηλεφωνίας για αυτόν τον πελάτη.",
        "No phone add-on was found for this customer.",
      );
    }
  }

  const tiers: Record<number, number> = { 5: 10000, 10: 14000, 20: 20000 };
  let tier: number | null = null;
  const arkAgentCents = 5000;
  let arkAgent = false;
  const period = get("period") ?? "monthly";
  if (period !== "monthly" && period !== "annual") return notAvailable();
  const annual = period === "annual" && !topup;
  const yearCents = (monthCents: number) =>
    Math.floor((monthCents * 12 * 80) / 100);
  const euros = (cents: number) =>
    `€${Math.floor(cents / 100).toLocaleString("en-US")}`;
  const isPrice = (id: unknown) => /^price_[A-Za-z0-9]{1,80}$/.test(str(id));
  const tiersAnnual = prices.tiers_annual;
  const annualList =
    tiersAnnual && typeof tiersAnnual === "object"
      ? Object.values(tiersAnnual)
      : [];
  const annualReady =
    annualList.filter((id) => isPrice(id)).length ===
      Object.keys(tiers).length &&
    (!phone || isPrice(prices.phone_annual ?? ""));
  const periodQuery = annual ? "&period=annual" : "";
  if (!topup && has(query, "plan")) {
    if (get("plan") !== "agent") return notAvailable();
    arkAgent = true;
  }
  if (!topup && !arkAgent) {
    if (annual && !annualReady) {
      return page(
        503,
        "ArkAgent",
        "Η ετήσια πληρωμή δεν είναι ακόμη διαθέσιμη. Επιλέξτε μηνιαία.",
        "Paying yearly is not available yet. Choose monthly.",
      );
    }
    if (!has(query, "tier")) {
      let links = "";
      const here = `?customer=${rawurlencode(customer)}${signed}${phone ? "&phone=1" : ""}`;
      const agentPrice = prices[annual ? "agent_annual" : "agent"] ?? "";
      if (isPrice(agentPrice)) {
        const href = `?customer=${rawurlencode(customer)}${signed}&plan=agent${periodQuery}${phone ? "&phone=1" : ""}`;
        const euro = euros(annual ? yearCents(arkAgentCents) : arkAgentCents);
        links += `<li><a href="${h(href)}"><strong>ArkAgent: 1 ψηφιακός υπάλληλος</strong><span class="price">${h(euro)}</span> ${annual ? "τον χρόνο" : "τον μήνα"}<span class="en" lang="en">ArkAgent: 1 digital employee · ${h(euro)}${annual ? " a year" : " a month"}</span></a></li>`;
      }
      for (const [agents, cents] of Object.entries(tiers)) {
        const href = `?customer=${rawurlencode(customer)}${signed}&tier=${agents}${periodQuery}${phone ? "&phone=1" : ""}`;
        const euro = euros(annual ? yearCents(cents) : cents);
        links += `<li><a href="${h(href)}"><strong>${agents} ψηφιακοί υπάλληλοι ανά άτομο</strong><span class="price">${h(euro)}</span> ανά άτομο ${annual ? "τον χρόνο" : "τον μήνα"}<span class="en" lang="en">${agents} digital employees per person · ${h(euro)} per person ${annual ? "a year" : "a month"}</span></a></li>`;
      }
      let periods = "";
      if (annualReady) {
        periods =
          '<ul class="choices">' +
          `<li><a href="${h(here)}"${annual ? "" : ' aria-current="page"'}><strong>Μηνιαία</strong><span class="en" lang="en">Monthly</span></a></li>` +
          `<li><a href="${h(`${here}&period=annual`)}"${annual ? ' aria-current="page"' : ""}><strong>Ετήσια (−20%)</strong><span class="en" lang="en">Annual (−20%)</span></a></li></ul>`;
      }
      const terms = annual
        ? "<p>Ετήσια πληρωμή: 12 μήνες με έκπτωση 20%, πληρωμή μία φορά τον χρόνο. Χωρίς επιστροφή χρημάτων· η υπηρεσία μένει διαθέσιμη ως το τέλος του πληρωμένου έτους.</p>" +
          '<p lang="en">Paid yearly: 12 months less 20%, paid once a year. No refunds; the service stays available until the end of the paid year.</p>'
        : "";
      return html(
        200,
        `${pageOpen("Ark Team")}<h1>Ark Team</h1>` +
          "<p>Επιλέξτε πόσους ψηφιακούς υπαλλήλους χρειάζεται κάθε άτομο. Τιμές χωρίς ΦΠΑ. Το πλήθος των ατόμων το ορίζετε στη σελίδα πληρωμής και το αλλάζετε αργότερα.</p>" +
          '<p lang="en">Choose how many digital employees each person needs. Prices before VAT. You set the number of people on the payment page and can change it later.</p>' +
          "<p>Για ένα άτομο με έναν ψηφιακό υπάλληλο: ArkAgent.</p>" +
          '<p lang="en">For one person with one digital employee: ArkAgent.</p>' +
          `${periods}${terms}<ul class="choices">${links}</ul>${pageClose()}`,
        { ...HEADERS, "Content-Type": "text/html; charset=utf-8" },
      );
    }
    const tierText = get("tier") ?? "";
    tier = Number.parseInt(tierText, 10);
    if (!Object.hasOwn(tiers, tier) || String(tier) !== tierText)
      return notAvailable();
  }

  if (arkAgent && annual && !annualReady) {
    return page(
      503,
      "ArkAgent",
      "Η ετήσια πληρωμή δεν είναι ακόμη διαθέσιμη. Επιλέξτε μηνιαία.",
      "Paying yearly is not available yet. Choose monthly.",
    );
  }
  if (phone && !topup && (await phoneAddonActive(ctx, customer))) phone = false;
  const items: string[] = [];
  if (arkAgent)
    items.push(str(prices[annual ? "agent_annual" : "agent"] ?? ""));
  else if (!topup)
    items.push(
      str(field(prices, annual ? "tiers_annual" : "tiers", String(tier)) ?? ""),
    );
  if (phone && !topup)
    items.push(str(prices[annual ? "phone_annual" : "phone"] ?? ""));
  if (phone) items.push(priceOf("block"));
  for (const price of items)
    if (!/^price_[A-Za-z0-9]{1,80}$/.test(price)) return notYet();

  const metadata: Record<string, string> = {
    kind: topup ? "phone_topup" : "subscription",
    phone_blocks: phone ? "1" : "0",
    proven: proven ? "1" : "0",
  };
  const lineItems: Form[] = items.map((price) => ({ price, quantity: 1 }));
  const form: Form = {
    mode: topup ? "payment" : "subscription",
    client_reference_id: customer,
    success_url: topup
      ? `${base}/buy/?done=1`
      : `${base}/key/?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl,
    metadata,
  };
  if (lineItems.length) form.line_items = lineItems;
  if (annual) metadata.period = "annual";
  if (!topup && !arkAgent) {
    (lineItems[0] as Form).adjustable_quantity = {
      enabled: "true",
      minimum: 1,
      maximum: 100,
    };
    metadata.max_agents = String(tier);
  }
  if (phone && !topup) {
    form.custom_fields = [
      {
        key: "autotopup",
        label: {
          type: "custom",
          custom: "Add €23.40 of talk time automatically",
        },
        type: "dropdown",
        optional: "true",
        dropdown: {
          options: [
            { label: "No", value: "no" },
            { label: "Yes, when 1 hour is left", value: "yes" },
          ],
        },
      },
    ];
  }
  return checkout(ctx, form, "a checkout");
}
