import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Amgad, 1 Dec 2026 (standing rule): "don't mention 3rd party services by name at all and just
 * mention that all services is offered and managed by Black Ark". No screen names a service BlackArk
 * uses to provide ArkAgent, in English or in Greek.
 *
 * A name inside a string is what a person can see; a name in a comment, an import or a lower-case
 * identifier (`provenance === "composio"`) is code. A model provider whose key the customer brings
 * themselves (the privacy notice's "an AI model of your own choosing", such as models in the
 * customer's own Azure subscription) is the customer's choice, not BlackArk's service, and is not
 * covered here; nor is an app a customer connects to their own digital employees.
 */
const NAMES = [
  "Composio",
  "Twilio",
  "Stripe",
  "Cloudflare",
  "Contabo",
  "Hetzner",
  "one.com",
  "Paddle",
];

const root = join(import.meta.dir, "..", "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory())
      return entry === "generated" ? [] : files(path);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\./.test(entry) ? [path] : [];
  });
}

/** The strings in a source file, outside comments. */
function strings(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|import\b)/.test(line))
    .map((line) => line.replace(/\s\/\/.*$/, ""))
    .join("\n");
  const found: string[] = [];
  const literal =
    /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  for (const match of code.matchAll(literal))
    found.push(match[1] ?? match[2] ?? match[3] ?? "");
  // JSX text between tags, such as <ItemTitle>Name</ItemTitle>.
  for (const match of code.matchAll(/>\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*)\s*</g))
    found.push(match[1] ?? "");
  return found;
}

test("no screen of the app names an outside service, in English or Greek", () => {
  const seen: string[] = [];
  const sources = [
    ...files(join(root, "app", "src")),
    ...files(join(root, "shared", "i18n")),
  ];
  for (const path of sources) {
    for (const text of strings(readFileSync(path, "utf8"))) {
      for (const name of NAMES) {
        if (text.includes(name))
          seen.push(
            `${relative(root, path)}: ${name} in "${text.slice(0, 80)}"`,
          );
      }
    }
  }
  expect(seen).toEqual([]);
});
