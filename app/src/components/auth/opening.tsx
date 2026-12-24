import { useId, useState } from "react";
import { useT } from "@/lib/i18n";

/**
 * The pieces of the opening screens the sign-in page is made of. Their look is shared/opening.css, the
 * same file the desktop's setup window draws with, so the two are one screen after another.
 */
export const SUPPORT_ADDRESS = "support@blackark.uk";

/** The character with its orbits. Decoration, so never announced. */
export function OpeningHero() {
  return (
    <div aria-hidden="true" className="op-hero">
      <span className="op-halo" />
      <span className="op-orbits">
        <i className="op-orbit" />
        <i className="op-orbit" />
        <i className="op-orbit" />
      </span>
      <span className="op-icon">
        <img alt="" src="/brand/arkagent-hero.jpg" />
      </span>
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
      // A page opened over the office network has no clipboard to write to: the address can be selected.
      setCopied(false);
    }
  }

  return (
    <div className="op-help">
      <button
        aria-controls={open ? panel : undefined}
        aria-expanded={open}
        className="op-link"
        onClick={() => setOpen(!open)}
        type="button"
      >
        {t("Need help?")}
      </button>
      {open ? (
        <div id={panel}>
          <p>
            {t("Write to us at:")} <strong>{SUPPORT_ADDRESS}</strong>
          </p>
          <p>
            {t(
              "Say what this window shows. Nothing is sent by itself. Never send a password.",
            )}
          </p>
          <button className="op-link" onClick={() => void copy()} type="button">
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
      ) : null}
    </div>
  );
}
