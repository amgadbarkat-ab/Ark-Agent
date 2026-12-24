import { mutationOptions, type QueryClient } from "@tanstack/react-query";
import { client } from "@/lib/client";
import { quietThisDevice } from "@/lib/push/mutations";
import { authKeys, type TermsStatus } from "./queries";
import { setupSecretHeaders } from "./setup-secret";

/**
 * A code to the registered email (v0.1.80). The answer is the same for an address nobody has here. The
 * administrator's own is reset only in ArkAgent's window on the main computer, which has the secret.
 */
export function askPasswordCodeMutationOptions() {
  return mutationOptions({
    mutationFn: (input: {
      email: string;
      language: "el" | "en";
    }): Promise<string> =>
      client("/api/team/password-reset", "request", {
        method: "POST",
        body: input,
        headers: setupSecretHeaders(),
        fallback: "Could not send the code",
      }),
  });
}

/** The code from the email, with the new password. Nobody is signed in by it. */
export function setNewPasswordMutationOptions() {
  return mutationOptions({
    mutationFn: (input: {
      request: string;
      email: string;
      code: string;
      password: string;
    }): Promise<string> =>
      client("/api/team/password-reset/confirm", "email", {
        method: "POST",
        body: input,
        headers: setupSecretHeaders(),
        fallback: "The new password could not be set",
      }),
  });
}

async function signOut() {
  await quietThisDevice();
  await client("/api/auth/sign-out", {
    method: "POST",
    fallback: "Could not sign out",
  });
}

export function signOutMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: signOut,
    onSuccess: () => queryClient.removeQueries({ queryKey: authKeys.all }),
  });
}

/**
 * Accept the terms, naming the version that was on screen.
 *
 * The server refuses (409) if the version in force has changed since, and says which it is now, so
 * a person is never recorded as having agreed to a text they were not shown. The status lives on the
 * current user, so that is what a write refreshes, for every observer or not: the `_authed` gate reads
 * it through `ensureQueryData` and takes the cache as it finds it.
 */
export function acceptTermsMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: (version: string): Promise<TermsStatus> =>
      client("/api/me/terms", "terms", {
        method: "POST",
        body: { version },
        fallback: "Your acceptance could not be saved",
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: authKeys.currentUser(),
        refetchType: "all",
      }),
  });
}
