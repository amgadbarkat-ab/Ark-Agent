/**
 * The signer's one Durable Object (SQLite-backed): every request to sign comes here, so the rate
 * limits, the nonces and the record of every signing are in one place and one request at a time.
 *
 * Why a Durable Object and not D1: SQLite-backed Durable Objects come with Workers (Free and Paid
 * alike) and need no other product, and one object serialises the requests, so a limit is checked
 * and the request recorded in one step that no other request can come between. Reached only from
 * this Worker's own code (index.ts): a Durable Object has no public address.
 */
import { createSigner } from "./signer";
import type { DurableObjectState, Env, Platform } from "./types";

export class LedgerObject {
  private readonly signer: ReturnType<typeof createSigner>;

  constructor(state: DurableObjectState, env: Env, platform: Platform) {
    this.signer = createSigner({ sql: state.storage.sql, env, platform });
  }

  fetch(request: Request): Promise<Response> {
    return this.signer.handle(request);
  }
}
