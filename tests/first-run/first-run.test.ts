/**
 * A new customer's first minutes, in a real browser, before every release (Amgad, 8 Dec 2026).
 *
 * WHY. v0.1.66 to v0.1.68 passed every check and still could not be used: a new install signed in,
 * and then the terms screen sent the person to Activate and Activate sent them back, for ever. Every
 * piece had its own tests; nothing walked through what a customer actually does. This does.
 *
 * WHAT. The real server (`server/src/index.ts`) with the settings the desktop app gives it, against a
 * database made for the run, and the built app served by `app/serve.ts` exactly as an install serves
 * it. A browser then does what a person does:
 *
 * 1. A NEW INSTALL: the window opens with its set-up secret, the person makes the administrator's
 *    account, goes through the welcome walk-through, types a licence key on Activate, and reaches the
 *    home screen.
 * 2. A REINSTALL OVER A SURVIVING DATABASE (Amgad's PC, 8 Dec): the administrator already exists, the
 *    window has no set-up secret, and nothing is activated. Sign in, welcome, Activate, home.
 * 3. A RESTART WHILE SIGNED IN: the same window reloaded mid-way opens on the step still to do.
 * 4. A TRIAL FILE IN THE IMPORT FOLDER (Eurodiagnosi, 18 Dec 2026): staff left the customer's signed
 *    trial file for the desktop; the administrator signs in, and the trial activates the install
 *    with no Activate screen.
 *
 * 5. A FORGOTTEN PASSWORD (v0.1.80): locked out after wrong passwords, the administrator resets it with
 *    the code from the email, and signs in. BlackArk's mail service is a stand-in on this computer.
 * 6. A FREE TRIAL (v0.1.81): Activate has two tabs. The trial is the first one: name, company and
 *    email, the emailed code, and the trial opens the app. BlackArk's trial service is a stand-in.
 *    The other tests take the second tab, the key.
 *
 * Every screen change is checked for the error page ("Something went wrong", "Too many redirects"),
 * and each step must arrive within a time limit, so a loop or a dead button fails here instead of on
 * a customer's computer.
 *
 * Not part of `bun run test`: it starts a server, the app and a browser. CI runs it on every change
 * (`bun run test:first-run`), and a release is not offered for signing without it passing.
 * Needs the built app (`bun run --cwd app build`) and a PostgreSQL with pgvector (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { SQL } from "bun";
import { testDatabaseUrl } from "../../server/tests/support/database";
import {
  CODE_PREFIX,
  encodeBase64Url,
  PROFILE_FORMAT,
} from "../../shared/trial";
import { publicKeyToBase64, signText } from "../../shared/trial-sign";

const ENABLED = process.env.OPENBOT_FIRST_RUN === "1";
const ROOT = join(import.meta.dir, "..", "..");
const SERVER_DIR = join(ROOT, "server");
const DIST = join(ROOT, "app", "dist");

// Playwright is a dependency of agent-computer, which drives browsers for a living; the root has none.
// Loaded only when this suite runs: the root `bun test` reads this file too, to skip it, and its job
// does not install agent-computer's dependencies.
function loadPlaywright(): typeof import("playwright") {
  return createRequire(join(ROOT, "agent-computer", "package.json"))(
    "playwright",
  ) as typeof import("playwright");
}

const STEP_MS = 30_000;
const ADMIN = {
  name: "First Run Admin",
  email: "admin@first-run.test",
  password: "first-run-password-1",
};

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, fetch: () => new Response("") });
  const port = probe.port as number;
  await probe.stop(true);
  return port;
}

/** A licence key signed with a key made for this run, which the server is told to trust. */
function licenceKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const payload = encodeBase64Url(
    JSON.stringify({
      v: 1,
      action: "license",
      customer: "first-run-test",
      nonce: randomBytes(12).toString("base64url"),
      issuedAt: new Date().toISOString(),
      plan: "team",
      seats: 1,
      maxAgents: 5,
      validUntil: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    }),
  );
  return {
    code: `${CODE_PREFIX}${payload}.${signText(privateKey, payload)}`,
    publicKey: publicKeyToBase64(publicKey),
  };
}

/**
 * A trial file as BlackArk signs it (scripts/ark-trial.ts sign-profile), with a key made for this
 * run that the server is told to trust: a 30-day Ark Team trial with two employees.
 */
function trialFile() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const profile = encodeBase64Url(
    JSON.stringify({
      v: 1,
      customer: { id: "first-run-clinic", name: "First Run Clinic" },
      issuedAt: new Date().toISOString(),
      startsAt: new Date(Date.now() - 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      plan: "team",
      createBlocked: true,
      roster: [
        {
          key: "front-desk",
          name: "Front Desk",
          title: "Front Desk",
          roleDescription: "Answers enquiries and takes messages.",
          instructions: "You are the front desk of First Run Clinic.",
          basedOn: "front-desk",
          lead: true,
        },
        {
          key: "accountant",
          name: "Accountant",
          title: "Accounting",
          roleDescription: "Prepares invoice drafts.",
          instructions: "You prepare accounting drafts for First Run Clinic.",
          basedOn: "accounting",
        },
      ],
    }),
  );
  return {
    text: JSON.stringify({
      format: PROFILE_FORMAT,
      profile,
      signature: signText(privateKey, profile),
    }),
    publicKey: publicKeyToBase64(publicKey),
  };
}

/** A trial code as blackark.uk signs one for a trial started by email, with a key made for this run. */
function emailedTrial() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const payload = encodeBase64Url(
    JSON.stringify({
      v: 1,
      action: "trial",
      customer: "first-run-free-trial",
      nonce: randomBytes(12).toString("base64url"),
      issuedAt: new Date().toISOString(),
      plan: "team",
      until: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    }),
  );
  return {
    code: `${CODE_PREFIX}${payload}.${signText(privateKey, payload)}`,
    publicKey: publicKeyToBase64(publicKey),
  };
}

type Install = {
  appUrl: string;
  /** The public half of this run's licence key. */
  licenceKey: string;
  setupToken: string;
  licence: string;
  /** A signed trial file the server trusts, as staff leave it in the desktop's import folder. */
  trialFile: string;
  serverLog: string;
  stop: () => Promise<void>;
};

/** Server and app as the desktop starts them (desktop/src-tauri/src/env.rs), on a fresh database. */
/**
 * `trustRunKey`: the server trusts this run's licence key through the test-only preload
 * (trust-run-key.ts), the one way in that an install does not have. `env` adds settings, as a
 * customer could in their own `.env`.
 */
async function startInstall(
  options: { trustRunKey?: boolean; env?: Record<string, string> } = {},
): Promise<Install> {
  const base = new URL(testDatabaseUrl());
  const databaseName = `ark_first_run_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const adminUrl = new URL(base);
  adminUrl.pathname = "/postgres";
  const owner = new SQL(adminUrl.toString(), { max: 1 });
  await owner.unsafe(`create database ${databaseName}`);
  const databaseUrl = new URL(base);
  databaseUrl.pathname = `/${databaseName}`;

  const plain = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    DATABASE_URL: databaseUrl.toString(),
  };
  // What a start runs first (docker-compose.yml, `database-check`). It may never stop one.
  const check = Bun.spawnSync(
    ["bun", "--no-env-file", "scripts/check-text-indexes.ts"],
    { cwd: SERVER_DIR, env: plain },
  );
  if (check.exitCode !== 0) {
    throw new Error(`The database check failed: ${check.stderr.toString()}`);
  }
  const migrate = Bun.spawnSync(
    ["bun", "--no-env-file", "scripts/migrate.ts"],
    { cwd: SERVER_DIR, env: plain },
  );
  if (migrate.exitCode !== 0) {
    throw new Error(`Migration failed: ${migrate.stderr.toString()}`);
  }

  const [serverPort, appPort] = [await freePort(), await freePort()];
  const setupToken = randomBytes(32).toString("hex");
  const { code, publicKey } = licenceKey();
  const trial = trialFile();
  const serverLog = join(
    "/tmp",
    `ark-first-run-${randomUUID().slice(0, 8)}.log`,
  );
  const appOrigins = [
    `http://localhost:${appPort}`,
    `http://127.0.0.1:${appPort}`,
    `http://[::1]:${appPort}`,
  ].join(",");

  const server = Bun.spawn(
    [
      "sh",
      "-c",
      `exec bun --no-env-file ${options.trustRunKey === false ? "" : `--preload ${join(import.meta.dir, "trust-run-key.ts")} `}src/index.ts > ${serverLog} 2>&1`,
    ],
    {
      cwd: SERVER_DIR,
      env: {
        ...plain,
        PORT: String(serverPort),
        SERVER_PORT: String(serverPort),
        NODE_ENV: "development",
        KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
        INTELLIGENCE_API_URL: "http://127.0.0.1:1",
        INTELLIGENCE_GATEWAY_WS_URL: "ws://127.0.0.1:1",
        INTELLIGENCE_API_KEY: "unused",
        TENANT_PACKAGE_DIR: join(ROOT, "examples", "fintech"),
        SERVER_INTERNAL_URL: `http://127.0.0.1:${serverPort}`,
        OPENBOT_PUBLIC_URL: `http://localhost:${serverPort}`,
        // What the desktop writes on every start (env.rs): one person per sign-in, made at first start.
        OPENBOT_SINGLE_USER: "false",
        OPENBOT_PASSWORD_SIGNIN: "true",
        INITIAL_ADMIN_EMAILS: "",
        BETTER_AUTH_URL: `http://localhost:${serverPort}`,
        TRUSTED_ORIGINS: appOrigins,
        ARK_LOOPBACK_HOST_ONLY: "true",
        ARK_SETUP_TOKEN: setupToken,
        ARK_ACTIVATION_REQUIRED: "true",
        // Read only by the test-only preload; an install has no use for it.
        FIRST_RUN_LICENSE_KEY: publicKey,
        FIRST_RUN_TRIAL_KEY: trial.publicKey,
        ...options.env,
      },
      stdout: "ignore",
      stderr: "ignore",
    },
  );
  const app = Bun.spawn(["bun", "serve.ts"], {
    cwd: join(ROOT, "app"),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      APP_PORT: String(appPort),
      SERVER_PORT: String(serverPort),
      LISTEN_HOSTS: "127.0.0.1",
      ARK_LOOPBACK_HOST_ONLY: "true",
    },
    stdout: "ignore",
    stderr: "ignore",
  });

  const appUrl = `http://127.0.0.1:${appPort}`;
  let up = false;
  for (let attempt = 0; attempt < 240 && !up; attempt++) {
    try {
      const answer = await fetch(`${appUrl}/api/auth/ok`);
      up = answer.status < 500;
    } catch {
      // Not listening yet.
    }
    if (!up) await Bun.sleep(500);
  }
  if (!up) {
    server.kill();
    app.kill();
    throw new Error(
      `The server did not come up. Its log:\n${await Bun.file(serverLog)
        .text()
        .catch(() => "(none)")}`,
    );
  }

  return {
    appUrl,
    licenceKey: publicKey,
    setupToken,
    licence: code,
    trialFile: trial.text,
    serverLog,
    stop: async () => {
      server.kill();
      app.kill();
      await Promise.all([server.exited, app.exited]);
      await owner.unsafe(
        `drop database if exists ${databaseName} with (force)`,
      );
      await owner.close();
    },
  };
}

type Page = import("playwright").Page;

/** Fails on the error page, which is what a redirect loop and a crash both end in. */
async function noErrorPage(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("Something went wrong");
  expect(text).not.toContain("Too many redirects");
}

/** Wait for a screen by its words, then check it is not the error page. */
async function arriveAt(page: Page, words: string, path?: string) {
  await page.getByText(words, { exact: false }).first().waitFor({
    timeout: STEP_MS,
  });
  if (path) expect(new URL(page.url()).pathname).toBe(path);
  await noErrorPage(page);
}

/**
 * The terms, before anything else (Amgad, 15 Dec 2026: the administrator accepts them at first sign-in,
 * as everybody on a desktop install does). Only once: a restart or a reinstall does not ask again.
 */
async function acceptTerms(page: Page) {
  await arriveAt(page, "Before you start", "/accept-terms");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Agree and continue" }).click();
}

/** The welcome walk-through: Continue until Get started. */
async function finishOnboarding(page: Page) {
  await arriveAt(page, "Welcome to", "/onboarding");
  for (let screen = 0; screen < 10; screen++) {
    const start = page.getByRole("button", { name: "Get started" });
    if (await start.count()) {
      await start.click();
      return;
    }
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForTimeout(300);
  }
  throw new Error("Onboarding never offered Get started.");
}

const TRIAL_TAB = "Start a free 7-day trial";
const KEY_TAB = "I have a licence or trial key";

/** Activate with a key: the second tab, with the trial's form out of the way. */
async function openKeyTab(page: Page) {
  await arriveAt(page, "Activate ArkAgent", "/activate");
  await page.getByRole("tab", { name: TRIAL_TAB, selected: true }).waitFor();
  expect(
    await page.getByLabel("Trial activation code or licence key").isVisible(),
  ).toBe(false);
  await page.getByRole("tab", { name: KEY_TAB }).click();
  await page.getByLabel("Company").waitFor({ state: "hidden" });
}

async function activate(page: Page, licence: string) {
  await openKeyTab(page);
  await page.getByLabel("Trial activation code or licence key").fill(licence);
  await page.getByRole("button", { name: "Activate", exact: true }).click();
  // "Done. Your paid licence is active." shows for a moment, then the app moves on by itself.
}

/** Something that follows an event a moment later. */
async function expectSoon<T>(read: () => Promise<T>, wanted: T) {
  const until = Date.now() + 5_000;
  while ((await read()) !== wanted && Date.now() < until) await Bun.sleep(50);
  expect(await read()).toBe(wanted);
}

/** The home screen: no step left, nothing in the way. */
async function arriveHome(page: Page) {
  await page.waitForURL((url) => url.pathname === "/", { timeout: STEP_MS });
  // The page settles: a loop would move it off "/" again within this time.
  await page.waitForTimeout(2_000);
  expect(new URL(page.url()).pathname).toBe("/");
  await noErrorPage(page);
}

describe.skipIf(!ENABLED)("a new customer's first minutes", () => {
  let browser: import("playwright").Browser;

  beforeAll(async () => {
    if (!existsSync(join(DIST, "index.html"))) {
      throw new Error(
        "app/dist is missing: build the app first (bun run --cwd app build).",
      );
    }
    const executablePath = process.env.FIRST_RUN_BROWSER?.trim();
    browser = await loadPlaywright().chromium.launch(
      executablePath ? { executablePath } : {},
    );
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  });

  test("a new install: make the administrator, onboarding, activate, home", async () => {
    const install = await startInstall();
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      // The desktop opens its own window with the set-up secret in the fragment.
      await page.goto(`${install.appUrl}/#ark-setup=${install.setupToken}`);
      await arriveAt(page, "Make the administrator's account");
      await page.getByLabel("Your name").fill(ADMIN.name);
      await page.getByLabel("Email").fill(ADMIN.email);
      await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
      await page.getByLabel("The password again").fill(ADMIN.password);
      await page
        .getByRole("button", { name: "Make the account and sign in" })
        .click();

      await acceptTerms(page);
      await finishOnboarding(page);
      await activate(page, install.licence);
      await arriveHome(page);

      // The desktop's own tools are there for its administrator (Amgad, 15 Dec 2026): Video editing
      // was off on every desktop install from per-person sign-in on, so Vitrina never had its tools.
      const video = await page.evaluate(async () => {
        const answer = await fetch("/api/video/status");
        return answer.ok
          ? ((await answer.json()) as { enabled?: boolean })
          : {};
      });
      expect(video.enabled).toBe(true);

      // The app follows the computer's light or dark setting until the person chooses, and the choice
      // is kept (v0.1.78; both used to open dark for everybody).
      const dark = () =>
        page.evaluate(() =>
          document.documentElement.classList.contains("dark"),
        );
      await page.emulateMedia({ colorScheme: "dark" });
      await expectSoon(dark, true);
      await page.emulateMedia({ colorScheme: "light" });
      await expectSoon(dark, false);
      await page.goto(`${install.appUrl}/settings`);
      await page.getByRole("radio", { name: "Dark" }).click();
      await expectSoon(dark, true);
      await page.reload();
      await page.getByRole("radio", { name: "Dark", checked: true }).waitFor();
      expect(await dark()).toBe(true);
      await page.goto(`${install.appUrl}/settings/plan`);
      await page.getByText(/Your licence covers/).waitFor();

      // Opened again after a restart: straight in, nothing asked twice.
      await page.goto(install.appUrl);
      await arriveHome(page);
    } catch (error) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nAt ${page.url()}\nServer log:\n${(
          await Bun.file(install.serverLog)
            .text()
            .catch(() => "")
        ).slice(-3000)}`,
      );
    } finally {
      await context.close();
      await install.stop();
    }
  }, 180_000);

  /*
   * Eurodiagnosi, 18 Dec 2026: BlackArk staff left the customer's signed trial file in the desktop's
   * import folder, and it never went in. Since sign-in per person (v0.1.54) the desktop sent it with
   * no session and the server answered 401, every time. Now the app hands it over with the
   * administrator's own session, once they are signed in, and the trial file activates the install:
   * no Activate screen, and the trial's employees are there.
   *
   * The desktop's two commands are played by the page here, as the desktop answers them
   * (desktop/src-tauri/src/trial_profile.rs: `waiting`, `answered`).
   */
  test("a trial file in the import folder reaches the server once the administrator signs in", async () => {
    const install = await startInstall();
    const context = await browser.newContext();
    await context.addInitScript((file: string) => {
      const answers: unknown[] = [];
      let waiting = [{ file: "first-run-clinic.arktrial", text: file }];
      (window as unknown as Record<string, unknown>).__arkTrialAnswers =
        answers;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        invoke: async (command: string, args?: Record<string, unknown>) => {
          if (command === "plugin:ark-trial|waiting_trial_files")
            return waiting;
          if (command === "plugin:ark-trial|trial_file_answered") {
            answers.push(args);
            if (Number(args?.status) >= 200 && Number(args?.status) < 300)
              waiting = [];
            return null;
          }
          throw new Error(`not in this test: ${command}`);
        },
      };
    }, install.trialFile);
    const page = await context.newPage();
    try {
      await page.goto(`${install.appUrl}/#ark-setup=${install.setupToken}`);
      await arriveAt(page, "Make the administrator's account");
      await page.getByLabel("Your name").fill(ADMIN.name);
      await page.getByLabel("Email").fill(ADMIN.email);
      await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
      await page.getByLabel("The password again").fill(ADMIN.password);
      await page
        .getByRole("button", { name: "Make the account and sign in" })
        .click();

      await acceptTerms(page);
      await finishOnboarding(page);
      // No Activate screen: the trial file activated this install.
      await arriveHome(page);

      const answers = (await page.evaluate(
        () =>
          (window as unknown as { __arkTrialAnswers: unknown[] })
            .__arkTrialAnswers,
      )) as { file: string; status: number }[];
      expect(answers[0]).toMatchObject({
        file: "first-run-clinic.arktrial",
        status: 200,
      });
      const trial = await page.evaluate(async () => {
        const answer = await fetch("/api/trial");
        return answer.ok ? await answer.json() : { status: answer.status };
      });
      expect(JSON.stringify(trial)).toContain("first-run-clinic");
    } catch (error) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nAt ${page.url()}\nServer log:\n${(
          await Bun.file(install.serverLog)
            .text()
            .catch(() => "")
        ).slice(-3000)}`,
      );
    } finally {
      await context.close();
      await install.stop();
    }
  }, 180_000);

  test("a reinstall over a surviving database: sign in, onboarding, activate, home", async () => {
    const install = await startInstall();
    // The administrator survived the uninstall; the terms and the activation did not.
    const made = await fetch(`${install.appUrl}/api/team/setup`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: install.appUrl,
        "x-ark-setup-token": install.setupToken,
      },
      body: JSON.stringify(ADMIN),
    });
    expect(made.status).toBe(201);

    const context = await browser.newContext();
    const page = await context.newPage();
    if (process.env.FIRST_RUN_DEBUG)
      page.on("response", async (r) => {
        if (r.url().includes("/api/"))
          console.log(
            r.request().method(),
            new URL(r.url()).pathname,
            r.status(),
            (r.headers()["set-cookie"] ?? "").slice(0, 80),
            r.status() >= 300
              ? (await r.text().catch(() => "")).slice(0, 200)
              : "",
          );
      });
    try {
      // A window with no set-up secret: the sign-in form, not the make-the-account one.
      await page.goto(install.appUrl);
      await arriveAt(page, "Sign in to");
      expect(
        await page.getByText("Make the administrator's account").count(),
      ).toBe(0);
      await page.getByLabel("Email").fill(ADMIN.email);
      await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
      // What was typed can be looked at, and is hidden again on request.
      const typed = page.getByLabel("Password", { exact: true });
      expect(await typed.getAttribute("type")).toBe("password");
      await page.getByRole("button", { name: "Show password" }).click();
      expect(await typed.getAttribute("type")).toBe("text");
      await page.getByRole("button", { name: "Hide password" }).click();
      expect(await typed.getAttribute("type")).toBe("password");
      // Light or dark is chosen here, before anybody is signed in, and what was typed stays.
      await page.getByRole("radio", { name: "Dark" }).click();
      await page.locator("html.dark").waitFor({ timeout: STEP_MS });
      await page.getByRole("radio", { name: "Light" }).click();
      await page.locator("html:not(.dark)").waitFor({ timeout: STEP_MS });
      await page.getByRole("button", { name: "Need help?" }).click();
      await page.getByText("support@blackark.uk").waitFor({ timeout: STEP_MS });
      expect(await typed.inputValue()).toBe(ADMIN.password);
      // The whole form is there in the smallest window the desktop app opens, nothing cut off sideways.
      await page.setViewportSize({ width: 720, height: 560 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page
        .getByRole("button", { name: "Sign in", exact: true })
        .scrollIntoViewIfNeeded();
      await page.getByRole("button", { name: "Sign in", exact: true }).click();

      // Restarted on the terms, still signed in: it opens there again, not an error.
      await arriveAt(page, "Before you start", "/accept-terms");
      await page.reload();
      await acceptTerms(page);
      // And on the welcome screen.
      await arriveAt(page, "Welcome to", "/onboarding");
      await page.reload();
      await finishOnboarding(page);

      await arriveAt(page, "Activate ArkAgent", "/activate");
      await page.reload();
      await activate(page, install.licence);
      await arriveHome(page);
    } catch (error) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nAt ${page.url()}\nServer log:\n${(
          await Bun.file(install.serverLog)
            .text()
            .catch(() => "")
        ).slice(-3000)}`,
      );
    } finally {
      await context.close();
      await install.stop();
    }
  }, 180_000);
  test("a forgotten password: sign out, reset it with the emailed code, sign in", async () => {
    // blackark.uk's password/, as this computer: at first not there yet, as before its deploy.
    const mails: Record<string, unknown>[] = [];
    let deployed = false;
    const blackark = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (!deployed) return new Response("Not Found", { status: 404 });
        const body = (await request.json()) as Record<string, unknown>;
        if (body.action === "check") return Response.json({ ready: true });
        mails.push(body);
        return Response.json({ sent: true }, { status: 202 });
      },
    });
    const install = await startInstall({
      env: {
        ARK_PASSWORD_MAIL_URL: `http://127.0.0.1:${blackark.port}/checkin/password/`,
      },
    });
    const made = await fetch(`${install.appUrl}/api/team/setup`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: install.appUrl,
        "x-ark-setup-token": install.setupToken,
      },
      body: JSON.stringify(ADMIN),
    });
    expect(made.status).toBe(201);
    const context = await browser.newContext();
    // Signed in somewhere else as well: the reset must end that session too.
    const elsewhere = await browser.newContext();
    const page = await context.newPage();
    const signIn = async (on: Page, password: string) => {
      await on.getByLabel("Email").fill(ADMIN.email);
      await on.getByLabel("Password", { exact: true }).fill(password);
      await on.getByRole("button", { name: "Sign in", exact: true }).click();
    };
    try {
      // ArkAgent's own window, as the desktop opens it.
      await page.goto(`${install.appUrl}/#ark-setup=${install.setupToken}`);
      await arriveAt(page, "Sign in to");
      await signIn(page, ADMIN.password);
      await acceptTerms(page);
      await finishOnboarding(page);
      await activate(page, install.licence);
      await arriveHome(page);
      const other = await elsewhere.newPage();
      await other.goto(install.appUrl);
      await arriveAt(other, "Sign in to");
      await signIn(other, ADMIN.password);
      await arriveHome(other);

      // Signed out, then locked out by wrong passwords.
      const out = await page.evaluate(
        async () =>
          (
            await fetch("/api/auth/sign-out", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: "{}",
            })
          ).status,
      );
      expect(out).toBe(200);
      await page.goto(install.appUrl);
      await arriveAt(page, "Sign in to");
      for (let i = 0; i < 6; i++) {
        await signIn(page, `not-the-password-${i}`);
        await page
          .getByText(
            i < 5
              ? "That email and password do not match."
              : "Too many wrong passwords. Try again in 15 minutes.",
          )
          .waitFor({ timeout: STEP_MS });
        // The sentence is cleared when the next try starts, so each wait is for its own answer.
      }

      // BlackArk's side is not there yet: said, and nothing breaks.
      await page.getByRole("button", { name: "Reset password" }).click();
      await page.getByRole("button", { name: "Send the code" }).click();
      await page
        .getByText("Codes cannot be sent by email right now.")
        .waitFor({ timeout: STEP_MS });
      deployed = true;
      await page.getByRole("button", { name: "Send the code" }).click();
      const field = page.getByLabel("Code from the email");
      await field.waitFor({ timeout: STEP_MS });
      await expectSoon(async () => mails.length, 1);
      const mail = mails[0] as Record<string, unknown>;
      expect(mail).toMatchObject({
        action: "send",
        customerId: "first-run-test",
        email: ADMIN.email,
        proof: { kind: "code" },
      });
      const next = "first-run-password-2";
      await field.fill(String(mail.code));
      await page
        .getByLabel("Your new password (at least 10 characters)")
        .fill(next);
      await page.getByLabel("The password again").fill(next);
      await page.getByRole("button", { name: "Set the new password" }).click();
      await arriveAt(page, "Your new password is set. Sign in with it.");
      // The lock is lifted, and the new password is the one that works.
      await signIn(page, next);
      await arriveHome(page);

      await other.goto(install.appUrl);
      await arriveAt(other, "Sign in to");
      const log = await Bun.file(install.serverLog).text();
      expect(log).not.toContain(String(mail.code));
      expect(log).not.toContain(next);
    } catch (error) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nAt ${page.url()}\nServer log:\n${(
          await Bun.file(install.serverLog)
            .text()
            .catch(() => "")
        ).slice(-3000)}`,
      );
    } finally {
      await context.close();
      await elsewhere.close();
      await install.stop();
      await blackark.stop(true);
    }
  }, 180_000);

  test("a free trial by email: the first tab on Activate, the emailed code, home", async () => {
    // blackark.uk's trial/, as this computer: it "emails" a code and signs the trial for it.
    const trial = emailedTrial();
    const asked: Record<string, unknown>[] = [];
    const EMAILED = "482913";
    const blackark = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as Record<string, unknown>;
        asked.push(body);
        if (body.action === "start")
          return Response.json({ sent: true }, { status: 202 });
        return body.code === EMAILED
          ? Response.json({ code: trial.code })
          : Response.json(
              {
                error: "That code is not right. Check the email and try again.",
              },
              { status: 400 },
            );
      },
    });
    const install = await startInstall({
      env: {
        ARK_TRIAL_URL: `http://127.0.0.1:${blackark.port}/checkin/trial/`,
        FIRST_RUN_SELF_SERVE_KEY: trial.publicKey,
      },
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${install.appUrl}/#ark-setup=${install.setupToken}`);
      await arriveAt(page, "Make the administrator's account");
      await page.getByLabel("Your name").fill(ADMIN.name);
      await page.getByLabel("Email").fill(ADMIN.email);
      await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
      await page.getByLabel("The password again").fill(ADMIN.password);
      await page
        .getByRole("button", { name: "Make the account and sign in" })
        .click();
      await acceptTerms(page);
      await finishOnboarding(page);

      await arriveAt(page, "Activate ArkAgent", "/activate");
      await page.getByLabel("Your name").fill(ADMIN.name);
      await page.getByLabel("Company").fill("First Run Winery");
      // A look at the other tab and back: what was typed is still there.
      await page.getByRole("tab", { name: KEY_TAB }).click();
      await page.getByLabel("Trial activation code or licence key").waitFor();
      await page.getByRole("tab", { name: TRIAL_TAB }).click();
      expect(await page.getByLabel("Company").inputValue()).toBe(
        "First Run Winery",
      );
      await page.getByLabel("Email").fill(ADMIN.email);
      await page.getByRole("button", { name: "Email me a code" }).click();
      const field = page.getByLabel(
        `The 6-digit code we sent to ${ADMIN.email}`,
      );
      await field.fill("000000");
      await page.getByRole("button", { name: "Start my trial" }).click();
      await page
        .getByRole("alert")
        .filter({ hasText: "That code is not right" })
        .waitFor({ timeout: STEP_MS });
      expect(new URL(page.url()).pathname).toBe("/activate");
      await field.fill(EMAILED);
      await page.getByRole("button", { name: "Start my trial" }).click();
      await arriveHome(page);

      expect(asked[0]).toMatchObject({
        action: "start",
        company: "First Run Winery",
        email: ADMIN.email,
      });
      const activation = await page.evaluate(async () =>
        (await fetch("/api/activation")).json(),
      );
      expect(activation).toMatchObject({
        activation: {
          allowed: true,
          state: "trial",
          customerId: "first-run-free-trial",
        },
      });
    } catch (error) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nAt ${page.url()}\nServer log:\n${(
          await Bun.file(install.serverLog)
            .text()
            .catch(() => "")
        ).slice(-3000)}`,
      );
    } finally {
      await context.close();
      await install.stop();
      await blackark.stop(true);
    }
  }, 180_000);

  /*
   * Amgad, 8 Dec 2026, closed for good: an install trusts only the keys built into the release. A
   * customer who puts their own key in `.env` (ARK_LICENSE_PUBLIC_KEY, ARK_TRIAL_PUBLIC_KEY,
   * ARK_SELF_SERVE_TRIAL_PUBLIC_KEY) and signs their own licence with it is refused.
   */
  test("a home-made licence key is refused, whatever the settings say", async () => {
    const install = await startInstall({ trustRunKey: false });
    await install.stop();
    const own = await startInstall({
      trustRunKey: false,
      env: {
        ARK_LICENSE_PUBLIC_KEY: install.licenceKey,
        ARK_TRIAL_PUBLIC_KEY: install.licenceKey,
        ARK_SELF_SERVE_TRIAL_PUBLIC_KEY: install.licenceKey,
      },
    });
    const made = await fetch(`${own.appUrl}/api/team/setup`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: own.appUrl,
        "x-ark-setup-token": own.setupToken,
      },
      body: JSON.stringify(ADMIN),
    });
    expect(made.status).toBe(201);
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(own.appUrl);
      await arriveAt(page, "Sign in to");
      await page.getByLabel("Email").fill(ADMIN.email);
      await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await acceptTerms(page);
      await finishOnboarding(page);
      await openKeyTab(page);
      // The key the settings name, not this install's own: `install.licence` is signed with it.
      await page
        .getByLabel("Trial activation code or licence key")
        .fill(install.licence);
      await page.getByRole("button", { name: "Activate", exact: true }).click();
      // Refused for the reason that matters, not any other.
      await page
        .getByRole("alert")
        .filter({ hasText: "is not signed by BlackArk" })
        .first()
        .waitFor({ timeout: STEP_MS });
      await page.waitForTimeout(2_000);
      expect(new URL(page.url()).pathname).toBe("/activate");
      expect(
        await page.getByText("Done. Your paid licence is active.").count(),
      ).toBe(0);
    } catch (error) {
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nAt ${page.url()}\nServer log:\n${(
          await Bun.file(own.serverLog)
            .text()
            .catch(() => "")
        ).slice(-3000)}`,
      );
    } finally {
      await context.close();
      await own.stop();
    }
  }, 240_000);
});
