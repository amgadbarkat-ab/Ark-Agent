/**
 * Settings → Phone line, "Centre information" and "After-hours greeting" (v0.1.74, Amgad 18 Dec 2026):
 * only an administrator saves them, and each has a limit the server holds.
 */
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppVariables } from "../src/auth/guards";
import { createPhoneLineRoutes } from "../src/phone-line/routes";
import type {
  PhoneLineInput,
  PhoneLineService,
} from "../src/phone-line/service";

function app(role: "admin" | "user") {
  const saved: PhoneLineInput[] = [];
  const phoneLine = {
    allowed: async () => true,
    save: async (_actor: string, input: PhoneLineInput) => {
      saved.push(input);
      return { id: "line", ...input };
    },
  } as unknown as PhoneLineService;
  const routes = createPhoneLineRoutes({
    phoneLine,
    requireUser: async (context, next) => {
      context.set("actor", { id: "u1", role } as never);
      await next();
    },
  });
  const root = new Hono<{ Variables: AppVariables }>();
  root.route("/api/phone-line", routes);
  const put = (extra: Record<string, unknown>) =>
    root.request("/api/phone-line", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        relayUrl: "https://relay.example.test",
        agentId: "a1",
        speechModel: "gpt-realtime",
        voice: "marin",
        greeting: "Καλημέρα σας.",
        hours: null,
        enabled: true,
        ...extra,
      }),
    });
  return { put, saved };
}

describe("the centre information and the after-hours greeting", () => {
  test("an administrator saves them, trimmed", async () => {
    const { put, saved } = app("admin");
    const response = await put({
      centreInfo: "  Ωράριο: 07:30–14:00.\nΔιεύθυνση: Αθήνα.  ",
      afterHoursGreeting: " Είμαστε κλειστά. ",
    });
    expect(response.status).toBe(200);
    expect(saved[0]).toMatchObject({
      centreInfo: "Ωράριο: 07:30–14:00.\nΔιεύθυνση: Αθήνα.",
      afterHoursGreeting: "Είμαστε κλειστά.",
    });
  });

  test("4,000 characters of centre information are accepted; one more is refused, with why", async () => {
    const { put, saved } = app("admin");
    expect((await put({ centreInfo: "α".repeat(4000) })).status).toBe(200);
    const response = await put({ centreInfo: "α".repeat(4001) });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(
      "4,000",
    );
    expect(saved).toHaveLength(1);
  });

  test("an after-hours greeting over 300 characters is refused", async () => {
    const { put, saved } = app("admin");
    const response = await put({ afterHoursGreeting: "α".repeat(301) });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(
      "300",
    );
    expect(saved).toHaveLength(0);
  });

  test("hidden control characters are refused; new lines and tabs are fine", async () => {
    const { put, saved } = app("admin");
    expect((await put({ centreInfo: "Γραμμή 1\n\tΓραμμή 2" })).status).toBe(
      200,
    );
    expect((await put({ centreInfo: "Γραμμή\u0000κρυφή" })).status).toBe(400);
    expect((await put({ centreInfo: "Γραμμή\u202Eκρυφή" })).status).toBe(400);
    // Every invisible formatting character, not a hand-made list (Security Engineer, v0.1.74 Low 1).
    for (const hidden of [
      "\u{E0041}", // a tag character
      "\u061C", // Arabic letter mark
      "\u2060", // word joiner
      "\u00AD", // soft hyphen
      "\u0085", // a C1 control
      "\u2028", // line separator
    ]) {
      const response = await put({ centreInfo: `Γραμμή${hidden}κρυφή` });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toContain(
        "hidden characters",
      );
    }
    expect((await put({ afterHoursGreeting: "Κλειστά\u2060." })).status).toBe(
      400,
    );
    expect((await put({ greeting: "Καλημέρα\u202Eσας." })).status).toBe(400);
    expect(saved).toHaveLength(1);
  });

  test("nobody but an administrator can save them", async () => {
    const { put, saved } = app("user");
    const response = await put({ centreInfo: "Ωράριο: 07:30–14:00." });
    expect(response.status).toBe(403);
    expect(saved).toHaveLength(0);
  });
});
