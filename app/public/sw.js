/*
 * The app's service worker. It does four things and refuses to do a fifth.
 *
 *  1. Keeps the app's own scripts and styles, so a phone opens the app quickly on a bad connection.
 *  2. Shows a plain offline page when a page cannot be reached at all.
 *  3. Shows a notification when the server sends one, and opens the right place when it is tapped.
 *  4. Sends the answer a person gives on a notification about a digital employee's request. It is
 *     the same call the Requests screen makes, with the same session: the notification holds no
 *     key, and the server decides whether the answer counts.
 *
 * IT NEVER KEEPS ANYTHING FROM `/api`. Those answers are one person's conversations, files and
 * account, and a worker that cached them would hand them to the next person to pick up the same
 * device. Everything under `/api`, and every request that is not a plain GET to this origin, goes
 * to the network untouched, so a signed-out phone shows nothing of whoever used it before.
 */
const VERSION = "ark-shell-v1";
/** Kept across versions: the language the page chose, for notifications and the offline page. */
const SETTINGS = "ark-settings";
const SHELL = [
  "/offline.html",
  "/offline-el.html",
  "/offline.css",
  "/icons/icon-192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name !== VERSION && name !== SETTINGS)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** The most built files kept. Each release adds new names, so without a limit the oldest never leave. */
const MOST_KEPT = 200;

function trim(cache) {
  return cache
    .keys()
    .then((keys) =>
      Promise.all(
        keys
          .slice(0, Math.max(0, keys.length - MOST_KEPT))
          .map((key) => cache.delete(key)),
      ),
    );
}

/** Whether this worker may keep a copy of the response to a request. */
function keepable(url) {
  // Built files carry a hash of their contents in their names, so a stale copy cannot exist.
  return (
    url.origin === self.location.origin && url.pathname.startsWith("/assets/")
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/api") return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const page =
          (await chosenLanguage()) === "el"
            ? "/offline-el.html"
            : "/offline.html";
        return (await caches.match(page)) || Response.error();
      }),
    );
    return;
  }

  if (keepable(url)) {
    event.respondWith(
      caches.open(VERSION).then((cache) =>
        cache.match(request).then(
          (hit) =>
            hit ||
            fetch(request).then((response) => {
              if (response.ok)
                cache.put(request, response.clone()).then(() => trim(cache));
              return response;
            }),
        ),
      ),
    );
  }
});

/** A notification's address, reduced to a place in this app. Anything else is the home screen. */
function placeIn(address) {
  try {
    const url = new URL(address, self.location.origin);
    if (url.origin === self.location.origin)
      return url.pathname + url.search + url.hash;
  } catch {
    // Fall through.
  }
  return "/";
}

/**
 * The notifications the server sends, in Greek. The page writes the language it was set to into
 * Cache Storage (src/lib/i18n.ts, `shareLanguage`), since a worker cannot read `localStorage`.
 * Keep in step with server/src/routines/runner.ts and server/src/push/routes.ts.
 */
const NOTIFICATIONS_EL = {
  "Notifications are on": "Οι ειδοποιήσεις είναι ενεργές",
  "This is how Ark will tell you when your digital employees finish something.":
    "Έτσι θα σας ενημερώνει το Ark όταν οι ψηφιακοί σας υπάλληλοι ολοκληρώνουν κάτι.",
  "A routine failed": "Μια ρουτίνα απέτυχε",
  "Open Ark to see what went wrong.":
    "Ανοίξτε το Ark για να δείτε τι πήγε στραβά.",
  "A routine was switched off": "Μια ρουτίνα απενεργοποιήθηκε",
  "It failed ten times in a row. Open Ark to see why.":
    "Απέτυχε δέκα φορές στη σειρά. Ανοίξτε το Ark για να δείτε γιατί.",
  "A routine could not run": "Μια ρουτίνα δεν μπόρεσε να εκτελεστεί",
  "Its chat was deleted. Open Ark to choose what to do.":
    "Η συνομιλία της διαγράφηκε. Ανοίξτε το Ark για να επιλέξετε τι θα γίνει.",
  "A routine finished": "Μια ρουτίνα ολοκληρώθηκε",
  "Open Ark to see what it did.": "Ανοίξτε το Ark για να δείτε τι έκανε.",
};

/**
 * What this worker says itself about a request, and what the buttons are called. What the server
 * says about one arrives in both languages (server/src/approvals/notify.ts).
 */
const REQUESTS_EL = {
  Approve: "Έγκριση",
  Decline: "Απόρριψη",
  Open: "Άνοιγμα",
  "A request is waiting for you": "Ένα αίτημα σας περιμένει",
  "Open Ark to read it and answer.":
    "Ανοίξτε το Ark για να το διαβάσετε και να απαντήσετε.",
  "Sending your answer…": "Αποστολή της απάντησής σας…",
  "Request approved": "Το αίτημα εγκρίθηκε",
  "Request declined": "Το αίτημα απορρίφθηκε",
  "Nothing more is needed from you.": "Δεν χρειάζεται κάτι άλλο από εσάς.",
  "Nothing was done. Nothing more is needed from you.":
    "Δεν έγινε τίποτα. Δεν χρειάζεται κάτι άλλο από εσάς.",
  "Approved, but it could not be carried out":
    "Εγκρίθηκε, αλλά δεν ολοκληρώθηκε",
  "Open Ark to see why.": "Ανοίξτε το Ark για να δείτε γιατί.",
  "Nothing was done": "Δεν έγινε τίποτα",
  "This request is no longer waiting for you.":
    "Αυτό το αίτημα δεν σας περιμένει πια.",
  "This request has changed. Tap to read it again.":
    "Το αίτημα άλλαξε. Πατήστε για να το διαβάσετε ξανά.",
  "Tap to read this request in Ark and answer it there.":
    "Πατήστε για να διαβάσετε το αίτημα στο Ark και να απαντήσετε εκεί.",
  "Sign in to answer": "Συνδεθείτε για να απαντήσετε",
  "Nothing was done. Sign in to Ark, then tap here to open the request.":
    "Δεν έγινε τίποτα. Συνδεθείτε στο Ark και πατήστε εδώ για να ανοίξετε το αίτημα.",
  "Your answer may not have arrived": "Η απάντησή σας ίσως δεν έφτασε",
  "Tap to see in Ark whether the request still waits for you.":
    "Πατήστε για να δείτε στο Ark αν το αίτημα σας περιμένει ακόμη.",
};

async function chosenLanguage() {
  try {
    const cache = await caches.open(SETTINGS);
    const stored = await cache.match("/__ark/language");
    return stored && (await stored.text()) === "el" ? "el" : "en";
  } catch {
    return "en";
  }
}

/** A request the server speaks of, or nothing if this is not one or is not whole. */
function requestIn(message) {
  const request = message?.request;
  return request && typeof request.id === "string" && request.id
    ? request
    : null;
}

/** All of a request's notifications share this, so there is one on the device at a time. */
function requestTag(id) {
  return `request-${id}`;
}

function requestPlace(id) {
  return `/approvals?request=${encodeURIComponent(id)}`;
}

/**
 * The buttons. Two is the most any browser shows. Approve only where the server says this
 * notification may offer it; Open wherever Approve is not; and no answer at all without the mark of
 * what is shown. Tapping the notification itself always opens the request, which is all there is on
 * a browser without buttons.
 */
function buttonsFor(request, say) {
  const answer = typeof request.seen === "string" && request.seen !== "";
  const button = (action, text) => ({ action, title: say(text) });
  if (answer && request.approve === true)
    return [button("approve", "Approve"), button("decline", "Decline")];
  if (answer && request.decline === true)
    return [button("open", "Open"), button("decline", "Decline")];
  return [button("open", "Open")];
}

/**
 * Whether somebody signed out on this device (src/lib/push/device.ts, `noteSignedOut`). The server
 * stops sending details when the session ends; this holds when it never heard of the sign-out.
 */
async function signedOutHere() {
  try {
    const cache = await caches.open(SETTINGS);
    return (await cache.match("/__ark/hide-requests")) !== undefined;
  } catch {
    return false;
  }
}

/** Safari takes notifications away from a site whose messages do not each show one. */
function mustAlwaysShow() {
  const agent = self.navigator?.userAgent || "";
  return /AppleWebKit/.test(agent) && !/Chrome|Chromium|Edg/.test(agent);
}

/**
 * A request that was decided, here or somewhere else: the notification that asked is replaced
 * without a sound, or simply closed while the app is in front of the person. Browsers want
 * something shown for every message, so where that notification is already gone, one quiet line
 * takes the place of the last such line and they never pile up.
 */
async function requestDecided(id, title, options) {
  let asked = [];
  try {
    asked = await self.registration.getNotifications({ tag: requestTag(id) });
  } catch {
    // A browser that cannot say what it is showing: the quiet line below still says it.
  }
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const inFront = windows.some(
    (window) => window.visibilityState === "visible",
  );
  if (inFront && !mustAlwaysShow()) {
    for (const one of asked) one.close();
    return;
  }
  await self.registration.showNotification(title, {
    ...options,
    tag: asked.length > 0 ? requestTag(id) : "requests-decided",
    silent: true,
  });
}

async function showPush(message) {
  const greek = (await chosenLanguage()) === "el";
  const request = requestIn(message);
  if (request) {
    const words = greek && message.el ? message.el : message;
    const text = (value) => (typeof value === "string" ? value : "");
    const options = {
      body: text(words.body),
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: requestTag(request.id),
      data: { url: requestPlace(request.id) },
    };
    const title = text(words.title) || "ArkAgent";
    if (request.settled === true) {
      await requestDecided(request.id, title, options);
      return;
    }
    const say = (english) => (greek && REQUESTS_EL[english]) || english;
    if (request.seen !== undefined && (await signedOutHere())) {
      options.body = say("Open Ark to read it and answer.");
      options.actions = buttonsFor({}, say);
      options.data.at = Date.now();
      await self.registration.showNotification(
        say("A request is waiting for you"),
        options,
      );
      return;
    }
    options.actions = buttonsFor(request, say);
    options.data.request = { id: request.id, seen: request.seen };
    // For the page to tell one it has not heard of yet from one that no longer waits.
    options.data.at = Date.now();
    await self.registration.showNotification(title, options);
    return;
  }
  const inGreek = (greek && message.el) || {};
  const say = (text) => (greek && NOTIFICATIONS_EL[text]) || text;
  const title =
    typeof message.title === "string" && message.title
      ? inGreek.title || say(message.title)
      : "ArkAgent";
  const options = {
    body:
      typeof message.body === "string" ? inGreek.body || say(message.body) : "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: typeof message.tag === "string" ? message.tag : undefined,
    data: { url: placeIn(message.url) },
  };
  await self.registration.showNotification(title, options);
}

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = {};
  }
  event.waitUntil(showPush(message));
});

/**
 * Bring an open window to a place in the app, or open one. False when the browser would not: some
 * allow it only for a few seconds after the tap.
 */
async function openPlace(place) {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  for (const window of windows) {
    if (
      new URL(window.url).origin === self.location.origin &&
      "focus" in window
    ) {
      try {
        const navigated = await window.navigate(place);
        await (navigated || window).focus();
        return true;
      } catch {
        // A window this worker does not control cannot be moved. Open another.
      }
    }
  }
  try {
    await self.clients.openWindow(place);
    return true;
  } catch {
    return false;
  }
}

/** How long an answer waits for the server before the person is told it may not have arrived. */
const ANSWER_WITHIN_MS = 20_000;

/** Requests an answer is on its way for, so a second press while it travels is not a second answer. */
const answering = new Set();

/**
 * What to say about what the server answered: its title, its text, and whether to open the app.
 *
 * Only an answer that says so is a decision. Anything else, including a page some network put in
 * the way, is "may not have arrived", and is never sent again by itself.
 */
async function outcomeOf(response) {
  if (response.status === 401 || response.status === 403) {
    return {
      title: "Sign in to answer",
      body: "Nothing was done. Sign in to Ark, then tap here to open the request.",
      open: true,
    };
  }
  const answer = await response.json().catch(() => null);
  if (response.status === 404 || response.status === 409) {
    const code = answer?.code;
    return {
      title: "Nothing was done",
      body:
        code === "changed"
          ? "This request has changed. Tap to read it again."
          : code === "open_app"
            ? "Tap to read this request in Ark and answer it there."
            : "This request is no longer waiting for you.",
    };
  }
  const status = response.ok && answer?.approval?.status;
  if (status === "approved")
    return {
      title: "Request approved",
      body: "Nothing more is needed from you.",
    };
  if (status === "rejected")
    return {
      title: "Request declined",
      body: "Nothing was done. Nothing more is needed from you.",
    };
  if (status === "failed")
    return {
      title: "Approved, but it could not be carried out",
      body: "Open Ark to see why.",
    };
  return NOT_KNOWN;
}

const NOT_KNOWN = {
  title: "Your answer may not have arrived",
  body: "Tap to see in Ark whether the request still waits for you.",
};

/**
 * Send the answer a person pressed, and say what came of it.
 *
 * The call is the Requests screen's own, from this origin and with this browser's session, plus the
 * mark of what the notification showed; the server refuses it if the request is not exactly that
 * any more. Every way it can end leaves something on the screen that leads to the request.
 */
async function answerRequest(request, decision) {
  if (answering.has(request.id)) return;
  answering.add(request.id);
  try {
    const greek = (await chosenLanguage()) === "el";
    const say = (text) => (greek && REQUESTS_EL[text]) || text;
    const show = (title, body, silent) =>
      self.registration.showNotification(say(title), {
        body: say(body),
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: requestTag(request.id),
        silent,
        data: { url: requestPlace(request.id) },
      });
    // Its buttons go first. If this worker is stopped half way, this is what stays.
    await show(
      "Sending your answer…",
      "Tap to see in Ark whether the request still waits for you.",
      true,
    );
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ANSWER_WITHIN_MS);
    let outcome;
    try {
      const response = await fetch(
        `/api/approvals/${encodeURIComponent(request.id)}/${decision}`,
        {
          method: "POST",
          credentials: "same-origin",
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ seen: request.seen }),
          signal: stop.signal,
        },
      );
      outcome = await outcomeOf(response);
    } catch {
      outcome = NOT_KNOWN;
    } finally {
      clearTimeout(timer);
    }
    // Said before the app is opened: a browser that will not open it still shows where to go.
    await show(outcome.title, outcome.body, false);
    if (outcome.open) await openPlace(requestPlace(request.id));
  } finally {
    answering.delete(request.id);
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const request = data.request;
  const decision =
    event.action === "approve"
      ? "approve"
      : event.action === "decline"
        ? "reject"
        : null;
  if (decision && request?.id && request.seen) {
    event.waitUntil(answerRequest(request, decision));
    return;
  }
  event.waitUntil(openPlace(placeIn(data.url)));
});
