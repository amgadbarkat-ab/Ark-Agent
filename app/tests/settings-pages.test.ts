import { expect, test } from "bun:test";
import { settingsPageListed } from "@/components/settings/settings-sidebar";

/**
 * Phone approval is listed only where the deployment offers it (Amgad's test, 15 Dec 2026): on a
 * desktop install its settings answer 404, which the app reads as none, and the page then told an
 * administrator that an administrator turns it on, with no way to.
 */
test("phone approval is not listed where its settings do not load", () => {
  expect(
    settingsPageListed("/settings/phone-approval", {
      phoneApproval: false,
      help: true,
      role: "admin",
    }),
  ).toBe(false);
  expect(
    settingsPageListed("/settings/phone-approval", {
      phoneApproval: true,
      help: true,
      role: "admin",
    }),
  ).toBe(true);
});

test("the other pages keep their rules", () => {
  const here = { phoneApproval: false, help: false, role: "subprofile" };
  expect(settingsPageListed("/settings/help", here)).toBe(false);
  expect(settingsPageListed("/settings/team", here)).toBe(false);
  expect(settingsPageListed("/settings/plan", here)).toBe(false);
  expect(settingsPageListed("/settings/models", here)).toBe(true);
});
