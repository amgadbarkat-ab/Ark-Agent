import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render } from "@testing-library/react";
import { Route as PrivacyNoticeRoute } from "@/routes/privacy";

/** The notice is public and is the file the lawyer edits, not a copy. */

beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(() => GlobalRegistrator.unregister());

test("the public notice names the company, and shows every row of what is collected", async () => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: PrivacyNoticeRoute.options.component as never,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const screen = render(<RouterProvider router={router as never} />);

  const heading = await screen.findByRole(
    "heading",
    { name: "Privacy notice" },
    { timeout: 5000 },
  );
  expect(heading.tagName).toBe("H1");
  const text = (document.body.textContent ?? "").replace(/\s+/g, " ");
  expect(text).toContain("Value Data IKE");
  // The nineteen rows of the first table (and its header) are all in the page, not behind a scrollbox.
  // Cloud running is one of them: it is held about a person only if they choose it. The daily check-in,
  // a free trial started from the app (v0.1.58), Help & support requests, Ark Private Server (#149, 19 Nov),
  // staff sub-profiles (#149, 25 Nov) and
  // support email are the last six.
  // The phone line (Amgad, 1 Dec 2026) makes twenty rows; buying a plan or add-on (15 Dec 2026),
  // twenty-one; Chat with BlackArk (22 Dec 2026), twenty-two;
  // Train your agents (22 Dec 2026), twenty-three; resetting a password with a code (23 Dec 2026),
  // twenty-four.
  expect(document.querySelectorAll("table")[0]?.rows.length).toBe(25);
  expect(text).toContain("Codes to reset a password: BlackArk keeps no code");
  expect(text).toContain(
    "Train your agents, only if your company's administrator orders it",
  );
  expect(text).toContain(
    "Train your agents: while the training runs, and for 1 week after it ends",
  );
  expect(text).toContain(
    "Chat with BlackArk, part of 24/7 Priority Support, only when you write in it",
  );
  expect(text).toContain("BlackArk's AI assistant reads your messages");
  expect(text).toContain(
    "Chat with BlackArk: until 1 week after the chat is closed",
  );
  expect(text).toContain("Buying a plan or an add-on");
  expect(text).toContain("Phone line, only if your company adds it");
  expect(text).toContain(
    "BlackArk does not record or keep the audio or what is said, and BlackArk's own systems never keep a caller's number",
  );
  // Security Engineer, 1 Dec (P-a): the carrier's own call records are said, not hidden.
  expect(text).toContain(
    "The communications provider that carries the calls keeps its call records, including the caller's number",
  );
  expect(text).toContain(
    "Phone line: while your company has it, and for 1 week after it ends",
  );
  expect(text).toContain("Cloud running");
  expect(text).toContain("The desktop app's daily check-in");
  expect(text).toContain("Help & support requests");
  expect(text).toContain("Ark Private Server");
  expect(text).toContain("Email to support@blackark.uk");
  expect(text).toContain(
    "we do not use your conversations or files to train AI models",
  );
  // Amgad, 1 Dec 2026 (standing rule): no third-party service is named; all services are offered and
  // managed by BlackArk. Nothing promises that processing happens only in the EU.
  expect(text).toContain(
    "All services in ArkAgent are offered and managed by BlackArk.",
  );
  // Security Engineer, 1 Dec (P1, Amgad chose categories without names): GDPR Art. 13(1)(e)-(f) needs
  // the kinds of recipients and the safeguards for any transfer outside the EEA.
  expect(text).toContain(
    "BlackArk uses service providers for hosting, payments, sign-in, connecting your apps and communications",
  );
  expect(text).toContain(
    "outside the European Economic Area, it is protected by the safeguards the law requires",
  );
  // P2: claim only what BlackArk's systems actually do.
  expect(text).not.toContain("multi-factor");
  // Amgad, 1 Dec: published as the notice, without the draft banner.
  expect(text).not.toContain("DRAFT");
  expect(text).toContain("Last updated: 23 December 2026");
  // Amgad's answers, 1 Dec: the contact, one week after the end, no DPO, the Greek authority.
  expect(text).toContain(
    "Questions and requests about your data: support@blackark.uk",
  );
  expect(text).not.toContain("N months");
  expect(text).not.toContain("Data Protection Officer");
  expect(text).toContain("Hellenic Data Protection Authority");
  // Amgad, 1 Dec: the company by name only, and no placeholder left anywhere.
  expect(text).toContain("Ark is run by Value Data IKE, trading as BlackArk");
  expect(text).not.toMatch(/\[[^\]]*\]/);
  for (const name of [
    "Azure",
    "Microsoft",
    "Cloudflare",
    "Composio",
    "Contabo",
    "Hetzner",
    "Stripe",
    "Google",
    "one.com",
    "Anthropic",
    "OpenAI",
    "Twilio",
    "Western Europe",
    "Lawyer to confirm",
  ]) {
    expect(text).not.toContain(name);
  }
});
