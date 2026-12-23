import { afterEach, describe, expect, test } from "bun:test";
import { CATALOGUE } from "../src/plugins/catalogue";
import { canEndGrant, endGrantOverHttp } from "../src/plugins/end-grant";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});
const URL_ = "https://oauth2.googleapis.com/revoke";
const answering = (answer: () => Response | Promise<Response>) => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), init });
    return answer();
  }) as unknown as typeof fetch;
  return seen;
};
const end = () => endGrantOverHttp({ revokeUrl: URL_, refreshToken: "secret" });

describe("ending a grant at the vendor", () => {
  test("the token goes in the body, to the reviewed address, and a redirect is not followed", async () => {
    const seen = answering(() => new Response("{}"));
    expect(await end()).toBe(true);
    expect(seen[0]?.url).toBe(URL_);
    expect(String(seen[0]?.init.body)).toBe("token=secret");
    expect(seen[0]?.init.redirect).toBe("manual");
  });

  test("a grant that is over already counts as ended; nothing else does", async () => {
    answering(() => Response.json({ error: "invalid_token" }, { status: 400 }));
    expect(await end()).toBe(true);
    for (const answer of [
      () => Response.json({ error: "invalid_request" }, { status: 400 }),
      () => new Response("down", { status: 503 }),
      () => new Response(null, { status: 302 }),
      () => Promise.reject(new Error("offline")),
    ]) {
      answering(answer as () => Response);
      expect(await end()).toBe(false);
    }
  });

  test("it is for Google's two connectors", () => {
    const able = CATALOGUE.filter(
      (entry) =>
        entry.auth.kind === "user-oauth" && canEndGrant(entry.auth.revokeUrl),
    ).map((entry) => entry.key);
    expect(able.sort()).toEqual(["google-drive", "google-gmail"]);
  });
});
