/** The person's choice, written only when they make one. */
export const THEME_STORAGE_KEY = "arkagent-theme";
/**
 * Until v0.1.77 every browser had "dark" or "light" here, "dark" also when nobody had chosen it. So an
 * old "light" is a choice and is kept; an old "dark" is not one, and the computer's setting decides.
 */
export const OLD_THEME_STORAGE_KEY = "openbot-theme";
export const SYSTEM_DARK = "(prefers-color-scheme: dark)";

export type ThemeChoice = "system" | "light" | "dark";

/** The app follows the computer (Amgad, 20 Dec 2026) unless the person chose otherwise in Settings. */
export function readThemeChoice(
  stored: string | null,
  old: string | null,
): ThemeChoice {
  if (stored === "light" || stored === "dark" || stored === "system")
    return stored;
  return old === "light" ? "light" : "system";
}

export const isDark = (choice: ThemeChoice, systemDark: boolean) =>
  choice === "system" ? systemDark : choice === "dark";

/** The page's own colour in each theme (styles.css), for the bar around the installed app. */
export const PAPER = { light: "#FFF9F4", dark: "#0C1220" };

/** Draws the page in one theme. `index.html` does the same before the first paint. */
export function applyTheme(dark: boolean, root: Document = document) {
  root.documentElement.classList.toggle("dark", dark);
  // `index.html` sets this inline before paint, and an inline style outranks the palette.
  root.documentElement.style.colorScheme = dark ? "dark" : "light";
  root
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? PAPER.dark : PAPER.light);
}
