/**
 * "Train your agents" (Amgad, 19 Dec 2026) in the app: from the administrator's form to BlackArk having
 * the package.
 *
 * 1. `prepare` makes the package here and keeps it. Nothing has left the computer.
 * 2. `order` records that the administrator agreed, and gives BlackArk's payment page for this request.
 * 3. `sync` asks blackark.uk about the orders, with this install's own proof. For a paid one it gets a
 *    ticket for exactly this package (its size and its SHA-256), and sends the package with it to
 *    BlackArk's board. Whether it is paid is decided there, never here. Then the copy kept here is emptied.
 *
 * What is sent is the text the administrator could read, byte for byte: it is made once, in `prepare`.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, lt } from "drizzle-orm";
import {
  MAX_TRAINING_AGENTS,
  TRAINING_AGREEMENT_VERSION,
} from "../../../shared/training";
import type { AgentProfileStore } from "../agents/profile-store";
import type { AgentActor } from "../agents/profile-types";
import type { Database } from "../db/client";
import { trainingRequests } from "../db/schema";
import type { ConversationService } from "../privacy/conversations";
import { installIdentity } from "../trial/install-proof";
import { maskCounts } from "./mask";
import {
  buildTrainingPackage,
  type TrainingInput,
  type TrainingPackage,
} from "./package";

export const DEFAULT_TRAINING_URL = "https://blackark.uk/checkin/training/";
const HOUR = 60 * 60 * 1000;
const FRESH_MS = 60_000;
/** A request that was never paid for is deleted here after this long. */
const KEEP_UNPAID_MS = 7 * 24 * HOUR;

export type TrainingOrderStatus = "active" | "ending" | "ended";
export type TrainingOrder = {
  request: string;
  agents: number;
  status: TrainingOrderStatus;
  orderedAt: string;
  paidUntil: string | null;
};
export type TrainingTierView = {
  key: string;
  upTo: number;
  monthlyCents: number;
};

type Answer = {
  open: boolean;
  tiers: TrainingTierView[];
  buyUrl: string | null;
  orders: TrainingOrder[];
  upload: { url: string; ticket: string } | null;
};

/** Said to the administrator as it is. */
export class TrainingError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409 | 502 = 409,
  ) {
    super(message);
  }
}

const UNREACHABLE =
  "BlackArk could not be reached. Try again in a few minutes.";
const text = (value: unknown, max: number) =>
  typeof value === "string" && value.length <= max ? value : null;
const count = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
const https = (value: unknown, max: number) => {
  const url = text(value, max);
  return url?.startsWith("https://") ? url : null;
};

/** BlackArk's answer, checked field by field; null when it is not one. */
export function readTrainingAnswer(raw: unknown): Answer | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.open !== "boolean") return null;
  if (!Array.isArray(body.tiers) || body.tiers.length > 10) return null;
  if (!Array.isArray(body.orders) || body.orders.length > 200) return null;
  const tiers: TrainingTierView[] = [];
  for (const item of body.tiers as Array<Record<string, unknown> | null>) {
    const key = text(item?.key, 20);
    const upTo = count(item?.upTo);
    const monthlyCents = count(item?.monthlyCents);
    if (!key || !upTo || upTo > MAX_TRAINING_AGENTS || !monthlyCents)
      return null;
    tiers.push({ key, upTo, monthlyCents });
  }
  const orders: TrainingOrder[] = [];
  for (const item of body.orders as Array<Record<string, unknown> | null>) {
    const request = text(item?.request, 36);
    const agents = count(item?.agents);
    const status = item?.status;
    const orderedAt = text(item?.orderedAt, 40);
    if (
      !request ||
      !agents ||
      !orderedAt ||
      (status !== "active" && status !== "ending" && status !== "ended")
    )
      return null;
    orders.push({
      request,
      agents,
      status,
      orderedAt,
      paidUntil: text(item?.paidUntil, 40),
    });
  }
  const upload = (body.upload ?? null) as Record<string, unknown> | null;
  const uploadUrl = https(upload?.url, 300);
  const ticket = text(upload?.ticket, 2000);
  return {
    open: body.open,
    tiers,
    buyUrl: https(body.buyUrl, 600),
    orders,
    upload: uploadUrl && ticket ? { url: uploadUrl, ticket } : null,
  };
}

type Row = typeof trainingRequests.$inferSelect;

export type TrainingRequestView = {
  id: string;
  status: "prepared" | "ordered" | "sent";
  agents: string[];
  goal: string;
  months: number;
  includeChats: boolean;
  bytes: number;
  createdAt: string;
  sentAt: string | null;
  /** BlackArk's order for it, once paid. */
  order: Omit<TrainingOrder, "request"> | null;
};

export type TrainingView = {
  /** False when BlackArk does not offer it to this install; the app then shows nothing. */
  available: boolean;
  tiers: TrainingTierView[];
  requests: TrainingRequestView[];
  error: string | null;
};

export type TrainingService = ReturnType<typeof createTrainingService>;

export function createTrainingService(
  database: Database,
  dependencies: {
    profiles: Pick<AgentProfileStore, "get">;
    conversations: ConversationService;
    version: string;
    url?: string;
    send?: typeof fetch;
    now?: () => number;
    /** Something worth a row in the audit trail happened. */
    audit?: (event: {
      type: "training.ordered" | "training.sent" | "training.cancelled";
      actorUserId: string;
      requestId: string;
      agents: number;
      includeChats: boolean;
    }) => Promise<void>;
  },
) {
  const url = dependencies.url ?? DEFAULT_TRAINING_URL;
  const send = dependencies.send ?? fetch;
  const now = dependencies.now ?? Date.now;
  let cached: { at: number; answer: Answer } | null = null;
  let running: Promise<string | null> | null = null;

  /** BlackArk's answer, or the sentence that says why there is none. */
  async function ask(
    extra: Record<string, unknown> = {},
  ): Promise<Answer | string> {
    const who = await installIdentity(database);
    if (!who) return "Activate ArkAgent first.";
    try {
      const response = await send(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: who.customerId,
          installId: who.installId,
          version: dependencies.version,
          proof: who.proof,
          ...extra,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 403)
        return "BlackArk did not recognise this install. Activate ArkAgent first.";
      if (!response.ok) return UNREACHABLE;
      const answer = readTrainingAnswer(
        await response.json().catch(() => null),
      );
      if (!answer) return "BlackArk's answer could not be read. Try later.";
      cached = { at: now(), answer: { ...answer, upload: null } };
      return answer;
    } catch {
      return UNREACHABLE;
    }
  }

  const known = async (fresh: boolean): Promise<Answer | string> =>
    !fresh && cached && now() - cached.at < FRESH_MS ? cached.answer : ask();

  async function own(actor: AgentActor, id: string): Promise<Row> {
    const [row] = await database
      .select()
      .from(trainingRequests)
      .where(
        and(eq(trainingRequests.id, id), eq(trainingRequests.userId, actor.id)),
      );
    if (!row) throw new TrainingError("There is no such request.", 404);
    return row;
  }

  function view(row: Row, orders: TrainingOrder[]): TrainingRequestView {
    const order = orders.find((one) => one.request === row.id);
    return {
      id: row.id,
      status: row.status as TrainingRequestView["status"],
      agents: row.agentNames,
      goal: row.goal,
      months: row.months,
      includeChats: row.includeChats,
      bytes: row.bytes,
      createdAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
      order: order
        ? {
            agents: order.agents,
            status: order.status,
            orderedAt: order.orderedAt,
            paidUntil: order.paidUntil,
          }
        : null,
    };
  }

  /** Sends one paid package. Sending it twice is harmless: the board keeps one per order. */
  async function deliver(row: Row): Promise<string | null> {
    if (row.package === null) return null;
    const answer = await ask({
      upload: {
        request: row.id,
        agents: row.agentNames.length,
        bytes: row.bytes,
        sha256: row.sha256,
      },
    });
    if (typeof answer === "string") return answer;
    if (!answer.upload) return UNREACHABLE;
    try {
      const response = await send(answer.upload.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${answer.upload.ticket}`,
        },
        body: row.package,
        redirect: "error",
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) return UNREACHABLE;
    } catch {
      return UNREACHABLE;
    }
    const [sent] = await database
      .update(trainingRequests)
      .set({ status: "sent", sentAt: new Date(now()), package: null })
      .where(
        and(
          eq(trainingRequests.id, row.id),
          eq(trainingRequests.status, "ordered"),
        ),
      )
      .returning({ id: trainingRequests.id });
    if (sent)
      await dependencies.audit?.({
        type: "training.sent",
        actorUserId: row.userId,
        requestId: row.id,
        agents: row.agentNames.length,
        includeChats: row.includeChats,
      });
    return null;
  }

  async function syncOnce(): Promise<string | null> {
    const old = new Date(now() - KEEP_UNPAID_MS);
    await database
      .delete(trainingRequests)
      .where(
        and(
          eq(trainingRequests.status, "prepared"),
          lt(trainingRequests.createdAt, old),
        ),
      );
    const waiting = await database
      .select()
      .from(trainingRequests)
      .where(
        and(
          eq(trainingRequests.status, "ordered"),
          isNotNull(trainingRequests.package),
        ),
      );
    if (waiting.length === 0) return null;
    const answer = await ask();
    if (typeof answer === "string") return answer;
    let problem: string | null = null;
    for (const row of waiting) {
      const order = answer.orders.find((one) => one.request === row.id);
      if (order && order.status !== "ended") {
        problem = (await deliver(row)) ?? problem;
      } else if (!order && row.agreedAt && row.agreedAt < old) {
        // BlackArk answered, and says it was never paid.
        await database
          .delete(trainingRequests)
          .where(
            and(
              eq(trainingRequests.id, row.id),
              eq(trainingRequests.status, "ordered"),
            ),
          );
      }
    }
    return problem;
  }

  /** One at a time; a second caller waits for the first. */
  function sync(): Promise<string | null> {
    running ??= syncOnce().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    async view(actor: AgentActor, fresh = false): Promise<TrainingView> {
      const problem = await sync();
      const answer = await known(fresh);
      const rows = await database
        .select()
        .from(trainingRequests)
        .where(eq(trainingRequests.userId, actor.id))
        .orderBy(desc(trainingRequests.createdAt));
      const offered = typeof answer === "string" ? null : answer;
      return {
        available: offered?.open === true || rows.length > 0,
        tiers: offered?.open ? offered.tiers : [],
        requests: rows.map((row) => view(row, offered?.orders ?? [])),
        error: typeof answer === "string" ? answer : problem,
      };
    },

    async prepare(
      actor: AgentActor,
      input: TrainingInput,
    ): Promise<{
      request: TrainingRequestView;
      package: TrainingPackage;
      masked: Record<string, number>;
    }> {
      const made = await buildTrainingPackage(
        {
          database,
          profiles: dependencies.profiles,
          conversations: dependencies.conversations,
        },
        actor,
        input,
      );
      // Written for a person to read, since a person does.
      const body = JSON.stringify(made, null, 1);
      const [row] = await database
        .insert(trainingRequests)
        .values({
          userId: actor.id,
          goal: input.goal,
          months: input.months,
          includeChats: input.includeChats,
          agentNames: made.agents.map((agent) => agent.name),
          package: body,
          bytes: Buffer.byteLength(body),
          sha256: createHash("sha256").update(body).digest("hex"),
          createdAt: new Date(now()),
        })
        .returning();
      if (!row) throw new Error("The training request could not be kept.");
      return {
        request: view(row, []),
        package: made,
        masked: maskCounts(body),
      };
    },

    /** The whole text, exactly as it is sent. */
    async read(actor: AgentActor, id: string): Promise<string> {
      const row = await own(actor, id);
      if (row.package === null)
        throw new TrainingError(
          "BlackArk has this one. No copy is kept on this computer.",
          404,
        );
      return row.package;
    },

    /** The administrator agreed to this package being sent; BlackArk's payment page for it. */
    async order(actor: AgentActor, id: string): Promise<{ buyUrl: string }> {
      const row = await own(actor, id);
      if (row.status === "sent" || row.package === null)
        throw new TrainingError("BlackArk already has this one.");
      const answer = await ask();
      if (typeof answer === "string") throw new TrainingError(answer, 502);
      if (!answer.open || !answer.buyUrl)
        throw new TrainingError("Training cannot be ordered at the moment.");
      if (answer.orders.some((order) => order.status !== "ended"))
        throw new TrainingError(
          "A training is already running. Cancel it first, or write to BlackArk to change it.",
        );
      await database
        .update(trainingRequests)
        .set({
          status: "ordered",
          agreedAt: new Date(now()),
          agreedVersion: TRAINING_AGREEMENT_VERSION,
        })
        .where(eq(trainingRequests.id, row.id));
      await dependencies.audit?.({
        type: "training.ordered",
        actorUserId: actor.id,
        requestId: row.id,
        agents: row.agentNames.length,
        includeChats: row.includeChats,
      });
      return {
        buyUrl: `${answer.buyUrl}${row.agentNames.length}&request=${row.id}`,
      };
    },

    /** Deletes one that BlackArk does not have. */
    async discard(actor: AgentActor, id: string): Promise<void> {
      const row = await own(actor, id);
      if (row.status === "ordered") {
        const answer = await ask();
        if (typeof answer === "string") throw new TrainingError(answer, 502);
        if (answer.orders.some((order) => order.request === row.id))
          throw new TrainingError(
            "This one is paid. Cancel it instead of deleting it.",
          );
      }
      if (row.status === "sent")
        throw new TrainingError("BlackArk already has this one.");
      await database
        .delete(trainingRequests)
        .where(eq(trainingRequests.id, row.id));
    },

    /** Ends the subscription at the end of the paid month. */
    async cancel(actor: AgentActor, id: string): Promise<void> {
      const row = await own(actor, id);
      const answer = await ask({ cancel: row.id });
      if (typeof answer === "string") throw new TrainingError(answer, 502);
      const order = answer.orders.find((one) => one.request === row.id);
      if (order?.status === "active")
        throw new TrainingError(
          "BlackArk could not cancel it now. Try again in a few minutes.",
          502,
        );
      await dependencies.audit?.({
        type: "training.cancelled",
        actorUserId: actor.id,
        requestId: row.id,
        agents: row.agentNames.length,
        includeChats: row.includeChats,
      });
    },

    /** Run every hour (index.ts), so a paid package goes even if nobody opens the page again. */
    sync,
  };
}
