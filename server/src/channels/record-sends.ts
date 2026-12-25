import type { BaseEvent, RunAgentInput } from "@ag-ui/client";
import { AbstractAgent } from "@ag-ui/client";
import {
  defer,
  from,
  type Observable,
  Subject,
  switchMap,
  takeUntil,
} from "rxjs";
import type { MarkAttachmentsSent } from "../copilot";
import { attachmentIdsIn } from "./attachment-parts";

/**
 * Around every employee a person can write to: the files on their message count as sent as soon as the
 * message is taken, whatever becomes of the answer.
 *
 * The message stays in the conversation when the run waits for a free place and gives up, or when the
 * employee cannot run at all. Recorded only once the run reached the model, a file on such a message
 * looked like one nobody ever sent, and those are cleared after a day.
 *
 * So this is the outermost layer, outside the wait for a place and outside an employee that refuses.
 * `inlineAttachments` still records the same files when a run gets that far, for the turns that do not
 * pass here; recording twice changes nothing. A file that cannot be recorded refuses the turn with the
 * sentence `markAttachmentsSent` gives, before anything is started.
 *
 * Stop pressed while the files are being recorded ends the turn there: they stay recorded, because
 * their message is in the conversation, and the employee is never started.
 */
export class SendRecordingAgent extends AbstractAgent {
  private inner: AbstractAgent;
  private markSent: MarkAttachmentsSent;
  /** Told of a Stop while the files are being recorded, when there is no run inside to tell yet. */
  private recording?: Subject<void>;

  constructor(inner: AbstractAgent, markSent: MarkAttachmentsSent) {
    super({ agentId: inner.agentId, description: inner.description });
    this.inner = inner;
    this.markSent = markSent;
  }

  run(input: RunAgentInput): Observable<BaseEvent> {
    // The message being answered; everything before it is history, replayed on every turn.
    const asked = input.messages.findLast((message) => message.role === "user");
    const ids = asked ? attachmentIdsIn(asked.content) : [];
    if (ids.length === 0) return this.inner.run(input);
    return defer(() => {
      const stopped = new Subject<void>();
      this.recording = stopped;
      return from(this.markSent(ids, input.threadId)).pipe(
        takeUntil(stopped),
        switchMap(() => this.inner.run(input)),
      );
    });
  }

  getCapabilities() {
    return this.inner.getCapabilities?.() ?? Promise.resolve({});
  }

  clone(): SendRecordingAgent {
    const cloned = super.clone() as SendRecordingAgent;
    // The base clone copies only its own fields; the runtime clones before every run.
    cloned.inner = this.inner.clone();
    cloned.markSent = this.markSent;
    cloned.recording = undefined;
    return cloned;
  }

  abortRun(): void {
    this.recording?.next();
    this.inner.abortRun();
    super.abortRun();
  }
}
