/**
 * Makes the signer's new licence key pair (COO, once, on their own computer):
 *
 *   bun infra/licence-signer/new-key.ts | npx --yes wrangler@4.20.0 secret put LICENCE_SIGNING_KEY
 *
 * The PRIVATE key goes only to standard output, which the pipe hands straight to `wrangler secret
 * put`: it is never shown, written to a file or kept here. The PUBLIC key is printed on standard
 * error, so it is all the terminal shows: paste it into shared/license-public-key.ts
 * (LICENSE_SIGNER_PUBLIC_KEY) and post it on #149. A public key can only check a signature.
 *
 * Run it into a terminal with no pipe and it refuses, so the private key is never on screen.
 */
import { generateKeyPairSync } from "node:crypto";

export function newKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const d = (privateKey.export({ format: "jwk" }) as { d: string }).d;
  const x = (publicKey.export({ format: "jwk" }) as { x: string }).x;
  return {
    privateKey: Buffer.from(d, "base64url").toString("base64"),
    publicKey: Buffer.from(x, "base64url").toString("base64"),
  };
}

if (import.meta.main) {
  if (process.stdout.isTTY && !process.argv.includes("--to-terminal")) {
    console.error(
      "Pipe this into `wrangler secret put LICENCE_SIGNING_KEY`: it never prints the private key on screen.",
    );
    process.exit(1);
  }
  const pair = newKeyPair();
  console.error(
    `Public key (paste into shared/license-public-key.ts): ${pair.publicKey}`,
  );
  process.stdout.write(pair.privateKey);
}
