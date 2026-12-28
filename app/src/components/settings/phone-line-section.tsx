/**
 * The business's phone line (#109), for an administrator, on Settings, then Connect your Data.
 *
 * Calls to the business's number are forwarded to a number BlackArk provides, which BlackArk's relay
 * passes to this computer. Digital employees answer, in the speech service the customer chose, with
 * the customer's own key. The line token and the speech key are typed into masked fields once and
 * stored encrypted on this computer; neither is shown again. Below the numbers: the call log.
 *
 * A call centre (Amgad, 4 Dec 2026): each number is answered by one or more employees, each new call
 * going to the least busy, and a business can have more than one number, each with its own token.
 */
import { IconPhone } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { formatEur } from "@/lib/account/queries";
import { agentListQueryOptions } from "@/lib/agents/queries";
import { openInBrowser } from "@/lib/external-links";
import { dateLocale, useT } from "@/lib/i18n";
import {
  callbackDoneMutationOptions,
  removePhoneLineMutationOptions,
  savePhoneLineMutationOptions,
  setPhoneFeaturesMutationOptions,
  setUpPhoneNumberMutationOptions,
} from "@/lib/phone-line/mutations";
import {
  type PhoneBalance,
  type PhoneLine,
  type PhoneLineHours,
  phoneCallsQueryOptions,
  phoneLineQueryOptions,
  phoneNumbersQueryOptions,
} from "@/lib/phone-line/queries";
import { queryClient } from "@/query-client";

import { PhoneEstimator } from "./phone-estimator";

type Form = {
  name: string;
  relayUrl: string;
  lineToken: string;
  speechKey: string;
  agentIds: string[];
  speechModel: string;
  voice: string;
  greeting: string;
  afterHoursGreeting: string;
  centreInfo: string;
  weekdayFrom: string;
  weekdayTo: string;
  saturdayFrom: string;
  saturdayTo: string;
  enabled: boolean;
};

/** The centre information's limit, as the server holds it (v0.1.74). */
const CENTRE_INFO_MAX = 4000;

/** BlackArk's phone relay on Cloudflare Workers (19 Nov), where a new line connects by default. */
export const BLACKARK_RELAY_URL = "https://blackark-phone.blackark.workers.dev";

const EMPTY: Form = {
  name: "",
  relayUrl: BLACKARK_RELAY_URL,
  lineToken: "",
  speechKey: "",
  agentIds: [],
  speechModel: "gpt-realtime",
  voice: "marin",
  greeting: "",
  afterHoursGreeting: "",
  centreInfo: "",
  weekdayFrom: "",
  weekdayTo: "",
  saturdayFrom: "",
  saturdayTo: "",
  enabled: true,
};

function formFrom(line: PhoneLine): Form {
  const weekday = line.hours?.["1"];
  const saturday = line.hours?.["6"];
  return {
    ...EMPTY,
    name: line.name,
    relayUrl: line.relayUrl,
    agentIds: line.agentIds?.length ? line.agentIds : [line.agentId],
    speechModel: line.speechModel,
    voice: line.voice,
    greeting: line.greeting,
    afterHoursGreeting: line.afterHoursGreeting ?? "",
    centreInfo: line.centreInfo ?? "",
    weekdayFrom: weekday?.from ?? "",
    weekdayTo: weekday?.to ?? "",
    saturdayFrom: saturday?.from ?? "",
    saturdayTo: saturday?.to ?? "",
    enabled: line.enabled,
  };
}

/** Monday to Friday share one span, Saturday has its own, Sunday is closed. Both empty: always open. */
function hoursFrom(form: Form): PhoneLineHours | null {
  const hours: PhoneLineHours = {};
  if (form.weekdayFrom && form.weekdayTo) {
    for (const day of ["1", "2", "3", "4", "5"] as const) {
      hours[day] = { from: form.weekdayFrom, to: form.weekdayTo };
    }
  }
  if (form.saturdayFrom && form.saturdayTo) {
    hours["6"] = { from: form.saturdayFrom, to: form.saturdayTo };
  }
  return Object.keys(hours).length > 0 ? hours : null;
}

const OUTCOMES: Record<string, string> = {
  answered: "Answered",
  callback: "Callback",
  handed_over: "Put through",
  after_hours: "After hours",
  failed: "Failed",
  in_progress: "In progress",
  no_answer: "Not answered",
};

/**
 * The setup where BlackArk switched the paid phone add-on on for this business (MD, 15 Nov);
 * everywhere else the cost estimate, so the business can see the price before ordering it.
 */
export function PhoneLineSection() {
  const line = useQuery(phoneLineQueryOptions());
  if (!line.data) return null;
  return line.data.allowed ? <PhoneLineSettings /> : <PhoneEstimator />;
}

/** "Allow outgoing calls" (v0.1.72): off by default; each call is still approved by a person. */
function OutgoingCallsSwitch() {
  const t = useT();
  const line = useQuery(phoneLineQueryOptions());
  const change = useMutation(setPhoneFeaturesMutationOptions(queryClient));
  const on = line.data?.features?.outgoingCalls ?? false;
  return (
    <div className="mt-4 flex items-start justify-between gap-4 rounded-md bg-muted p-3">
      <div className="min-w-0">
        <p className="font-medium text-sm">{t("Allow outgoing calls")}</p>
        <p className="mt-1 text-muted-foreground text-xs">
          {t(
            "Digital employees may phone Greek landlines and mobiles for the business. Each call is placed only after the person it is for approves it, and is paid from the phone balance.",
          )}
        </p>
        {change.error ? (
          <p className="mt-1 text-destructive text-xs" role="alert">
            {t("Outgoing calls could not be switched.")}
          </p>
        ) : null}
      </div>
      <Switch
        aria-label={t("Allow outgoing calls")}
        checked={on}
        disabled={change.isPending}
        onCheckedChange={(next) => change.mutate({ outgoingCalls: next })}
      />
    </div>
  );
}

function PhoneLineSettings() {
  const t = useT();
  const line = useQuery(phoneLineQueryOptions());
  const calls = useQuery(phoneCallsQueryOptions());
  const employees = useQuery(agentListQueryOptions());
  const done = useMutation(callbackDoneMutationOptions(queryClient));
  const ordered = useQuery(phoneNumbersQueryOptions());
  const [adding, setAdding] = useState(false);
  const [settingUp, setSettingUp] = useState<string | null>(null);
  const lines = line.data?.lines ?? (line.data?.line ? [line.data.line] : []);
  const balance = lines.find((one) => one.balance)?.balance ?? null;
  const names = new Map(
    (employees.data ?? []).map((employee) => [employee.id, employee.name]),
  );
  const lineNames = new Map(
    lines.map((one, index) => [one.id, numberLabel(t, one, index)]),
  );

  return (
    <section aria-label={t("Phone line")} className="mt-8">
      <h2 className="px-2 text-xs font-medium text-muted-foreground">
        {t("Phone line")}
      </h2>
      <div className="mt-3 rounded-lg border border-border p-4">
        <div className="flex items-start gap-3">
          <IconPhone aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0 flex-1">
            {balance ? (
              <PhoneBalanceNotice balance={balance} />
            ) : lines.some((one) => one.unbilled) ? (
              <p className="mt-2 text-xs">
                {t(
                  "No phone balance pays for this number, so there is no balance, cost or top-up to show here.",
                )}
              </p>
            ) : null}
            <p className="mt-1 text-muted-foreground text-xs">
              {t(
                "Digital employees answer the business's numbers: they greet the caller, answer within their instructions, take callbacks and put the caller through to a person. They call out only when you allow it below, and each call only once a person approves it. Nothing is recorded. When several answer one number, each new call goes to the one with the fewest calls.",
              )}
            </p>
          </div>
        </div>
        {lines.length > 0 ? <OutgoingCallsSwitch /> : null}

        {lines.map((one, index) => (
          <LineCard
            employees={employees.data ?? []}
            key={one.id}
            label={numberLabel(t, one, index)}
            line={one}
            names={names}
          />
        ))}
        {ordered.data?.available ? (
          <div className="mt-4 flex flex-col gap-2">
            {ordered.data.numbers.map((order) =>
              order.status === "ready" && order.elsewhere ? (
                <p className="text-muted-foreground text-sm" key={order.id}>
                  {t(
                    "{number} is answered by another computer of your business.",
                    {
                      number: order.number ?? t("Your new number"),
                    },
                  )}
                </p>
              ) : order.status === "ready" && !order.lineId ? (
                settingUp === order.id ? (
                  <LineCard
                    employees={employees.data ?? []}
                    hasSpeechKey={lines.length > 0}
                    key={order.id}
                    label={order.number ?? t("New number")}
                    line={null}
                    names={names}
                    onClose={() => setSettingUp(null)}
                    orderId={order.id}
                  />
                ) : (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3 text-sm"
                    key={order.id}
                  >
                    <span>
                      {t("{number} is ready. Choose who answers it.", {
                        number: order.number ?? t("Your new number"),
                      })}
                    </span>
                    <Button
                      onClick={() => setSettingUp(order.id)}
                      size="sm"
                      variant="default"
                    >
                      {t("Set it up")}
                    </Button>
                  </div>
                )
              ) : order.status === "setting_up" ? (
                <p className="text-muted-foreground text-sm" key={order.id}>
                  {t(
                    "A number ordered on {date}: BlackArk is setting it up, within 1 working day.",
                    {
                      date: new Date(order.orderedAt).toLocaleDateString(
                        dateLocale(),
                      ),
                    },
                  )}
                </p>
              ) : null,
            )}
            {ordered.data.monthlyCents && ordered.data.buyUrl ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => {
                    const address = ordered.data?.buyUrl;
                    if (!address) return;
                    if (!openInBrowser(address))
                      window.open(address, "_blank", "noopener,noreferrer");
                  }}
                  size="sm"
                  variant="outline"
                >
                  {t("Order another number")}
                </Button>
                <p className="text-muted-foreground text-xs">
                  {t(
                    "{price} a month per number, excl. VAT, paid on BlackArk's page. Calls use the same phone balance.",
                    { price: formatEur(ordered.data.monthlyCents) },
                  )}
                </p>
              </div>
            ) : null}
            {ordered.data.error ? (
              <p className="text-destructive text-xs">
                {t(ordered.data.error)}
              </p>
            ) : null}
          </div>
        ) : null}

        {lines.length === 0 || adding ? (
          <LineCard
            employees={employees.data ?? []}
            hasSpeechKey={lines.length > 0}
            label={lines.length === 0 ? t("Your number") : t("New number")}
            line={null}
            names={names}
            onClose={lines.length > 0 ? () => setAdding(false) : undefined}
          />
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={() => setAdding(true)} size="sm" variant="outline">
              {t("Add a number with a line token")}
            </Button>
            <p className="text-muted-foreground text-xs">
              {t("For a number BlackArk gave you its line token for by hand.")}
            </p>
          </div>
        )}

        {lines.length > 0 ? (
          <div className="mt-6">
            <h3 className="text-xs font-medium text-muted-foreground">
              {t("Calls")}
            </h3>
            {(calls.data ?? []).length === 0 ? (
              <p className="mt-2 text-muted-foreground text-sm">
                {t("No calls yet.")}
              </p>
            ) : (
              <>
                {(calls.data ?? []).some(
                  (call) => typeof call.costMils === "number",
                ) ? (
                  <p className="mt-2 text-muted-foreground text-xs">
                    {t(
                      "Each call is charged by the started minute. Prices are excl. VAT.",
                    )}
                  </p>
                ) : null}
                <ul
                  aria-label={t("Calls")}
                  className="mt-2 flex flex-col gap-2"
                >
                  {(calls.data ?? []).map((call) => (
                    <li
                      className="rounded-md border border-border p-3 text-sm"
                      key={call.id}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium">
                          {call.fromNumber || t("Unknown number")}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {call.direction === "outgoing"
                            ? `${t("Outgoing call")} · `
                            : ""}
                          {new Date(call.startedAt).toLocaleString(
                            dateLocale(),
                          )}{" "}
                          · {t(OUTCOMES[call.outcome] ?? call.outcome)}
                          {call.durationSeconds
                            ? ` · ${callLength(t, call.durationSeconds)}`
                            : ""}
                          {typeof call.costMils === "number"
                            ? ` · ${eurosOf(call.costMils, 3)}`
                            : ""}
                        </span>
                      </div>
                      {lines.length > 1 ||
                      (call.agentId && names.has(call.agentId)) ? (
                        <p className="mt-1 text-muted-foreground text-xs">
                          {[
                            lines.length > 1 && call.lineId
                              ? lineNames.get(call.lineId)
                              : null,
                            call.agentId ? names.get(call.agentId) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                      {call.summary ? (
                        <p className="mt-1">{call.summary}</p>
                      ) : null}
                      {call.callback ? (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-muted p-2">
                          <span>
                            {t("Call back {name} on {number}: {reason}", {
                              name: call.callback.name,
                              number: call.callback.number,
                              reason: call.callback.reason,
                            })}
                          </span>
                          {call.callback.done ? (
                            <span className="text-muted-foreground text-xs">
                              {t("Done")}
                            </span>
                          ) : (
                            <Button
                              disabled={done.isPending}
                              onClick={() => done.mutate(call.id)}
                              size="sm"
                              variant="outline"
                            >
                              {t("Mark as done")}
                            </Button>
                          )}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** A number's name, or "Number 2" for one the administrator has not named. */
function numberLabel(
  t: ReturnType<typeof useT>,
  line: PhoneLine,
  index: number,
): string {
  return line.name.trim() || t("Number {n}", { n: index + 1 });
}

/** One of the business's numbers: who answers it and its status, and its form when changed or new. */
function LineCard({
  line,
  label,
  employees,
  names,
  hasSpeechKey = false,
  onClose,
  orderId,
}: {
  line: PhoneLine | null;
  label: string;
  employees: { id: string; name: string }[];
  names: Map<string, string>;
  /** A new number may leave the speech key empty: the business's key is kept from its first. */
  hasSpeechKey?: boolean;
  onClose?: () => void;
  /** A number bought in the app and set up by BlackArk: its token comes from BlackArk, not a field. */
  orderId?: string;
}) {
  const t = useT();
  const id = useId();
  const save = useMutation(savePhoneLineMutationOptions(queryClient));
  const setUp = useMutation(setUpPhoneNumberMutationOptions(queryClient));
  const remove = useMutation(removePhoneLineMutationOptions(queryClient));
  const [form, setForm] = useState<Form>(line ? formFrom(line) : EMPTY);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (line && !editing) setForm(formFrom(line));
  }, [line, editing]);

  const set = (field: keyof Form) => (value: string | boolean) =>
    setForm((current) => ({ ...current, [field]: value }));

  const toggle = (agentId: string) =>
    setForm((current) => ({
      ...current,
      agentIds: current.agentIds.includes(agentId)
        ? current.agentIds.filter((one) => one !== agentId)
        : [...current.agentIds, agentId],
    }));

  const text = (
    name: keyof Form,
    label: string,
    options: { type?: string; placeholder?: string } = {},
  ) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Input
        autoComplete={options.type === "password" ? "new-password" : "off"}
        id={`${id}-${name}`}
        onChange={(event) => set(name)(event.target.value)}
        placeholder={options.placeholder}
        spellCheck={false}
        type={options.type ?? "text"}
        value={String(form[name])}
      />
    </div>
  );

  const statusText = !line
    ? t("Not set up.")
    : line.status === "connected"
      ? t("Answering calls.")
      : line.status === "connecting"
        ? t("Connecting to the relay…")
        : line.status === "refused"
          ? t("Not answering.")
          : t("Switched off.");

  const showForm = !line || editing;
  const answering = line
    ? (line.agentIds?.length ? line.agentIds : [line.agentId])
        .map((agentId) => names.get(agentId))
        .filter(Boolean)
        .join(", ")
    : "";

  return (
    <fieldset
      aria-label={label}
      className="mt-4 rounded-md border border-border p-3"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">{label}</p>
          <p className="text-sm" role="status">
            {statusText}
          </p>
          {line && answering ? (
            <p className="mt-1 text-muted-foreground text-xs">
              {t("Answered by {names}", { names: answering })}
            </p>
          ) : null}
          {line?.problem ? (
            <p className="mt-1 text-destructive text-xs">{t(line.problem)}</p>
          ) : null}
        </div>
        {line && !editing ? (
          <div className="flex shrink-0 gap-2">
            <Button
              onClick={() => setEditing(true)}
              size="sm"
              variant="outline"
            >
              {t("Change")}
            </Button>
            <Button
              disabled={remove.isPending}
              onClick={() => remove.mutate(line.id)}
              size="sm"
              variant="ghost"
            >
              {t("Remove")}
            </Button>
          </div>
        ) : null}
      </div>

      {showForm ? (
        <form
          aria-label={label}
          className="mt-4 grid grid-cols-1 gap-3 @min-[36rem]:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const done = {
              onSuccess: () => {
                setForm((current) => ({
                  ...current,
                  lineToken: "",
                  speechKey: "",
                }));
                setEditing(false);
                onClose?.();
              },
            };
            const values = {
              name: form.name.trim(),
              relayUrl: form.relayUrl.trim(),
              ...(form.speechKey.trim()
                ? { speechKey: form.speechKey.trim() }
                : {}),
              agentId: form.agentIds[0] ?? "",
              agentIds: form.agentIds,
              speechModel: form.speechModel.trim(),
              voice: form.voice.trim(),
              greeting: form.greeting.trim(),
              afterHoursGreeting: form.afterHoursGreeting.trim(),
              centreInfo: form.centreInfo.trim(),
              hours: hoursFrom(form),
              enabled: form.enabled,
            };
            if (orderId) {
              setUp.mutate({ orderId, form: values }, done);
              return;
            }
            save.mutate(
              {
                lineId: line?.id ?? null,
                form: {
                  name: form.name.trim(),
                  relayUrl: form.relayUrl.trim(),
                  ...(form.lineToken.trim()
                    ? { lineToken: form.lineToken.trim() }
                    : {}),
                  ...(form.speechKey.trim()
                    ? { speechKey: form.speechKey.trim() }
                    : {}),
                  agentId: form.agentIds[0] ?? "",
                  agentIds: form.agentIds,
                  speechModel: form.speechModel.trim(),
                  voice: form.voice.trim(),
                  greeting: form.greeting.trim(),
                  afterHoursGreeting: form.afterHoursGreeting.trim(),
                  centreInfo: form.centreInfo.trim(),
                  hours: hoursFrom(form),
                  enabled: form.enabled,
                },
              },
              {
                onSuccess: () => {
                  setForm((current) => ({
                    ...current,
                    lineToken: "",
                    speechKey: "",
                  }));
                  setEditing(false);
                  onClose?.();
                },
              },
            );
          }}
        >
          {text("name", t("Name of this number"), {
            placeholder: t("Reception"),
          })}
          {text("relayUrl", t("Relay address"), {
            placeholder: BLACKARK_RELAY_URL,
          })}
          {orderId
            ? null
            : text(
                "lineToken",
                line ? t("Line token (leave empty to keep)") : t("Line token"),
                { type: "password" },
              )}
          {text(
            "speechKey",
            line || hasSpeechKey
              ? t("Speech key (leave empty to keep)")
              : t("Speech key (OpenAI)"),
            { type: "password" },
          )}
          <fieldset className="flex flex-col gap-1 @min-[36rem]:col-span-2">
            <legend className="text-sm font-medium">{t("Who answers")}</legend>
            {employees.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {t("Choose a digital employee")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {employees.map((employee) => (
                  <label
                    className="flex items-center gap-2 text-sm"
                    key={employee.id}
                  >
                    <input
                      checked={form.agentIds.includes(employee.id)}
                      onChange={() => toggle(employee.id)}
                      type="checkbox"
                    />
                    {employee.name}
                  </label>
                ))}
              </div>
            )}
            <p className="text-muted-foreground text-xs">
              {t(
                "Tick one or more. Each new call goes to the one with the fewest calls at that moment.",
              )}
            </p>
          </fieldset>
          {text("speechModel", t("Speech model"), {
            placeholder: "gpt-realtime",
          })}
          {text("voice", t("Voice"), { placeholder: "marin" })}
          <div className="@min-[36rem]:col-span-2">
            {text("greeting", t("Greeting"), {
              placeholder: "Καλημέρα σας. Πώς μπορώ να βοηθήσω;",
            })}
          </div>
          {text("weekdayFrom", t("Monday to Friday, from"), {
            placeholder: "09:00",
          })}
          {text("weekdayTo", t("Monday to Friday, until"), {
            placeholder: "17:00",
          })}
          {text("saturdayFrom", t("Saturday, from"), { placeholder: "" })}
          {text("saturdayTo", t("Saturday, until"), { placeholder: "" })}
          <div className="@min-[36rem]:col-span-2">
            {text("afterHoursGreeting", t("After-hours greeting"), {
              placeholder: t("Leave empty to use the greeting above"),
            })}
          </div>
          <div className="flex flex-col gap-1 @min-[36rem]:col-span-2">
            <Label htmlFor={`${id}-centreInfo`}>
              {t("Centre information")}
            </Label>
            <Textarea
              id={`${id}-centreInfo`}
              maxLength={CENTRE_INFO_MAX}
              onChange={(event) => set("centreInfo")(event.target.value)}
              placeholder={t(
                "Branches and addresses, opening hours, how results are collected, preparation for common tests, approved answers to usual questions.",
              )}
              rows={6}
              value={form.centreInfo}
            />
            <p className="text-muted-foreground text-xs">
              {t(
                "The phone agents read this on every call, as facts for answering callers. Write facts and answers, not orders, and only what any caller may hear: no personal details, passwords or keys. {count} of {max} characters.",
                {
                  count: form.centreInfo.length.toLocaleString(dateLocale()),
                  max: CENTRE_INFO_MAX.toLocaleString(dateLocale()),
                },
              )}
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm @min-[36rem]:col-span-2">
            <input
              checked={form.enabled}
              onChange={(event) => set("enabled")(event.target.checked)}
              type="checkbox"
            />
            {t("Answer calls")}
          </label>
          <div className="flex items-end gap-2">
            <Button
              disabled={save.isPending || setUp.isPending}
              size="sm"
              type="submit"
            >
              {t("Save")}
            </Button>
            {editing || onClose ? (
              <Button
                onClick={() => {
                  setEditing(false);
                  onClose?.();
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t("Cancel")}
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-xs @min-[36rem]:col-span-2">
            {t(
              "Outside the hours, the employee opens with the after-hours greeting, says the business is closed and takes a callback. Leave the hours empty to answer at any time. The line token comes from BlackArk; the speech key is the business's own.",
            )}
          </p>
          {save.error || setUp.error ? (
            <p
              className="text-destructive text-sm @min-[36rem]:col-span-2"
              role="alert"
            >
              {(save.error ?? setUp.error)?.message}
            </p>
          ) : null}
        </form>
      ) : null}
      {remove.error ? (
        <p className="mt-2 text-destructive text-sm" role="alert">
          {remove.error.message}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Mils (1/1000 euro) as the person's language writes euros. */
function eurosOf(mils: number, digits = 2): string {
  return (mils / 1000).toLocaleString(dateLocale(), {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: digits,
  });
}

/** "45 s", or "2 min 5 s". */
function callLength(t: ReturnType<typeof useT>, seconds: number): string {
  return seconds < 60
    ? t("{seconds} s", { seconds })
    : t("{minutes} min {seconds} s", {
        minutes: Math.floor(seconds / 60),
        seconds: seconds % 60,
      });
}

/**
 * The prepaid phone balance (#109, v0.1.47): what is left, and a button to buy 5 more hours on
 * BlackArk's page (a Stripe checkout, in the browser), offered at any time (v0.1.50).
 */
export function PhoneBalanceNotice({ balance }: { balance: PhoneBalance }) {
  const t = useT();
  const euros = eurosOf(Math.max(0, balance.balanceMils));
  const sentence =
    balance.state === "ok"
      ? t("Phone balance: {amount}, at least {minutes} minutes.", {
          amount: euros,
          minutes: balance.minutesLeftAtLeast,
        })
      : balance.state === "low"
        ? t(
            "Less than one hour of phone balance is left ({amount}, at least {minutes} minutes). Add €23.40 of phone time so the employee keeps answering.",
            { amount: euros, minutes: balance.minutesLeftAtLeast },
          )
        : t(
            "The phone balance is used up, so calls are not answered. Add €23.40 of phone time to start again.",
          );
  const urgent = balance.state !== "ok";
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <p
        className={urgent ? "text-destructive text-xs" : "text-xs"}
        role={urgent ? "alert" : undefined}
      >
        {sentence}
      </p>
      {balance.topUpUrl.startsWith("https://") ? (
        <Button
          render={
            <a
              href={balance.topUpUrl}
              rel="noopener noreferrer"
              target="_blank"
            />
          }
          size="sm"
          variant={urgent ? "default" : "outline"}
        >
          {t("Add €23.40 of phone time")}
        </Button>
      ) : null}
      {balance.month ? (
        <p className="w-full text-muted-foreground text-xs">
          {t(
            "This month: {minutes} charged minutes, {amount}. Prices are excl. VAT.",
            {
              minutes: balance.month.minutes,
              amount: eurosOf(balance.month.mils),
            },
          )}
        </p>
      ) : null}
    </div>
  );
}
