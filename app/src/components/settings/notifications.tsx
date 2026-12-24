import {
  IconBell,
  IconBellRinging,
  IconMessageQuestion,
} from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PageRows, PageSection } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { tNow, useT } from "@/lib/i18n";
import type { DeviceSupport } from "@/lib/push/device";
import {
  disablePushMutationOptions,
  enablePushMutationOptions,
  pushDetailsMutationOptions,
  testPushMutationOptions,
} from "@/lib/push/mutations";
import {
  type PushTestResult,
  pushDetailsQueryOptions,
  pushDeviceQueryOptions,
  pushStatusQueryOptions,
} from "@/lib/push/queries";
import { queryClient } from "@/query-client";

/** What a row says when this browser cannot be switched on, and why. Only for the states that cannot. */
const CANNOT: Record<Exclude<DeviceSupport, "ready">, string> = {
  unsupported: tNow("This browser cannot show notifications."),
  "needs-install": tNow(
    "On an iPhone or iPad, add Ark to your Home Screen first (Share, then Add to Home Screen), then open it from there and come back here.",
  ),
  blocked: tNow(
    "Notifications are blocked for this site. Allow them in your browser's settings, then come back here.",
  ),
};

/** What the test said, in the words a person wants: did it arrive, and if not, why not. */
export function testOutcome(result: PushTestResult): string {
  if (result.sent > 0) {
    return result.sent === 1
      ? tNow("Sent. It should arrive in a moment.")
      : tNow("Sent to {sent} devices. It should arrive in a moment.", {
          sent: result.sent,
        });
  }
  if (result.removed > 0) {
    return tNow(
      "That device no longer accepts notifications, so it was removed. Switch them on again.",
    );
  }
  if (result.failed > 0) {
    return tNow(
      "The notification service did not accept it. Try again in a minute.",
    );
  }
  return tNow("No device is registered, so nothing was sent.");
}

/**
 * Whether this device is told when a routine finishes, fails or is switched off, and when a digital
 * employee's request waits.
 *
 * Per device, not per account: a person who wants their phone buzzed does not necessarily want the
 * same on a work laptop, and only the browser can be asked for permission, so the switch is the
 * browser's. The messages never say what a routine was or what it produced, because a lock screen is
 * read by whoever is standing next to the phone. For the same reason a request says only that it
 * waits, until the person switches details on here, for this device alone.
 */
export function NotificationSettings() {
  const t = useT();
  const status = useQuery(pushStatusQueryOptions());
  const device = useQuery(pushDeviceQueryOptions());
  const enable = useMutation(enablePushMutationOptions(queryClient));
  const disable = useMutation(disablePushMutationOptions(queryClient));
  const test = useMutation(testPushMutationOptions());
  const details = useQuery({
    ...pushDetailsQueryOptions(),
    enabled: device.data?.subscribed === true,
  });
  const setDetails = useMutation(pushDetailsMutationOptions(queryClient));

  const publicKey = status.data?.publicKey ?? null;
  const busy = enable.isPending || disable.isPending;
  const failure =
    enable.error ??
    disable.error ??
    test.error ??
    setDetails.error ??
    details.error;

  return (
    <PageSection
      description={t(
        "Ark can tell you on this device when a routine finishes, or when a digital employee waits for your answer, even when Ark is closed. A notification says that something happened, not what it was, unless you choose otherwise below.",
      )}
      title={t("Notifications")}
    >
      {status.isPending || device.isPending ? null : status.error ||
        device.error ? (
        <p className="text-destructive text-sm" role="alert">
          {t("Could not load notification settings.")}
        </p>
      ) : (
        <PageRows>
          <Item size="sm">
            <ItemMedia variant="icon">
              <IconBell />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{t("Notify this device")}</ItemTitle>
              <ItemDescription className="line-clamp-none">
                {!status.data.enabled || publicKey === null
                  ? t(
                      "Not set up on this server. An administrator has to switch notifications on first.",
                    )
                  : device.data.support !== "ready"
                    ? CANNOT[device.data.support]
                    : device.data.subscribed
                      ? t(
                          "This device is told when a routine finishes and when a request waits for you.",
                        )
                      : t("Off. Nothing is sent to this device.")}
              </ItemDescription>
            </ItemContent>
            {/* A read-only row where nothing can be switched, and a switch where something can. */}
            {status.data.enabled &&
            publicKey !== null &&
            device.data.support === "ready" ? (
              <ItemActions>
                <Switch
                  aria-label={t("Notify this device")}
                  checked={device.data.subscribed}
                  disabled={busy}
                  onCheckedChange={(on) => {
                    test.reset();
                    if (on) {
                      enable.mutate(publicKey);
                    } else {
                      disable.mutate();
                    }
                  }}
                />
              </ItemActions>
            ) : null}
          </Item>
          {device.data.subscribed ? (
            <>
              <Separator />
              <Item size="sm">
                <ItemMedia variant="icon">
                  <IconMessageQuestion />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    {t("Show what is asked, and answer from the notification")}
                  </ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {details.data
                      ? t(
                          "On. A notification shows what a digital employee asks for. Where your browser has buttons, you can decline there, and approve a few simple requests. The rest open in Ark. Signing out switches this off.",
                        )
                      : t(
                          "Off. A notification says only that a request waits for you, and opens it in Ark.",
                        )}{" "}
                    {t(
                      "Anyone who can see or hold this device may read and answer what it shows, on some phones even while it is locked.",
                    )}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Switch
                    aria-label={t(
                      "Show what is asked, and answer from the notification",
                    )}
                    checked={details.data === true}
                    disabled={
                      details.data === undefined || setDetails.isPending
                    }
                    onCheckedChange={(on) => setDetails.mutate(on)}
                  />
                </ItemActions>
              </Item>
              <Separator />
              <Item size="sm">
                <ItemMedia variant="icon">
                  <IconBellRinging />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{t("Send a test")}</ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {test.data
                      ? testOutcome(test.data)
                      : t(
                          "Sends a notification to your devices now, to see that it arrives.",
                        )}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    disabled={test.isPending}
                    onClick={() => test.mutate()}
                    size="sm"
                    variant="outline"
                  >
                    {test.isPending ? tNow("Sending…") : tNow("Send")}
                  </Button>
                </ItemActions>
              </Item>
            </>
          ) : null}
        </PageRows>
      )}
      {failure ? (
        <p className="mt-3 text-destructive text-sm" role="alert">
          {failure.message}
        </p>
      ) : null}
    </PageSection>
  );
}
