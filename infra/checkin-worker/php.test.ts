import { describe, expect, test } from "bun:test";
import {
  httpBuildQuery,
  isEmail,
  isoC,
  isoZ,
  phpJson,
  rawurlencode,
  urlencode,
} from "./php";

// Every expected value below is what PHP 8.3 itself printed for the same input.
describe("PHP's own encodings, as the check-in answered with them", () => {
  test("json_encode escapes slashes and non-ASCII unless told not to", () => {
    const value = { "a/b": "é😀\u2028" };
    expect(phpJson(value)).toBe('{"a\\/b":"\\u00e9\\ud83d\\ude00\\u2028"}');
    expect(phpJson(value, { slashes: true, unicode: true })).toBe(
      '{"a/b":"é😀\\u2028"}',
    );
  });

  test("http_build_query: nested keys, true and false, nulls left out, PHP's urlencode", () => {
    expect(
      httpBuildQuery({
        a: { b: [{ x: "€ 1~*" }, true, false, null, 3] },
        c: null,
        d: "x/y",
      }),
    ).toBe(
      "a%5Bb%5D%5B0%5D%5Bx%5D=%E2%82%AC+1%7E%2A&a%5Bb%5D%5B1%5D=1&a%5Bb%5D%5B2%5D=0&a%5Bb%5D%5B4%5D=3&d=x%2Fy",
    );
    expect(urlencode("a b~")).toBe("a+b%7E");
    expect(rawurlencode("a b~")).toBe("a%20b~");
  });

  test("gmdate's two formats", () => {
    expect(isoZ(1765843200)).toBe("2025-12-16T00:00:00Z");
    expect(isoC(1765843200)).toBe("2025-12-16T00:00:00+00:00");
  });

  test("filter_var FILTER_VALIDATE_EMAIL on the addresses customers give", () => {
    const yes = [
      "a@b.cd",
      "owner@shop.example",
      "a+b@x.co",
      "A@B.CD",
      "accounts@prepaid.example",
    ];
    const no = [
      "a@b",
      "a@b.cd\r\nBcc: x@y.z",
      "a..b@x.com",
      ".a@x.com",
      "a.@x.com",
      "a b@x.com",
      "x@-a.com",
      "x@a-.com",
      "üñ@x.com",
      "a@x_y.com",
      "a@1.2.3.4",
    ];
    for (const one of yes) expect(isEmail(one)).toBe(true);
    for (const one of no) expect(isEmail(one)).toBe(false);
  });
});
