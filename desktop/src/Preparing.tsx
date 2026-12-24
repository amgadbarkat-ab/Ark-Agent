import { type ReactNode, useEffect, useState } from "react";
import { downloadWords, formatBytes } from "./DownloadProgress";
import { sentenceNow, useT } from "./i18n";
import { Bar, Icon, useFromTheTop } from "./Opening";

export type Step = {
  step: string;
  ok: boolean;
  detail: string;
  running?: boolean;
  downloadBytes?: number;
  /** When the size of the download is known, so there is a bar to fill and a time left. */
  downloadTotal?: number;
};

/** The parts that can take minutes: worth a sentence of their own while they run. */
const LONG = [
  "install-engine",
  "create-machine",
  "deployment",
  "dependencies",
  "images",
];

function seconds(from: number) {
  return Math.floor((Date.now() - from) / 1000);
}

/**
 * One bar for everything that is going on, and the truth about it.
 *
 * It is filled only by a download whose size is known (the AI model). Everything else moves without a
 * number: the software ArkAgent installs reports what has arrived but not how much there is, and
 * unpacking it reports nothing at all for minutes. A bar standing still at "3 of 8" said it had
 * stopped when it had not, so what stands still is written in words, and the bar keeps moving.
 */
export function Progress({ steps, note }: { steps: Step[]; note?: string }) {
  const t = useT();
  const running = steps.filter((step) => step.running);
  const sized = running.find(
    (step) => step.downloadBytes != null && step.downloadTotal,
  );
  const software =
    running.find((step) => step.step === "images") ??
    running.find((step) => LONG.includes(step.step));
  const shown = sized ?? software ?? running.find((s) => s.step === "model");

  // Since when this part has been running, and the first byte count it gave, to measure a speed from.
  const part = shown?.step;
  const bytes = shown?.downloadBytes;
  const [since, setSince] = useState(() => Date.now());
  const [measured, setMeasured] = useState<{
    at: number;
    bytes: number;
  } | null>(null);
  const [, tick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new part is a new clock.
  useEffect(() => {
    setSince(Date.now());
    setMeasured(null);
    const timer = setInterval(() => tick((count) => count + 1), 1000);
    return () => clearInterval(timer);
  }, [part]);
  useEffect(() => {
    if (bytes != null)
      setMeasured((first) => first ?? { at: Date.now(), bytes });
  }, [bytes]);

  const elapsed = seconds(since);
  const time =
    elapsed < 60
      ? t("{seconds}s elapsed", { seconds: elapsed })
      : t("{minutes}m {seconds}s elapsed", {
          minutes: Math.floor(elapsed / 60),
          seconds: elapsed % 60,
        });
  const percent =
    sized?.downloadBytes != null && sized.downloadTotal
      ? Math.min(
          100,
          Math.floor((100 * sized.downloadBytes) / sized.downloadTotal),
        )
      : undefined;

  return (
    <>
      <Bar
        label={
          percent === undefined ? t("Setup progress") : t("Download progress")
        }
        value={percent}
      />
      {note && (
        <p className="op-status" role="status">
          {note}
        </p>
      )}
      {shown && (
        <>
          <p className="op-amount" aria-live="polite">
            {sentenceNow(shown.detail)}
          </p>
          <p className="op-amount">
            {sized?.downloadBytes != null && sized.downloadTotal
              ? downloadWords({
                  downloaded: sized.downloadBytes,
                  total: sized.downloadTotal,
                  measured,
                })
              : [
                  bytes == null
                    ? null
                    : t("{amount} downloaded so far", {
                        amount: formatBytes(bytes),
                      }),
                  time,
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </p>
          {!sized && shown.step === "images" && (
            <p className="op-quiet">
              {t(
                "This part can take up to 15 minutes, or longer on a slow connection. The numbers can stand still while the software is being unpacked.",
              )}
            </p>
          )}
          {sized && software && (
            <p className="op-quiet">{sentenceNow(software.detail)}</p>
          )}
        </>
      )}
    </>
  );
}

/** Nothing to decide and nothing to press: what ArkAgent is doing, on its own page. */
export function Preparing({
  title,
  eyebrow,
  note,
  hint,
  steps,
  children,
}: {
  title: string;
  eyebrow?: string;
  /** What happens next, said only where it is so. */
  note: string;
  hint?: string;
  steps: Step[];
  children?: ReactNode;
}) {
  const t = useT();
  useFromTheTop();
  return (
    <main className="op-page op-centre">
      <span className="op-ambient" />
      <div className="op-preparing">
        <div className="op-sonar" aria-hidden="true">
          <i />
          <i />
          <Icon />
        </div>
        {eyebrow && <p className="op-eyebrow">{eyebrow}</p>}
        <h1 className="op-title">{title}</h1>
        <p className="op-slogan">{t("Trained for the role")}</p>
        <Progress steps={steps} note={note} />
        {/* A part that did not go as it should while the rest goes on, such as the check of the database. */}
        {steps
          .filter((step) => !step.ok && !step.running)
          .map((step) => (
            <p key={step.step} className="caution" role="alert">
              {sentenceNow(step.detail)}
            </p>
          ))}
        {hint && <p className="op-quiet">{hint}</p>}
        {children}
      </div>
    </main>
  );
}
