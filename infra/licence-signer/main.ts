/**
 * The licence signer's entry point, as wrangler.toml names it: the Worker and its Durable Object
 * class on the real runtime. Everything else runs under `bun test` with stand-ins (harness.ts).
 */
import { createWorker } from "./index";
import { LedgerObject } from "./ledger-object";
import type { DurableObjectState, Env } from "./types";

const worker = createWorker();

export default { fetch: worker.fetch };

export class SignerLedger extends LedgerObject {
  constructor(state: DurableObjectState, env: Env) {
    super(state, env, {
      fetch: ((input, init) => fetch(input, init)) as typeof fetch,
      now: () => Date.now(),
    });
  }
}
