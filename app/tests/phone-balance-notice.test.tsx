import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup, render } from "@testing-library/react";
import {
  BLACKARK_RELAY_URL,
  PhoneBalanceNotice,
} from "@/components/settings/phone-line-section";

/**
 * The phone balance in Settings, then Phone line (#109, v0.1.49 end to end): in the last hour the
 * app says so and offers "Add €23.40 of phone time" on BlackArk's top-up page; used up, it says calls are not
 * answered; otherwise the balance. From v0.1.50 (#149, 19 Nov) "Add €23.40 of phone time" is offered at any
 * balance, and a new line points at BlackArk's relay on Cloudflare Workers. The balance is what
 * server/tests/phone-addon-e2e reads.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(() => GlobalRegistrator.unregister());

const topUpUrl = "https://blackark.uk/checkin/buy/?topup=1&customer=demo-phone";
const balance = (state: "ok" | "low" | "empty", balanceMils: number) => ({
  balanceMils,
  state,
  minutesLeftAtLeast: Math.floor(balanceMils / 139),
  topUpUrl,
  receivedAt: "2026-11-19T05:00:00.000Z",
});

test("in the last hour: the notice, and Add €23.40 of phone time on the top-up page", () => {
  const screen = render(<PhoneBalanceNotice balance={balance("low", 5304)} />);
  expect(screen.getByRole("alert").textContent).toContain(
    "Less than one hour of phone balance is left",
  );
  const add = screen.getByRole("button", { name: "Add €23.40 of phone time" });
  expect(add.getAttribute("href")).toBe(topUpUrl);
});

test("used up: calls are not answered, and Add €23.40 of phone time", () => {
  const screen = render(<PhoneBalanceNotice balance={balance("empty", 0)} />);
  expect(screen.getByRole("alert").textContent).toContain(
    "calls are not answered",
  );
  expect(
    screen.getByRole("button", { name: "Add €23.40 of phone time" }),
  ).toBeTruthy();
});

test("topped up: the balance with no alert, and more phone time can still be bought", () => {
  const screen = render(<PhoneBalanceNotice balance={balance("ok", 23_400)} />);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(/at least 168 minutes/)).toBeTruthy();
  const add = screen.getByRole("button", { name: "Add €23.40 of phone time" });
  expect(add.getAttribute("href")).toBe(topUpUrl);
});

test("the month's calls stand beside the balance, when BlackArk tells them", () => {
  const screen = render(
    <PhoneBalanceNotice
      balance={{ ...balance("ok", 17_982), month: { minutes: 42, mils: 5418 } }}
    />,
  );
  expect(
    screen.getByText(
      "This month: 42 charged minutes, €5.42. Prices are excl. VAT.",
    ),
  ).toBeTruthy();
  screen.rerender(<PhoneBalanceNotice balance={balance("ok", 17_982)} />);
  expect(screen.queryByText(/This month/)).toBeNull();
});

test("a top-up address that is not https is never offered", () => {
  const screen = render(
    <PhoneBalanceNotice
      balance={{ ...balance("empty", 0), topUpUrl: "http://example.test/" }}
    />,
  );
  expect(
    screen.queryByRole("button", { name: "Add €23.40 of phone time" }),
  ).toBeNull();
});

test("a new line connects to BlackArk's relay on Cloudflare Workers", () => {
  expect(BLACKARK_RELAY_URL).toBe(
    "https://blackark-phone.blackark.workers.dev",
  );
});
