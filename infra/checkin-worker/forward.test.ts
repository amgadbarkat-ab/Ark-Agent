/** one.com's forwarder (checkin/forward.php) when there is no answer to pass on: what the caller may conclude. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 18911;
const root = mkdtempSync(join(tmpdir(), "forward-"));
let php: ChildProcess;
let worker: Server;
let heard = 0;
let answer: string | null = null;

const forwardTo = (to: string) =>
  writeFileSync(
    join(root, "checkin", "config.php"),
    `<?php return ['forward_to' => '${to}', 'forward_secret' => '${"f".repeat(40)}', 'data_dir' => '${join(root, "data")}'];`,
  );

beforeAll(async () => {
  cpSync(
    join(import.meta.dir, "..", "blackark-checkin", "checkin"),
    join(root, "checkin"),
    { recursive: true },
  );
  // A Worker that takes the request and then hangs up, or answers half of what it promised.
  worker = createServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", () => {
      heard += 1;
      if (answer === null) socket.destroy();
      else socket.end(answer);
    });
  });
  await new Promise<void>((done) => worker.listen(0, "127.0.0.1", done));
  forwardTo("pause");
  php = spawn(
    "php",
    ["-d", "opcache.enable=0", "-S", `127.0.0.1:${PORT}`, "-t", root],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/`).catch(() => null)) break;
    await Bun.sleep(50);
  }
});
afterAll(() => {
  php?.kill();
  worker?.close();
  rmSync(root, { recursive: true, force: true });
});

const ask = async () => {
  const response = await fetch(`http://127.0.0.1:${PORT}/checkin/phone/`, {
    method: "POST",
    body: "{}",
  });
  return {
    status: response.status,
    body: (await response.json()) as { paused?: boolean },
  };
};

test("a pause is the only answer that says nothing was done", async () => {
  forwardTo("pause");
  const paused = await ask();
  expect([paused.status, paused.body.paused]).toEqual([503, true]);
  expect(heard).toBe(0);

  const address = worker.address() as { port: number };
  forwardTo(`http://127.0.0.1:${address.port}`);
  for (const lost of [
    null,
    'HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\n{"half":',
  ]) {
    answer = lost;
    const before = heard;
    const got = await ask();
    // The Worker had the request, so the caller is not told that nothing happened.
    expect(heard).toBeGreaterThan(before);
    expect([got.status, got.body.paused]).toEqual([502, undefined]);
  }
}, 20_000);
