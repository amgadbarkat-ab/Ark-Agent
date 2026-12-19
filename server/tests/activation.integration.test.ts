import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import {
  CODE_PREFIX,
  encodeBase64Url,
  PROFILE_FORMAT,
  readProfile,
} from "../../shared/trial";
import { signText } from "../../shared/trial-sign";
import type { Entitlement } from "../src/accounts/store";
import { createDatabase } from "../src/db/client";
import {
  activationState,
  trialCheckIns,
  trialCodes,
  trialRoster,
  trialState,
} from "../src/db/schema";
import {
  createActivationService,
  DEFAULT_LICENSE_URL,
  keyFetchDue,
  NOT_ACTIVATED_MESSAGE,
} from "../src/trial/activation";
import { createTrialService, TrialRefusedError } from "../src/trial/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const trialKey = generateKeyPairSync("ed25519");
const licenseKey = generateKeyPairSync("ed25519");
/** The licence signer's new key (Move 1, v0.1.77); `licenseKey` stands for blackark.uk's old one. */
const signerKey = generateKeyPairSync("ed25519");
const stranger = generateKeyPairSync("ed25519");

async function clear() {
  await database.delete(activationState);
  await database.delete(trialState);
  await database.delete(trialRoster);
  await database.delete(trialCodes);
  await database.delete(trialCheckIns);
}

beforeEach(clear);
afterAll(async () => {
  await clear();
  await database.$client.close();
});

let nonce = 0;
function signed(payload: Record<string, unknown>, key: KeyObject) {
  nonce += 1;
  const encoded = encodeBase64Url(
    JSON.stringify({
      v: 1,
      customer: "demo-shop",
      nonce: `nonce-${nonce}-abcdef`,
      issuedAt: "2026-11-17T08:00:00Z",
      ...payload,
    }),
  );
  return `${CODE_PREFIX}${encoded}.${signText(key, encoded)}`;
}

const trialCode = (
  over: Record<string, unknown> = {},
  key = trialKey.privateKey,
) =>
  signed(
    { action: "trial", plan: "team", until: "2026-12-17T00:00:00Z", ...over },
    key,
  );

const license = (
  over: Record<string, unknown> = {},
  key = licenseKey.privateKey,
) =>
  signed(
    {
      action: "license",
      plan: "team",
      seats: 1,
      validUntil: "2026-12-24T00:00:00Z",
      ...over,
    },
    key,
  );

function profileFile(over: Record<string, unknown> = {}) {
  const profile = readProfile({
    v: 1,
    customer: { id: "demo-shop", name: "Demo Shop" },
    issuedAt: "2026-11-15T10:00:00Z",
    startsAt: "2026-11-16T00:00:00Z",
    endsAt: "2026-12-16T00:00:00Z",
    plan: "team",
    createBlocked: true,
    roster: [
      {
        key: "front-desk",
        name: "Front Desk",
        title: "Front Desk",
        roleDescription: "Answers enquiries.",
        instructions: "Draft every reply for approval.",
      },
    ],
    ...over,
  });
  const encoded = encodeBase64Url(JSON.stringify(profile));
  return JSON.stringify({
    format: PROFILE_FORMAT,
    profile: encoded,
    signature: signText(trialKey.privateKey, encoded),
  });
}

function harness(
  required = true,
  start = "2026-11-17T09:00:00Z",
  licenseKeys: KeyObject[] = [licenseKey.publicKey],
) {
  let clock = new Date(start);
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  let answer: () => Response = () => Response.json({});
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return answer();
  }) as unknown as typeof fetch;
  const trial = createTrialService(database, {
    keys: [trialKey.publicKey],
    version: "0.1.42",
    now: () => clock,
    fetch: fakeFetch,
  });
  const activation = createActivationService(database, {
    required,
    trialKeys: [trialKey.publicKey],
    licenseKeys,
    trial,
    version: "0.1.42",
    now: () => clock,
    fetch: fakeFetch,
    counts: async () => ({
      people: 2,
      activePeople7d: 1,
      conversations7d: 4,
      phoneLine: false,
      os: "linux",
    }),
  });
  return {
    trial,
    activation,
    sent,
    answerWith: (make: () => Response) => {
      answer = make;
    },
    setClock: (iso: string) => {
      clock = new Date(iso);
    },
  };
}

const internal: Entitlement = {
  tenantId: "t",
  planId: "internal",
  planName: "Internal",
  subscriptionStatus: "active",
  maxActiveBots: null,
  canRun: true,
};

describe("activation (#109, v0.1.42)", () => {
  test("where it is not required (hosted, dev, CI), nothing changes", async () => {
    const { activation } = harness(false);
    const view = await activation.current();
    expect(view).toMatchObject({
      required: false,
      allowed: true,
      state: "none",
    });
    expect(await activation.entitlement(internal)).toEqual(internal);
    expect(await activation.createBlocked()).toBe(false);
  });

  test("on a desktop install, nothing runs without a code, a key or the setup file", async () => {
    const { activation } = harness();
    expect(await activation.current()).toMatchObject({
      required: true,
      allowed: false,
      state: "none",
    });
    expect(await activation.entitlement(internal)).toMatchObject({
      canRun: false,
      blockedCode: "not_activated",
      blockedReason: NOT_ACTIVATED_MESSAGE,
    });
  });

  test("a trial activation code opens it until its fixed end, then not", async () => {
    const { activation, setClock } = harness();
    const applied = await activation.apply(trialCode());
    expect(applied).toMatchObject({ kind: "trial", changed: true });
    expect(applied.activation).toMatchObject({
      allowed: true,
      state: "trial",
      source: "trial-code",
      customerId: "demo-shop",
      planId: "team",
      until: "2026-12-17T00:00:00.000Z",
      daysLeft: 30,
    });
    expect(await activation.entitlement(internal)).toMatchObject({
      canRun: true,
      planId: "team",
      subscriptionStatus: "trialing",
    });
    setClock("2026-12-17T00:00:01Z");
    expect(await activation.current()).toMatchObject({
      allowed: false,
      state: "ended",
    });
    expect(await activation.entitlement(internal)).toMatchObject({
      canRun: false,
      blockedCode: "trial_ended",
    });
  });

  test("turning the clock back does not bring an ended trial back", async () => {
    const { activation, setClock } = harness();
    await activation.apply(trialCode());
    setClock("2026-12-18T09:00:00Z");
    expect((await activation.current()).state).toBe("ended");
    setClock("2026-11-20T09:00:00Z");
    expect((await activation.current()).state).toBe("ended");
  });

  test("a code signed by anyone else, or for the wrong key, is refused", async () => {
    const { activation } = harness();
    await expect(
      activation.apply(trialCode({}, stranger.privateKey)),
    ).rejects.toThrow("not signed by BlackArk");
    // A licence key signed with the trial key is not a licence key.
    await expect(
      activation.apply(license({}, trialKey.privateKey)),
    ).rejects.toThrow("not signed by BlackArk");
    await expect(activation.apply("ARK1-nonsense")).rejects.toThrow(
      TrialRefusedError,
    );
    expect((await activation.current()).state).toBe("none");
  });

  test("an already ended code or key is refused, with the day", async () => {
    const { activation } = harness();
    await expect(
      activation.apply(trialCode({ until: "2026-11-10T00:00:00Z" })),
    ).rejects.toThrow("ended on 2026-11-10");
    await expect(
      activation.apply(license({ validUntil: "2026-11-10T00:00:00Z" })),
    ).rejects.toThrow("expired on 2026-11-10");
  });

  test("a paid licence key opens it, lifts the trial's block, and expires after its grace", async () => {
    const { activation, trial, setClock } = harness();
    await trial.importProfile(profileFile());
    expect(await activation.createBlocked()).toBe(true);
    const applied = await activation.apply(
      license({ addons: ["phone"], seats: 3 }),
    );
    expect(applied.activation).toMatchObject({
      state: "paid",
      source: "license",
      customerName: "Demo Shop",
      seats: 3,
      addons: ["phone"],
    });
    expect(await activation.createBlocked()).toBe(false);
    expect(await activation.addonEnabled("phone")).toBe(true);
    expect(await activation.entitlement(internal)).toMatchObject({
      canRun: true,
      subscriptionStatus: "active",
      planId: "team",
    });
    setClock("2026-12-24T00:00:01Z");
    expect(await activation.current()).toMatchObject({
      allowed: false,
      state: "expired",
    });
    expect(await activation.entitlement(internal)).toMatchObject({
      canRun: false,
      blockedCode: "license_expired",
    });
    expect(await activation.addonEnabled("phone")).toBe(false);
  });

  /*
   * Amgad, 8 Dec 2026 (no profit risk, for good): what is stored is believed only while it still
   * matches the signed key it came from. Read on every check, not only when typed in.
   */
  test("a stored licence edited in the database is not believed", async () => {
    const { activation, setClock } = harness();
    await activation.apply(license({ seats: 1 }));
    expect(await activation.current()).toMatchObject({
      allowed: true,
      seats: 1,
    });

    // A later end, more seats or another plan, written straight into the table.
    await database
      .update(activationState)
      .set({ validUntil: new Date("2030-01-01T00:00:00Z"), seats: 50 });
    expect(await activation.current()).toMatchObject({
      allowed: false,
      state: "none",
    });

    // A row whose signature is not BlackArk's at all.
    await clear();
    await activation.apply(license());
    const forged = license(
      { validUntil: "2030-01-01T00:00:00Z" },
      stranger.privateKey,
    );
    const [payload, signature] = forged.slice(CODE_PREFIX.length).split(".");
    await database.update(activationState).set({
      payload,
      signature,
      validUntil: new Date("2030-01-01T00:00:00Z"),
    });
    setClock("2026-12-25T00:00:00Z");
    expect(await activation.current()).toMatchObject({ allowed: false });

    // And a genuine key typed in again afterwards is taken as usual.
    setClock("2026-11-17T09:00:00Z");
    await activation.apply(license());
    expect(await activation.current()).toMatchObject({ allowed: true });
  });

  test("the same licence key typed again changes nothing; a shorter one is refused", async () => {
    const { activation } = harness();
    const key = license();
    expect((await activation.apply(key)).changed).toBe(true);
    expect((await activation.apply(key)).changed).toBe(false);
    await expect(
      activation.apply(license({ validUntil: "2026-12-20T00:00:00Z" })),
    ).rejects.toThrow("lasts as long or longer");
    await expect(activation.apply(trialCode())).rejects.toThrow(
      "already has a paid licence",
    );
  });

  test("a tier switch's key, same end but issued later, replaces the key on file (v0.1.49)", async () => {
    const { activation } = harness();
    expect((await activation.apply(license({ maxAgents: 5 }))).changed).toBe(
      true,
    );
    // Re-signed for the same paid period after a switch in the billing portal: it is taken.
    const switched = license({
      maxAgents: 20,
      issuedAt: "2026-11-18T08:00:00Z",
    });
    expect((await activation.apply(switched)).changed).toBe(true);
    // One issued earlier for the same period is not.
    await expect(
      activation.apply(
        license({ maxAgents: 10, issuedAt: "2026-11-17T09:00:00Z" }),
      ),
    ).rejects.toThrow("lasts as long or longer");
  });

  test("a code for another customer than this computer's is refused", async () => {
    const { activation, trial } = harness();
    await trial.importProfile(profileFile());
    await expect(
      activation.apply(license({ customer: "other-shop" })),
    ).rejects.toThrow("another customer");
  });

  test("the trial setup file counts as activation, and its unlock codes go through the same box", async () => {
    const { activation, trial } = harness();
    await trial.importProfile(profileFile());
    expect(await activation.current()).toMatchObject({
      allowed: true,
      state: "trial",
      source: "trial-profile",
      customerName: "Demo Shop",
    });
    const paid = await activation.apply(
      signed({ action: "paid" }, trialKey.privateKey),
    );
    expect(paid.kind).toBe("paid");
    expect(paid.activation).toMatchObject({ state: "paid", until: null });
  });

  test("an ended setup-file trial blocks, until a licence key arrives", async () => {
    const { activation, trial, setClock } = harness();
    await trial.importProfile(profileFile());
    setClock("2026-12-16T00:00:01Z");
    expect(await activation.current()).toMatchObject({
      allowed: false,
      state: "ended",
    });
    expect((await activation.entitlement(internal)).canRun).toBe(false);
    await activation.apply(license());
    expect((await activation.current()).state).toBe("paid");
    expect((await activation.entitlement(internal)).canRun).toBe(true);
  });

  test("renewal sends ids and the key as its proof, and takes a renewed key", async () => {
    const { activation, sent, answerWith, setClock } = harness();
    const first = license({
      renewUrl: "https://blackark.example/checkin/renew/",
    });
    await activation.apply(first);
    const renewed = license({
      issuedAt: "2026-12-20T08:00:00Z",
      validUntil: "2027-01-24T00:00:00Z",
      renewUrl: "https://blackark.example/checkin/renew/",
    });
    answerWith(() => Response.json({ key: renewed }));
    setClock("2026-12-20T09:00:00Z");
    expect(await activation.renew()).toBe("renewed");
    expect(Object.keys(sent[0]?.body ?? {}).sort()).toEqual([
      "customerId",
      "installId",
      "nonce",
      "proof",
      "validUntil",
      "version",
    ]);
    // The proof is the licence key itself, exactly as BlackArk signed it (v0.1.49).
    const [payload, signature] = first.slice(CODE_PREFIX.length).split(".");
    expect(sent[0]?.url).toBe("https://blackark.example/checkin/renew/");
    expect(sent[0]?.body.proof).toEqual({ kind: "code", payload, signature });
    expect(await activation.current()).toMatchObject({
      until: "2027-01-24T00:00:00.000Z",
      renewHost: "blackark.example",
      lastRenewError: null,
    });
    // No newer key: nothing changes, and that is not an error.
    answerWith(() => Response.json({}));
    expect(await activation.renew()).toBe("unchanged");
    // A forged key in the answer is not taken.
    answerWith(() =>
      Response.json({
        key: license(
          { validUntil: "2028-01-01T00:00:00Z" },
          stranger.privateKey,
        ),
      }),
    );
    expect(await activation.renew()).toBe("failed");
    expect((await activation.current()).until).toBe("2027-01-24T00:00:00.000Z");
  });

  test("a licence that renews needs BlackArk's signed confirmation within 3 days", async () => {
    const { activation, answerWith, setClock } = harness();
    const renewUrl = "https://blackark.example/checkin/renew/";
    await activation.apply(license({ renewUrl }));
    expect(await activation.current()).toMatchObject({
      state: "paid",
      allowed: true,
    });
    const [row] = await database.select().from(activationState);
    const confirm = (
      over: Record<string, unknown>,
      key = licenseKey.privateKey,
    ) => {
      const encoded = encodeBase64Url(
        JSON.stringify({
          v: 1,
          action: "confirm",
          customer: "demo-shop",
          installId: row?.installId,
          at: "2026-11-21T09:00:00Z",
          ...over,
        }),
      );
      return `${encoded}.${signText(key, encoded)}`;
    };

    // Four days on, with nothing from BlackArk: not run, and the reason is said.
    setClock("2026-11-21T09:00:00Z");
    answerWith(() => Response.json({}));
    expect(await activation.current()).toMatchObject({
      state: "unconfirmed",
      allowed: false,
    });
    expect(await activation.entitlement(internal)).toMatchObject({
      canRun: false,
      blockedCode: "license_unconfirmed",
    });
    // A confirmation signed by anyone else, for another install, or from another day is not kept.
    answerWith(() =>
      Response.json({ confirmed: confirm({}, stranger.privateKey) }),
    );
    await activation.renew();
    answerWith(() =>
      Response.json({
        confirmed: confirm({
          installId: "00000000-0000-0000-0000-000000000000",
        }),
      }),
    );
    await activation.renew();
    expect((await activation.current()).state).toBe("unconfirmed");
    // Dated by BlackArk, not this computer: a clock 15 minutes off still takes it (H1).
    answerWith(() =>
      Response.json({ confirmed: confirm({ at: "2026-11-21T09:15:00Z" }) }),
    );
    await activation.renew();
    expect((await activation.current()).state).toBe("paid");
    await database
      .update(activationState)
      .set({ confirmedPayload: null, confirmedSignature: null });
    expect((await activation.current()).state).toBe("unconfirmed");
    // BlackArk's own confirmation opens it again, for 3 more days.
    answerWith(() => Response.json({ confirmed: confirm({}) }));
    await activation.renew();
    expect(await activation.current()).toMatchObject({
      state: "paid",
      allowed: true,
    });
    setClock("2026-11-24T08:00:00Z");
    expect((await activation.current()).state).toBe("paid");
    setClock("2026-11-24T10:00:00Z");
    expect((await activation.current()).state).toBe("unconfirmed");
    // The renewal address blanked in the database: the row no longer matches its key (M1).
    await database.update(activationState).set({ renewUrl: null });
    expect((await activation.current()).allowed).toBe(false);
    await database.update(activationState).set({ renewUrl });
    // Edited in the database to a later day, it no longer checks.
    await database.update(activationState).set({ confirmedSignature: "x" });
    expect((await activation.current()).state).toBe("unconfirmed");
  });

  test("a licence issued for use offline needs no confirmation", async () => {
    const { activation, setClock } = harness();
    await activation.apply(license());
    setClock("2026-12-20T09:00:00Z");
    expect((await activation.current()).state).toBe("paid");
  });

  test("a trial code's add-on switches it on while the trial runs", async () => {
    const { activation, setClock } = harness();
    await activation.apply(trialCode({ addons: ["phone"] }));
    expect(await activation.addonEnabled("phone")).toBe(true);
    setClock("2026-12-18T00:00:00Z");
    expect(await activation.addonEnabled("phone")).toBe(false);
  });
});

describe("activation after payment (#109, v0.1.49)", () => {
  const toBlackArk = (sent: { url: string }[]) =>
    sent.filter((request) => request.url === DEFAULT_LICENSE_URL);

  test("a trial install asks blackark.uk with its signed profile, and the paid key unlocks it as a typed key would", async () => {
    const { activation, trial, sent, answerWith, setClock } = harness();
    await trial.importProfile(profileFile());
    setClock("2026-12-16T00:00:01Z");
    expect((await activation.current()).allowed).toBe(false);
    const paid = license({ validUntil: "2027-01-23T00:00:00Z" });
    answerWith(() => Response.json({ key: paid }));
    expect(await activation.fetchKey()).toBe("activated");
    const [request] = toBlackArk(sent);
    expect(request?.body).toMatchObject({
      customerId: "demo-shop",
      // No key yet: the start of time, which today's renew/ (v0.1.44) also reads.
      validUntil: "1970-01-01T00:00:00.000Z",
      proof: { kind: "profile" },
    });
    expect(Object.keys(request?.body ?? {}).sort()).toEqual([
      "customerId",
      "installId",
      "proof",
      "validUntil",
      "version",
    ]);
    const view = await activation.current();
    expect(view).toMatchObject({
      allowed: true,
      state: "paid",
      source: "license",
      customerName: "Demo Shop",
      until: "2027-01-23T00:00:00.000Z",
      paymentReceivedAt: "2026-12-16T00:00:01.000Z",
    });
    expect(await activation.createBlocked()).toBe(false);
    // Exactly what typing it would have done: the same key typed now changes nothing.
    expect((await activation.apply(paid)).changed).toBe(false);
  });

  test("an install on a trial activation code sends that code as its proof", async () => {
    const { activation, sent, answerWith } = harness();
    const code = trialCode();
    await activation.apply(code);
    answerWith(() => Response.json({}));
    expect(await activation.fetchKey()).toBe("unchanged");
    const [payload, signature] = code.slice(CODE_PREFIX.length).split(".");
    expect(toBlackArk(sent)[0]?.body.proof).toEqual({
      kind: "code",
      payload,
      signature,
    });
    expect((await activation.current()).paymentReceivedAt).toBeNull();
  });

  test("an install with nothing to prove asks nothing", async () => {
    const { activation, sent } = harness();
    expect(await activation.fetchKey()).toBe("none");
    expect(toBlackArk(sent)).toEqual([]);
  });

  test("a key for another customer, or a forged one, is not taken", async () => {
    const { activation, trial, answerWith } = harness();
    await trial.importProfile(profileFile());
    answerWith(() =>
      Response.json({ key: license({ customer: "other-shop" }) }),
    );
    expect(await activation.fetchKey()).toBe("failed");
    answerWith(() => Response.json({ key: license({}, stranger.privateKey) }));
    expect(await activation.fetchKey()).toBe("failed");
    answerWith(() => Response.json({ key: trialCode() }));
    expect(await activation.fetchKey()).toBe("failed");
    expect(await activation.current()).toMatchObject({
      state: "trial",
      source: "trial-profile",
      paymentReceivedAt: null,
    });
  });

  test("the buy page link carries this install's customer id, until it is paid", async () => {
    const { activation, trial, answerWith } = harness();
    expect((await activation.current()).buyUrl).toBeNull();
    await trial.importProfile(profileFile());
    expect((await activation.current()).buyUrl).toBe(
      "https://blackark.uk/checkin/buy/?customer=demo-shop",
    );
    answerWith(() => Response.json({ key: license() }));
    await activation.fetchKey();
    expect((await activation.current()).buyUrl).toBeNull();
    // Not on a hosted deployment, where nothing is activated.
    await clear();
    const hosted = harness(false);
    await hosted.trial.importProfile(profileFile());
    expect((await hosted.activation.current()).buyUrl).toBeNull();
  });

  test("a trial with the phone add-on opens the buy page with the phone add-on", async () => {
    const { activation, trial } = harness();
    await trial.importProfile(profileFile({ addons: ["phone"] }));
    expect((await activation.current()).buyUrl).toBe(
      "https://blackark.uk/checkin/buy/?customer=demo-shop&phone=1",
    );
  });
});

describe("every activated install checks in once a day (v0.1.72)", () => {
  const CHECKIN = "https://blackark.uk/checkin/";
  const checkIns = (sent: { url: string }[]) =>
    sent.filter((request) => request.url === CHECKIN);

  test("a licence-key install reports to blackark.uk with its key as proof, counts only", async () => {
    const { activation, sent, answerWith } = harness();
    const key = license();
    await activation.apply(key);
    answerWith(() => new Response(null, { status: 204 }));
    expect(await activation.checkIn()).toBe("sent");
    const [request] = checkIns(sent);
    const [payload, signature] = key.slice(CODE_PREFIX.length).split(".");
    expect(request?.body).toEqual({
      customerId: "demo-shop",
      installId: expect.any(String),
      version: "0.1.42",
      status: "paid",
      daysLeft: 37,
      endsAt: "2026-12-24T00:00:00.000Z",
      people: 2,
      activePeople7d: 1,
      conversations7d: 4,
      phoneLine: false,
      os: "linux",
      proof: { kind: "code", payload, signature },
    });
    const [row] = await database.select().from(activationState);
    expect(request?.body.installId).toBe(row?.installId);
    expect(row?.lastCheckInAt?.toISOString()).toBe("2026-11-17T09:00:00.000Z");
    expect(row?.lastCheckInError).toBeNull();
  });

  test("a trial-code install reports too, as a trial", async () => {
    const { activation, sent, answerWith } = harness();
    await activation.apply(trialCode());
    answerWith(() => new Response(null, { status: 204 }));
    expect(await activation.checkIn()).toBe("sent");
    expect(checkIns(sent)[0]?.body).toMatchObject({
      status: "trial",
      daysLeft: 30,
      proof: { kind: "code" },
    });
  });

  test("an ended trial code still reports, as ended", async () => {
    const { activation, sent, answerWith, setClock } = harness();
    await activation.apply(trialCode());
    setClock("2026-12-18T00:00:00Z");
    answerWith(() => new Response(null, { status: 204 }));
    expect(await activation.checkIn()).toBe("sent");
    expect(checkIns(sent)[0]?.body).toMatchObject({
      status: "ended",
      daysLeft: 0,
    });
  });

  test("nothing activated, nothing sent", async () => {
    const { activation, sent } = harness();
    expect(await activation.checkIn()).toBe("none");
    expect(await activation.checkInDue()).toBe(false);
    expect(checkIns(sent)).toEqual([]);
  });

  test("an install whose trial profile names a check-in address is reported by the profile, not twice", async () => {
    const { activation, trial, sent } = harness();
    await trial.importProfile(
      profileFile({ checkInUrl: "https://blackark.example/checkin/" }),
    );
    await activation.apply(license());
    expect(await activation.checkIn()).toBe("none");
    expect(await activation.checkInDue()).toBe(false);
    expect(checkIns(sent)).toEqual([]);
  });

  test("a trial profile with no check-in address does not stop the licence's check-in", async () => {
    const { activation, trial, sent, answerWith } = harness();
    await trial.importProfile(profileFile());
    await activation.apply(license());
    answerWith(() => new Response(null, { status: 204 }));
    expect(await activation.checkIn()).toBe("sent");
    expect(checkIns(sent)[0]?.body.proof).toMatchObject({ kind: "code" });
  });

  test("once a day; after a failure, again within the hour", async () => {
    const { activation, answerWith, setClock } = harness();
    await activation.apply(license());
    expect(await activation.checkInDue()).toBe(true);
    answerWith(() => new Response(null, { status: 204 }));
    await activation.checkIn();
    setClock("2026-11-18T08:00:00Z");
    expect(await activation.checkInDue()).toBe(false);
    setClock("2026-11-18T09:00:00Z");
    expect(await activation.checkInDue()).toBe(true);
    answerWith(() => new Response(null, { status: 500 }));
    expect(await activation.checkIn()).toBe("failed");
    const [row] = await database.select().from(activationState);
    expect(row?.lastCheckInError).toBe("The check-in was refused (500).");
    expect(row?.lastCheckInAt?.toISOString()).toBe("2026-11-17T09:00:00.000Z");
    setClock("2026-11-18T09:59:00Z");
    expect(await activation.checkInDue()).toBe(false);
    setClock("2026-11-18T10:00:00Z");
    expect(await activation.checkInDue()).toBe(true);
  });

  test("after an update, the restarted app reports its new version at once, not up to a day later (Amgad, 19 Dec)", async () => {
    // The Control Board showed 0.1.74 for an install already running 0.1.76: the daily check-in
    // was not due yet, so the updated app said nothing until the next day.
    const before = harness();
    await before.activation.apply(license());
    before.answerWith(() => new Response(null, { status: 204 }));
    expect(await before.activation.checkIn()).toBe("sent");
    // An hour later the app restarts on the new version: a new process, the same database.
    const after = harness(true, "2026-11-17T10:00:00Z");
    expect(await after.activation.checkInDue()).toBe(true);
    after.answerWith(() => new Response(null, { status: 204 }));
    expect(await after.activation.checkIn()).toBe("sent");
    // Then the daily rhythm again.
    expect(await after.activation.checkInDue()).toBe(false);
    after.setClock("2026-11-18T09:00:00Z");
    expect(await after.activation.checkInDue()).toBe(false);
    after.setClock("2026-11-18T10:00:00Z");
    expect(await after.activation.checkInDue()).toBe(true);
  });

  test("goes next to the licence address when that is set (ARK_LICENSE_URL)", async () => {
    const sent: string[] = [];
    const trial = createTrialService(database, {
      keys: [trialKey.publicKey],
      version: "0.1.42",
    });
    const activation = createActivationService(database, {
      required: true,
      trialKeys: [trialKey.publicKey],
      licenseKeys: [licenseKey.publicKey],
      trial,
      version: "0.1.42",
      now: () => new Date("2026-11-17T09:00:00Z"),
      licenseUrl: "https://blackark.example/checkin/renew/",
      fetch: (async (url: string) => {
        sent.push(url);
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch,
    });
    await activation.apply(license());
    expect(await activation.checkIn()).toBe("sent");
    expect(sent).toEqual(["https://blackark.example/checkin/"]);
  });
});

describe("when the app asks for its key (#109, v0.1.49)", () => {
  const start = new Date("2026-11-19T08:00:00Z");
  const at = (ms: number) => new Date(start.getTime() + ms);
  const base = {
    paid: false,
    lastAttemptAt: null,
    lastRenewAt: null,
    failed: false,
    fastUntil: null,
  };

  test("on start-up, then every five minutes while it is not paid", () => {
    expect(keyFetchDue({ ...base, now: start })).toBe(true);
    const after = { ...base, lastAttemptAt: start };
    expect(keyFetchDue({ ...after, now: at(4 * 60_000) })).toBe(false);
    expect(keyFetchDue({ ...after, now: at(5 * 60_000) })).toBe(true);
  });

  test("every 20 seconds for 30 minutes after the buy page opens", () => {
    const fast = { ...base, lastAttemptAt: start, fastUntil: at(30 * 60_000) };
    expect(keyFetchDue({ ...fast, now: at(19_000) })).toBe(false);
    expect(keyFetchDue({ ...fast, now: at(20_000) })).toBe(true);
    const late = { ...fast, lastAttemptAt: at(30 * 60_000) };
    expect(keyFetchDue({ ...late, now: at(30 * 60_000 + 20_000) })).toBe(false);
  });

  test("once paid, once a day, and hourly after a failure", () => {
    const paid = {
      ...base,
      paid: true,
      lastRenewAt: start,
      lastAttemptAt: start,
    };
    expect(keyFetchDue({ ...paid, now: at(23 * 3_600_000) })).toBe(false);
    expect(keyFetchDue({ ...paid, now: at(24 * 3_600_000) })).toBe(true);
    const failed = { ...paid, failed: true };
    expect(keyFetchDue({ ...failed, now: at(59 * 60_000) })).toBe(false);
    expect(keyFetchDue({ ...failed, now: at(60 * 60_000) })).toBe(true);
    // The buy page does not make a paid install ask faster.
    expect(
      keyFetchDue({ ...paid, fastUntil: at(30 * 60_000), now: at(20_000) }),
    ).toBe(false);
  });

  test("after the phone add-on's payment page opens, a paid install asks every 20 seconds too (15 Dec 2026)", () => {
    const paid = {
      ...base,
      paid: true,
      lastRenewAt: start,
      lastAttemptAt: start,
      addonFastUntil: at(30 * 60_000),
    };
    expect(keyFetchDue({ ...paid, now: at(19_000) })).toBe(false);
    expect(keyFetchDue({ ...paid, now: at(20_000) })).toBe(true);
    const late = { ...paid, lastAttemptAt: at(30 * 60_000) };
    expect(keyFetchDue({ ...late, now: at(30 * 60_000 + 20_000) })).toBe(false);
  });
});

describe("the move to the licence signer's key (Move 1: v0.1.77 trusts both, v0.1.78 only the new)", () => {
  const both = () => [signerKey.publicKey, licenseKey.publicKey];
  const oldKeyLicence = () => license({ maxAgents: 10 });
  /** The same licence, re-signed by the signer: same end, issued later, another nonce. */
  const reSigned = () =>
    license(
      { maxAgents: 10, issuedAt: "2026-11-17T09:30:00Z" },
      signerKey.privateKey,
    );

  test("trusting both keys, an old-key licence is renewed to the same licence under the new key", async () => {
    const { activation, answerWith } = harness(true, undefined, both());
    expect((await activation.apply(oldKeyLicence())).changed).toBe(true);
    answerWith(() => Response.json({ key: reSigned() }));
    expect(await activation.fetchKey()).toBe("renewed");
    expect(await activation.current()).toMatchObject({
      state: "paid",
      until: "2026-12-24T00:00:00.000Z",
    });
    // What is on file now is the new key's: a release that trusts only the new key keeps it.
    const later = harness(true, undefined, [signerKey.publicKey]);
    expect(await later.activation.current()).toMatchObject({
      allowed: true,
      state: "paid",
    });
  });

  test("once the old key is dropped, an install still holding an old-key licence proves itself with it and is renewed onto the new key", async () => {
    const held = oldKeyLicence();
    await harness(true, undefined, both()).activation.apply(held);
    const { activation, sent, answerWith } = harness(true, undefined, [
      signerKey.publicKey,
    ]);
    // Not trusted any more: it does not count as paid on its own.
    expect((await activation.current()).allowed).toBe(false);
    answerWith(() => Response.json({ key: reSigned() }));
    expect(await activation.fetchKey()).toBe("activated");
    // It asked with the old licence as its proof; blackark.uk accepts old-key proofs for good.
    const [payload, signature] = held.slice(CODE_PREFIX.length).split(".");
    expect(sent.at(-1)?.body.proof).toEqual({
      kind: "code",
      payload,
      signature,
    });
    expect(await activation.current()).toMatchObject({
      allowed: true,
      state: "paid",
      until: "2026-12-24T00:00:00.000Z",
    });
  });

  test("a licence signed by any other key is still refused", async () => {
    const { activation } = harness(true, undefined, both());
    await expect(
      activation.apply(license({}, stranger.privateKey)),
    ).rejects.toThrow();
  });
});
