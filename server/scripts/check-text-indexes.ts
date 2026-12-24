/**
 * Before anything else opens the database: put its text indexes right if its image has moved to other
 * sorting rules. Run by the `database-check` service of `docker-compose.yml`; what it does and why is
 * in `src/db/text-index-check.ts`.
 *
 * Always ends with 0. Ark Hub and the migrations wait for this to succeed, and a customer who cannot
 * get in is worse off than one whose search misses a row, so what it could not do it says instead.
 */
import { checkTextIndexes, describeProblem } from "../src/db/text-index-check";

const say = (line: Record<string, unknown>) =>
  console.info(JSON.stringify({ type: "database-text-indexes", ...line }));

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL must be configured before running this check");
}

const wait = Number(process.env.TEXT_INDEX_CHECK_WAIT_MS);
const started = Date.now();
// A line now and then on a large database, so its log shows that it is moving.
let lastSaid = started;
const result = await checkTextIndexes(databaseUrl, {
  ...(wait > 0 ? { connectWaitMs: wait } : {}),
  onProgress: (progress) => {
    if (Date.now() - lastSaid < 5_000) return;
    lastSaid = Date.now();
    say({ status: "rebuilding", ...progress });
  },
});
say({
  status: result.status,
  rebuilt: result.rebuilt,
  milliseconds: Date.now() - started,
});
for (const problem of result.problems) {
  say({
    status: "attention",
    reason: problem.reason,
    message: describeProblem(problem),
  });
}
