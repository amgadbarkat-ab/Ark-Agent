/**
 * "Train your agents" (Amgad, 19 Dec 2026): a monthly service by BlackArk's development team, billed
 * until cancelled. The price is the cheapest that covers the number of digital employees chosen.
 * blackark.uk works the price out again itself before anything is charged.
 */
export const TRAINING_TIERS = [
  { key: "one", upTo: 1, monthlyCents: 1500 },
  { key: "five", upTo: 5, monthlyCents: 2500 },
  { key: "ten", upTo: 10, monthlyCents: 5000 },
  { key: "twenty", upTo: 20, monthlyCents: 10000 },
] as const;

export type TrainingTier = (typeof TRAINING_TIERS)[number];

export const MAX_TRAINING_AGENTS = 20;
export const MAX_TRAINING_MONTHS = 12;

/** The tier for this many digital employees; null when it is not a number the service takes. */
export function trainingTier(agents: number): TrainingTier | null {
  if (!Number.isInteger(agents) || agents < 1) return null;
  return TRAINING_TIERS.find((tier) => agents <= tier.upTo) ?? null;
}

export const MAX_TRAINING_GOAL = 2000;
export const MAX_TRAINING_CONTEXT = 8000;

/** Which wording the administrator agreed to; changes with the wording (shared/i18n/en/training.ts). */
export const TRAINING_AGREEMENT_VERSION = "2026-12-22";

/** How many details were masked, by label: said on the screen, so the person knows it worked. */
export function maskCounts(masked: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [label] of masked.matchAll(
    /\[(?:key|link|long text|email|iban|card|number|amka|tax number|id|phone|ip)\]/g,
  ))
    counts[label] = (counts[label] ?? 0) + 1;
  return counts;
}

/** What is sent, as the administrator reads it (server/src/training/package.ts makes it). */
export type TrainingLine = { who: "person" | "employee"; text: string };

export type TrainingPackage = {
  format: 1;
  goal: string;
  context: string;
  months: number;
  agents: Array<{
    name: string;
    title: string;
    instructions: string;
    skills: Array<{ name: string; summary: string; instructions: string }>;
    tools: string[];
    memories: string[];
    /** Absent when the administrator did not tick it, or the employee is a colleague's. */
    conversations?: TrainingLine[][];
  }>;
  /** Conversations left out because the package was full. */
  conversationsLeftOut: number;
};
