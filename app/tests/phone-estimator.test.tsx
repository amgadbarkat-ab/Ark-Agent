import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render as draw, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhoneEstimator } from "@/components/settings/phone-estimator";
import { queryClient } from "@/query-client";
import { EL } from "../../shared/i18n/el";

/** On a screen of the app, so its links (Help & support) are the app's own. */
async function render(node: React.ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => node }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return draw(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

/**
 * The phone add-on's price, before anyone buys it. It shows what the customer pays and nothing else
 * (Amgad's test, 15 Dec 2026): it used to list BlackArk's own supplier costs line by line, a "Live
 * audio stream: not published: ask BlackArk for a quote", a speech model, a currency rate, and
 * outgoing calls the add-on does not make. And it is bought here, with nothing to copy and send
 * (Amgad's test, 15 Dec 2026).
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(() => GlobalRegistrator.unregister());

test("the add-on and the calls at the customer's own prices, with a total excluding VAT", async () => {
  const screen = await render(<PhoneEstimator />);
  const country = screen.getByLabelText("Country") as HTMLSelectElement;
  expect(country.options).toHaveLength(33);
  expect(country.value).toBe("GR");
  expect(
    screen.getByText("Phone answering add-on, one local number included"),
  ).toBeTruthy();
  expect(screen.getByText("€20.00")).toBeTruthy();
  // 10 hours of incoming calls at €0.129 a minute.
  expect(screen.getByText("€77.40")).toBeTruthy();
  expect(screen.getByText("€97.40")).toBeTruthy();
  const text = screen.container.textContent ?? "";
  for (const gone of [
    "not published",
    "Live audio stream",
    "Speech model",
    "Outgoing calls, hours",
    "USD",
  ]) {
    expect(text).not.toContain(gone);
  }
  expect(text).not.toContain("Outgoing calls are not offered yet");
  // Outgoing calls (v0.1.72), at the relay's landline and mobile rates.
  expect(text).toContain(
    "Outgoing calls, once an administrator allows them and each one approved by a person, cost €0.140 a minute to a Greek landline and €0.193 to a Greek mobile. Numbers abroad and premium-rate numbers are not called.",
  );
  // A call passed on to a person costs more (the Security Engineer, v0.1.71, F1).
  expect(text).toContain(
    "A call passed on to a person costs €0.129 plus €0.140 a minute to a Greek landline, or plus €0.193 to any other number.",
  );
});

const PAY = "https://checkout.stripe.com/c/pay/cs_live_abc";
const sent: { url: string; method: string }[] = [];
const opened: string[] = [];

function stub(answer: () => Response) {
  sent.length = 0;
  opened.length = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ url, method: init?.method ?? "GET" });
    if (url === "/api/activation/phone-addon") return answer();
    return Response.json({ allowed: false, line: null, lines: [] });
  }) as unknown as typeof fetch;
  window.open = ((url: string) => {
    opened.push(url);
    return null;
  }) as typeof window.open;
}

test("Buy phone answering opens BlackArk's payment page for this install, then waits for the payment (Amgad's test, 15 Dec 2026, #55)", async () => {
  stub(() => Response.json({ buyUrl: PAY }));
  const user = userEvent.setup({ document });
  const screen = await render(<PhoneEstimator />);
  // Nothing to copy and send any more.
  expect(
    screen.queryByRole("button", { name: "Request activation" }),
  ).toBeNull();
  expect(screen.container.querySelector("textarea")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Buy phone answering" }));
  await waitFor(() => expect(opened).toEqual([PAY]));
  expect(sent[0]).toEqual({
    url: "/api/activation/phone-addon",
    method: "POST",
  });
  expect(
    screen.getByText(
      "Waiting for your payment. Phone line settings open here by themselves as soon as it is paid; nothing needs to be typed.",
    ),
  ).toBeTruthy();
  // and from now it reads the phone line again by itself, to unlock it
  await waitFor(() =>
    expect(sent.some((one) => one.url === "/api/phone-line")).toBe(true),
  );
  // Only functions named on the screen, never an outside provider.
  expect(screen.container.textContent ?? "").not.toContain("Stripe");
});

test("when the payment cannot be started, it says so plainly, offers Help & support, and opens nothing (#55)", async () => {
  stub(() =>
    Response.json(
      {
        error:
          "The payment page could not be opened: BlackArk could not start the payment, and nothing was charged. Try again later, or write to us in Help & support.",
      },
      { status: 502 },
    ),
  );
  const user = userEvent.setup({ document });
  const screen = await render(<PhoneEstimator />);
  await user.click(screen.getByRole("button", { name: "Buy phone answering" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "The payment page could not be opened: BlackArk could not start the payment, and nothing was charged. Try again later, or write to us in Help & support.",
    ),
  );
  // The app's own Help & support, where the person writes to BlackArk.
  const help = screen.getByText("Help & support").closest("a");
  expect(help?.getAttribute("href")).toBe("/settings/help");
  expect(opened).toEqual([]);
});

test("when the payment page cannot be made, it says so plainly and opens nothing", async () => {
  stub(() =>
    Response.json(
      {
        error:
          "The payment page could not be opened: BlackArk could not be reached. Check the internet connection and try again.",
      },
      { status: 503 },
    ),
  );
  const user = userEvent.setup({ document });
  const screen = await render(<PhoneEstimator />);
  await user.click(screen.getByRole("button", { name: "Buy phone answering" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(
      "The payment page could not be opened: BlackArk could not be reached. Check the internet connection and try again.",
    ),
  );
  expect(opened).toEqual([]);
});

test("the copy-paste request and BlackArk's supplier costs are gone, in Greek too (#55)", () => {
  for (const gone of [
    "Request activation",
    "Phone answering add-on: request for activation",
    "Send this to BlackArk. Nothing has been sent or paid. BlackArk switches the add-on on once it is paid for.",
    "Live audio stream",
    "Speech, a month",
    "not published: ask BlackArk for a quote",
    "Rates as of {date}; 1 EUR = {rate} USD (ECB, {fxDate}).",
  ]) {
    expect(EL[gone]).toBeUndefined();
  }
});
