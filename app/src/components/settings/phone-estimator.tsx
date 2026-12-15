/**
 * What the phone add-on costs the customer, before anyone buys it (#109; Amgad's test, 15 Dec 2026).
 *
 * Shown to administrators wherever the add-on is not switched on. Only what the customer pays: the
 * add-on a month, with one local number, and incoming calls at BlackArk's own per-minute price, paid
 * from a prepaid balance (Partner Pack v1.3, the only rates: Amgad, 30 Nov 2026; the same numbers as
 * `phone_rates_mils` on blackark.uk). Never BlackArk's own supplier costs, a speech model or a
 * currency rate. "Request activation" makes a summary for the administrator to send to BlackArk;
 * nothing is sent or paid from here.
 */
import { IconCopy, IconPhone } from "@tabler/icons-react";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/lib/i18n";
import { euros } from "../../../../shared/phone-estimate";
import { PHONE_RATES } from "../../../../shared/phone-rates";

/** BlackArk's prices to the customer, excluding VAT (Partner Pack v1.3). */
export const PHONE_PRICES = {
  addonMonthlyEur: PHONE_RATES.blackArkMonthlyEur,
  incomingPerMinuteEur: 0.129,
  /** Added a minute once the caller is put through to a person (the relay's landline and mobile). */
  forwardLandlinePerMinuteEur: 0.14,
  forwardOtherPerMinuteEur: 0.193,
  topUpEur: 23.4,
} as const;

export function PhoneEstimator() {
  const t = useT();
  const id = useId();
  const [iso, setIso] = useState("GR");
  const [incoming, setIncoming] = useState("10");
  const [summary, setSummary] = useState<string | null>(null);

  const countries = useMemo(
    () =>
      [...PHONE_RATES.countries].sort((a, b) =>
        a.region === b.region
          ? a.name.localeCompare(b.name)
          : a.region === "eu"
            ? -1
            : 1,
      ),
    [],
  );
  const country = countries.find((entry) => entry.iso === iso);
  const hours = Number(incoming);
  const valid = Number.isFinite(hours) && hours >= 0 && hours <= 10_000;
  const calls = valid
    ? Math.round(hours * 60 * PHONE_PRICES.incomingPerMinuteEur * 100) / 100
    : 0;
  const total = PHONE_PRICES.addonMonthlyEur + calls;

  const forwarding = t(
    "A call passed on to a person costs {incoming} plus {landline} a minute to a Greek landline, or plus {other} to any other number.",
    {
      incoming: euros(PHONE_PRICES.incomingPerMinuteEur, 3),
      landline: euros(PHONE_PRICES.forwardLandlinePerMinuteEur, 3),
      other: euros(PHONE_PRICES.forwardOtherPerMinuteEur, 3),
    },
  );

  const request = () => {
    if (!valid || !country) return;
    setSummary(
      [
        t("Phone answering add-on: request for activation"),
        `${t("Country")}: ${t(country.name)}`,
        `${t("Incoming calls")}: ${hours} ${t("hours a month")}`,
        `${t("Phone answering add-on, one local number included")}: ${euros(PHONE_PRICES.addonMonthlyEur)} ${t("a month")}`,
        `${t("Incoming calls, at {price} a minute", { price: euros(PHONE_PRICES.incomingPerMinuteEur, 3) })}: ${euros(calls)}`,
        `${t("Estimated total a month")}: ${euros(total)}, ${t("excluding VAT")}`,
        forwarding,
      ].join("\n"),
    );
  };

  return (
    <section aria-label={t("Phone answering (paid add-on)")} className="mt-8">
      <h2 className="px-2 text-xs font-medium text-muted-foreground">
        {t("Phone answering (paid add-on)")}
      </h2>
      <div className="mt-3 rounded-lg border border-border p-4">
        <div className="flex items-start gap-3">
          <IconPhone aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm">
              {t(
                "A digital employee can answer the business's phone line. It is a paid add-on, billed apart from ArkAgent, and stays off until it is ordered and paid for.",
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 @min-[36rem]:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-country`}>{t("Country")}</Label>
            <select
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
              id={`${id}-country`}
              onChange={(event) => setIso(event.target.value)}
              value={iso}
            >
              {countries.map((entry) => (
                <option key={entry.iso} value={entry.iso}>
                  {t(entry.name)}
                  {entry.region === "gcc" ? " (GCC)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-in`}>
              {t("Incoming calls, hours a month")}
            </Label>
            <Input
              id={`${id}-in`}
              inputMode="decimal"
              onChange={(event) => setIncoming(event.target.value)}
              value={incoming}
            />
          </div>
        </div>

        {!valid ? (
          <p className="mt-3 text-destructive text-sm" role="alert">
            {t("Give the hours as a number, such as 10.")}
          </p>
        ) : (
          <div className="mt-4">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {t("Estimated monthly cost")}
              </caption>
              <tbody>
                <tr className="border-border border-b">
                  <th className="py-1.5 pr-3 text-left font-normal">
                    {t("Phone answering add-on, one local number included")}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">
                    {euros(PHONE_PRICES.addonMonthlyEur)}
                  </td>
                </tr>
                <tr className="border-border border-b">
                  <th className="py-1.5 pr-3 text-left font-normal">
                    {t("Incoming calls, at {price} a minute", {
                      price: euros(PHONE_PRICES.incomingPerMinuteEur, 3),
                    })}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">
                    {euros(calls)}
                  </td>
                </tr>
                <tr>
                  <th className="py-2 pr-3 text-left">
                    {t("Estimated total a month, excluding VAT")}
                  </th>
                  <td className="py-2 text-right font-medium tabular-nums">
                    {euros(total)}
                  </td>
                </tr>
              </tbody>
            </table>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-muted-foreground text-xs">
              <li>
                {t(
                  "Calls are paid from a prepaid balance, topped up {amount} at a time. The balance never goes below zero.",
                  { amount: euros(PHONE_PRICES.topUpEur) },
                )}
              </li>
              <li>{forwarding}</li>
              <li>
                {t(
                  "Outgoing calls, once an administrator allows them and each one approved by a person, cost {landline} a minute to a Greek landline and {mobile} to a Greek mobile. Numbers abroad and premium-rate numbers are not called.",
                  {
                    landline: euros(
                      PHONE_PRICES.forwardLandlinePerMinuteEur,
                      3,
                    ),
                    mobile: euros(PHONE_PRICES.forwardOtherPerMinuteEur, 3),
                  },
                )}
              </li>
              <li>
                {t(
                  "A number in some countries, including Greece, needs papers with the provider first.",
                )}
              </li>
            </ul>
            <div className="mt-4 flex gap-2">
              <Button onClick={request} size="sm">
                {t("Request activation")}
              </Button>
            </div>
            {summary ? (
              <div className="mt-3">
                <p className="text-muted-foreground text-xs">
                  {t(
                    "Send this to BlackArk. Nothing has been sent or paid. BlackArk switches the add-on on once it is paid for.",
                  )}
                </p>
                <textarea
                  className="mt-2 h-40 w-full rounded-md border border-input bg-transparent p-2 font-mono text-xs"
                  readOnly
                  value={summary}
                />
                <Button
                  className="mt-2"
                  onClick={() => void navigator.clipboard?.writeText(summary)}
                  size="sm"
                  variant="outline"
                >
                  <IconCopy aria-hidden="true" className="size-4" />
                  {t("Copy")}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
