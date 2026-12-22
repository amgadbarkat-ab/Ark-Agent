import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  applyTheme,
  isDark,
  OLD_THEME_STORAGE_KEY,
  readThemeChoice,
  SYSTEM_DARK,
  THEME_STORAGE_KEY,
  type ThemeChoice,
} from "@/lib/theme";

type ThemeContextValue = {
  /** What the person chose; "system" follows the computer, also when it changes meanwhile. */
  choice: ThemeChoice;
  choose: (choice: ThemeChoice) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Storage throws in some privacy modes; the computer's setting then stands. */
function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState(() =>
    readThemeChoice(stored(THEME_STORAGE_KEY), stored(OLD_THEME_STORAGE_KEY)),
  );

  useEffect(() => {
    const system = window.matchMedia(SYSTEM_DARK);
    const draw = () => applyTheme(isDark(choice, system.matches));
    draw();
    if (choice !== "system") return;
    system.addEventListener("change", draw);
    return () => system.removeEventListener("change", draw);
  }, [choice]);

  const choose = (next: ThemeChoice) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Not kept in this browser: it still applies until the page is closed.
    }
    setChoice(next);
  };

  return (
    <ThemeContext.Provider value={{ choice, choose }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const value = useContext(ThemeContext);

  if (!value) {
    throw new Error("useTheme must be used within ThemeProvider");
  }

  return value;
}
