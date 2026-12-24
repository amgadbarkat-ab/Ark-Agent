import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/** WCAG 2.2 AA on the colours in styles.css: 4.5 for text, 3 for what marks a control. */
const styles = readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);

function tokens(selector: string): Record<string, string> {
  const block = styles
    .split(`\n${selector} {`)
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf("\n}")))
    .find((body) => body.includes("--background:"));
  return Object.fromEntries(
    [...(block ?? "").matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [
      m[1],
      m[2],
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
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["said-foreground", "said"],
  ["foreground", "muted"],
  ["destructive", "muted"],
  ["success", "muted"],
  ["popover-foreground", "popover"],
  ["secondary-foreground", "secondary"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "sidebar"],
  ["primary-foreground", "primary"],
  ["brand-foreground", "brand"],
  ["accent-foreground", "accent"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["destructive", "background"],
  ["destructive", "card"],
  ["success", "background"],
  ["success", "card"],
  ["primary", "background"],
  ["brand", "background"],
  ["brand", "card"],
];
const CONTROLS: Array<[string, string]> = [
  ["input", "background"],
  ["input", "card"],
  ["ring", "background"],
  ["ring", "card"],
  ["ring", "sidebar"],
  ["primary", "card"],
];

for (const [name, selector] of [
  ["light", ":root"],
  ["dark", ".dark"],
] as const) {
  const theme = tokens(selector);
  const ratio = (a: string, b: string) => {
    expect(theme[a], `--${a} in ${name}`).toBeDefined();
    expect(theme[b], `--${b} in ${name}`).toBeDefined();
    return contrast(theme[a] as string, theme[b] as string);
  };
  describe(`${name} theme contrast`, () => {
    test.each(TEXT)("%s on %s can be read (4.5)", (a, b) => {
      expect(ratio(a, b)).toBeGreaterThanOrEqual(4.5);
    });
    test.each(CONTROLS)("%s on %s can be seen (3)", (a, b) => {
      expect(ratio(a, b)).toBeGreaterThanOrEqual(3);
    });
  });
}

test("a person's own message is told from the employee's by its fill, in both themes", () => {
  for (const selector of [":root", ".dark"]) {
    const { said, card } = tokens(selector);
    expect(contrast(said as string, card as string)).toBeGreaterThanOrEqual(
      1.2,
    );
  }
});

test("the ember words can be read at both ends, in both themes", () => {
  const ends = [...styles.matchAll(/--ember-text:[^;]*;/g)].map((m) =>
    [...m[0].matchAll(/#[0-9a-f]{6}/gi)].map((hex) => hex[0]),
  );
  expect(ends).toHaveLength(2);
  for (const [at, paper] of [
    tokens(":root").background,
    tokens(".dark").background,
  ].entries())
    for (const hex of ends[at] ?? [])
      expect(contrast(hex, paper as string)).toBeGreaterThanOrEqual(4.5);
});
