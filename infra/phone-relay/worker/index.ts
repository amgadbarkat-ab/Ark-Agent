/**
 * The phone relay on Cloudflare Workers + Durable Objects, beside the Bun one (`../relay.ts`). Same
 * contract with Twilio and with the install, the same rules (`../core.ts`); what differs is where
 * state lives:
 *
 *   Twilio ── POST /twilio/voice|status|dialed (signed) ──▶ Worker ──▶ Directory (lines; SQLite)
 *                                                             └────▶ Line object, one per line
 *   Twilio ── wss /twilio/media/<line> ──▶ Worker ──▶ that Line object (media socket, Hibernation)
 *   install ── wss /line (Bearer line token) ──▶ Worker ──▶ that Line object (install socket)
 *   cli.ts ── POST /admin/* (Bearer ADMIN_TOKEN) ──▶ Worker ──▶ Directory (+ the line's object)
 *
 *   Vonage ── POST /vonage/answer|event|dialed (signed JWT) ──▶ Worker ──▶ the line's object (#109)
 *   Vonage ── wss /vonage/media/<line> (16-bit PCM) ──▶ Worker ──▶ that Line object
 *
 * The Worker checks Twilio's signature (HMAC-SHA1 by WebCrypto over the exact public URL and the
 * sorted fields) and the Account SID, or Vonage's signed JWT (`vonage.ts`), finds the line by the
 * called number or the token's SHA-256, and hands the request to that line's object with the line in
 * a header only this code sets. A line takes webhooks only from its own provider.
 */
import {
  ACCOUNT_SID,
  CALL_SID,
  hmacSha1Base64,
  isSipAddress,
  LINE_NAME,
  type Line,
  lineNumberOf,
  SORRY,
  sameText,
  sha256HexWeb,
  signatureBase,
  sipAddressOf,
  twiml,
} from "../core";
import { call } from "./directory-object";
import { LINE_HEADER } from "./line-object";
import type { Env, Platform } from "./types";
import {
  e164OfVonage,
  nccoResponse,
  sayOf,
  talk,
  verifyVonageWebhook,
  vonageConfig,
} from "./vonage";

const MAX_FORM = 16 * 1024;

export function createWorker(platform: Platform) {
  const directory = (env: Env) =>
    env.DIRECTORY.get(env.DIRECTORY.idFromName("directory"));
  const lineObject = (env: Env, name: string) =>
    env.LINE.get(env.LINE.idFromName(name));

  /** A request to the line's object, carrying the line; nothing from outside but `body`. */
  const toLine = (
    env: Env,
    line: Line,
    path: string,
    body?: unknown,
    upgrade = false,
  ) =>
    lineObject(env, line.name).fetch(
      new Request(`https://line${path}`, {
        method: upgrade ? "GET" : "POST",
        headers: {
          [LINE_HEADER]: JSON.stringify(line),
          ...(upgrade ? { upgrade: "websocket" } : {}),
        },
        ...(upgrade ? {} : { body: JSON.stringify(body ?? {}) }),
      }),
    );

  /**
   * The line a webhook is for: by its number, or, for a call through a SIP Domain, by the SIP address
   * bound to it. Never by a number written in a SIP address (Security Engineer, PR 250).
   */
  async function byNumber(env: Env, address: string): Promise<Line | null> {
    if (isSipAddress(address)) {
      const sip = sipAddressOf(address);
      if (!sip) return null;
      return (
        await call<{ line: Line | null }>(directory(env), "/by-sip", { sip })
      ).line;
    }
    return (
      await call<{ line: Line | null }>(directory(env), "/by-number", {
        number: address,
      })
    ).line;
  }

  /** The form of a webhook Twilio signed for this account, or null. */
  async function signedForm(
    request: Request,
    env: Env,
    path: string,
  ): Promise<Record<string, string> | null> {
    const signature = request.headers.get("x-twilio-signature") ?? "";
    const text = await request.text();
    if (!signature || text.length > MAX_FORM) return null;
    const params: Record<string, string> = {};
    for (const [key, value] of new URLSearchParams(text)) params[key] = value;
    const url = `${env.PUBLIC_BASE_URL.replace(/\/+$/, "")}${path}`;
    const expected = await hmacSha1Base64(
      env.TWILIO_AUTH_TOKEN,
      signatureBase(url, params),
    );
    if (!sameText(signature, expected)) return null;
    if (params.AccountSid !== env.TWILIO_ACCOUNT_SID) return null;
    return params;
  }

  async function desk(request: Request, env: Env): Promise<Response> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const line = token
      ? (
          await call<{ line: Line | null }>(directory(env), "/by-token", {
            hash: await sha256HexWeb(token),
          })
        ).line
      : null;
    if (!line)
      return new Response("This line token is not known here.", {
        status: 401,
      });
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket")
      return new Response("Expected a WebSocket.", { status: 426 });
    return toLine(env, line, "/desk", undefined, true);
  }

  async function admin(
    request: Request,
    env: Env,
    command: string,
  ): Promise<Response> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const expected = env.ADMIN_TOKEN?.trim();
    if (
      !expected ||
      !token ||
      !sameText(await sha256HexWeb(token), await sha256HexWeb(expected))
    )
      return new Response("Not found.", { status: 404 });
    const body = await request.json().catch(() => ({}));
    const answer = await directory(env).fetch(
      new Request(`https://directory/${command}`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
    const result = (await answer.clone().json()) as {
      replaced?: string[];
      line?: Line;
    };
    // The line objects hear what changed: a removed or replaced line's install is let go, and a
    // billed line's object knows its customer before the next call.
    if (answer.ok && command === "add")
      for (const name of result.replaced ?? [])
        await lineObject(env, name).fetch(
          new Request("https://line/forget", { method: "POST" }),
        );
    if (answer.ok && command === "remove" && result.line)
      await lineObject(env, result.line.name).fetch(
        new Request("https://line/forget", { method: "POST" }),
      );
    if (
      answer.ok &&
      (command === "bill" || command === "sip" || command === "provider") &&
      result.line
    )
      await toLine(env, result.line, "/update");
    return answer;
  }

  /**
   * Vonage's webhooks (#109): signed by the account's signature secret over this exact body, or
   * refused. The line is found by the called number (an outgoing leg's: by its own number, From), and
   * must be a Vonage line.
   */
  async function vonage(
    request: Request,
    env: Env,
    path: string,
  ): Promise<Response> {
    const config = vonageConfig(env);
    const text = await request.text();
    if (
      !config ||
      !(await verifyVonageWebhook(
        request.headers.get("authorization"),
        text,
        config,
      ))
    )
      return new Response("Forbidden", { status: 403 });
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    if (!body || typeof body !== "object")
      return new Response("Bad request", { status: 400 });
    const outbound = path === "/vonage/dialed" || body.direction === "outbound";
    const number = e164OfVonage(outbound ? body.from : body.to);
    const found = number ? await byNumber(env, number) : null;
    const line = found?.provider === "vonage" ? found : null;
    if (path === "/vonage/answer") {
      if (!line) return nccoResponse([talk(sayOf(SORRY))]);
      return toLine(env, line, "/vonage-answer", body);
    }
    if (!line) return new Response(null, { status: 204 });
    return toLine(
      env,
      line,
      path === "/vonage/event" ? "/vonage-event" : "/vonage-dialed",
      body,
    );
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path === "/health") return new Response("ok");
      // Twilio can come after the deploy (19 Nov): lines and installs work without it; only
      // Twilio's own routes wait for its Account SID.
      if (
        path.startsWith("/twilio/") &&
        !ACCOUNT_SID.test(env.TWILIO_ACCOUNT_SID ?? "")
      )
        return new Response("TWILIO_ACCOUNT_SID is not set.", { status: 503 });
      if (path.startsWith("/vonage/") && !vonageConfig(env))
        return new Response("Vonage is not set up.", { status: 503 });
      if (path === "/line") return desk(request, env);
      if (path.startsWith("/vonage/media/")) {
        const name = path.slice("/vonage/media/".length);
        if (
          !LINE_NAME.test(name) ||
          request.headers.get("upgrade")?.toLowerCase() !== "websocket"
        )
          return new Response("Expected a WebSocket.", { status: 426 });
        // The object checks the one-time key in the socket's first message.
        return lineObject(env, name).fetch(
          new Request("https://line/media-vonage", {
            headers: { upgrade: "websocket" },
          }),
        );
      }
      if (path.startsWith("/twilio/media/")) {
        const name = path.slice("/twilio/media/".length);
        if (
          !LINE_NAME.test(name) ||
          request.headers.get("upgrade")?.toLowerCase() !== "websocket"
        )
          return new Response("Expected a WebSocket.", { status: 426 });
        // The object checks the one-time key in the stream's first message.
        return lineObject(env, name).fetch(
          new Request("https://line/media", {
            headers: { upgrade: "websocket" },
          }),
        );
      }
      if (request.method !== "POST")
        return new Response("Not found", { status: 404 });
      const command =
        /^\/admin\/(add|bill|sip|provider|remove|lines|alerts)$/.exec(path);
      if (command) return admin(request, env, command[1] as string);

      if (
        path === "/twilio/voice" ||
        path === "/twilio/status" ||
        path === "/twilio/dialed"
      ) {
        const form = await signedForm(request, env, path);
        if (!form) return new Response("Forbidden", { status: 403 });
        // An outgoing call's report names the line as From (v0.1.72).
        const found = await byNumber(
          env,
          path === "/twilio/status" ? lineNumberOf(form) : (form.To ?? ""),
        );
        // Another provider's line takes nothing from Twilio.
        const line = found?.provider === "vonage" ? null : found;
        const known = line && CALL_SID.test(form.CallSid ?? "");
        if (path === "/twilio/voice") {
          if (!known) return twiml(SORRY);
          return toLine(env, line, "/voice", form);
        }
        if (path === "/twilio/status") {
          if (!known) return new Response(null, { status: 204 });
          return toLine(env, line, "/status", form);
        }
        if (!known) return twiml("<Hangup/>");
        return toLine(env, line, "/dialed", form);
      }
      if (
        path === "/vonage/answer" ||
        path === "/vonage/event" ||
        path === "/vonage/dialed"
      )
        return vonage(request, env, path);
      platform.log(`refused ${request.method} ${path.slice(0, 40)}`);
      return new Response("Not found", { status: 404 });
    },
  };
}
