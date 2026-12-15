#!/usr/bin/env bun
/**
 * BlackArk's trial signing tool (#109). Run on the signing computer only.
 *
 *   bun scripts/ark-trial.ts keygen [--dir <folder>]
 *       Makes the signing key. The PRIVATE key is written to <folder>/ark-trial-private.pem
 *       (default ~/.arktrial), readable by you alone, and is never printed. Only the PUBLIC key is
 *       printed: that is the one to post on #109, to be built into the next release
 *       (shared/trial-public-key.ts). No setting adds a key on an install (8 Dec 2026).
 *
 *   bun scripts/ark-trial.ts sign-profile <draft.json> [--key <pem>] [--out <file>]
 *       Checks a draft profile and writes <customer>.arktrial next to it (or to --out).
 *       issuedAt is set to now when the draft has none.
 *
 *   bun scripts/ark-trial.ts resign-profile <file.arktrial | draft.json --draft> --starts <date>
 *       --ends <date> [--add-employees <employees.json>] [--key <pem>] [--out <file>]
 *       Signs a new trial for the same customer from the approved profile: only the dates and the
 *       issue time change (Amgad, 2 Dec 2026). A newer profile replaces the older one on import.
 *       A .arktrial must be signed by a trial key the app trusts; a draft needs --draft.
 *       --add-employees appends named employees (a JSON list of roster entries, such as
 *       docs/trials/phone-agents-el.json; Amgad, 4 Dec 2026); everyone already approved stays as is.
 *
 *   bun scripts/ark-trial.ts sign-code --customer <id> --action extend --until <date> [--key <pem>]
 *   bun scripts/ark-trial.ts sign-code --customer <id> --action end|paid [--key <pem>]
 *       Prints one single-use unlock code for that customer.
 *
 *   bun scripts/ark-trial.ts sign-trial-code --customer <id> --until <date> [--plan team] [--addons phone] [--key <pem>]
 *       Prints a trial activation code (v0.1.42): opens ArkAgent on any computer until that moment.
 *       Signed with the trial key. The trial setup file counts as activation too, so a code is only
 *       needed where there is no setup session.
 *
 *   bun scripts/ark-trial.ts sign-license --customer <id> --period-end <date> [--plan team]
 *       [--seats 1] [--max-agents 5|10|20] [--addons phone] [--renew-url https://…] [--key <pem>]
 *       [--out <file>]
 *       Prints a paid licence key (v0.1.42), valid until the period end plus 7 days' grace. Signed
 *       with the licence key; until BlackArk makes a separate one, that is the trial key
 *       (shared/license-public-key.ts). Typing the same key again on a reinstall works.
 *
 *   bun scripts/ark-trial.ts selfserve-keygen [--dir <folder>]
 *       Makes the self-serve trial key for blackark.uk (v0.1.58): writes the config.php line to
 *       <folder>/selfserve-config.php.txt (default ~/.arkselfserve) and prints only the PUBLIC key.
 *       The app trusts that key for 7-day Ark Team trial codes and nothing else.
 *
 *   bun scripts/ark-trial.ts license-keygen [--dir <folder>]
 *       Makes the SEPARATE licence signing key for the payment server on blackark.uk (v0.1.44).
 *       Writes <folder>/license-config.php.txt (default ~/.arklicense) holding the one config line
 *       for blackark.uk's config.php, readable by you alone, and the private key as PEM beside it.
 *       Prints only the PUBLIC key: post that one on #109 so it is built into the app.
 *
 *   bun scripts/ark-trial.ts sign-license-for-trial <file.arktrial> --max-agents 5|10|20 [--seats 1]
 *       --out <file> [--key <pem>]
 *       The licence key that goes with a trial file: its customer and plan, ending exactly when the
 *       trial ends. Written to --out only. Sign it with the licence key, the one blackark.uk checks.
 *
 *   bun scripts/ark-trial.ts check-trial-licence <file.arktrial> <licence file>
 *       Checks a trial file and its licence key before they go to a customer: signed by the keys
 *       the app trusts, the same customer, the same end. Prints what they say, never the key.
 *
 *   bun scripts/ark-trial.ts show <file.arktrial | ARK1-code> [--public-key <base64>]
 *       Prints what a profile or a code says, and whether that key signed it.
 *
 * The private key is never committed, never sent anywhere and never put in an app. Anyone who has
 * it can make trials and codes for any customer: keep the file, and a backup of it, offline.
 */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { ROLES } from "../server/src/marketplace/official-roles";
import {
  type ActivationCode,
  LICENSE_GRACE_DAYS,
  readActivationCode,
} from "../shared/activation";
import { LICENSE_SIGNING_PUBLIC_KEY } from "../shared/license-public-key";
import { type AgentsPerSeat, isAgentsPerSeat, planById } from "../shared/plans";
import {
  CODE_PREFIX,
  encodeBase64Url,
  PROFILE_FORMAT,
  readProfile,
  readProfileFile,
  readUnlockCode,
  TRIAL_ADDONS,
  type TrialAddon,
  trialLengthDays,
  type UnlockCode,
} from "../shared/trial";
import { TRIAL_PUBLIC_KEYS } from "../shared/trial-public-key";
import {
  privateKeyFromPem,
  publicKeyFromBase64,
  publicKeyToBase64,
  signedByAny,
  signText,
} from "../shared/trial-sign";

const DEFAULT_DIR = join(homedir(), ".arktrial");
const KEY_FILE = "ark-trial-private.pem";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  const value = args[at + 1];
  if (!value || value.startsWith("--")) fail(`${name} needs a value.`);
  return value;
}

function loadKey(args: string[]) {
  const path = resolve(option(args, "--key") ?? join(DEFAULT_DIR, KEY_FILE));
  if (!existsSync(path)) {
    fail(`No private key at ${path}. Run keygen first, or give --key.`);
  }
  return privateKeyFromPem(readFileSync(path, "utf8"));
}

function keygen(args: string[]) {
  const dir = resolve(option(args, "--dir") ?? DEFAULT_DIR);
  const path = join(dir, KEY_FILE);
  if (existsSync(path)) {
    fail(
      `${path} already exists. It is not replaced: every trial signed with it would stop working.`,
    );
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(
    path,
    privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    { mode: 0o600, flag: "wx" },
  );
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows has no such mode; the file is in the user's own profile folder.
  }
  console.log(
    `Private key written to ${path} (keep it offline; never share it).`,
  );
  console.log("");
  console.log("PUBLIC key (post this one):");
  console.log(publicKeyToBase64(publicKey));
}

function licenseKeygen(args: string[]) {
  const dir = resolve(option(args, "--dir") ?? join(homedir(), ".arklicense"));
  const pem = join(dir, "ark-license-private.pem");
  const php = join(dir, "license-config.php.txt");
  if (existsSync(pem) || existsSync(php)) {
    fail(
      `${dir} already has a licence key. It is not replaced: every key signed with it would stop working.`,
    );
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const der = privateKey.export({ format: "der", type: "pkcs8" });
  const seed = Buffer.from(der.subarray(der.length - 32));
  const raw = Buffer.from(publicKeyToBase64(publicKey), "base64");
  // PHP sodium wants the 64-byte secret key: the 32-byte seed, then the 32-byte public key.
  const sodiumSecret = Buffer.concat([seed, raw]).toString("base64");
  writeFileSync(
    pem,
    privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    { mode: 0o600, flag: "wx" },
  );
  writeFileSync(
    php,
    `// Paste into checkin/config.php on blackark.uk, inside the array. Never post it anywhere.\n'license_secret_key' => '${sodiumSecret}',\n'license_public_key' => '${publicKeyToBase64(publicKey)}',\n`,
    { mode: 0o600, flag: "wx" },
  );
  for (const path of [pem, php]) {
    try {
      chmodSync(path, 0o600);
    } catch {
      // Windows has no such mode; the folder is in the user's own profile.
    }
  }
  console.log(
    `Licence key written to ${dir} (keep it offline except on blackark.uk).`,
  );
  console.log(`The config.php line is in ${php}.`);
  console.log("");
  console.log("PUBLIC licence key (post this one on #109):");
  console.log(publicKeyToBase64(publicKey));
}

/**
 * The self-serve trial key for blackark.uk (v0.1.58; Amgad, 26 Nov 2026). Like the licence key: only
 * the config.php line holds the secret, and it goes on blackark.uk alone. The app trusts its public
 * key for one thing only, a 7-day Ark Team trial code (shared/trial-public-key.ts).
 */
function selfServeKeygen(args: string[]) {
  const dir = resolve(
    option(args, "--dir") ?? join(homedir(), ".arkselfserve"),
  );
  const php = join(dir, "selfserve-config.php.txt");
  if (existsSync(php)) {
    fail(
      `${dir} already has a self-serve trial key. It is not replaced: every self-serve trial signed with it would stop working.`,
    );
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const der = privateKey.export({ format: "der", type: "pkcs8" });
  const seed = Buffer.from(der.subarray(der.length - 32));
  const raw = Buffer.from(publicKeyToBase64(publicKey), "base64");
  // PHP sodium wants the 64-byte secret key: the 32-byte seed, then the 32-byte public key.
  const sodiumSecret = Buffer.concat([seed, raw]).toString("base64");
  writeFileSync(
    php,
    `// Paste into checkin/config.php on blackark.uk, inside the array. Never post it anywhere.\n'selfserve_trial_secret_key' => '${sodiumSecret}',\n`,
    { mode: 0o600, flag: "wx" },
  );
  try {
    chmodSync(php, 0o600);
  } catch {
    // Windows has no such mode; the folder is in the user's own profile.
  }
  console.log(
    `The config.php line is in ${php} (blackark.uk only; never post it).`,
  );
  console.log("");
  console.log("PUBLIC self-serve trial key (post this one on #149):");
  console.log(publicKeyToBase64(publicKey));
}

function signProfile(args: string[]) {
  const draftPath = args[0];
  if (!draftPath || draftPath.startsWith("--")) {
    fail("Give the draft profile: sign-profile <draft.json>");
  }
  const draft = JSON.parse(readFileSync(resolve(draftPath), "utf8")) as Record<
    string,
    unknown
  >;
  draft.issuedAt ??= new Date().toISOString();
  signDraft(draft, args, dirname(resolve(draftPath)));
}

/**
 * A new trial for the same customer from what BlackArk already approved (Amgad, 2 Dec 2026): the
 * signed `.arktrial` or its draft, with only the dates and the issue time new. Nothing else in the
 * profile is retyped, so nothing else can change by mistake.
 */
function resignProfile(args: string[]) {
  const sourcePath = args[0];
  if (!sourcePath || sourcePath.startsWith("--")) {
    fail(
      "Give the approved profile: resign-profile <file.arktrial | draft.json> --starts <date> --ends <date>",
    );
  }
  const text = readFileSync(resolve(sourcePath), "utf8");
  let source: Record<string, unknown>;
  let signed: ReturnType<typeof readProfileFile> | null = null;
  try {
    signed = readProfileFile(text);
  } catch {
    signed = null;
  }
  if (signed) {
    // Only what BlackArk signed is re-signed as it is (Security Engineer, 2 Dec 2026: R1).
    if (
      !signedByAny(
        trialKeysFrom(args),
        signed.file.profile,
        signed.file.signature,
      )
    ) {
      fail(
        `${basename(sourcePath)} is not signed by BlackArk's trial key: nothing was re-signed.`,
      );
    }
    source = signed.profile as unknown as Record<string, unknown>;
  } else {
    if (!args.includes("--draft")) {
      fail(
        `${basename(sourcePath)} is not a signed trial file. To sign a draft you have reviewed, add --draft.`,
      );
    }
    source = JSON.parse(text) as Record<string, unknown>;
  }
  const startsAt = dateOption(args, "--starts");
  const endsAt = dateOption(args, "--ends");
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    fail("--ends must be after --starts.");
  }
  const addPath = option(args, "--add-employees");
  if (addPath) {
    let added: unknown;
    try {
      added = JSON.parse(readFileSync(resolve(addPath), "utf8"));
    } catch {
      fail(`${basename(addPath)} is not a JSON list of employees.`);
    }
    if (!Array.isArray(added) || added.length === 0) {
      fail(`${basename(addPath)} is not a JSON list of employees.`);
    }
    const roster = Array.isArray(source.roster) ? source.roster : [];
    const taken = new Set(
      roster.map((entry) => String((entry as { key?: unknown }).key)),
    );
    for (const entry of added as { key?: unknown }[]) {
      const entryKey = String(entry?.key ?? "");
      if (taken.has(entryKey)) {
        fail(
          `The approved profile already has an employee "${entryKey}": nothing was re-signed.`,
        );
      }
      taken.add(entryKey);
    }
    source = { ...source, roster: [...roster, ...added] };
  }
  signDraft(
    { ...source, startsAt, endsAt, issuedAt: new Date().toISOString() },
    args,
    dirname(resolve(sourcePath)),
  );
}

function signDraft(
  draft: Record<string, unknown>,
  args: string[],
  defaultDir: string,
) {
  const key = loadKey(args);
  const profile = readProfile(draft);
  const roles = new Set(ROLES.map((role) => role.slug));
  for (const entry of profile.roster) {
    if (entry.basedOn && !roles.has(entry.basedOn)) {
      fail(
        `${entry.key}: basedOn "${entry.basedOn}" is not an official role. Use one of: ${[...roles].join(", ")}`,
      );
    }
  }
  const encoded = encodeBase64Url(JSON.stringify(profile));
  const file = {
    format: PROFILE_FORMAT,
    profile: encoded,
    signature: signText(key, encoded),
  };
  const out = resolve(
    option(args, "--out") ??
      join(defaultDir, `${profile.customer.id}.arktrial`),
  );
  writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  chmodSync(out, 0o600);
  console.log(`Signed ${basename(out)} for ${profile.customer.name}:`);
  console.log(
    `  ${profile.startsAt} to ${profile.endsAt} (${trialLengthDays(profile.startsAt, profile.endsAt)} days), plan ${profile.plan}`,
  );
  console.log(
    `  ${profile.roster.length} employees, making more ${profile.createBlocked ? "blocked" : "allowed"}`,
  );
  for (const entry of profile.roster) {
    console.log(
      `    - ${entry.name} (${entry.title})${entry.lead ? ", lead" : ""}`,
    );
  }
  console.log(`  customer id: ${profile.customer.id}`);
  console.log(`  check-in: ${profile.checkInUrl ?? "none"}`);
  console.log(
    `  paid add-ons: ${profile.addons?.join(", ") ?? "none (phone answering stays off)"}`,
  );
  console.log(
    `  prepaid phone balance: ${profile.phonePrepaid ? `€${(profile.phonePrepaid.mils / 1000).toFixed(2)} excl. VAT, credited once by blackark.uk at the first check-in${profile.phonePrepaid.email ? `; low-balance email to ${profile.phonePrepaid.email} (${profile.phonePrepaid.country ?? "no country"})` : ""}` : "none"}`,
  );
}

function signCode(args: string[]) {
  const customer = option(args, "--customer") ?? fail("Give --customer <id>.");
  const action = option(args, "--action");
  if (action !== "extend" && action !== "end" && action !== "paid") {
    fail("Give --action extend, end or paid.");
  }
  const code: UnlockCode = {
    v: 1,
    customer,
    nonce: randomBytes(12).toString("base64url"),
    action,
    issuedAt: new Date().toISOString(),
  };
  if (action === "extend") {
    const until =
      option(args, "--until") ?? fail("extend needs --until <date>.");
    const time = Date.parse(until);
    if (Number.isNaN(time)) fail(`${until} is not a date.`);
    code.until = new Date(time).toISOString();
  }
  const key = loadKey(args);
  const payload = encodeBase64Url(JSON.stringify(code));
  const full = `${CODE_PREFIX}${payload}.${signText(key, payload)}`;
  // Checked back before it is printed, so a code that would be refused is never handed out.
  readUnlockCode(full);
  console.log(full);
}

function addonsOption(args: string[]): { addons?: TrialAddon[] } {
  const raw = option(args, "--addons");
  if (!raw) return {};
  const names = raw.split(",").map((name) => name.trim());
  for (const name of names) {
    if (!TRIAL_ADDONS.includes(name as TrialAddon)) {
      fail(
        `There is no add-on called ${name}. Known: ${TRIAL_ADDONS.join(", ")}`,
      );
    }
  }
  return { addons: names as TrialAddon[] };
}

function dateOption(args: string[], name: string): string {
  const value = option(args, name) ?? fail(`Give ${name} <date>.`);
  const time = Date.parse(value);
  if (Number.isNaN(time)) fail(`${value} is not a date.`);
  return new Date(time).toISOString();
}

function printActivation(code: ActivationCode, args: string[]) {
  const key = loadKey(args);
  const payload = encodeBase64Url(JSON.stringify(code));
  const full = `${CODE_PREFIX}${payload}.${signText(key, payload)}`;
  // Checked back before it is printed, so a code that would be refused is never handed out.
  readActivationCode(full);
  // --out: straight to a file only you can read, never through a console or its history (2 Dec 2026).
  const out = option(args, "--out");
  if (out) {
    writeFileSync(resolve(out), `${full}\n`, { mode: 0o600 });
    chmodSync(resolve(out), 0o600);
    console.log(`Wrote it to ${resolve(out)} (not shown here).`);
    return;
  }
  console.log(full);
}

/** The trial keys this repository's app trusts, or --trial-public-key (for tests only). */
function trialKeysFrom(args: string[]) {
  const given = option(args, "--trial-public-key");
  return (given ? [given] : [...TRIAL_PUBLIC_KEYS]).map(publicKeyFromBase64);
}

/**
 * The licence that goes with a trial file (Amgad, 2 Dec 2026): the file's customer and plan, ending at
 * the file's own end, at Ark Team's tier. Written only to --out, never printed.
 */
function signLicenseForTrial(args: string[]) {
  const profilePath = args[0];
  if (!profilePath || profilePath.startsWith("--")) {
    fail(
      "Use: sign-license-for-trial <file.arktrial> --max-agents 20 --out <file>",
    );
  }
  if (!option(args, "--out"))
    fail("Give --out <file>: the key is never printed.");
  const { profile } = readProfileFile(
    readFileSync(resolve(profilePath), "utf8"),
  );
  const tier =
    option(args, "--max-agents") ?? fail("Give --max-agents 5, 10 or 20.");
  if (!isAgentsPerSeat(Number(tier))) {
    fail("--max-agents is one of Ark Team's tiers: 5, 10 or 20.");
  }
  const seats = Number(option(args, "--seats") ?? "1");
  if (!Number.isInteger(seats) || seats < 1) fail("--seats is a whole number.");
  printActivation(
    {
      v: 1,
      action: "license",
      customer: profile.customer.id,
      nonce: randomBytes(12).toString("base64url"),
      issuedAt: new Date().toISOString(),
      plan: profile.plan,
      seats,
      maxAgents: Number(tier) as AgentsPerSeat,
      validUntil: new Date(Date.parse(profile.endsAt)).toISOString(),
    },
    args,
  );
}

/**
 * Before a trial file and its licence key go to a customer (2 Dec 2026): both signed by the keys this
 * repository's app trusts (the licence by the one blackark.uk checks, too), for the same customer, and
 * ending at the same moment. Prints what they say, never the key itself.
 */
function checkTrialLicence(args: string[]) {
  const [profilePath, licencePath] = args;
  if (!profilePath || !licencePath || licencePath.startsWith("--")) {
    fail("Use: check-trial-licence <file.arktrial> <licence file>");
  }
  const trialKeys = trialKeysFrom(args);
  const licenceKey = publicKeyFromBase64(
    option(args, "--licence-public-key") ?? LICENSE_SIGNING_PUBLIC_KEY,
  );
  const { file, profile } = readProfileFile(
    readFileSync(resolve(profilePath), "utf8"),
  );
  if (!signedByAny(trialKeys, file.profile, file.signature)) {
    fail("The trial file is not signed by BlackArk's trial key.");
  }
  const { payload, signature, code } = readActivationCode(
    readFileSync(resolve(licencePath), "utf8").trim(),
  );
  if (code.action !== "license") fail("The licence file holds no licence key.");
  if (!signedByAny([licenceKey], payload, signature)) {
    fail(
      "The licence is not signed by BlackArk's licence key, the one blackark.uk checks: sub-profiles and Help & support would refuse it.",
    );
  }
  if (code.customer !== profile.customer.id) {
    fail(
      `The licence is for ${code.customer}, the trial file for ${profile.customer.id}.`,
    );
  }
  if (Date.parse(code.validUntil) !== Date.parse(profile.endsAt)) {
    fail(
      `The licence does not end when the trial ends: ${code.validUntil} and ${profile.endsAt}.`,
    );
  }
  const perSeat = code.maxAgents ?? 5;
  console.log(
    `Both check out for ${profile.customer.id} (${profile.customer.name}):`,
  );
  console.log(
    `  trial file: ${profile.startsAt} to ${profile.endsAt} (${trialLengthDays(profile.startsAt, profile.endsAt)} days), ${profile.roster.length} employees set up`,
  );
  console.log(
    `  licence: ${code.plan}, ${code.seats} seat(s), up to ${perSeat * code.seats} digital employees, valid until ${code.validUntil}`,
  );
}

function signTrialCode(args: string[]) {
  const customer = option(args, "--customer") ?? fail("Give --customer <id>.");
  const plan = option(args, "--plan") ?? "team";
  if (!planById(plan) || plan === "internal") fail(`${plan} is not a plan.`);
  printActivation(
    {
      v: 1,
      action: "trial",
      customer,
      nonce: randomBytes(12).toString("base64url"),
      issuedAt: new Date().toISOString(),
      until: dateOption(args, "--until"),
      plan: plan as ActivationCode["plan"],
      ...addonsOption(args),
    },
    args,
  );
}

function signLicense(args: string[]) {
  const customer = option(args, "--customer") ?? fail("Give --customer <id>.");
  const plan = option(args, "--plan") ?? "team";
  if (!planById(plan)) fail(`${plan} is not a plan.`);
  const seats = Number(option(args, "--seats") ?? "1");
  if (!Number.isInteger(seats) || seats < 1) fail("--seats is a whole number.");
  const periodEnd = Date.parse(dateOption(args, "--period-end"));
  // Ark Team's tier (Amgad, 2 Dec 2026): read by the app since v0.1.49; absent counts as 5 per seat.
  const tier = option(args, "--max-agents");
  if (tier !== undefined && !isAgentsPerSeat(Number(tier))) {
    fail("--max-agents is one of Ark Team's tiers: 5, 10 or 20.");
  }
  const renewUrl = option(args, "--renew-url");
  if (renewUrl && !renewUrl.startsWith("https://")) {
    fail("--renew-url must start with https://.");
  }
  printActivation(
    {
      v: 1,
      action: "license",
      customer,
      nonce: randomBytes(12).toString("base64url"),
      issuedAt: new Date().toISOString(),
      plan: plan as ActivationCode["plan"],
      seats,
      ...(tier !== undefined
        ? { maxAgents: Number(tier) as AgentsPerSeat }
        : {}),
      validUntil: new Date(
        periodEnd + LICENSE_GRACE_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString(),
      ...addonsOption(args),
      ...(renewUrl ? { renewUrl } : {}),
    },
    args,
  );
}

function show(args: string[]) {
  const target = args[0] ?? fail("Give a .arktrial file or an ARK1- code.");
  const publicKey = option(args, "--public-key");
  const keys = publicKey ? [publicKeyFromBase64(publicKey)] : [];
  if (target.startsWith(CODE_PREFIX)) {
    let read: { payload: string; signature: string; code: unknown };
    try {
      read = readActivationCode(target);
    } catch {
      read = readUnlockCode(target);
    }
    const { payload, signature, code } = read;
    console.log(JSON.stringify(code, null, 2));
    if (publicKey) {
      console.log(
        signedByAny(keys, payload, signature)
          ? "Signed by that key."
          : "NOT signed by that key.",
      );
    }
    return;
  }
  const { file, profile } = readProfileFile(
    readFileSync(resolve(target), "utf8"),
  );
  console.log(JSON.stringify(profile, null, 2));
  if (publicKey) {
    console.log(
      signedByAny(keys, file.profile, file.signature)
        ? "Signed by that key."
        : "NOT signed by that key.",
    );
  }
}

const [command, ...rest] = process.argv.slice(2);
try {
  switch (command) {
    case "keygen":
      keygen(rest);
      break;
    case "sign-profile":
      signProfile(rest);
      break;
    case "resign-profile":
      resignProfile(rest);
      break;
    case "sign-license-for-trial":
      signLicenseForTrial(rest);
      break;
    case "check-trial-licence":
      checkTrialLicence(rest);
      break;
    case "sign-code":
      signCode(rest);
      break;
    case "license-keygen":
      licenseKeygen(rest);
      break;
    case "selfserve-keygen":
      selfServeKeygen(rest);
      break;
    case "sign-trial-code":
      signTrialCode(rest);
      break;
    case "sign-license":
      signLicense(rest);
      break;
    case "show":
      show(rest);
      break;
    default:
      fail(
        "Use: keygen | selfserve-keygen | sign-profile <draft.json> | sign-code --customer <id> --action extend|end|paid | sign-trial-code --customer <id> --until <date> | sign-license --customer <id> --period-end <date> | show <file|code>",
      );
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
