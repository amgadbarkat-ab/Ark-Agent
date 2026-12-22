/**
 * The check-in Worker's entry point, as wrangler.toml names it: the Worker (worker.ts) on the real
 * runtime. Everything else runs under `bun test` and the twin harness with stand-ins.
 */
import { createWorker } from "./worker";

export default createWorker();
