import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { EL } from "../../shared/i18n/el";

/** The setup window is the first thing a Greek customer reads: every text it gives to `t` has its Greek. */
test("every text of the setup window has its Greek", () => {
  const missing: string[] = [];
  let texts = 0;
  for (const name of readdirSync(import.meta.dir)) {
    if (!name.endsWith(".tsx") || name.endsWith(".test.tsx")) continue;
    const source = readFileSync(`${import.meta.dir}/${name}`, "utf8");
    for (const [, text] of source.matchAll(
      /\b(?:t|tx|tNow)\(\s*"((?:[^"\\]|\\.)+)"/g,
    )) {
      texts += 1;
      if (!(JSON.parse(`"${text}"`) in EL)) missing.push(`${name}: ${text}`);
    }
  }
  expect(texts).toBeGreaterThan(100);
  expect(missing).toEqual([]);
});
