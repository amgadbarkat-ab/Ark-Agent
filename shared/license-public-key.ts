/**
 * The BlackArk public keys every ArkAgent build trusts for paid licence keys (#109, v0.1.42).
 *
 * Public by design: they can only CHECK a signature. The private halves stay with whoever signs,
 * never in this repository or the app.
 *
 * - The licence signer's key (Move 1, v0.1.74): BlackArk's licence signer, a Cloudflare Worker
 *   (infra/licence-signer), signs every licence, renewal and confirmation with its private half,
 *   which is only a secret on that Worker. COO makes the pair with infra/licence-signer/new-key.ts.
 * - The old licence key (v0.1.46): made with `bun scripts/ark-trial.ts license-keygen` on Amgad's
 *   PC, posted on #109 (6944133201); blackark.uk signed paid keys with it until the signer took over.
 *   Trusted next to the new one in v0.1.74 so licences on file keep working while every install
 *   renews onto the new key; dropped from this list in v0.1.75 (29 Dec 2026). blackark.uk still
 *   accepts an old-key licence as an install's proof after that, so the install renews.
 * - The trial key, kept for now so licence keys already signed by hand keep working. It is removed
 *   from this list in a later release; every key signed with a removed key stops working.
 */
import { TRIAL_PUBLIC_KEYS } from "./trial-public-key";

/** Stands where the signer's public key goes until COO pastes it in. A release cannot ship with it. */
export const SIGNER_KEY_PLACEHOLDER =
  "PASTE-THE-LICENCE-SIGNER-PUBLIC-KEY-HERE";

/**
 * COO: run, on your own computer, from the repository,
 *   bun infra/licence-signer/new-key.ts | npx --yes wrangler@4.20.0 secret put LICENCE_SIGNING_KEY
 * (in infra/licence-signer, with the Worker already created), and paste the public key it shows
 * here, in place of SIGNER_KEY_PLACEHOLDER. tests/first-run/release-keys.test.ts fails every
 * release build until it is.
 */
export const LICENSE_SIGNER_PUBLIC_KEY: string = SIGNER_KEY_PLACEHOLDER;

/** The old licence key (v0.1.46): trusted until v0.1.75. */
export const LICENSE_SIGNING_PUBLIC_KEY =
  "QRXNjz0m4Ovz0o//7g9+ty4ss6gplI4b3Hq7/vFHoEY=";

export const LICENSE_PUBLIC_KEYS: readonly string[] = [
  ...(LICENSE_SIGNER_PUBLIC_KEY === SIGNER_KEY_PLACEHOLDER
    ? []
    : [LICENSE_SIGNER_PUBLIC_KEY]),
  LICENSE_SIGNING_PUBLIC_KEY,
  ...TRIAL_PUBLIC_KEYS,
];
