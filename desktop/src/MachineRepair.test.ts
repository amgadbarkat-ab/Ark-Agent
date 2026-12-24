import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { missingGreek } from "../../shared/i18n/translate";

const rust = (file: string) =>
  readFileSync(
    new URL(`../src-tauri/src/${file}`, import.meta.url),
    "utf8",
  ).split("#[cfg(test)]\nmod tests")[0];

function sentences(source: string, before: RegExp): string[] {
  return [
    ...source.matchAll(
      new RegExp(`${before.source}\\s*"((?:[^"\\\\]|\\\\[\\s\\S])*)"`, "g"),
    ),
    // Rust carries a long sentence over a line with a backslash.
  ].map((match) => match[1].replace(/\\\n\s*/g, ""));
}

/** The native side says these in English and the window translates them whole, so one that changes there
 * would turn English in a Greek set-up without anything failing. */
test("everything the repair and the closing say is there in Greek", () => {
  const repair = rust("machine_repair.rs");
  const main = rust("main.rs");
  const command = main.slice(
    main.indexOf("struct RepairedMachine"),
    main.indexOf("/// Write the `.env`, raise the containers,"),
  );
  const said = [
    ...sentences(repair, /untouched\(/).map(
      (sentence) => `${sentence} Nothing was deleted.`,
    ),
    ...sentences(repair, /no_copy\(/),
    ...sentences(repair, /Problem::with\(/),
    ...sentences(repair, /announce\(/),
    ...sentences(command, /Problem::(?:with|plain)\(/),
    ...sentences(command, /"quit",/),
    ...sentences(rust("acquire.rs"), /const (?:LEFT_BEHIND|CLOSING): &str =/),
  ];
  expect(said.length).toBeGreaterThan(18);
  expect(missingGreek(said)).toEqual([]);
});
