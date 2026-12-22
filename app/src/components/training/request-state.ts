import { dateLocale, type useT } from "@/lib/i18n";
import type { TrainingRequest } from "@/lib/training/queries";

export function trainingDay(iso: string | null): string {
  const date = new Date(iso ?? "");
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(dateLocale(), {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
}

/** Where a request stands, in one sentence. */
export function requestState(
  t: ReturnType<typeof useT>,
  request: TrainingRequest,
): string {
  const { order, status } = request;
  if (!order)
    return status === "prepared"
      ? t("Not sent. Only on this computer.")
      : t("Waiting for the payment. Nothing has been sent yet.");
  if (order.status === "ended") return t("Ended.");
  if (status !== "sent")
    return t("Paid. ArkAgent is sending it to BlackArk now.");
  const day = trainingDay(order.paidUntil);
  if (order.status === "ending")
    return day
      ? t("Cancelled. It runs until {day}.", { day })
      : t("Cancelled. It runs to the end of the paid month.");
  return day
    ? t("BlackArk is training them. Paid until {day}.", { day })
    : t("BlackArk is training them.");
}
