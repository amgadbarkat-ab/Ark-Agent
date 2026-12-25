/**
 * What each role may do. Checked on the server for every request; a page's links follow the same
 * table, but hiding a link is never the check.
 *
 * | | owner | admin | support | read-only |
 * |---|---|---|---|---|
 * | Overview, Customers, Services, Issues | yes | yes | yes | yes |
 * | Cases: read | yes | yes | yes | yes |
 * | Cases: open, change, add a note | yes | yes | yes | no |
 * | Live chat: read / close, turn into a case | yes | yes | yes | read |
 * | Training: read the order and its goal / download, stage, delete the package | yes | yes | read | read |
 * | Audit log | yes | yes | no | no |
 * | Accounts: add, disable, reset support and read-only | yes | yes | no | no |
 * | Accounts: add, disable, reset owner and admin | yes | no | no | no |
 * | Keys, read-only and for support cases: make, end | yes | no | no | no |
 * | The support assistant (reads and answers cases): switch on / switch off | yes | off only | no | no |
 * | Manage customers: licences, phone, numbers, servers, team, Stripe (4 Dec 2026) | yes | yes | no | no |
 */
import type { Role } from "./store";

export type Permission =
  | "view"
  | "cases.read"
  | "cases.write"
  | "audit.read"
  | "accounts.manage"
  /** Every change to a customer: licences, phone, numbers, servers, team and Stripe, refunds too. */
  | "manage";

const TABLE: Record<Role, readonly Permission[]> = {
  owner: [
    "view",
    "cases.read",
    "cases.write",
    "audit.read",
    "accounts.manage",
    "manage",
  ],
  admin: [
    "view",
    "cases.read",
    "cases.write",
    "audit.read",
    "accounts.manage",
    "manage",
  ],
  support: ["view", "cases.read", "cases.write"],
  "read-only": ["view", "cases.read"],
};

export function can(role: Role, permission: Permission): boolean {
  return TABLE[role].includes(permission);
}

/** Whether `actor` may add, disable or reset an account with role `target`. */
export function canManage(actor: Role, target: Role): boolean {
  if (actor === "owner") return true;
  if (actor === "admin") return target === "support" || target === "read-only";
  return false;
}
