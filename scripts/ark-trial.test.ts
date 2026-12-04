import { afterAll, expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readActivationCode } from "../shared/activation";
import { readProfileFile } from "../shared/trial";

/**
 * `sign-license --max-agents` (Amgad, 2 Dec 2026, for Eurodiagnosi): a licence key can carry Ark Team's
 * tier, which the app has read since v0.1.49; without it a key counts as 5 per seat. With a throwaway
 * key made here, never BlackArk's.
 */
const dir = mkdtempSync(join(tmpdir(), "ark-trial-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const script = join(import.meta.dir, "ark-trial.ts");

function run(...args: string[]) {
  const result = Bun.spawnSync(["bun", script, ...args], {
    env: { ...process.env, HOME: dir },
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString().trim(),
    err: result.stderr.toString(),
  };
}

const key = join(dir, "keys", "ark-trial-private.pem");
const made = run("keygen", "--dir", join(dir, "keys"));
expect(made.code).toBe(0);
const publicKey = made.out.split("\n").at(-1) ?? "";

test("an Ark Team 20 licence for one seat, ending a week before its grace ends", () => {
  const signed = run(
    "sign-license",
    "--customer",
    "demo-clinic",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--max-agents",
    "20",
    "--key",
    key,
  );
  expect(signed.code).toBe(0);
  const { code } = readActivationCode(signed.out);
  expect(code).toMatchObject({
    action: "license",
    customer: "demo-clinic",
    plan: "team",
    seats: 1,
    maxAgents: 20,
    validUntil: "2026-12-31T22:00:00.000Z",
  });
});

test("without --max-agents the key carries no tier, as before", () => {
  const signed = run(
    "sign-license",
    "--customer",
    "demo-clinic",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--key",
    key,
  );
  expect(signed.code).toBe(0);
  expect(readActivationCode(signed.out).code).not.toHaveProperty("maxAgents");
});

test("only Ark Team's tiers are accepted", () => {
  const signed = run(
    "sign-license",
    "--customer",
    "demo-clinic",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--max-agents",
    "15",
    "--key",
    key,
  );
  expect(signed.code).not.toBe(0);
  expect(signed.out).toBe("");
  expect(signed.err).toContain("5, 10 or 20");
});

/**
 * `resign-profile` (Amgad, 2 Dec 2026): a new trial for the same customer from the profile BlackArk
 * already approved, a signed `.arktrial` or its draft, with only the dates and the issue time new.
 */
test("re-signing keeps every field but the dates and the issue time", () => {
  const example = join(
    import.meta.dir,
    "..",
    "docs",
    "trials",
    "profile-draft-example.json",
  );
  const draft = JSON.parse(readFileSync(example, "utf8"));
  draft.issuedAt = "2026-11-15T10:00:00.000Z";
  const draftPath = join(dir, "old.json");
  writeFileSync(draftPath, JSON.stringify(draft));
  const old = join(dir, "old.arktrial");
  expect(run("sign-profile", draftPath, "--out", old, "--key", key).code).toBe(
    0,
  );
  const fresh = join(dir, "new.arktrial");
  const signed = run(
    "resign-profile",
    old,
    "--starts",
    "2026-12-02T00:00:00+02:00",
    "--ends",
    "2027-01-01T00:00:00+02:00",
    "--out",
    fresh,
    "--key",
    key,
    "--trial-public-key",
    publicKey,
  );
  expect(signed.code).toBe(0);
  expect(signed.out).toContain("30 days");
  expect(signed.out).toContain("Front Desk");
  const before = readProfileFile(readFileSync(old, "utf8")).profile;
  const after = readProfileFile(readFileSync(fresh, "utf8")).profile;
  expect(after.startsAt).toBe("2026-12-01T22:00:00.000Z");
  expect(after.endsAt).toBe("2026-12-31T22:00:00.000Z");
  expect(Date.parse(after.issuedAt)).toBeGreaterThan(
    Date.parse(before.issuedAt),
  );
  const { startsAt: _s, endsAt: _e, issuedAt: _i, ...rest } = after;
  const { startsAt: _s2, endsAt: _e2, issuedAt: _i2, ...was } = before;
  expect(rest).toEqual(was);
});

test("re-signing refuses an end before the start", () => {
  const signed = run(
    "resign-profile",
    join(dir, "old.arktrial"),
    "--starts",
    "2027-01-01T00:00:00+02:00",
    "--ends",
    "2026-12-02T00:00:00+02:00",
    "--out",
    join(dir, "bad.arktrial"),
    "--key",
    key,
    "--trial-public-key",
    publicKey,
  );
  expect(signed.code).not.toBe(0);
});

/**
 * `--add-employees` (Amgad, 4 Dec 2026, for Eurodiagnosi): the re-signed trial also names more
 * employees, such as the five phone agents in docs/trials/phone-agents-el.json; everyone already in
 * the approved profile stays exactly as approved.
 */
test("re-signing can add named employees, and keeps everyone already approved", () => {
  const added = join(
    import.meta.dir,
    "..",
    "docs",
    "trials",
    "phone-agents-el.json",
  );
  const out = join(dir, "with-phone.arktrial");
  const signed = run(
    "resign-profile",
    join(dir, "old.arktrial"),
    "--starts",
    "2026-12-07T00:00:00+02:00",
    "--ends",
    "2027-01-06T00:00:00+02:00",
    "--add-employees",
    added,
    "--out",
    out,
    "--key",
    key,
    "--trial-public-key",
    publicKey,
  );
  expect(signed.code).toBe(0);
  const before = readProfileFile(
    readFileSync(join(dir, "old.arktrial"), "utf8"),
  ).profile;
  const after = readProfileFile(readFileSync(out, "utf8")).profile;
  expect(after.roster.length).toBe(before.roster.length + 5);
  expect(after.roster.slice(0, before.roster.length)).toEqual(before.roster);
  const phone = after.roster.slice(before.roster.length);
  expect(phone.map((entry) => entry.key)).toEqual([
    "phone-1",
    "phone-2",
    "phone-3",
    "phone-4",
    "phone-5",
  ]);
  expect(phone.every((entry) => entry.basedOn === "front-desk")).toBe(true);
  expect(signed.out).toContain(phone[0]?.name ?? "missing");
});

test("re-signing refuses to add an employee whose key is already in the profile", () => {
  const twice = join(dir, "twice.json");
  writeFileSync(
    twice,
    JSON.stringify([
      {
        key: "front-desk",
        name: "Again",
        title: "Again",
        roleDescription: "Again.",
        instructions: "Again.",
      },
    ]),
  );
  const signed = run(
    "resign-profile",
    join(dir, "old.arktrial"),
    "--starts",
    "2026-12-07T00:00:00+02:00",
    "--ends",
    "2027-01-06T00:00:00+02:00",
    "--add-employees",
    twice,
    "--out",
    join(dir, "twice.arktrial"),
    "--key",
    key,
    "--trial-public-key",
    publicKey,
  );
  expect(signed.code).not.toBe(0);
  expect(signed.err).toContain("front-desk");
});

/** Security Engineer, 2 Dec (R1): only what BlackArk signed, or a draft named as one, is re-signed. */
test("re-signing refuses a trial file that BlackArk's trial key did not sign", () => {
  const signed = run(
    "resign-profile",
    join(dir, "old.arktrial"),
    "--starts",
    "2026-12-02T00:00:00+02:00",
    "--ends",
    "2027-01-01T00:00:00+02:00",
    "--out",
    join(dir, "unsigned-source.arktrial"),
    "--key",
    key,
  );
  expect(signed.code).not.toBe(0);
  expect(signed.err).toContain("not signed");
});

test("re-signing takes a draft only with --draft", () => {
  const args = [
    "resign-profile",
    join(dir, "old.json"),
    "--starts",
    "2026-12-02T00:00:00+02:00",
    "--ends",
    "2027-01-01T00:00:00+02:00",
    "--out",
    join(dir, "from-draft.arktrial"),
    "--key",
    key,
  ];
  expect(run(...args).code).not.toBe(0);
  expect(run(...args, "--draft").code).toBe(0);
});

test("a signed trial file is readable by its owner only", () => {
  const mode = statSync(join(dir, "new.arktrial")).mode & 0o777;
  expect(mode).toBe(0o600);
});

/**
 * For the signing computer (Windows, 2 Dec 2026): the licence key is written straight to a file, so
 * it never passes through a console, and the pair is checked before anyone carries it to a customer.
 */
test("--out writes the licence key to a file and prints no key", () => {
  const out = join(dir, "pair.licence.txt");
  const signed = run(
    "sign-license",
    "--customer",
    "example-customer",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--seats",
    "1",
    "--max-agents",
    "20",
    "--out",
    out,
    "--key",
    key,
  );
  expect(signed.code).toBe(0);
  expect(signed.out).not.toContain("ARK1-");
  const written = readFileSync(out, "utf8").trim();
  expect(readActivationCode(written).code).toMatchObject({ maxAgents: 20 });
});

test("check-trial-licence accepts a matching pair and names what it checked", () => {
  const checked = run(
    "check-trial-licence",
    join(dir, "new.arktrial"),
    join(dir, "pair.licence.txt"),
    "--trial-public-key",
    publicKey,
    "--licence-public-key",
    publicKey,
  );
  expect(checked.code).toBe(0);
  expect(checked.out).toContain("example-customer");
  expect(checked.out).toContain("20 digital employees");
  expect(checked.out).not.toContain("ARK1-");
});

test("check-trial-licence refuses a licence signed by another key", () => {
  const checked = run(
    "check-trial-licence",
    join(dir, "new.arktrial"),
    join(dir, "pair.licence.txt"),
    "--trial-public-key",
    publicKey,
  );
  expect(checked.code).not.toBe(0);
  expect(checked.err).toContain("licence");
});

test("check-trial-licence refuses a licence that ends on another day than the trial", () => {
  const other = join(dir, "other.licence.txt");
  run(
    "sign-license",
    "--customer",
    "example-customer",
    "--period-end",
    "2026-12-20T00:00:00+02:00",
    "--max-agents",
    "20",
    "--out",
    other,
    "--key",
    key,
  );
  const checked = run(
    "check-trial-licence",
    join(dir, "new.arktrial"),
    other,
    "--trial-public-key",
    publicKey,
    "--licence-public-key",
    publicKey,
  );
  expect(checked.code).not.toBe(0);
  expect(checked.err).toContain("end");
});

test("sign-license-for-trial makes the licence from the trial file: same customer, same end", () => {
  const out = join(dir, "for-trial.licence.txt");
  const signed = run(
    "sign-license-for-trial",
    join(dir, "new.arktrial"),
    "--max-agents",
    "20",
    "--out",
    out,
    "--key",
    key,
  );
  expect(signed.code).toBe(0);
  expect(signed.out).not.toContain("ARK1-");
  const { code } = readActivationCode(readFileSync(out, "utf8").trim());
  expect(code).toMatchObject({
    action: "license",
    customer: "example-customer",
    plan: "team",
    seats: 1,
    maxAgents: 20,
    validUntil: "2026-12-31T22:00:00.000Z",
  });
  const checked = run(
    "check-trial-licence",
    join(dir, "new.arktrial"),
    out,
    "--trial-public-key",
    publicKey,
    "--licence-public-key",
    publicKey,
  );
  expect(checked.code).toBe(0);
});

test("sign-license-for-trial needs --out, so the key is never printed", () => {
  const signed = run(
    "sign-license-for-trial",
    join(dir, "new.arktrial"),
    "--max-agents",
    "20",
    "--key",
    key,
  );
  expect(signed.code).not.toBe(0);
  expect(signed.out).not.toContain("ARK1-");
});
