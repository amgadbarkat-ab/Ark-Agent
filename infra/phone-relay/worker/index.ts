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
 *   Other providers (#109), each on its own routes, into the same line objects:
 *   SignalWire ── POST /signalwire/voice|status|dialed|next/<line> (signed), wss /signalwire/media/<line>
 *   Telnyx ── POST /telnyx/webhook (Ed25519), wss /telnyx/media/<line>
 *   Plivo ── POST /plivo/answer|hangup|next/…/<line>|dialed/<line> (signed), wss /plivo/media/<line>
 *   Vonage ── POST /vonage/answer|event|dialed (signed JWT), wss /vonage/media/<line> (16-bit PCM)
 *
 * The Worker checks Twilio's signature (HMAC-SHA1 by WebCrypto over the exact public URL and the
 * sorted fields) and the Account SID, or the other provider's own (`signalwire.ts`, `telnyx.ts`,
 * `plivo.ts`, `vonage.ts`), finds the line by the called number or the token's SHA-256, and hands the
 * request to that line's object with the line in a header only this code sets. A line takes webhooks
 * only from its own provider; a line with none is Twilio's.
 */
import {
  ACCOUNT_SID,
  CALL_SID,
  E164,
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
  twilioVoice,
  twiml,
} from "../core";
import { boardLines } from "./board";
import { call } from "./directory-object";
import { LINE_HEADER } from "./line-object";
import {
  PLIVO_AUTH_ID,
  PLIVO_NONCE_HEADER,
  plivoNumber,
  plivoSay,
  plivoXml,
  verifyPlivoSignature,
} from "./plivo";
import { signalwireRoute } from "./signalwire";
import {
  decodeState,
  parseTelnyxEvent,
  sorryState,
  TELNYX_SORRY_OBJECT,
  telnyxCommand,
  telnyxReady,
  verifyTelnyx,
} from "./telnyx";
import type { Env, Platform } from "./types";
import {
  DIALED_PATH,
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

  /**
   * A Telnyx Call Control webhook (#109): taken only signed by Telnyx's key, within 5 minutes, and for
   * BlackArk's Call Control app. A new incoming call is found by the number called, and only on a line
   * marked Telnyx; every later webhook by the line named in the client_state the relay itself set.
   */
  async function telnyxWebhook(request: Request, env: Env): Promise<Response> {
    const text = await request.text();
    if (
      text.length > MAX_FORM * 4 ||
      !(await verifyTelnyx(
        env.TELNYX_PUBLIC_KEY,
        request.headers.get("telnyx-signature-ed25519"),
        request.headers.get("telnyx-timestamp"),
        text,
      ))
    )
      return new Response("Forbidden", { status: 403 });
    const event = parseTelnyxEvent(text);
    if (!event) return new Response("Bad request", { status: 400 });
    const payload = event.payload;
    if (payload.connection_id !== env.TELNYX_CONNECTION_ID?.trim())
      return new Response("Forbidden", { status: 403 });
    const ccid = payload.call_control_id as string;
    const state = decodeState(payload.client_state);
    const done = () => new Response(null, { status: 200 });
    // The end of a last sentence (the sorry, the time-up): the call ends.
    if (event.type === "call.speak.ended" && state.bye) {
      await telnyxCommand(platform, env, ccid, "hangup");
      return done();
    }
    // A number that is no Telnyx line here: once answered, the Greek sorry, then the end, kept by
    // the sorry object so its hang-up is sent again until Telnyx says the call ended (T3).
    if (state.s) {
      await lineObject(env, TELNYX_SORRY_OBJECT).fetch(
        new Request("https://line/telnyx-sorry", {
          method: "POST",
          body: JSON.stringify(event),
        }),
      );
      return done();
    }
    let line: Line | null = null;
    if (event.type === "call.initiated" && payload.direction === "incoming") {
      const to = payload.to ?? "";
      line = E164.test(to) ? await byNumber(env, to) : null;
      if (line?.provider !== "telnyx") {
        platform.log("telnyx: a call to a number that is no Telnyx line here");
        await telnyxCommand(platform, env, ccid, "answer", {
          client_state: sorryState(),
        });
        return done();
      }
    } else {
      if (!state.l || !LINE_NAME.test(state.l)) return done();
      line = (
        await call<{ line: Line | null }>(directory(env), "/by-name", {
          name: state.l,
        })
      ).line;
      if (line?.provider !== "telnyx") return done();
    }
    return toLine(env, line, "/telnyx", event);
  }

  /** Telnyx's media socket: the one-time key is checked by the line object, as for Twilio. */
  async function telnyxMedia(request: Request, env: Env, path: string) {
    const name = path.slice("/telnyx/media/".length);
    if (
      !LINE_NAME.test(name) ||
      request.headers.get("upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response("Expected a WebSocket.", { status: 426 });
    // Telnyx signs the upgrade over the stream URL it was given; a signature that is there must hold.
    // With TELNYX_REQUIRE_MEDIA_SIGNATURE "true" (once COO's first real call showed Telnyx sends it,
    // T2), one must be there too.
    const signature = request.headers.get("telnyx-signature-ed25519");
    if (!signature && env.TELNYX_REQUIRE_MEDIA_SIGNATURE?.trim() === "true")
      return new Response("Forbidden", { status: 403 });
    if (signature) {
      const host = new URL(env.PUBLIC_BASE_URL).host;
      const url = new URL(request.url);
      if (
        !(await verifyTelnyx(
          env.TELNYX_PUBLIC_KEY,
          signature,
          request.headers.get("telnyx-timestamp"),
          `wss://${host}${url.pathname}${url.search}`,
        ))
      )
        return new Response("Forbidden", { status: 403 });
    }
    return lineObject(env, name).fetch(
      new Request("https://line/media?provider=telnyx", {
        headers: { upgrade: "websocket" },
      }),
    );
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
    // The line's object takes each signed nonce once (Security Engineer, P2).
    const nonce = request.headers.get("x-plivo-signature-v3-nonce") ?? "";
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
        nonce,
        request.headers.get("x-plivo-signature-v3") ?? "",
      );
      if (!signed) {
        platform.log(`plivo media: signature refused for line=${name}`);
        return new Response("Forbidden", { status: 403 });
      }
      // The object checks the line is Plivo's, the nonce, and the one-time key in the first message.
      return lineObject(env, name).fetch(
        new Request("https://line/plivo/media", {
          headers: { upgrade: "websocket", [PLIVO_NONCE_HEADER]: nonce },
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
          headers: { [PLIVO_NONCE_HEADER]: nonce },
          body: JSON.stringify(form),
        }),
      );
    }
    const number = plivoNumber(
      form.Direction === "outbound" ? form.From : form.To,
    );
    const line = number ? await byNumber(env, number) : null;
    const known = line?.provider === "plivo";
    if (!known)
      return path === "/plivo/answer"
        ? plivoXml(plivoSay("sorry", env.PLIVO_AUDIO_URL))
        : new Response("", { status: 200 });
    return lineObject(env, line.name).fetch(
      new Request(`https://line${path}`, {
        method: "POST",
        headers: {
          [LINE_HEADER]: JSON.stringify(line),
          [PLIVO_NONCE_HEADER]: nonce,
        },
        body: JSON.stringify(form),
      }),
    );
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
    // A line's provider is never changed under a live call: that call's later webhooks would come on
    // the old provider's routes and be refused, so it would be neither charged nor cut (#109).
    // Nor is a line removed or replaced under one (re-check, L-d).
    if (command === "provider" || command === "remove" || command === "add") {
      const fields = body as Record<string, unknown>;
      const name = String(
        command === "add"
          ? ((fields.line as Record<string, unknown> | undefined)?.name ?? "")
          : (fields.name ?? ""),
      );
      const { line } = await call<{ line: Line | null }>(
        directory(env),
        "/by-name",
        { name },
      );
      if (line) {
        const busy = (await (
          await lineObject(env, line.name).fetch(
            new Request("https://line/busy", { method: "POST" }),
          )
        ).json()) as { busy?: boolean };
        if (busy.busy)
          return Response.json(
            {
              error: `Line ${line.name} has a call in progress. Change it once its calls have ended.`,
            },
            { status: 409 },
          );
      }
    }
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
   * must be a Vonage line. The line object refuses a token (`jti`) it has seen before. With no
   * Authorization header at all, 503: Vonage tries again (Security Engineer, L2); a wrong one, 403.
   */
  async function vonage(
    request: Request,
    env: Env,
    path: string,
  ): Promise<Response> {
    const config = vonageConfig(env);
    const authorization = request.headers.get("authorization");
    if (!authorization)
      return new Response("Not signed; try again.", { status: 503 });
    const text = await request.text();
    const claims = config
      ? await verifyVonageWebhook(authorization, text, config)
      : null;
    if (!claims) return new Response("Forbidden", { status: 403 });
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    if (!body || typeof body !== "object")
      return new Response("Bad request", { status: 400 });
    const leg = DIALED_PATH.exec(path)?.[1];
    const outbound = leg !== undefined || body.direction === "outbound";
    const number = e164OfVonage(outbound ? body.from : body.to);
    const found = number ? await byNumber(env, number) : null;
    const line = found?.provider === "vonage" ? found : null;
    // The line object takes Vonage's body with the token's id (and a forwarded leg's key).
    const signed = { event: body, jti: claims.jti, ...(leg ? { leg } : {}) };
    if (path === "/vonage/answer") {
      if (!line) return nccoResponse([talk(sayOf(SORRY))]);
      return toLine(env, line, "/vonage-answer", signed);
    }
    if (!line || path === "/vonage/dialed")
      return new Response(null, { status: 204 });
    return toLine(
      env,
      line,
      path === "/vonage/event" ? "/vonage-event" : "/vonage-dialed",
      signed,
    );
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path === "/health") return new Response("ok");
      // The Control Board's read-only list of lines (BOARD_TOKEN; `board.ts`).
      if (path === "/board/lines")
        return boardLines(request, env, async () => {
          const { lines } = await call<{ lines: Line[] }>(
            directory(env),
            "/lines",
            {},
          );
          return lines;
        });
      // No provider's webhook comes near this: a body declared larger is refused before it is read
      // (Security Engineer, #109). Each route still checks the length of what it reads.
      if (
        Number(request.headers.get("content-length") ?? 0) > MAX_FORM * 4 &&
        !path.startsWith("/admin/")
      )
        return new Response("Too large.", { status: 413 });
      // A line at SignalWire (#109, 16 Dec 2026): its own routes, checked with its own key.
      if (path.startsWith("/signalwire/"))
        return signalwireRoute(request, env, {
          byNumber,
          toLine,
          lineObject,
          log: (line) => platform.log(line),
        });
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
      // Telnyx (#109): its routes wait for its three settings, as Twilio's wait for its SID.
      if (path.startsWith("/telnyx/")) {
        if (!telnyxReady(env))
          return new Response("Telnyx is not set up.", { status: 503 });
        if (path.startsWith("/telnyx/media/"))
          return telnyxMedia(request, env, path);
        if (path === "/telnyx/webhook" && request.method === "POST")
          return telnyxWebhook(request, env);
        return new Response("Not found", { status: 404 });
      }
      // Plivo (#109): its routes wait for its auth id and token.
      if (path.startsWith("/plivo/")) return plivo(request, env, path);
      // Vonage (#109): its media socket; its webhooks are below, with Twilio's.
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
        // Only a Twilio line: another provider's line takes its calls on that provider's routes.
        const line = (found?.provider ?? "twilio") === "twilio" ? found : null;
        const known = line && CALL_SID.test(form.CallSid ?? "");
        if (path === "/twilio/voice") {
          if (!known) return twiml(twilioVoice(SORRY));
          const answer = await toLine(env, line, "/voice", form);
          return new Response(twilioVoice(await answer.text()), answer);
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
        path === "/vonage/dialed" ||
        DIALED_PATH.test(path)
      )
        return vonage(request, env, path);
      platform.log(`refused ${request.method} ${path.slice(0, 40)}`);
      return new Response("Not found", { status: 404 });
    },
  };
}
