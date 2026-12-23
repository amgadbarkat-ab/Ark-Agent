import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import {
  EndAccountDialog,
  endedSentence,
} from "@/components/plugins/end-account";
import type { EndedAccount } from "@/lib/plugins/mutations";
import { queryClient } from "@/query-client";

beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(async () => {
  await Bun.sleep(50);
  await GlobalRegistrator.unregister();
});
const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

function open(vendor: string, answer: () => Response) {
  const calls: string[] = [];
  const ended: EndedAccount[] = [];
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(input)}`);
    return answer();
  }) as typeof fetch;
  const view = render(
    <QueryClientProvider client={queryClient}>
      <EndAccountDialog
        name="Gmail"
        onEnded={(one) => ended.push(one)}
        onOpenChange={() => {}}
        open
        serverId="google-gmail"
        vendor={vendor}
      />
    </QueryClientProvider>,
  );
  // A dialog is drawn outside the rendered container, so look in the whole page.
  const screen = within(view.baseElement);
  return { calls, ended, screen };
}

describe("disconnecting your own account", () => {
  test("says first that it reaches your other computers, and asks nobody until you press", async () => {
    const { calls, ended, screen } = open("Google", () =>
      Response.json({ atVendor: "ended" }),
    );
    await screen.findByText(/on another computer with the same Google account/);
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    for (let i = 0; i < 40 && ended.length === 0; i++) await Bun.sleep(10);
    expect(ended).toEqual([{ atVendor: "ended" }]);
    expect(calls[0]).toContain(
      "DELETE /api/plugins/servers/google-gmail/connection",
    );
  });

  test("the warning is Google's only", async () => {
    const { screen } = open("Microsoft", () =>
      Response.json({ atVendor: "standing" }),
    );
    await screen.findByText(/you sign in at Microsoft again/);
    expect(screen.queryByText(/ends at Google/)).toBeNull();
  });

  test("a failure stays on the screen", async () => {
    const { ended, screen } = open("Google", () =>
      Response.json(
        { error: "You have not connected this account." },
        { status: 404 },
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    await screen.findByText("You have not connected this account.");
    expect(ended).toEqual([]);
  });

  test("what is said afterwards never claims more than is known", () => {
    expect(endedSentence({ atVendor: "ended" })).toContain("and at {vendor}");
    expect(endedSentence({ atVendor: "shared" })).toContain(
      "keeps the permission",
    );
    expect(endedSentence({ atVendor: "standing" })).toContain("was not told");
  });
});
