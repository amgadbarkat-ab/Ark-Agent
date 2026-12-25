import { describe, expect, test } from "bun:test";
import {
  AbstractAgent,
  type BaseEvent,
  EventType,
  type RunAgentInput,
} from "@ag-ui/client";
import { lastValueFrom, type Observable, of, toArray } from "rxjs";
import { SendRecordingAgent } from "../src/channels/record-sends";

/** An employee that says when it was started, and does not listen to Stop by itself. */
class Employee extends AbstractAgent {
  started: string[] = [];
  told = 0;
  run(input: RunAgentInput): Observable<BaseEvent> {
    this.started.push(input.runId);
    return of({ type: EventType.RUN_STARTED } as BaseEvent);
  }
  abortRun(): void {
    this.told += 1;
  }
}

const fileId = "0b0e7a52-6f0e-4a39-9a65-0b7c6e1d2f11";

function message(runId: string, withFile = true): RunAgentInput {
  return {
    threadId: "thread",
    runId,
    state: {},
    tools: [],
    context: [],
    forwardedProps: {},
    messages: [
      {
        id: "m1",
        role: "user",
        content: withFile
          ? [
              { type: "text", text: "Please read this." },
              {
                type: "document",
                source: {
                  type: "url",
                  value: `/api/attachments/${fileId}`,
                  mimeType: "text/plain",
                },
              },
            ]
          : "Please read this.",
      },
    ],
  } as unknown as RunAgentInput;
}

/** A recorder whose answer the test gives when it wants to. */
function slowRecorder() {
  const asked: string[][] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  return {
    asked,
    recorded: () => resolve(),
    markSent: async (ids: readonly string[]) => {
      asked.push([...ids]);
      await promise;
    },
  };
}

const eventsOf = (stream: Observable<BaseEvent>) =>
  lastValueFrom(stream.pipe(toArray()), { defaultValue: [] });

describe("recording the files on a message as sent, then starting the employee", () => {
  test("the employee starts once the file is recorded", async () => {
    const employee = new Employee();
    const recorder = slowRecorder();
    const agent = new SendRecordingAgent(employee, recorder.markSent);
    const events = eventsOf(agent.run(message("run-1")));
    expect(recorder.asked).toEqual([[fileId]]);
    expect(employee.started).toEqual([]);
    recorder.recorded();
    expect(await events).toHaveLength(1);
    expect(employee.started).toEqual(["run-1"]);
  });

  test("Stop while the file is being recorded means the employee does not start", async () => {
    const employee = new Employee();
    const recorder = slowRecorder();
    const agent = new SendRecordingAgent(employee, recorder.markSent);
    const events = eventsOf(agent.run(message("run-1")));
    agent.abortRun();
    recorder.recorded();
    expect(await events).toEqual([]);
    expect(employee.started).toEqual([]);
    // The file stays recorded: its message is in the conversation.
    expect(recorder.asked).toEqual([[fileId]]);
  });

  test("a Stop belongs to its own run: the next message starts as usual", async () => {
    const employee = new Employee();
    const recorder = slowRecorder();
    const agent = new SendRecordingAgent(employee, recorder.markSent);
    const stopped = eventsOf(agent.run(message("run-1")));
    agent.abortRun();
    recorder.recorded();
    await stopped;
    await eventsOf(agent.run(message("run-2")));
    await eventsOf(agent.run(message("run-3", false)));
    expect(employee.started).toEqual(["run-2", "run-3"]);
  });

  test("Stop after the start reaches the employee", async () => {
    const employee = new Employee();
    const agent = new SendRecordingAgent(employee, async () => {});
    await eventsOf(agent.run(message("run-1")));
    agent.abortRun();
    expect(employee.told).toBe(1);
  });
});
