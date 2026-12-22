import { describe, expect, test } from "bun:test";
import { BLOWFISH_P, BLOWFISH_S } from "./blowfish.gen";
import {
  blake2b,
  ed25519Verify,
  fromBase64,
  fromUtf8,
  hex,
  passwordVerify,
  secretbox,
  secretboxOpen,
  utf8,
} from "./crypto";
import { piHexDigits } from "./pi-hex";

// Every expected value is what PHP 8.3 with libsodium printed for the same input.
describe("the cryptography the PHP check-in used", () => {
  test("bcrypt: PHP's password_hash verifies, a wrong password does not", () => {
    expect(
      passwordVerify(
        "test-password",
        "$2y$04$nXG1E65fz6OQT74GIN17gOcplr3JRygbVyoLf55Z8KQRBqj.7suxy",
      ),
    ).toBe(true);
    expect(
      passwordVerify(
        "test-passwore",
        "$2y$04$nXG1E65fz6OQT74GIN17gOcplr3JRygbVyoLf55Z8KQRBqj.7suxy",
      ),
    ).toBe(false);
    expect(
      passwordVerify(
        "lock-παss",
        "$2y$05$IAlbcrJKWAvFR9opSdTX4OM88xtyVPiK1iV4KYRP35BKS1mBAejcq",
      ),
    ).toBe(true);
    expect(passwordVerify("anything", "not a hash")).toBe(false);
  });

  test("Blowfish starts from the hexadecimal digits of pi", () => {
    const digits = piHexDigits(1042 * 8);
    const words = [...BLOWFISH_P, ...BLOWFISH_S.flat()];
    expect(words.length).toBe(1042);
    expect(words.map((w) => w.toString(16).padStart(8, "0")).join("")).toBe(
      digits,
    );
  });

  test("BLAKE2b, as sodium_crypto_generichash", () => {
    expect(hex(blake2b(new Uint8Array(0)))).toBe(
      "0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8",
    );
    expect(
      hex(
        blake2b(
          utf8("ark-phone-number-line-token"),
          utf8("relay-secret-for-tests-0123456789abcdef"),
          32,
        ),
      ),
    ).toBe("a4a73e0f89e1b0a07f354d350d6d75170b04888a5373cdde2277d4e2ece19960");
    expect(hex(blake2b(utf8("a".repeat(300)), utf8("k".repeat(16)), 64))).toBe(
      "2dcd85567eb5f173dba14d3ed1897c77304fbcf390412b52e6b585b1a92c08b8662e1096fd151690c6879007c86ae2e1c5581b57fa26c7576f5b0ceef3a5dd03",
    );
  });

  test("a line token PHP sealed opens here, and one sealed here is the same bytes", () => {
    const key = blake2b(
      utf8("ark-phone-number-line-token"),
      utf8("relay-secret-for-tests-0123456789abcdef"),
      32,
    );
    const raw = fromBase64(
      "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcH/sNjOBxXCUO5uI3f3dqYTJgntQ/GkXR03NPXXJfpurv0lDnoVnUFW8HrJPO9NGNYyfZD/Q==",
    ) as Uint8Array;
    const nonce = raw.subarray(0, 24);
    const opened = secretboxOpen(raw.subarray(24), nonce, key);
    expect(opened && fromUtf8(opened)).toBe(
      "line-token-for-the-new-number-000001",
    );
    expect(
      hex(secretbox(utf8("line-token-for-the-new-number-000001"), nonce, key)),
    ).toBe(hex(raw.subarray(24)));
    const tampered = raw.slice(24);
    tampered[20] = (tampered[20] as number) ^ 1;
    expect(secretboxOpen(tampered, nonce, key)).toBeNull();
  });

  test("Ed25519: libsodium's signature verifies, another message does not", async () => {
    const key = fromBase64(
      "iojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w=",
    ) as Uint8Array;
    const sig = fromBase64(
      "4UMMbr0NU1c7XIA0UhdPiZHvWVXgkGoJ6P3HMQRZ6cgqQCUmdIw0Mf5/Dl+q+/fnAyNHiXNAY+5CvhevFkONCA==",
    ) as Uint8Array;
    expect(await ed25519Verify(key, sig, "hello")).toBe(true);
    expect(await ed25519Verify(key, sig, "hellp")).toBe(false);
  });
});
