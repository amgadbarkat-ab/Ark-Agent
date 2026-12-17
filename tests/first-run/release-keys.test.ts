/**
 * A release must trust the licence signer's public key (Move 1; Amgad, 16-17 Dec 2026).
 *
 * From v0.1.74 every licence, renewal and confirmation is signed by BlackArk's licence signer, with a
 * key COO makes (infra/licence-signer/new-key.ts). Until its public key is pasted into
 * shared/license-public-key.ts, a placeholder stands there, and an app built with it would refuse
 * every licence the signer signs: every paying customer would be locked out at their next renewal.
 * So this fails while the placeholder is there, in the first-run job that every release's checks run
 * (publish-release.yml `checks` calls ci.yml), and the release never reaches signing.
 *
 * Runs with the first-run test (`bun run test:first-run`, OPENBOT_FIRST_RUN=1), not in `bun test`.
 */
import { describe, expect, test } from "bun:test";
import {
  LICENSE_PUBLIC_KEYS,
  LICENSE_SIGNER_PUBLIC_KEY,
  SIGNER_KEY_PLACEHOLDER,
} from "../../shared/license-public-key";
import {
  publicKeyFromBase64,
  publicKeyToBase64,
} from "../../shared/trial-sign";

const ENABLED = process.env.OPENBOT_FIRST_RUN === "1";

describe.skipIf(!ENABLED)("the licence signer's key is in this release", () => {
  test("its public key is pasted in, not the placeholder", () => {
    expect(
      LICENSE_SIGNER_PUBLIC_KEY,
      "COO: paste the public key from infra/licence-signer/new-key.ts into shared/license-public-key.ts (infra/licence-signer/README.md).",
    ).not.toBe(SIGNER_KEY_PLACEHOLDER);
  });

  test("it is an Ed25519 public key, and the app trusts it", () => {
    expect(
      publicKeyToBase64(publicKeyFromBase64(LICENSE_SIGNER_PUBLIC_KEY)),
    ).toBe(LICENSE_SIGNER_PUBLIC_KEY);
    expect(LICENSE_PUBLIC_KEYS).toContain(LICENSE_SIGNER_PUBLIC_KEY);
  });
});
