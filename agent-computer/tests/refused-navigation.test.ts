import { describe, expect, test } from "bun:test";
import { refusalText, refusedHost } from "../src/refused-navigation";

/** Which failed page was refused for being private, and which merely did not answer. */
describe("telling a refusal from a site that is down", () => {
  test("an address refused in the browser names its host, never its path", () => {
    expect(
      refusedHost(
        "http://192.168.1.1/admin?token=abc",
        "net::ERR_BLOCKED_BY_CLIENT",
        true,
      ),
    ).toBe("192.168.1.1");
  });

  test("a name the script refused is a refusal, whatever the name looks like", () => {
    expect(
      refusedHost(
        "https://intranet.example/",
        "net::ERR_PROXY_CONNECTION_FAILED",
        true,
      ),
    ).toBe("intranet.example");
  });

  test("a deployment's own proxy being down is not a refusal", () => {
    expect(
      refusedHost(
        "https://shop.example/",
        "net::ERR_PROXY_CONNECTION_FAILED",
        false,
      ),
    ).toBeNull();
  });

  test("a site that is down, or a name nobody has, is not a refusal", () => {
    for (const error of [
      "net::ERR_CONNECTION_REFUSED",
      "net::ERR_CONNECTION_TIMED_OUT",
      "net::ERR_NAME_NOT_RESOLVED",
      "net::ERR_BLOCKED_BY_CLIENT",
    ]) {
      expect(refusedHost("https://shop.example/", error, true)).toBeNull();
    }
    expect(
      refusedHost("http://192.168.1.1/", "net::ERR_ABORTED", true),
    ).toBeNull();
  });

  test("the employee is told it was blocked, and where", () => {
    expect(refusalText({ host: "192.168.1.1", first: true })).toStartWith(
      "blocked: private network address (192.168.1.1)",
    );
  });
});
