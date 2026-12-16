/**
 * The Workers phone relay's lines, from COO's terminal. The lines live in the relay's directory
 * object (SQLite in a Durable Object, which wrangler cannot reach), so this makes the relay's admin
 * call, with the admin token from the environment (typed at a hidden prompt, never on the command
 * line or in a file):
 *
 *   read -rs PHONE_ADMIN_TOKEN && export PHONE_ADMIN_TOKEN     # the ADMIN_TOKEN Worker secret
 *   bun cli.ts add-line <name> <+number> [<+fallback>] [--provider telnyx]  prints the line token ONCE
 *   bun cli.ts bill-line <name> <customer-id|none>             pays the line from that prepaid balance
 *   bun cli.ts sip-line <name> <sip-domain|none>               binds an unguessable SIP address to it
 *   bun cli.ts provider-line <name> <twilio|telnyx>            the carrier the line's number is at (#109)
 *   bun cli.ts remove-line <name>                               its install is let go and refused
 *   bun cli.ts lines
 *   bun cli.ts alerts                                           BlackArk's recent internal alerts
 *
 * The line token is made here and printed to the terminal (stderr) once; only its SHA-256 is sent.
 * `PHONE_RELAY_URL` defaults to https://blackark-phone.blackark.workers.dev.
 */
import {
  CUSTOMER_ID,
  E164,
  LINE_NAME,
  type Line,
  randomKey,
  sha256HexWeb,
} from "../core";

export type Io = { out(line: string): void; err(line: string): void };
export type CliOptions = {
  relayUrl: string;
  adminToken: string;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

const USE =
  "Use: add-line <name> <+number> [<+fallback>] [--provider twilio|telnyx] | bill-line <name> <customer-id|none> | sip-line <name> <sip-domain|none> | provider-line <name> <twilio|telnyx> | remove-line <name> | lines | alerts";

/** The carriers a line can be at (#109), and how `lines` names them. Absent: Twilio. */
const PROVIDER_NAMES: Record<string, string> = {
  twilio: "Twilio",
  telnyx: "Telnyx",
};

/** `--provider <name>` taken out of the arguments: the rest, and the carrier asked for. */
function takeProvider(args: string[]): { rest: string[]; provider?: string } {
  const at = args.indexOf("--provider");
  if (at < 0) return { rest: args };
  return {
    rest: [...args.slice(0, at), ...args.slice(at + 2)],
    provider: args[at + 1] ?? "",
  };
}

export async function runCli(
  args: string[],
  io: Io,
  options: CliOptions,
): Promise<number> {
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  const { rest, provider } = takeProvider(args);
  const [command, name = "", third, fourth] = rest;
  const fail = (text: string) => {
    io.err(text);
    return 1;
  };

  /** Says why on stderr; nothing was done. */
  const refused = (text: string): null => {
    io.err(text);
    return null;
  };

  async function admin(
    path: string,
    body: unknown,
  ): Promise<Record<string, unknown> | null> {
    if (!options.adminToken)
      return refused(
        "PHONE_ADMIN_TOKEN is not set: read -rs PHONE_ADMIN_TOKEN && export PHONE_ADMIN_TOKEN",
      );
    const response = await send(
      `${options.relayUrl.replace(/\/+$/, "")}/admin/${path}`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.adminToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
    ).catch((error: unknown) =>
      refused(
        `The relay could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    if (!response) return null;
    if (
      response.status === 404 &&
      !response.headers.get("content-type")?.includes("json")
    )
      return refused(
        "The relay refused the admin token: check PHONE_ADMIN_TOKEN is the ADMIN_TOKEN secret.",
      );
    const answer = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!response.ok)
      return refused(String(answer.error ?? `HTTP ${response.status}`));
    return answer;
  }

  switch (command) {
    case "add-line": {
      const number = third ?? "";
      const fallback = fourth;
      if (!LINE_NAME.test(name))
        return fail(
          "The name is 2-40 lower-case letters, digits or hyphens, e.g. demo-shop.",
        );
      if (!E164.test(number))
        return fail(
          "The number is the Twilio number in +E.164 form, e.g. +302101234567.",
        );
      if (fallback && !E164.test(fallback))
        return fail("The fallback is a number in +E.164 form.");
      if (provider !== undefined && !PROVIDER_NAMES[provider])
        return fail(
          `The carrier is one of: ${Object.keys(PROVIDER_NAMES).join(", ")}.`,
        );
      const token = randomKey(32);
      const line: Line = {
        name,
        number,
        tokenSha256: await sha256HexWeb(token),
        ...(fallback ? { fallback } : {}),
        ...(provider && provider !== "twilio"
          ? { provider: provider as Line["provider"] }
          : {}),
      };
      if (!(await admin("add", { line }))) return 1;
      io.out(`Line ${name} on ${number} saved.`);
      io.err(
        "Line token (shown once; type it into the install's masked field, never into a chat):",
      );
      io.err(token);
      return 0;
    }
    case "bill-line": {
      const customer = third ?? "";
      if (!(customer === "none" || CUSTOMER_ID.test(customer)))
        return fail(
          "Give the ArkAgent customer id (lower-case letters, digits, hyphens), or none.",
        );
      if (!(await admin("bill", { name, customerId: customer }))) return 1;
      io.out(
        customer === "none"
          ? `Line ${name} is no longer billed.`
          : `Line ${name} is billed to ${customer}'s prepaid phone balance.`,
      );
      return 0;
    }
    case "sip-line": {
      // An unguessable user part: the SIP address is what lets a call in, so it must not be the
      // public number (Security Engineer, PR 250).
      const domain = (third ?? "").toLowerCase();
      if (domain !== "none" && !/^[a-z0-9.-]{3,253}$/.test(domain))
        return fail(
          "Give the Twilio SIP Domain, e.g. blackark.sip.twilio.com, or none.",
        );
      const user = `l${[...crypto.getRandomValues(new Uint8Array(12))]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")}`;
      const sip = domain === "none" ? null : `${user}@${domain}`;
      if (!(await admin("sip", { name, sip }))) return 1;
      io.out(
        sip
          ? `Line ${name} takes SIP calls on sip:${sip}. Forward the number to that address at the provider.`
          : `Line ${name} no longer takes SIP calls.`,
      );
      return 0;
    }
    case "provider-line": {
      const carrier = third ?? "";
      if (!PROVIDER_NAMES[carrier])
        return fail(
          `Give the carrier: ${Object.keys(PROVIDER_NAMES).join(" or ")}.`,
        );
      if (!(await admin("provider", { name, provider: carrier }))) return 1;
      io.out(
        `Line ${name} takes its calls through ${PROVIDER_NAMES[carrier]}.`,
      );
      return 0;
    }
    case "remove-line":
      if (!(await admin("remove", { name }))) return 1;
      io.out(`Line ${name} removed. Its install can no longer connect.`);
      return 0;
    case "lines": {
      const answer = await admin("lines", {});
      if (!answer) return 1;
      for (const line of answer.lines as Line[])
        io.out(
          `${line.name}\t${line.number}\tfallback ${line.fallback ?? "(none)"}\t${line.customerId ? `billed to ${line.customerId}` : "not billed"}${line.sip ? `\tSIP on ${line.sip.split("@")[1] ?? ""}` : ""}${line.provider && line.provider !== "twilio" ? `\ton ${PROVIDER_NAMES[line.provider] ?? line.provider}` : ""}`,
        );
      return 0;
    }
    case "alerts": {
      const answer = await admin("alerts", {});
      if (!answer) return 1;
      const alerts = answer.alerts as {
        at: string;
        subject: string;
        outcome: string;
      }[];
      if (alerts.length === 0) io.out("No alerts.");
      for (const alert of alerts)
        io.out(`${alert.at}\t${alert.outcome}\t${alert.subject}`);
      return 0;
    }
    default:
      return fail(USE);
  }
}

if (import.meta.main) {
  const code = await runCli(
    process.argv.slice(2),
    { out: (line) => console.log(line), err: (line) => console.error(line) },
    {
      relayUrl:
        process.env.PHONE_RELAY_URL?.trim() ||
        "https://blackark-phone.blackark.workers.dev",
      adminToken: process.env.PHONE_ADMIN_TOKEN?.trim() ?? "",
    },
  );
  process.exit(code);
}
