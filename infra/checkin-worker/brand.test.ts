import { expect, test } from "bun:test";
import { BRAND } from "./brand.gen";
import { brandFiles } from "./gen-brand";

test("the Worker's brand files are blackark.uk's, unchanged (run gen-brand.ts after a change)", () => {
  expect(BRAND).toEqual(brandFiles());
  expect(Object.keys(BRAND)).toContain("brand.css");
  expect(Object.keys(BRAND)).not.toContain("FONTS-LICENSE.txt");
});
