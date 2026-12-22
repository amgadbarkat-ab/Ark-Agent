/**
 * The check-in Worker's entry point, as wrangler.toml names it: the Worker (worker.ts) on the real
 * runtime, with Cloudflare's TCP sockets for the mail server. Everything else runs under `bun test`
 * and the twin harness with stand-ins.
 */
import { connect } from "cloudflare:sockets";
import { createWorker } from "./worker";
import type { Connect } from "./workers";

export default createWorker({ connect: connect as unknown as Connect });
