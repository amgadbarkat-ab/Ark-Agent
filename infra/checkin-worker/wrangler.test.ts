/**
 * What the settings of the deployed Workers must say. Nothing on a computer shows it: Cloudflare
 * answers 404 (error 1042) when one of our Workers asks another at its workers.dev address, unless
 * this flag is on, and the flag has no effect in local tests.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";

const settings = async (worker: string) =>
  Bun.TOML.parse(
    await Bun.file(join(import.meta.dir, "..", worker, "wrangler.toml")).text(),
  ) as { compatibility_flags?: string[] };

// The check-in asks the Control Board (support requests, replies, the live chat, orders); the board
// asks the phone relay and the licence signer.
for (const worker of ["checkin-worker", "control-board"])
  test(`${worker} can reach BlackArk's other Workers at their public addresses`, async () => {
    expect((await settings(worker)).compatibility_flags ?? []).toContain(
      "global_fetch_strictly_public",
    );
  });
