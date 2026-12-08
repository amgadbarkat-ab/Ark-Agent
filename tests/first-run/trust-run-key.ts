/**
 * TEST ONLY: trust the licence key made for a first-run test, and nothing else.
 *
 * An install trusts only the keys built into the release (Amgad, 8 Dec 2026): no setting adds one.
 * The first-run test still has to activate, so it starts the server with `--preload` pointing here,
 * which adds this run's public key (FIRST_RUN_LICENSE_KEY) to the built-in list before the server
 * reads it. Nothing in an install starts the server with this file, and the variable alone does
 * nothing.
 */
import { LICENSE_PUBLIC_KEYS } from "../../shared/license-public-key";

const key = process.env.FIRST_RUN_LICENSE_KEY?.trim();
if (key) (LICENSE_PUBLIC_KEYS as string[]).push(key);
