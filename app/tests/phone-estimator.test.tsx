import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhoneEstimator } from "@/components/settings/phone-estimator";

/**
 * The phone add-on's price, before anyone buys it. It shows what the customer pays and nothing else
 * (Amgad's test, 15 Dec 2026): it used to list BlackArk's own supplier costs line by line, a "Live
 * audio stream: not published: ask BlackArk for a quote", a speech model, a currency rate, and
 * outgoing calls the add-on does not make.
 */
beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(() => GlobalRegistrator.unregister());

test("the add-on and the calls at the customer's own prices, with a total excluding VAT", async () => {
  const screen = render(<PhoneEstimator />);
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

test("the request to send BlackArk says only what the customer pays", async () => {
  const user = userEvent.setup({ document });
  const screen = render(<PhoneEstimator />);
  await user.selectOptions(screen.getByLabelText("Country"), "IT");
  await user.click(screen.getByRole("button", { name: "Request activation" }));
  const summary = (
    screen.container.querySelector("textarea") as HTMLTextAreaElement
  ).value;
  expect(summary).toContain("Country: Italy");
  expect(summary).toContain("Incoming calls: 10 hours a month");
  expect(summary).toContain("€20.00 a month");
  expect(summary).toContain("€77.40");
  expect(summary).toContain("excluding VAT");
  expect(summary).toContain("plus €0.193 to any other number");
  for (const gone of ["USD", "not published", "gpt-", "Outgoing"]) {
    expect(summary).not.toContain(gone);
  }
  expect(screen.getByText(/Nothing has been sent or paid/)).toBeTruthy();
});
