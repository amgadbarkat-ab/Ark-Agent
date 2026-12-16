/**
 * The built-in tools that work on the business's own things rather than one person's (Security
 * Engineer v0.1.71, F4): video editing on this computer, and the business-data tools (its data files,
 * price list, competitor prices, and its shop and courier accounts). A digital employee given one
 * uses it for every member of staff who talks to it, so the screens that grant them say so.
 *
 * Not the connections each person makes with their own account (Google, Microsoft, Notion…): there
 * a member of staff only ever reaches what they connected themselves.
 */
const SHARED_WITH_STAFF: ReadonlySet<string> = new Set([
  "video",
  "business-files",
  "price-list",
  "price-watch",
  "skroutz",
  "woocommerce",
  "boxnow",
  "elta",
]);

export function sharedWithStaff(pluginKey: string): boolean {
  return SHARED_WITH_STAFF.has(pluginKey);
}
