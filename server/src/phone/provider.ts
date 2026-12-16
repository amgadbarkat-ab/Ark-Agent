/**
 * Who places an approval call (P2 idea 10).
 *
 * Two providers. The business's own phone line (v0.1.72; Amgad, 15 Dec 2026: "make it real"): the
 * call goes out through BlackArk's phone relay like any outgoing call, charged to the prepaid phone
 * balance, and the owner answers with their PIN and keypad. And the simulated one, which rings inside
 * the app (the person reads each line and presses keys on screen), kept for tests and for a
 * deployment with `PHONE_APPROVAL_ENABLED=true` and no phone line. The call steps, the PIN, the rules
 * and the audit are the same either way, which is the point of the seam.
 */
export type PhoneProvider = {
  readonly name: string;
  /** Ring `to`. What is said and what is pressed come back through the service. */
  place(call: { id: string; userId: string; to: string }): Promise<void>;
};

/** Rings in the app. Holds nothing but which calls it was asked to place. */
export function simulatedPhoneProvider(): PhoneProvider & {
  placed: { id: string; userId: string; to: string }[];
} {
  const placed: { id: string; userId: string; to: string }[] = [];
  return {
    name: "simulated",
    placed,
    async place(call) {
      placed.push(call);
    },
  };
}

/** Raised when the phone line could not place the call; nothing was rung and nothing is decided. */
export class PhoneCallNotPlacedError extends Error {
  constructor(public readonly reason: string) {
    super(`The approval call was not placed (${reason}).`);
    this.name = "PhoneCallNotPlacedError";
  }
}

/** Rings through the business's phone line and BlackArk's relay (phone-line/service.ts). */
export function relayPhoneProvider(line: {
  ringForApproval(input: {
    to: string;
    callId: string;
  }): Promise<{ ok: true; callId: string } | { ok: false; reason: string }>;
}): PhoneProvider {
  return {
    name: "phone-line",
    async place(call) {
      const outcome = await line.ringForApproval({
        to: call.to,
        callId: call.id,
      });
      if (!outcome.ok) throw new PhoneCallNotPlacedError(outcome.reason);
    },
  };
}
