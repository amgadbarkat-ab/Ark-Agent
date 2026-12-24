import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

/**
 * The look of the screens a customer meets before the app (shared/opening.css): one file for the
 * setup window and the sign-in page. Its colours are held to WCAG 2.2 AA in both themes, and its
 * movement to what costs nothing and can be switched off.
 */
const file = new URL("../../shared/opening.css", import.meta.url);
const styles = existsSync(file) ? readFileSync(file, "utf8") : "";

/** The first block that opens with this selector, without its braces. */
function block(selector: string): string {
  const at = styles.indexOf(`${selector} {`);
  if (at === -1) return "";
  const from = styles.indexOf("{", at) + 1;
  return styles.slice(from, styles.indexOf("}", from));
}

function tokens(selector: string): Record<string, string> {
  return Object.fromEntries(
    [...block(selector).matchAll(/--op-([\w-]+):\s*([^;]+);/g)].map((m) => [
      m[1] as string,
      (m[2] as string).replace(/\s+/g, " ").trim(),
    ]),
  );
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (high + 0.05) / (low + 0.05);
}

const TEXT: Array<[string, string]> = [
  ...["fg", "muted", "soft", "slogan", "bad", "good"].flatMap((text) =>
    ["bg", "panel"].map((on) => [text, on] as [string, string]),
  ),
  ["fg", "field"],
  ["soft", "field"],
  ["button-text", "button"],
];
const CONTROLS: Array<[string, string]> = [
  ["button", "bg"],
  ["button", "panel"],
  ["field-edge", "panel"],
  ["field-edge", "field"],
  ["focus", "bg"],
  ["focus", "panel"],
  // The bar on its track, at the palest and at the strongest point of its gradient.
  ["ember", "track"],
  ["button", "track"],
];

for (const [name, selector] of [
  ["light", ":root"],
  ["dark", ".dark"],
] as const) {
  const theme = tokens(selector);
  const ratio = (a: string, b: string) => {
    expect(theme[a], `--op-${a} in ${name}`).toMatch(/^#[0-9a-f]{6}$/);
    expect(theme[b], `--op-${b} in ${name}`).toMatch(/^#[0-9a-f]{6}$/);
    return contrast(theme[a] as string, theme[b] as string);
  };
  describe(`the opening screens in ${name}`, () => {
    test.each(TEXT)("%s can be read on %s (4.5)", (a, b) => {
      expect(ratio(a, b)).toBeGreaterThanOrEqual(4.5);
    });
    test.each(CONTROLS)("%s stands out from %s (3)", (a, b) => {
      expect(ratio(a, b)).toBeGreaterThanOrEqual(3);
    });
  });
}

test("a window that follows the computer uses the same dark colours as the app's dark theme", () => {
  const system = tokens('html[data-op-theme="system"]');
  expect(Object.keys(system).length).toBeGreaterThan(10);
  expect(system).toEqual(tokens(".dark"));
});

test("only transform and opacity move, so an opening screen costs next to nothing to draw", () => {
  const frames = [
    ...styles.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g),
  ].map((m) => ({ name: m[1] as string, body: m[2] as string }));
  expect(frames.length).toBeGreaterThan(3);
  for (const frame of frames) {
    const moved = [...frame.body.matchAll(/([\w-]+):/g)].map((m) => m[1]);
    for (const property of moved)
      expect(["transform", "opacity"], frame.name).toContain(
        property as string,
      );
  }
});

test("with less motion asked for, nothing moves and the bar is still there to be seen", () => {
  const at = styles.indexOf("@media (prefers-reduced-motion: reduce)");
  expect(at).toBeGreaterThan(-1);
  const less = styles.slice(at);
  expect(less).toMatch(/animation:\s*none !important/);
  expect(less).toMatch(/transition:\s*none !important/);
  expect(less).toMatch(/\.op-bar-move \{[^}]*transform:\s*translateX\(80%\)/);
});
