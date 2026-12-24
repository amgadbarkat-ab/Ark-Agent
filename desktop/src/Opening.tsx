import { type ReactNode, useEffect, useId, useState } from "react";
import { useT } from "./i18n";

// A URL rather than an import: the bundler copies the file and names it here, and a test (which has no
// bundler) gets a plain address instead of trying to read a picture as code.
const face = new URL("./assets/arkagent-hero.jpg", import.meta.url).href;

/** Where a person writes for help. Shown to be copied; the window never writes to it by itself. */
export const SUPPORT_ADDRESS = "support@blackark.uk";

/** The character in its frame, with the light that travels around it. Decoration, so never announced. */
export function Icon() {
  return (
    <span className="op-icon" aria-hidden="true">
      <img src={face} alt="" />
    </span>
  );
}

/** The character with its orbits, for the first screen. */
export function Hero() {
  return (
    <div className="op-hero" aria-hidden="true">
      <span className="op-halo" />
      <span className="op-orbits">
        <i className="op-orbit" />
        <i className="op-orbit" />
        <i className="op-orbit" />
      </span>
      <Icon />
    </div>
  );
}

/** A new page starts at its top, wherever the one before it had been scrolled to. */
export function useFromTheTop() {
  useEffect(() => {
    // In braces: newer browsers return a promise here, which an effect must not.
    globalThis.scrollTo?.(0, 0);
  }, []);
}

/** One question, one failure or one choice: a card in the middle of the window. */
export function Card({
  eyebrow,
  title,
  lede,
  wide = false,
  children,
}: {
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
  /** For the pages with a list or fields on them. */
  wide?: boolean;
  children?: ReactNode;
}) {
  useFromTheTop();
  return (
    <main className="op-page op-centre">
      <span className="op-ambient" />
      <div className={`op-card${wide ? " op-wide" : ""}`}>
        <header className="op-card-head">
          <Icon />
          {eyebrow && <p className="op-eyebrow">{eyebrow}</p>}
          <h1 className="op-title">{title}</h1>
          {lede && <p className="op-lede">{lede}</p>}
        </header>
        {children}
      </div>
    </main>
  );
}

/**
 * The one bar. With a value it is as long as what has really arrived; without one it moves and says no
 * number, to the eye and to a screen reader alike.
 */
export function Bar({ label, value }: { label: string; value?: number }) {
  return (
    <div
      className="op-bar"
      role="progressbar"
      aria-label={label}
      {...(value === undefined
        ? {}
        : { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": value })}
    >
      {value === undefined ? (
        <span className="op-bar-move" />
      ) : (
        <span
          className="op-bar-fill"
          style={{ transform: `scaleX(${value / 100})` }}
        />
      )}
    </div>
  );
}

/**
 * "Need help?": the support address, to be copied. It opens no mail program and sends nothing: what a
 * person wants to tell us is theirs to write.
 */
export function NeedHelp() {
  const t = useT();
  const panel = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(SUPPORT_ADDRESS);
      setCopied(true);
    } catch {
      // Some windows have no clipboard to write to; the address is there to be selected.
      setCopied(false);
    }
  }

  return (
    <div className="op-help">
      <button
        type="button"
        className="op-link"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onClick={() => setOpen(!open)}
      >
        {t("Need help?")}
      </button>
      {open && (
        <div id={panel}>
          <p>
            {t("Write to us at:")} <strong>{SUPPORT_ADDRESS}</strong>
          </p>
          <p>
            {t(
              "Say what this window shows. Nothing is sent by itself. Never send a password.",
            )}
          </p>
          <button type="button" className="op-link" onClick={() => void copy()}>
            {t("Copy the address")}
          </button>{" "}
          <span role="status">
            {copied === null
              ? ""
              : copied
                ? t("Copied.")
                : t("Select the address and copy it.")}
          </span>
        </div>
      )}
    </div>
  );
}
