/**
 * TEST ONLY: trust the keys made for a first-run test, and nothing else.
 *
 * An install trusts only the keys built into the release (Amgad, 8 Dec 2026): no setting adds one.
 * The first-run test still has to activate, so it starts the server with `--preload` pointing here,
 * which adds this run's public keys to the built-in lists before the server reads them: the licence
 * key (FIRST_RUN_LICENSE_KEY) and the trial key a waiting trial file is signed with
 * (FIRST_RUN_TRIAL_KEY), and the key a trial started by email is signed with
 * (FIRST_RUN_SELF_SERVE_KEY). Nothing in an install starts the server with this file, and the variables
 * alone do nothing.
 */
import { LICENSE_PUBLIC_KEYS } from "../../shared/license-public-key";
import {
  SELF_SERVE_TRIAL_PUBLIC_KEYS,
  TRIAL_PUBLIC_KEYS,
} from "../../shared/trial-public-key";

const key = process.env.FIRST_RUN_LICENSE_KEY?.trim();
if (key) (LICENSE_PUBLIC_KEYS as string[]).push(key);
const trialKey = process.env.FIRST_RUN_TRIAL_KEY?.trim();
if (trialKey) (TRIAL_PUBLIC_KEYS as string[]).push(trialKey);
const selfServeKey = process.env.FIRST_RUN_SELF_SERVE_KEY?.trim();
if (selfServeKey) (SELF_SERVE_TRIAL_PUBLIC_KEYS as string[]).push(selfServeKey);
