import { useState } from "react";
import { useT } from "./i18n";

/**
 * Clearing what an unfinished set-up left, after the person has said yes to it.
 *
 * Only rendered when native setup has just run into one. It is never done by itself: the same state is
 * what a machine full of somebody's work looks like when only the engine's note of it was lost.
 */
export function MachineRepair({
  busy,
  found,
  setUpBefore,
  onRepair,
}: {
  busy: boolean;
  /** "copy-failed" once a copy could not be kept, which makes the next yes a different one. */
  found: "found" | "copy-failed";
  /** A set-up has finished on this computer before, so somebody's work may be in the way. */
  setUpBefore: boolean;
  onRepair: (withoutCopy: boolean) => Promise<void>;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const [askingSupport, setAskingSupport] = useState(false);
  const withoutCopy = found === "copy-failed";
  if (!confirming && setUpBefore) {
    return (
      <section className="blocker" aria-labelledby="machine-support-title">
        <h2 id="machine-support-title">{t("Your work may be in the way")}</h2>
        <p>
          {t(
            "ArkAgent has worked on this computer before, so your chats and digital employees may be in what the earlier set-up left. Our support can help you keep them.",
          )}
        </p>
        {askingSupport && (
          <p role="status">
            {t(
              "Write to {address} from your registered email and say what this window shows. Until you have an answer, leave ArkAgent and its folder on this computer as they are.",
              { address: "support@blackark.uk" },
            )}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            {t("Repair without support")}
          </button>
          {!askingSupport && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setAskingSupport(true)}
            >
              {t("Contact support first")}
            </button>
          )}
        </div>
      </section>
    );
  }
  if (!confirming) {
    return (
      <button
        type="button"
        className="quiet"
        disabled={busy}
        onClick={() => setConfirming(true)}
      >
        {t("Repair")}
      </button>
    );
  }
  return (
    <section className="blocker" aria-labelledby="machine-repair-title">
      <h2 id="machine-repair-title">
        {withoutCopy
          ? t("Delete it without a copy?")
          : t("Clear what the earlier set-up left?")}
      </h2>
      <p>
        {t(
          "If ArkAgent has never worked on this computer, there is nothing of yours in it. If it has, your chats and digital employees may be in it.",
        )}
      </p>
      <p>
        {withoutCopy
          ? t(
              "Without a copy this cannot be undone. To keep one, free some disk space and choose Try again.",
            )
          : t(
              "ArkAgent keeps a copy in a folder on this computer first, then clears it and goes on with the set-up. If it cannot keep a copy, it deletes nothing and asks you again. Nothing else on this computer is touched.",
            )}
      </p>
      <div className="row">
        <button
          type="button"
          className="quiet"
          disabled={busy}
          onClick={() => setConfirming(false)}
        >
          {t("Leave it as it is")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onRepair(withoutCopy)}
        >
          {busy
            ? t("Clearing it…")
            : withoutCopy
              ? t("Delete it without a copy")
              : t("Keep a copy and clear it")}
        </button>
      </div>
    </section>
  );
}
