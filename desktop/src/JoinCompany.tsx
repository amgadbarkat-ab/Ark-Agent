import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { languageForApp, useT } from "./i18n";
import { Card } from "./Opening";
import { Preparing, Progress } from "./Preparing";
import { asProblem, Failure, type Problem } from "./Problem";

/**
 * A staff computer joins the company's ArkAgent (Amgad, 24 Nov 2026, option A).
 *
 * The administrator switches on the office network in Settings, then Team, and gives each person
 * the join code it shows. Here the person pastes it; ArkAgent downloads only what it needs to reach
 * the company's computer, and opens there, where they sign in with their own sub-profile. Nothing
 * runs or is kept on this computer. Next time, it goes straight back (`saved`).
 */
export function JoinCompany({
  root,
  saved,
  onBack,
}: {
  root: string;
  /** The code kept from last time: joined again at once, without asking. */
  saved: string | null;
  /** Back to setting up ArkAgent on this computer. */
  onBack: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState(saved ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** The first attempt with the kept code has ended, so the page with the code on it is shown. */
  const [answered, setAnswered] = useState(false);
  const tried = useRef(false);

  const join = useCallback(
    async (value: string) => {
      setBusy(true);
      setProblem(null);
      try {
        await invoke("join_company", {
          root,
          code: value,
          language: languageForApp(),
        });
      } catch (error) {
        setProblem(asProblem(error));
      } finally {
        setAnswered(true);
        setBusy(false);
      }
    },
    [root],
  );

  useEffect(() => {
    if (saved && root && !tried.current) {
      tried.current = true;
      void join(saved);
    }
  }, [saved, root, join]);

  // Joined before: it goes straight back, and there is nothing to read or press unless it cannot.
  if (busy && saved && code === saved && !answered)
    return (
      <Preparing
        title={t("Getting ArkAgent ready")}
        note={t("Connecting to your company's ArkAgent…")}
        hint={t("No action required")}
        steps={[]}
      />
    );

  return (
    <Card
      eyebrow={t("Your workspace")}
      title={t("Join my company's ArkAgent")}
      lede={t(
        "Your administrator finds the join code in ArkAgent, under Settings, then Team, once the office network is switched on. Everything stays on their computer: you sign in with your own sub-profile.",
      )}
    >
      <label className="field join-code">
        <span>{t("Join code")}</span>
        <textarea
          autoComplete="off"
          disabled={busy}
          onChange={(event) => setCode(event.target.value)}
          rows={3}
          spellCheck={false}
          value={code}
        />
      </label>
      {busy ? (
        <Progress
          note={t("Connecting to your company's ArkAgent…")}
          steps={[]}
        />
      ) : null}
      {problem ? <Failure problem={problem} /> : null}
      <div className="row">
        <button
          disabled={busy || code.trim().length === 0}
          onClick={() => void join(code)}
          type="button"
        >
          {problem && saved ? t("Try again") : t("Join")}
        </button>
        <button
          className="quiet"
          disabled={busy}
          onClick={() => {
            void invoke("leave_company").catch(() => undefined);
            onBack();
          }}
          type="button"
        >
          {t("Set up ArkAgent on this computer instead")}
        </button>
      </div>
    </Card>
  );
}
