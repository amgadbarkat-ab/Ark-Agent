import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type A2UIClientEventMessage,
  A2UIProvider,
  A2UIRenderer,
  type ServerToClientMessage,
  useA2UIActions,
} from "@copilotkit/a2ui-renderer";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { a2uiProviderOptions, OPENBOT_A2UI_CATALOG } from "@/lib/copilot/a2ui";

beforeAll(() => GlobalRegistrator.register());
afterEach(cleanup);
afterAll(() => GlobalRegistrator.unregister());

const operations: ServerToClientMessage[] = [
  {
    version: "v0.9",
    createSurface: { surfaceId: "trip", catalogId: OPENBOT_A2UI_CATALOG.id },
  },
  {
    version: "v0.9",
    updateComponents: {
      surfaceId: "trip",
      components: [
        { id: "root", component: "Card", child: "fields" },
        {
          id: "fields",
          component: "Column",
          children: ["title", "destination", "confirm"],
        },
        {
          id: "title",
          component: "Text",
          text: "Trip preferences",
          variant: "h3",
        },
        {
          id: "destination",
          component: "TextField",
          label: "Destination",
          value: { path: "/destination" },
        },
        {
          id: "confirm",
          component: "Button",
          variant: "primary",
          child: "confirm-label",
          action: {
            event: {
              name: "confirm_trip",
              context: { destination: { path: "/destination" } },
            },
          },
        },
        { id: "confirm-label", component: "Text", text: "Confirm" },
      ],
    },
  },
  {
    version: "v0.9",
    updateDataModel: {
      surfaceId: "trip",
      path: "/",
      value: { destination: "Paris" },
    },
  },
];

function TripSurface({ messages = operations }) {
  const { processMessages } = useA2UIActions();
  useEffect(() => {
    processMessages(messages);
  }, [processMessages, messages]);
  return <A2UIRenderer surfaceId="trip" />;
}

test("the public catalog renders a generated form and its action resolves the edited data", async () => {
  const user = userEvent.setup({ document });
  const actions: A2UIClientEventMessage[] = [];
  const view = render(
    <A2UIProvider
      catalog={OPENBOT_A2UI_CATALOG}
      onAction={(action) => {
        actions.push(action);
      }}
    >
      <TripSurface />
    </A2UIProvider>,
  );
  expect(await view.findByText("Trip preferences")).toBeTruthy();
  const field = view.getByRole("textbox", { name: "Destination" });
  expect(field.getAttribute("value")).toBe("Paris");
  await user.clear(field);
  await user.type(field, "Kyoto");
  await user.click(view.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(actions).toHaveLength(1));
  expect(actions[0]).toMatchObject({
    userAction: {
      name: "confirm_trip",
      surfaceId: "trip",
      context: { destination: "Kyoto" },
    },
  });
  expect(
    view.container.querySelector('[data-openbot-a2ui="Card"]'),
  ).toBeTruthy();
});

test("disabled and unresolved deployments do not activate or advertise the A2UI catalog", () => {
  expect(a2uiProviderOptions(false)).toEqual({});
  expect(a2uiProviderOptions(undefined)).toEqual({});
  expect(a2uiProviderOptions(true).a2ui?.catalog).toBe(OPENBOT_A2UI_CATALOG);
  // Existing OpenBot gallery components retain their separate per-Bot tool/grant path.
  expect(OPENBOT_A2UI_CATALOG.components.has("showTable")).toBe(false);
  expect(OPENBOT_A2UI_CATALOG.components.has("askForm")).toBe(false);
});

/**
 * The SDK writes its colours and widths inline, so `a2ui.css` finds the parts by how the SDK draws
 * them. An update that draws them another way would bring the faults back without a word: this fails.
 * The layout itself was measured in a browser at 360, 480 and 700 pixels, light and dark.
 */
test("the parts the stylesheet corrects are still drawn the way it expects", async () => {
  const css = readFileSync(
    join(import.meta.dir, "../src/lib/copilot/a2ui.css"),
    "utf8",
  );
  expect(css).not.toContain("overflow-wrap: anywhere");
  const view = render(
    <A2UIProvider catalog={OPENBOT_A2UI_CATALOG} onAction={() => {}}>
      <TripSurface
        messages={
          [
            operations[0],
            {
              version: "v0.9",
              updateComponents: {
                surfaceId: "trip",
                components: [
                  { id: "root", component: "Card", child: "row" },
                  { id: "row", component: "Row", children: ["col", "pick"] },
                  { id: "col", component: "Column", children: ["label"] },
                  {
                    id: "label",
                    component: "Text",
                    text: "Net price",
                    variant: "caption",
                  },
                  {
                    id: "pick",
                    component: "ChoicePicker",
                    displayStyle: "chips",
                    options: [
                      { label: "Alpha", value: "a" },
                      { label: "Beta", value: "b" },
                    ],
                    value: ["a"],
                  },
                ],
              },
            },
          ] as ServerToClientMessage[]
        }
      />
    </A2UIProvider>,
  );
  await view.findByText("Net price");
  for (const selector of [
    '[data-openbot-a2ui="Card"] > div',
    '[data-openbot-a2ui="Row"] > div > [data-openbot-a2ui="Column"] > *',
    '[data-openbot-a2ui="Text"] > small',
    '[data-openbot-a2ui="ChoicePicker"] button',
  ]) {
    expect(view.container.querySelector(selector), selector).toBeTruthy();
  }
  const chosen = view.container.querySelectorAll(
    '[data-openbot-a2ui="ChoicePicker"] button[style*="--a2ui-primary-color"]',
  );
  expect(Array.from(chosen, (chip) => chip.textContent)).toEqual(["Alpha"]);
});
