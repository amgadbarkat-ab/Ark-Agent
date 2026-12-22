import { mutationOptions, type QueryClient } from "@tanstack/react-query";
import { client } from "@/lib/client";
import { type TrainingRequest, trainingKeys } from "./queries";

export type TrainingInput = {
  agentIds: string[];
  goal: string;
  context: string;
  months: number;
  includeChats: boolean;
};

const FALLBACK = "Training could not be reached";

const invalidateTraining = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: trainingKeys.state() });

const at = (requestId: string, end = "") =>
  `/api/training/requests/${encodeURIComponent(requestId)}${end}`;

/** Makes the package on this computer. Nothing is sent. */
export function prepareTrainingMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (input: TrainingInput): Promise<TrainingRequest> => {
      const prepared = await client<{ request: TrainingRequest }>(
        "/api/training/requests",
        "prepared",
        { method: "POST", body: input, fallback: FALLBACK },
      );
      return prepared.request;
    },
    onSuccess: () => invalidateTraining(queryClient),
  });
}

/** Records the agreement and gives BlackArk's payment page for this request. */
export function orderTrainingMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: (requestId: string): Promise<{ buyUrl: string }> =>
      client(at(requestId, "/order"), "order", {
        method: "POST",
        body: { agree: true },
        fallback: FALLBACK,
      }),
    onSuccess: () => invalidateTraining(queryClient),
  });
}

/** Ends the subscription at the end of the paid month. */
export function cancelTrainingMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (requestId: string): Promise<void> => {
      await client(at(requestId, "/cancel"), {
        method: "POST",
        fallback: FALLBACK,
      });
    },
    onSuccess: () => invalidateTraining(queryClient),
  });
}

/** Deletes a request BlackArk does not have. */
export function discardTrainingMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: async (requestId: string): Promise<void> => {
      await client(at(requestId), { method: "DELETE", fallback: FALLBACK });
    },
    onSuccess: () => invalidateTraining(queryClient),
  });
}
