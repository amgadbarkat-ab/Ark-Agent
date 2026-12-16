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
 * The Worker checks Twilio's signature (HMAC-SHA1 by WebCrypto over the exact public URL and the
 * sorted fields) and the Account SID, finds the line by the called number or the token's SHA-256,
 * and hands the request to that line's object with the line in a header only this code sets.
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
import {
  PLIVO_AUTH_ID,
  plivoNumber,
  plivoSay,
  plivoXml,
  verifyPlivoSignature,
} from "./plivo";
import type { Env, Platform } from "./types";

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

  /**
   * The form of a webhook Plivo signed (X-Plivo-Signature-V3 with its nonce, HMAC-SHA256 with the
   * auth token, over the exact public URL and the sorted fields), or null. A field given twice is
   * refused: it is not what Plivo signs.
   */
  async function plivoForm(
    request: Request,
    env: Env,
    path: string,
  ): Promise<Record<string, string> | null> {
    const signature = request.headers.get("x-plivo-signature-v3") ?? "";
    const nonce = request.headers.get("x-plivo-signature-v3-nonce") ?? "";
    const text = await request.text();
    if (!signature || !nonce || text.length > MAX_FORM) return null;
    const params: Record<string, string> = {};
    for (const [key, value] of new URLSearchParams(text)) {
      if (key in params) return null;
      params[key] = value;
    }
    const url = `${env.PUBLIC_BASE_URL.replace(/\/+$/, "")}${path}`;
    const valid = await verifyPlivoSignature(
      env.PLIVO_AUTH_TOKEN ?? "",
      url,
      params,
      nonce,
      signature,
    );
    return valid ? params : null;
  }

  /**
   * Plivo's routes (#109, 16 Dec 2026). Nothing reaches a line without Plivo's signature: the answer
   * and hang-up webhooks find the line by its number (an outgoing call's `From`, an incoming one's
   * `To`), and only a Plivo line; the next-XML and Dial callbacks name the line in a URL only this
   * relay gives Plivo, and Plivo signs; the stream's WebSocket is signed by Plivo and then needs the
   * one-time key.
   */
  async function plivo(
    request: Request,
    env: Env,
    path: string,
  ): Promise<Response> {
    if (
      !PLIVO_AUTH_ID.test(env.PLIVO_AUTH_ID ?? "") ||
      !env.PLIVO_AUTH_TOKEN?.trim()
    )
      return new Response("PLIVO_AUTH_ID is not set.", { status: 503 });
    const media = /^\/plivo\/media\/([a-z0-9-]{2,40})$/.exec(path);
    if (media) {
      const name = media[1] as string;
      const host = new URL(env.PUBLIC_BASE_URL).host;
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket")
        return new Response("Expected a WebSocket.", { status: 426 });
      const signed = await verifyPlivoSignature(
        env.PLIVO_AUTH_TOKEN,
        `wss://${host}${path}`,
        {},
        request.headers.get("x-plivo-signature-v3-nonce") ?? "",
        request.headers.get("x-plivo-signature-v3") ?? "",
      );
      if (!signed) {
        platform.log(`plivo media: signature refused for line=${name}`);
        return new Response("Forbidden", { status: 403 });
      }
      // The object checks the one-time key in the stream's first message.
      return lineObject(env, name).fetch(
        new Request("https://line/plivo/media", {
          headers: { upgrade: "websocket" },
        }),
      );
    }
    if (request.method !== "POST")
      return new Response("Not found", { status: 404 });
    const named =
      /^\/plivo\/(next\/(?:forward|time-up|out-time-up)|dialed)\/([a-z0-9-]{2,40})$/.exec(
        path,
      );
    if (path !== "/plivo/answer" && path !== "/plivo/hangup" && !named)
      return new Response("Not found", { status: 404 });
    const form = await plivoForm(request, env, path);
    if (!form) return new Response("Forbidden", { status: 403 });
    if (named) {
      // The line's object knows the line from the call's answer; it checks the call is its own.
      return lineObject(env, named[2] as string).fetch(
        new Request(`https://line/plivo/${named[1]}`, {
          method: "POST",
          body: JSON.stringify(form),
        }),
      );
    }
    const number = plivoNumber(
      form.Direction === "outbound" ? form.From : form.To,
    );
    const line = number ? await byNumber(env, number) : null;
    const known = line?.provider === "plivo";
    if (path === "/plivo/answer")
      return known
        ? toLine(env, line, "/plivo/answer", form)
        : plivoXml(plivoSay("sorry", env.PLIVO_AUDIO_URL));
    return known
      ? toLine(env, line, "/plivo/hangup", form)
      : new Response("", { status: 200 });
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
      if (path === "/line") return desk(request, env);
      if (path.startsWith("/plivo/")) return plivo(request, env, path);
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
        const line = await byNumber(
          env,
          path === "/twilio/status" ? lineNumberOf(form) : (form.To ?? ""),
        );
        // A line with another company answers only that company's webhooks (#109, 16 Dec 2026).
        const known =
          line &&
          (line.provider ?? "twilio") === "twilio" &&
          CALL_SID.test(form.CallSid ?? "");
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
      platform.log(`refused ${request.method} ${path.slice(0, 40)}`);
      return new Response("Not found", { status: 404 });
    },
  };
}
