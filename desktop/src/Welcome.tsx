import type { ReactNode } from "react";
import { useT, useTx } from "./i18n";
import { Hero } from "./Opening";

/**
 * What ArkAgent is, before it asks for anything.
 *
 * The first thing somebody sees after a download: the character, one sentence, and where to press. Few
 * words on purpose. The person here was sent a link by their IT department and has not decided to care
 * yet. Everything else waits for a screen that needs it.
 */
export function Welcome({
  onStart,
  onJoin,
  failure,
}: {
  onStart: () => void;
  /** A staff computer joining the company's ArkAgent instead (option A, 24 Nov 2026). */
  onJoin?: () => void;
  /** What went wrong before this screen came up, beside the button and not under the window's edge. */
  failure?: ReactNode;
}) {
  const t = useT();
  const tx = useTx();
  return (
    <main className="op-page op-welcome">
      <span className="op-ambient" />
      <div className="op-copy op-rise">
        <p className="op-eyebrow">{t("Your digital workforce")}</p>
        <h1 className="op-title">
          {tx("Meet your {product}.", { product: <em>ArkAgent</em> })}
        </h1>
        <div>
          <p className="op-lede">
            {t(
              "A digital team, built around the way you work. One place to start something remarkable.",
            )}
          </p>
          <p className="op-slogan">{t("Trained for the role")}</p>
        </div>
        {failure}
        <div>
          <div className="op-actions">
            <button
              type="button"
              className="op-button op-glint"
              onClick={onStart}
            >
              {t("Continue")}
              <span aria-hidden="true">→</span>
            </button>
            {onJoin && (
              <button
                type="button"
                className="op-button op-secondary"
                onClick={onJoin}
              >
                {t("Join my company's ArkAgent")}
              </button>
            )}
          </div>
          <p className="op-quiet">
            {t(
              "You choose your AI first. Then ArkAgent installs what it needs and starts by itself.",
            )}
          </p>
        </div>
      </div>
      <Hero />
    </main>
  );
}
