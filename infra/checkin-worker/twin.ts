/**
 * The twin harness: serves the Worker where test.sh expects the PHP, so the same checks run against
 * both (`CHECKIN_TARGET=worker bash infra/blackark-checkin/test.sh`). Never deployed.
 *
 *   bun infra/checkin-worker/twin.ts <work>/checkin <port>
 *
 * What PHP's built-in server read from the copy test.sh makes, the Worker reads here the same way:
 * - the settings: <work>/checkin/config.php, read again whenever test.sh changes it (through `php`,
 *   which test.sh needs anyway), with the bindings worker.ts would make from them;
 * - D1: the same SQLite file the PHP used (<data_dir>/checkins.sqlite), with the migrations applied,
 *   so test.sh's own look into the database reads what the Worker wrote;
 * - signing: as config.php says, by the licence signer test.sh starts (`signer_url`), or with the
 *   test keys in config.php before it;
 * - emails: the PHP's test outbox folder.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fromBase64, toBase64 } from "./crypto";
import type { Config } from "./ctx";
import { blackarkMailer } from "./mail";
import { localD1, outboxMailer } from "./standins";
import { createWorker, type Env } from "./worker";

const [dir, portText] = process.argv.slice(2);
if (!dir || !portText) {
  console.error("usage: bun twin.ts <work>/checkin <port>");
  process.exit(2);
}
const configFile = join(dir, "config.php");

let lastText = "";
let lastConfig: Config = {};

/** config.php as PHP reads it, plus what the Worker takes from its bindings instead. */
function loadConfig(): Config {
  const text = readFileSync(configFile, "utf8");
  if (text === lastText) return lastConfig;
  const run = Bun.spawnSync([
    "php",
    "-r",
    "echo json_encode(require $argv[1]);",
    configFile,
  ]);
  const config = JSON.parse(run.stdout.toString()) as Config;
  const selfserve = fromBase64(String(config.selfserve_trial_secret_key ?? ""));
  if (selfserve?.length === 64) {
    // The Worker has the public half as a setting, and its own key for the emailed codes.
    config.selfserve_trial_public_key = toBase64(selfserve.subarray(32));
    config.trial_code_secret = config.selfserve_trial_secret_key;
  }
  lastText = text;
  lastConfig = config;
  return config;
}

const first = loadConfig();
const dataDir = String(first.data_dir ?? join(dir, "data"));
const { d1 } = localD1(join(dataDir, "checkins.sqlite"));

const worker = createWorker({
  config: () => loadConfig(),
  sweepAfterCheckin: true,
  // Through the forwarder, emails go to the PHP's own mail/, which writes them to the same folder.
  mailer: (config) =>
    config.mail_url
      ? blackarkMailer({
          url: String(config.mail_url),
          secret: String(config.mail_secret ?? ""),
        })
      : outboxMailer(() => String(config.mail_outbox_dir ?? "")),
  log: (line) => console.error(line),
});

const env: Env = { DB: d1 };

Bun.serve({
  hostname: "127.0.0.1",
  port: Number(portText),
  idleTimeout: 60,
  async fetch(request, server) {
    const headers = new Headers(request.headers);
    headers.set("cf-connecting-ip", server.requestIP(request)?.address ?? "");
    const body =
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : await request.arrayBuffer();
    return worker.fetch(
      // What a front that ends https says, as one.com's does to the PHP; the Worker itself takes the
      // scheme from its own address or from a signed forward (forwarded.ts), never from a header.
      new Request(
        headers.get("x-forwarded-proto") === "https"
          ? request.url.replace(/^http:/, "https:")
          : request.url,
        {
          method: request.method,
          headers,
          body,
        },
      ),
      env,
    );
  },
});
console.error(
  `twin: the check-in Worker on http://127.0.0.1:${portText}/checkin/`,
);
