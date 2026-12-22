import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "../src/styles.css"), "utf8");

/**
 * The app asked for `Inter` while the bundled face is called "Inter Variable", so Greek was drawn in
 * whatever the computer had. The first name of each stack must be a face the app brings with it.
 */
test("the app's type is the face it brings with it, Greek included", () => {
  const face = readFileSync(
    Bun.resolveSync("@fontsource-variable/inter/index.css", import.meta.dir),
    "utf8",
  );
  expect(css).toContain('@import "@fontsource-variable/inter";');
  expect(face).toContain("font-family: 'Inter Variable'");
  expect(face).toContain("inter-greek-wght-normal.woff2");
  const stacks = [...css.matchAll(/(?:font-family|--font-sans):\s*([^;]+);/g)];
  expect(stacks.length).toBe(2);
  for (const [, stack] of stacks)
    expect(stack?.startsWith('"Inter Variable"')).toBe(true);
  // A face file the styles name has to be in the app.
  for (const [, path] of css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g))
    expect(existsSync(join(import.meta.dir, "../public", path ?? ""))).toBe(
      true,
    );
});
