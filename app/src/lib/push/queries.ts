import { queryOptions } from "@tanstack/react-query";
import { client } from "@/lib/client";
import {
  currentSubscription,
  type DeviceState,
  readDevice,
  signedOutHere,
} from "@/lib/push/device";

/**
 * What the server says about notifications, and what this browser says about itself.
 *
 * They are two reads because they are two facts: whether the server can send at all (it needs keys an
 * operator generated) is the server's, and whether this browser has been given permission and holds a
 * subscription is the browser's. Neither can answer for the other.
 */

export type PushStatus = {
  /** False where the operator has not set the server's push keys. Nothing else here works then. */
  enabled: boolean;
  /** What a browser needs to subscribe. Absent where the server cannot send. */
  publicKey: string | null;
  /** How many of this person's devices are registered, this one or not. */
  devices: number;
};

export type PushTestResult = {
  sent: number;
  removed: number;
  failed: number;
};

export const pushKeys = {
  all: ["push"] as const,
  status: () => [...pushKeys.all, "status"] as const,
  device: () => [...pushKeys.all, "device"] as const,
  details: () => [...pushKeys.all, "details"] as const,
};

export function pushStatusQueryOptions() {
  return queryOptions({
    queryKey: pushKeys.status(),
    queryFn: async (): Promise<PushStatus> =>
      (
        await client("/api/push", {
          fallback: "Could not load notification settings",
        })
      ).json(),
  });
}

/** This browser's own state. A read like any other, so enabling and disabling can invalidate it. */
export function pushDeviceQueryOptions() {
  return queryOptions({
    queryKey: pushKeys.device(),
    queryFn: (): Promise<DeviceState> => readDevice(),
  });
}

/**
 * Whether a notification to this browser may say what a digital employee asks for. The server's
 * answer about this browser's own subscription; false where it holds none. A POST because the
 * subscription's address is a credential, and an address in a URL ends up in logs.
 */
export function pushDetailsQueryOptions() {
  return queryOptions({
    queryKey: pushKeys.details(),
    queryFn: async (): Promise<boolean> => {
      const subscription = await currentSubscription();
      if (!subscription || (await signedOutHere())) return false;
      return client<boolean>("/api/push/subscription/details", "showDetails", {
        method: "POST",
        body: { endpoint: subscription.endpoint },
        fallback: "Could not load notification settings",
      });
    },
  });
}
