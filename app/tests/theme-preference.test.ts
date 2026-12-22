import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  isDark,
  OLD_THEME_STORAGE_KEY,
  PAPER,
  readThemeChoice,
  THEME_STORAGE_KEY,
} from "../src/lib/theme";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const styles = read("../src/styles.css");

describe("theme preference (Amgad, 20 Dec 2026: the computer's setting is the default)", () => {
  test("someone who never chose follows the computer", () => {
    expect(readThemeChoice(null, null)).toBe("system");
    expect(isDark("system", true)).toBe(true);
    expect(isDark("system", false)).toBe(false);
  });

  test("a choice wins over the computer's setting", () => {
    expect(readThemeChoice("light", null)).toBe("light");
    expect(isDark("light", true)).toBe(false);
    expect(readThemeChoice("dark", null)).toBe("dark");
    expect(isDark("dark", false)).toBe(true);
  });

  test("an old light was a choice and is kept; an old dark was written for everybody and is not", () => {
    expect(readThemeChoice(null, "light")).toBe("light");
    expect(readThemeChoice(null, "dark")).toBe("system");
  });

  test("choosing System again wins over the old light", () => {
    expect(readThemeChoice("system", "light")).toBe("system");
  });

  test("anything else stored is not a choice", () => {
    expect(readThemeChoice("purple", null)).toBe("system");
  });
});

/** Runs index.html's own script against a made-up browser and says which theme it drew. */
function boot(stored: Record<string, string> | "blocked", systemDark: boolean) {
  const script = html.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/);
  const drawn = { dark: false, scheme: "", bar: "" };
  const root = {
    classList: {
      toggle: (_name: string, on: boolean) => {
        drawn.dark = on;
      },
    },
    style: {
      set colorScheme(value: string) {
        drawn.scheme = value;
      },
    },
  };
  new Function("window", "document", script?.[1] ?? "throw 0")(
    {
      localStorage: {
        getItem: (key: string) => {
          if (stored === "blocked") throw new Error("blocked");
          return stored[key] ?? null;
        },
      },
      matchMedia: () => ({ matches: systemDark }),
    },
    {
      documentElement: root,
      querySelector: () => ({
        setAttribute: (_name: string, value: string) => {
          drawn.bar = value;
        },
      }),
    },
  );
  return drawn;
}

describe("pre-paint theme boot", () => {
  test("the boot script runs before the first paint", () => {
    const tag = html.match(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(tag).not.toBeNull();
    expect(tag?.[0]).not.toContain("module");
    expect(tag?.[0]).not.toContain("defer");
  });

  test("it draws what the app would draw, for every stored value and both computer settings", () => {
    for (const now of [null, "system", "light", "dark"])
      for (const old of [null, "light", "dark"])
        for (const systemDark of [true, false]) {
          const stored: Record<string, string> = {};
          if (now) stored[THEME_STORAGE_KEY] = now;
          if (old) stored[OLD_THEME_STORAGE_KEY] = old;
          const dark = isDark(readThemeChoice(now, old), systemDark);
          expect(boot(stored, systemDark)).toEqual({
            dark,
            scheme: dark ? "dark" : "light",
            bar: dark ? PAPER.dark : PAPER.light,
          });
        }
  });

  test("a browser that blocks storage follows the computer", () => {
    expect(boot("blocked", true).dark).toBe(true);
    expect(boot("blocked", false).dark).toBe(false);
  });
});

describe("color scheme", () => {
  test("both themes tell the browser which one they are", () => {
    expect(styles).toMatch(/:root\s*\{[\s\S]*?color-scheme:\s*light/);
    expect(styles).toMatch(/\.dark\s*\{[\s\S]*?color-scheme:\s*dark/);
  });

  test("the bar around the app is the page's own colour", () => {
    const papers = [...styles.matchAll(/--background:\s*(#[0-9a-f]{6})/gi)].map(
      (match) => match[1]?.toUpperCase(),
    );
    expect(papers).toEqual([PAPER.light, PAPER.dark]);
  });

  test("the installed app's splash and title bar are the dark paper", () => {
    const manifest = JSON.parse(read("../public/manifest.webmanifest"));
    expect(manifest.background_color).toBe(PAPER.dark);
    expect(manifest.theme_color).toBe(PAPER.dark);
  });
});
