import { useCopilotKit } from "@copilotkit/react-core/v2";
import { useMemo, useSyncExternalStore } from "react";

/**
 * The names of the tools this app has a drawing for. A chart, a question, a card with buttons: what an
 * employee puts in front of the person, which stays in the chat when the steps around it leave it.
 */
export function useDrawnTools(): ReadonlySet<string> {
  const { copilotkit } = useCopilotKit();
  const read = () => copilotkit.renderToolCalls;
  const renderers = useSyncExternalStore(
    (listener) =>
      copilotkit.subscribe({ onRenderToolCallsChanged: listener }).unsubscribe,
    read,
    read,
  );
  return useMemo(() => new Set(renderers.map(({ name }) => name)), [renderers]);
}
