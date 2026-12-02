import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The image builds take Ubuntu's packages from Ubuntu's own server, and from Ubuntu's official mirror
 * on Azure only when that server does not answer (1 Dec 2026: archive.ubuntu.com was down for hours
 * and stopped v0.1.62; Amgad chose the fallback). The mirror is for the one build step: `restore`
 * puts the sources back, so a finished image installs from Ubuntu's own servers.
 */
const script = join(import.meta.dir, "..", "docker", "apt-sources-fallback");

const ORIGINAL = [
  "Types: deb",
  "URIs: http://archive.ubuntu.com/ubuntu/",
  "Suites: noble noble-updates noble-backports",
  "Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg",
  "",
  "Types: deb",
  "URIs: http://security.ubuntu.com/ubuntu/",
  "Suites: noble-security",
  "Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg",
  "",
].join("\n");

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake apt-get: `update` prints what the real one prints when the server is up, or down. */
function setUp(archiveUp: boolean) {
  dir = mkdtempSync(join(tmpdir(), "apt-fallback-"));
  const sources = join(dir, "ubuntu.sources");
  writeFileSync(sources, ORIGINAL);
  const fake = join(dir, "apt-get");
  writeFileSync(
    fake,
    [
      "#!/bin/sh",
      `echo "$@" >> "${join(dir, "calls")}"`,
      `if grep -q azure.archive.ubuntu.com "${sources}"; then echo "Hit:1 http://azure.archive.ubuntu.com/ubuntu noble InRelease"; exit 0; fi`,
      archiveUp
        ? 'echo "Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease"; exit 0'
        : 'echo "W: Failed to fetch http://archive.ubuntu.com/ubuntu/dists/noble/InRelease  Connection failed"; echo "W: Some index files failed to download."; exit 0',
      "",
    ].join("\n"),
  );
  chmodSync(fake, 0o755);
  const run = (arg: string) =>
    Bun.spawnSync(["sh", script, arg], {
      env: {
        PATH: `${dir}:/usr/bin:/bin`,
        APT_SOURCES_FILE: sources,
        APT_SOURCES_SAVED: join(dir, "saved"),
        APT_UPDATE_LOG: join(dir, "update.log"),
      },
    });
  return {
    sources,
    run,
    calls: () => readFileSync(join(dir, "calls"), "utf8"),
  };
}

test("when Ubuntu's server answers, nothing changes", () => {
  const { sources, run, calls } = setUp(true);
  expect(run("update").exitCode).toBe(0);
  expect(readFileSync(sources, "utf8")).toBe(ORIGINAL);
  expect(calls().trim().split("\n")).toHaveLength(1);
  expect(run("restore").exitCode).toBe(0);
  expect(readFileSync(sources, "utf8")).toBe(ORIGINAL);
});

test("when it does not answer, the step uses Ubuntu's mirror, and restore puts the sources back", () => {
  const { sources, run, calls } = setUp(false);
  const update = run("update");
  expect(update.exitCode).toBe(0);
  expect(update.stderr.toString()).toContain("azure.archive.ubuntu.com");
  const during = readFileSync(sources, "utf8");
  expect(during).not.toContain("http://archive.ubuntu.com");
  expect(during).not.toContain("http://security.ubuntu.com");
  expect(during).toContain("URIs: http://azure.archive.ubuntu.com/ubuntu/");
  // Ubuntu's signing key still checks every package.
  expect(during).toContain(
    "Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg",
  );
  expect(calls().trim().split("\n")).toHaveLength(2);
  expect(run("restore").exitCode).toBe(0);
  expect(readFileSync(sources, "utf8")).toBe(ORIGINAL);
});

test("anything else is refused", () => {
  const { run } = setUp(true);
  expect(run("mirror").exitCode).toBe(2);
});
