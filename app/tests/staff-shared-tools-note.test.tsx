import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup, render } from "@testing-library/react";
import { StaffSharedNote } from "@/components/plugins/staff-shared-note";
import { setLanguage } from "@/lib/i18n";
import { sharedWithStaff } from "@/lib/plugins/staff-shared";
import { EL } from "../../shared/i18n/el";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => {
  cleanup();
  setLanguage("en");
});

const NOTE = "Staff who use this digital employee can use these too.";

/**
 * Security Engineer v0.1.71, F4: the Video editing and business-data tools are the business's, not
 * the person's. An administrator who gives them to a digital employee is told that the staff who
 * use that employee can use them too.
 */
test("video editing and the business-data tools are shared with the employee's staff", () => {
  for (const key of [
    "video",
    "business-files",
    "price-list",
    "price-watch",
    "skroutz",
    "woocommerce",
    "boxnow",
    "elta",
  ]) {
    expect(sharedWithStaff(key)).toBe(true);
  }
  // Each person connects their own account to these, so nothing is shared.
  for (const key of ["google-drive", "google-gmail", "notion", "slack"]) {
    expect(sharedWithStaff(key)).toBe(false);
  }
});

test("the grant screens say so, in English and Greek", () => {
  const shown = render(<StaffSharedNote pluginKey="video" />);
  expect(shown.getByText(NOTE)).toBeTruthy();
  cleanup();

  expect(EL[NOTE]).toBeTruthy();
  setLanguage("el");
  const greek = render(<StaffSharedNote pluginKey="business-files" />);
  expect(greek.getByText(EL[NOTE] as string)).toBeTruthy();
  cleanup();

  const none = render(<StaffSharedNote pluginKey="google-drive" />);
  expect(none.container.textContent).toBe("");
});
