import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { sentenceNow, useT } from "./i18n";
import { asProblem } from "./Problem";

/**
 * The copy a repair kept: where it is, that nothing protects it, and a way to be rid of it.
 *
 * Asked once more, because the machine it was taken from is gone by now: this can be the only place
 * somebody's work still is.
 */
export function MachineCopy({
  path,
  onDeleted,
}: {
  path: string;
  /** The next copy still on this computer, if any. */
  onDeleted: (next: string | null) => void;
}) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function remove() {
    setDeleting(true);
    setFailure(null);
    try {
      onDeleted(
        await invoke<string | null>("delete_machine_copy", { copy: path }),
      );
      setAsking(false);
    } catch (error) {
      setFailure(asProblem(error).said);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="kept-copy">
      <p className="footnote" role="status">
        {t(
          "A copy of what the earlier set-up left is in {path}. Delete it when you are sure you do not need it.",
          { path },
        )}{" "}
        {t("This copy is not protected and may hold your chats and sign-ins.")}
      </p>
      {failure && (
        <p className="caution" role="alert">
          {sentenceNow(failure)}
        </p>
      )}
      {asking ? (
        <>
          <p className="footnote">
            {t(
              "Delete the copy for good? If your chats and digital employees were in it, this cannot be undone.",
            )}
          </p>
          <div className="row">
            <button
              type="button"
              className="quiet"
              disabled={deleting}
              onClick={() => setAsking(false)}
            >
              {t("Keep it")}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {t("Delete it for good")}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="quiet" onClick={() => setAsking(true)}>
          {t("Delete this copy")}
        </button>
      )}
    </div>
  );
}
