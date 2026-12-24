import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";

type Invoke = (command: string, args?: unknown) => Promise<unknown>;
type ProgressEvent = {
  step: string;
  ok: boolean;
  detail: string;
  running?: boolean;
  downloadBytes?: number;
  downloadTotal?: number;
};
type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

let invokeCalls: Array<{ command: string; args?: unknown }> = [];
let invokeHandler: Invoke = async () => {
  throw new Error("invoke handler was not installed");
};
const progressListeners = new Set<
  (event: { payload: ProgressEvent }) => void
>();

mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string, args?: unknown) => {
    invokeCalls.push({ command, args });
    return invokeHandler(command, args);
  },
}));

type ModelProgress = { stage: string; downloaded: number; total: number };
const modelListeners = new Set<(event: { payload: ModelProgress }) => void>();

mock.module("@tauri-apps/api/event", () => ({
  listen: async (name: string, listener: never) => {
    if (name === "setup:progress") progressListeners.add(listener);
    if (name === "local-model:progress") modelListeners.add(listener);
    return () => {
      progressListeners.delete(listener);
      modelListeners.delete(listener);
    };
  },
}));

mock.module("./Mark", () => ({
  Mark: ({ name }: { name: string }) => <span>{name}</span>,
}));

const { App } = await import("./App");

beforeAll(() => GlobalRegistrator.register());
afterEach(() => {
  invokeCalls = [];
  cleanup();
  progressListeners.clear();
  modelListeners.clear();
});
afterAll(() => GlobalRegistrator.unregister());

async function renderApp(strictMode = false) {
  let view!: ReturnType<typeof render>;

  await act(async () => {
    view = render(
      strictMode ? (
        <StrictMode>
          <App />
        </StrictMode>
      ) : (
        <App />
      ),
    );
  });

  return view;
}

/** The first screen, told from the AI page by its heading: both have a button that says Continue. */
const WELCOME = "Meet your ArkAgent.";

/** The welcome screen's button: the AI page, where everything setup needs to know is asked, is next. */
async function enterInstallation(view: Awaited<ReturnType<typeof renderApp>>) {
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
}

/**
 * Nothing to do any more: installing is no longer a step of its own that is walked through, it runs by
 * itself after the AI page's Continue. Kept so a test can say where in the old order it would have been.
 */
async function completeInstallation(
  _view: Awaited<ReturnType<typeof renderApp>>,
) {}

function installationCalls() {
  return invokeCalls.filter((call) =>
    ["prepare_installation", "prepare_engine"].includes(call.command),
  );
}

async function beginPendingInstallation() {
  setupRootConfiguration("/tmp/install-progress", async () =>
    emptyConfiguration(),
  );
  let preparation = deferred<void>();
  const previous = invokeHandler;
  // The start that follows the install is held too, so the install screen stays up to be read.
  const starting = deferred<void>();
  invokeHandler = async (command, args) =>
    command === "prepare_installation"
      ? preparation.promise
      : command === "start_stack"
        ? starting.promise
        : previous(command, args);
  const view = await renderApp();
  await enterInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.type(view.getByLabelText("OpenAI API key"), "model-test-key");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  return {
    view,
    preparation,
    starting,
    retry: async () => {
      preparation = deferred<void>();
      await userEvent.click(view.getByRole("button", { name: "Try again" }));
      return preparation;
    },
  };
}

async function emitProgress(payload: ProgressEvent) {
  await act(async () => {
    for (const listener of progressListeners) listener({ payload });
  });
}

/** The one bar: its value where one is known, and null while it only moves. */
function barValue(view: Awaited<ReturnType<typeof renderApp>>) {
  return view.getByRole("progressbar").getAttribute("aria-valuenow");
}

/** What was done, part by part: shown only once something failed, and only when it is opened. */
function part(view: Awaited<ReturnType<typeof renderApp>>, name: string) {
  return within(view.getByRole("listitem", { name }));
}

test("while it installs there is one moving bar, no list of parts and nothing to press", async () => {
  const { view, preparation } = await beginPendingInstallation();
  expect(
    view.getByRole("heading", { name: "Getting ArkAgent ready" }),
  ).toBeTruthy();
  expect(view.getByText("Trained for the role")).toBeTruthy();
  expect(view.getByText(/It starts by itself when that is done/)).toBeTruthy();
  // No number is claimed before one is known.
  expect(barValue(view)).toBeNull();
  await emitProgress({
    step: "engine",
    ok: true,
    detail: "Docker is answering.",
  });
  await emitProgress({
    step: "ports",
    ok: true,
    running: true,
    detail: "Choosing free ports.",
  });
  expect(view.queryAllByRole("listitem")).toHaveLength(0);
  expect(view.queryAllByRole("button")).toHaveLength(0);
  expect(view.queryByText("Docker is answering.")).toBeNull();
  await act(async () => preparation.resolve());
  expect(
    view.getByText(
      /is installed and is starting. One test question comes next/,
    ),
  ).toBeTruthy();
});

test("a long part says what has arrived, how long it has taken, and never a share it does not know", async () => {
  const { view, preparation } = await beginPendingInstallation();
  const images = (downloadBytes?: number) =>
    emitProgress({
      step: "images",
      ok: true,
      running: true,
      detail: "Downloading and unpacking the software (3 of 8 parts done).",
      downloadBytes,
    });
  await images(244_600_000);
  expect(
    view.getByText(
      "Downloading and unpacking the software (3 of 8 parts done).",
    ),
  ).toBeTruthy();
  expect(view.getByText(/244\.6 MB downloaded so far/)).toBeTruthy();
  // It can stand still for minutes while it unpacks, and the page says so before it happens.
  expect(view.getByText(/can take up to 15 minutes/)).toBeTruthy();
  expect(barValue(view)).toBeNull();
  await waitFor(() => expect(view.getByText(/1s elapsed/)).toBeTruthy(), {
    timeout: 1800,
  });
  await images(301_200_000);
  expect(view.getByText(/301\.2 MB downloaded so far/)).toBeTruthy();
  expect(view.queryByText(/244\.6 MB/)).toBeNull();
  await act(async () => preparation.resolve());
  expect(view.queryByText(/elapsed/)).toBeNull();
});

test("a download of known size fills the bar and says how much of it is here", async () => {
  const { view, preparation } = await beginPendingInstallation();
  await emitProgress({
    step: "images",
    ok: true,
    running: true,
    detail: "Downloading and unpacking the software (3 of 8 parts done).",
  });
  await emitProgress({
    step: "model",
    ok: true,
    running: true,
    detail: "Downloading the model. This happens once.",
    downloadBytes: 1_300_000_000,
    downloadTotal: 5_200_000_000,
  });
  expect(view.getByText(/Downloading the model/)).toBeTruthy();
  expect(view.getByText(/1\.3 GB of 5\.2 GB · 25%/)).toBeTruthy();
  expect(view.getAllByRole("progressbar")).toHaveLength(1);
  expect(barValue(view)).toBe("25");
  // What goes on beside it is said as well, without a second bar.
  expect(view.getByText(/3 of 8 parts done/)).toBeTruthy();
  await emitProgress({
    step: "model",
    ok: true,
    running: false,
    detail: "The model is running on this computer.",
  });
  expect(barValue(view)).toBeNull();
  await act(async () => preparation.resolve());
});

test("a failed installation says what failed and what to press, and keeps the parts behind a line", async () => {
  const { view, preparation, retry } = await beginPendingInstallation();
  await emitProgress({
    step: "engine",
    ok: true,
    running: false,
    detail: "Docker is answering.",
  });
  await emitProgress({
    step: "dependencies",
    ok: true,
    running: true,
    detail: "Installing the local runtime.",
  });
  await act(async () =>
    preparation.reject({ said: "The download was interrupted." }),
  );
  expect(view.getByRole("alert").textContent).toContain(
    "The download was interrupted.",
  );
  expect(view.getByRole("button", { name: "Change the AI" })).toHaveProperty(
    "disabled",
    false,
  );
  // Nothing moves on a page that reports a failure.
  expect(view.queryByRole("progressbar")).toBeNull();
  const done = view.getByText("What was done").closest("details");
  expect(done?.open).toBe(false);
  expect(part(view, "Dependencies").getByText("Failed")).toBeTruthy();
  expect(part(view, "Dependencies").getByText("✗")).toBeTruthy();
  expect(part(view, "Container engine").getByText("Complete")).toBeTruthy();
  const secondAttempt = await retry();
  expect(view.queryAllByRole("listitem")).toHaveLength(0);
  expect(view.getByRole("progressbar")).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  await act(async () => secondAttempt.resolve());
  // Installed: the screen says it is starting, by itself, with nothing left to press.
  expect(view.getByText(/is installed and is starting/)).toBeTruthy();
  expect(view.queryByRole("button", { name: "Continue" })).toBeNull();
});

test("a part that is not as it should be is said even when ArkAgent starts", async () => {
  const { view, preparation } = await beginPendingInstallation();
  await act(async () => preparation.resolve());
  await emitProgress({
    step: "database-check",
    ok: false,
    detail:
      "The database's search order could not be checked to the end. Nothing was lost, and ArkAgent tries again at the next start.",
  });
  expect(view.getByRole("alert").textContent).toContain("Nothing was lost");
  expect(view.getByRole("progressbar")).toBeTruthy();
});

test("closing while a part of set-up is being written says so, and asks for nothing", async () => {
  const { view } = await beginPendingInstallation();
  await emitProgress({
    step: "quit",
    ok: true,
    running: true,
    detail:
      "Finishing one step of the set-up first, so that it is not left half done. ArkAgent closes by itself after it. Leave the computer on.",
  });
  expect(view.getByRole("heading", { name: "Closing ArkAgent" })).toBeTruthy();
  expect(view.getByText(/Leave the computer on/)).toBeTruthy();
  expect(barValue(view)).toBeNull();
  expect(view.queryAllByRole("button")).toHaveLength(0);
});

test("a failure offers the support address to copy, and sends nothing", async () => {
  const { view, preparation } = await beginPendingInstallation();
  await act(async () =>
    preparation.reject({ said: "The download was interrupted." }),
  );
  expect(view.queryByText("support@blackark.uk")).toBeNull();
  const help = view.getByRole("button", { name: "Need help?" });
  expect(help.getAttribute("aria-expanded")).toBe("false");
  await userEvent.click(help);
  expect(help.getAttribute("aria-expanded")).toBe("true");
  expect(view.getByText("support@blackark.uk")).toBeTruthy();
  expect(view.queryByRole("link")).toBeNull();
  const asked = invokeCalls.length;
  await userEvent.click(view.getByRole("button", { name: "Copy the address" }));
  expect(await view.findByText("Copied.")).toBeTruthy();
  expect(await navigator.clipboard.readText()).toBe("support@blackark.uk");
  // The window neither opened a mail program nor told anybody anything.
  expect(invokeCalls).toHaveLength(asked);
});

test.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  "startup settles active progress (automatic=%s, succeeds=%s)",
  async (automatic, succeeds) => {
    useInterruptedShutdownSetup();
    const launch = deferred<void>();
    const previous = invokeHandler;
    invokeHandler = async (command, args) => {
      if (command === "last_failure" && automatic) return null;
      if (command === "start_stack") return launch.promise;
      return previous(command, args);
    };
    const view = await renderApp();
    if (!automatic)
      await userEvent.click(
        view.getByRole("button", { name: "Start ArkAgent" }),
      );
    await emitProgress({
      step: "services",
      ok: true,
      running: true,
      detail: "Starting local services.",
    });
    expect(barValue(view)).toBeNull();
    expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
    await act(async () => {
      if (succeeds) launch.resolve();
      else launch.reject({ said: "Local services could not start." });
    });
    expect(view.queryByRole("progressbar")).toBeNull();
    if (succeeds) expect(view.queryAllByRole("listitem")).toHaveLength(0);
    else expect(part(view, "Containers").getByText("Failed")).toBeTruthy();
    if (!succeeds)
      expect(
        view.getByRole("button", { name: "Start ArkAgent" }),
      ).toHaveProperty("disabled", false);
  },
);

/** Set-up on the model on this computer: the install and the download are held, to be let go by the test. */
async function beginLocalModel(root: string) {
  setupRootConfiguration(root, async () => emptyConfiguration());
  const previous = invokeHandler;
  const installing = deferred<void>();
  const downloading = deferred<void>();
  const held = {
    unfinished: 0,
    cancel: async (): Promise<unknown> => null,
    start: async (): Promise<unknown> => null,
  };
  const model = {
    id: "gemma-4-e4b",
    label: "Gemma 4 E4B",
    sizeBytes: 5_000_000_000,
    licence: null,
    optIn: false,
    recommended: true,
    ready: false,
  };
  invokeHandler = async (command, args) => {
    if (command === "providers") {
      return [
        {
          id: "local",
          name: "On this computer",
          summary: "Free and private.",
          logins: ["managed"],
          mark: null,
          caution: null,
        },
        ...((await previous(command, args)) as unknown[]),
      ];
    }
    if (command === "local_model_plan") {
      return {
        ramGib: 16,
        cores: 8,
        gpu: false,
        recommendation: { kind: "model", model },
        models: [model],
        chosen: model.id,
        toDownloadBytes: model.sizeBytes,
        ready: false,
        engine: "cpu",
      };
    }
    if (command === "prepare_installation") return installing.promise;
    if (command === "local_model_prepare") return downloading.promise;
    if (command === "local_model_cancel") return held.cancel();
    if (command === "local_model_unfinished") return held.unfinished;
    if (command === "local_model_discard") {
      held.unfinished = 0;
      return null;
    }
    if (command === "start_stack") return held.start();
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  await userEvent.click(
    await view.findByRole("radio", { name: /On this computer/ }),
  );
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Continue" })).toHaveProperty(
      "disabled",
      false,
    ),
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  const progress = (downloaded: number) =>
    act(async () => {
      held.unfinished = downloaded;
      for (const listener of modelListeners)
        listener({
          payload: { stage: "model", downloaded, total: model.sizeBytes },
        });
    });
  const calls = (command: string) =>
    invokeCalls.filter((call) => call.command === command);
  return { view, installing, downloading, held, progress, calls };
}

const LEAVE = "Stop the download and choose another AI";

test("a model download can be left for another AI, and what was installed is kept", async () => {
  const { view, installing, downloading, progress, calls } =
    await beginLocalModel("/tmp/leave-download");
  await progress(1_000_000_000);
  // Not while ArkAgent itself is still being installed: that is not a download of the model.
  expect(view.queryByRole("button", { name: LEAVE })).toBeNull();
  await act(async () => installing.resolve());
  // The download is still running, and says so without waiting for its next byte.
  expect(barValue(view)).toBe("20");
  expect(
    view.getByRole("heading", { name: "Downloading the AI model" }),
  ).toBeTruthy();
  await progress(2_100_000_000);
  await userEvent.click(view.getByRole("button", { name: LEAVE }));
  expect(calls("local_model_cancel")).toHaveLength(1);

  // Asked is not stopped: it waits here, and cannot be pressed twice, until the download has ended.
  expect(
    view.getByRole("button", { name: "Stopping the download…" }),
  ).toHaveProperty("disabled", true);
  expect(view.queryByRole("heading", { name: "Connect your AI" })).toBeNull();
  await act(async () =>
    downloading.reject({ said: "The download was stopped.", detail: null }),
  );
  await view.findByRole("heading", { name: "Connect your AI" });
  // The person stopped it. That is not a failure to be told about.
  expect(view.queryByText("The download was stopped.")).toBeNull();
  expect(calls("start_stack")).toEqual([]);

  // What is left on the disk is said, and can be deleted.
  expect(await view.findByText(/2\.1 GB/)).toBeTruthy();
  await userEvent.click(
    view.getByRole("button", { name: "Delete the unfinished download" }),
  );
  expect(calls("local_model_discard").map((call) => call.args)).toEqual([
    { root: "/tmp/leave-download" },
  ]);
  await waitFor(() => expect(view.queryByText(/2\.1 GB/)).toBeNull());

  // Another AI starts at once, on the installation that is already there.
  await userEvent.click(view.getByRole("radio", { name: /OpenAI/ }));
  await userEvent.type(view.getByLabelText("OpenAI API key"), "model-test-key");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByRole("button", { name: "Ask" });
  expect(calls("prepare_installation")).toHaveLength(1);
  expect(getStartStackPayload()).toMatchObject({
    model: { provider: "openai", login: "api-key" },
  });
});

test("a download that finished just as it was being left starts nothing", async () => {
  const { view, installing, downloading, progress, calls, held } =
    await beginLocalModel("/tmp/leave-finished");
  await act(async () => installing.resolve());
  await progress(4_900_000_000);
  await userEvent.click(view.getByRole("button", { name: LEAVE }));
  held.unfinished = 0;
  await act(async () => downloading.resolve());
  await view.findByRole("heading", { name: "Connect your AI" });
  expect(calls("start_stack")).toEqual([]);
  expect(
    view.queryByRole("button", { name: "Delete the unfinished download" }),
  ).toBeNull();
});

test("a download that goes on inside a start can be left as well", async () => {
  const { view, installing, downloading, held, calls } =
    await beginLocalModel("/tmp/leave-start");
  await act(async () => installing.resolve());
  // The connection was lost for good, so the first attempt ends with a failure and Try again.
  await act(async () =>
    downloading.reject({ said: "The download paused.", detail: null }),
  );
  const starting = deferred<void>();
  held.start = () => starting.promise;
  await userEvent.click(await view.findByRole("button", { name: "Try again" }));
  const row = { step: "model", ok: true, running: true };
  await emitProgress({ ...row, detail: "Getting the model ready." });
  expect(view.queryByRole("button", { name: LEAVE })).toBeNull();
  await emitProgress({
    ...row,
    detail: "Downloading the model. This happens once.",
    downloadBytes: 3_000_000_000,
    downloadTotal: 5_000_000_000,
  });
  await userEvent.click(view.getByRole("button", { name: LEAVE }));
  expect(calls("local_model_cancel")).toHaveLength(1);
  await act(async () =>
    starting.reject({ said: "The download was stopped.", detail: null }),
  );
  await view.findByRole("heading", { name: "Connect your AI" });
  expect(view.queryByText("The download was stopped.")).toBeNull();
});

test("a model that is being started, not downloaded, does not offer to stop a download", async () => {
  const { view, installing, downloading, held } =
    await beginLocalModel("/tmp/no-download");
  held.start = () => new Promise(() => {});
  await act(async () => installing.resolve());
  await act(async () => downloading.resolve());
  await emitProgress({
    step: "model",
    ok: true,
    running: true,
    detail: "Starting the model. Reading it from disk can take up to a minute.",
  });
  expect(view.queryByRole("button", { name: LEAVE })).toBeNull();
  expect(view.queryByRole("button", { name: "Change the AI" })).toBeNull();
});

test("a download that could not be told to stop says so, and can be asked again", async () => {
  const { view, installing, progress, held } =
    await beginLocalModel("/tmp/leave-refused");
  held.cancel = async () => {
    throw { said: "ArkAgent could not stop the download.", detail: null };
  };
  await act(async () => installing.resolve());
  await progress(1_000_000_000);
  await userEvent.click(view.getByRole("button", { name: LEAVE }));
  expect(
    await view.findByText("ArkAgent could not stop the download."),
  ).toBeTruthy();
  expect(view.getByRole("button", { name: LEAVE })).toHaveProperty(
    "disabled",
    false,
  );
});

test("the AI is chosen first, and installing and starting then run by themselves", async () => {
  setupRootConfiguration("/tmp/ai-before-install", async () =>
    emptyConfiguration(),
  );
  const preparation = deferred<void>();
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation") return preparation.promise;
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  // One page for the AI: where it comes from, the key, and (behind Advanced) the framework.
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  expect(view.getByText("Step 1 of 2")).toBeTruthy();
  expect(view.getByText(/Agent framework: ArkAgent chooses/)).toBeTruthy();
  expect(installationCalls()).toEqual([]);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.type(view.getByLabelText("OpenAI API key"), "model-test-key");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  // Choosing began the install; nothing else is asked, and nothing is started before it is done.
  expect(view.getByText("Step 2 of 2")).toBeTruthy();
  expect(
    view.getByRole("heading", { name: "Getting ArkAgent ready" }),
  ).toBeTruthy();
  expect(installationCalls()).toEqual([
    {
      command: "prepare_installation",
      args: { root: "/tmp/ai-before-install", harness: { id: "langgraph" } },
    },
  ]);
  expect(view.queryByRole("button", { name: "Change the AI" })).toBeNull();
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );
  await act(async () => {
    for (const listener of progressListeners)
      listener({
        payload: {
          step: "dependencies",
          ok: true,
          detail: "Local runtime installed.",
        },
      });
  });
  await act(async () => preparation.resolve());
  // Installed, so it starts, with the answers given on the first page.
  await view.findByRole("button", { name: "Ask" });
  expect(getStartStackPayload()).toEqual({
    root: "/tmp/ai-before-install",
    harness: { id: "langgraph" },
    model: { provider: "openai", login: "api-key", apiKey: "model-test-key" },
  });
});

test("a failed start keeps the answers, says what failed, and starts again from the same page", async () => {
  setupRootConfiguration("/tmp/failed-start-keeps-answers", async () =>
    emptyConfiguration(),
  );
  const previous = invokeHandler;
  let starts = 0;
  invokeHandler = async (command, args) => {
    if (command === "start_stack" && ++starts === 1)
      throw { said: "A container did not start." };
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.type(view.getByLabelText("OpenAI API key"), "model-test-key");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  expect((await view.findByRole("alert")).textContent).toContain(
    "A container did not start.",
  );
  expect(
    view.getByRole("heading", { name: "ArkAgent is not ready yet" }),
  ).toBeTruthy();
  // Back to the one page: the answer is still in it, so nothing is asked a second time.
  await userEvent.click(view.getByRole("button", { name: "Change the AI" }));
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  expect(view.getByRole("radio", { name: /OpenAI/ })).toHaveProperty(
    "checked",
    true,
  );
  expect(view.getByLabelText("OpenAI API key")).toHaveProperty(
    "value",
    "model-test-key",
  );
  expect(view.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    false,
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  expect(await view.findByRole("button", { name: "Ask" })).toBeTruthy();
  expect(starts).toBe(2);
  // Installed once: a start that failed on a container does not distrust the installation.
  expect(installationCalls()).toHaveLength(1);
});

test("a failed installation starts nothing, keeps the answers, and retries by itself on Try again", async () => {
  setupRootConfiguration("/tmp/install-retry", async () =>
    emptyConfiguration(),
  );
  const previous = invokeHandler;
  let attempts = 0;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation") {
      if (++attempts === 1)
        throw {
          said: "The download was interrupted.",
          detail: "Synthetic network failure",
        };
      return null;
    }
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.type(view.getByLabelText("OpenAI API key"), "model-test-key");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  expect((await view.findByRole("alert")).textContent).toContain(
    "The download was interrupted.",
  );
  expect(
    view.getByRole("heading", { name: "ArkAgent is not ready yet" }),
  ).toBeTruthy();
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );
  await userEvent.click(view.getByRole("button", { name: "Try again" }));
  expect(await view.findByRole("button", { name: "Ask" })).toBeTruthy();
  expect(attempts).toBe(2);
  // The key typed on the first page was not asked for again.
  expect(getStartStackPayload().model).toMatchObject({
    apiKey: "model-test-key",
  });
});

test("provider sign-in can be retried on the page, and nothing is installed until Continue", async () => {
  setupRootConfiguration("/tmp/provider-retry", async () =>
    emptyConfiguration(),
  );
  const previous = invokeHandler;
  let signIns = 0;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation") return null;
    if (command === "providers")
      return [
        {
          id: "xai",
          name: "xAI",
          summary: "Use xAI",
          logins: ["oauth"],
          mark: null,
          caution: null,
        },
      ];
    if (command === "begin_model_oauth") {
      if (++signIns === 1) throw { said: "Sign-in was interrupted." };
      return {
        attemptId: "attempt-1",
        url: "https://sign-in.example",
        userCode: null,
      };
    }
    if (command === "plugin:opener|open_url") return null;
    if (command === "finish_model_oauth") return null;
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /xAI/ }));
  await userEvent.click(view.getByRole("button", { name: "Sign in with xAI" }));
  await view.findByText("Sign-in was interrupted.");
  await userEvent.click(view.getByRole("button", { name: "Sign in with xAI" }));
  await view.findByText(/Signed in to xAI/);
  expect(signIns).toBe(2);
  // The install waits for the person to finish answering.
  expect(installationCalls()).toHaveLength(0);
});

test("a start that finds assets missing is repaired by Try again, which installs again and then starts", async () => {
  setupRootConfiguration("/tmp/repair-installation", async () =>
    emptyConfiguration(),
  );
  const previous = invokeHandler;
  const repair = deferred<void>();
  let installations = 0;
  let starts = 0;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation")
      return ++installations === 1 ? null : repair.promise;
    if (command === "start_stack" && ++starts === 1)
      throw { said: "Return to Install and try again." };
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.type(view.getByLabelText("OpenAI API key"), "model-test-key");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByText("Return to Install and try again.");
  await userEvent.click(view.getByRole("button", { name: "Try again" }));
  // Held while the repair runs: the start has not been tried again yet.
  expect(starts).toBe(1);
  await act(async () => repair.resolve());
  expect(await view.findByRole("button", { name: "Ask" })).toBeTruthy();
  expect(installations).toBe(2);
  expect(starts).toBe(2);
});

test("changing the framework after an installation installs again for the new one", async () => {
  useBringYourOwnHarnessSetup();
  const previous = invokeHandler;
  let starts = 0;
  invokeHandler = async (command, args) => {
    if (command === "start_stack" && ++starts === 1)
      throw { said: "A container did not start." };
    return previous(command, args);
  };
  const view = await renderApp();
  await enterInstallation(view);
  await chooseProviderEndpointBesideTheFramework(view);
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByText("A container did not start.");
  await userEvent.click(view.getByRole("button", { name: "Change the AI" }));
  // Back on the one page, with the AI answers kept; the framework is changed here, not on a page of
  // its own.
  await userEvent.click(view.getByText(/Agent framework: ArkAgent chooses/));
  await userEvent.click(
    view.getByRole("radio", { name: /An agent you already run/ }),
  );
  await userEvent.type(
    view.getByLabelText("AG-UI endpoint"),
    "https://agent.example/ag-ui",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByRole("button", { name: "Ask" });
  expect(installationCalls()).toEqual([
    {
      command: "prepare_installation",
      args: { root: "/tmp/openbot-app-test", harness: { id: "langgraph" } },
    },
    {
      command: "prepare_installation",
      args: {
        root: "/tmp/openbot-app-test",
        harness: { id: "byo-url", agentUrl: "https://agent.example/ag-ui" },
      },
    },
  ]);
});

test.each([false, true])(
  "reopening a successful setup starts its saved root and connections without the wizard or Ask (Strict Mode=%s)",
  async (strictMode) => {
    const root = "/tmp/successful-setup-root";
    setupRootConfiguration("/tmp/default-root", async () => ({
      values: {},
      saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
      launch: { harness: { id: "mastra" } },
    }));
    const launch = deferred<void>();
    const previous = invokeHandler;
    invokeHandler = async (command, args) => {
      if (command === "selected_root") return root;
      if (command === "start_stack") return launch.promise;
      if (command === "show_openbot") return null;
      return previous(command, args);
    };
    const view = await renderApp(strictMode);
    expect(
      view.getByRole("heading", { name: "Getting ArkAgent ready" }),
    ).toBeTruthy();
    expect(
      view.getByText("Opening your workspace automatically…"),
    ).toBeTruthy();
    expect(
      view.queryByRole("heading", { name: "ArkAgent is stopped" }),
    ).toBeNull();
    expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
    await act(async () => launch.resolve());
    await waitFor(() =>
      expect(invokeCalls).toContainEqual({
        command: "show_openbot",
        args: { language: "en" },
      }),
    );
    expect(getStartStackPayload()).toEqual({
      root,
      harness: { id: "mastra" },
      model: { provider: "openai", login: "api-key", saved: true },
    });
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(1);
    expect(
      invokeCalls.some((call) =>
        /prepare_|sign_in|^providers$|^harnesses$|ask_the_bot/.test(
          call.command,
        ),
      ),
    ).toBe(false);
    expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
    expect(view.queryByRole("button", { name: "Ask" })).toBeNull();
  },
);

test("a failed automatic reopen offers recovery without retrying or installing", async () => {
  setupRootConfiguration("/tmp/reopen-failure", async () => ({
    ...savedOpenAiConfiguration(),
    saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
    launch: { harness: { id: "langgraph" } },
  }));
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "start_stack")
      throw { said: "Return to Install and try again." };
    return previous(command, args);
  };
  const view = await renderApp();
  expect((await view.findByRole("alert")).textContent).toContain(
    "Return to Install and try again.",
  );
  expect(
    invokeCalls.filter((call) => call.command === "start_stack"),
  ).toHaveLength(1);
  expect(installationCalls()).toHaveLength(0);
  // The start said the installation cannot be trusted, so it is repaired before it is started again.
  expect(view.getByRole("button", { name: "Start ArkAgent" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(
    view.getByRole("button", { name: "Repair installation" }),
  ).toBeTruthy();
  await userEvent.click(
    view.getByRole("button", { name: "Change installation" }),
  );
  // Installing is chosen on the one page, not on a page of its own.
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
});

test("after an upgrade, the new software is downloaded and started with no press (desk #73)", async () => {
  setupRootConfiguration("/tmp/updated-app", async () => ({
    ...savedOpenAiConfiguration(),
    saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
    launch: { harness: { id: "langgraph" } },
  }));
  const previous = invokeHandler;
  let starts = 0;
  invokeHandler = async (command, args) => {
    if (command === "start_stack" && ++starts === 1)
      throw {
        said: "ArkAgent was updated to v0.1.13. Choose Update and start to download its new software, once; your digital employees, conversations and keys stay as they are.",
      };
    return previous(command, args);
  };
  await renderApp();
  // Nobody presses Update and start: reopening after an upgrade does it, once.
  await waitFor(() => expect(starts).toBe(2));
  expect(installationCalls()).toHaveLength(1);
  // Installed again first, which is what fetches the new version, and then started.
  const commands = invokeCalls.map((call) => call.command);
  expect(commands).toContain("prepare_installation");
  expect(commands.lastIndexOf("prepare_installation")).toBeLessThan(
    commands.lastIndexOf("start_stack"),
  );
});

test("an upgrade whose download fails shows why and does not try again by itself", async () => {
  setupRootConfiguration("/tmp/updated-app-offline", async () => ({
    ...savedOpenAiConfiguration(),
    saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
    launch: { harness: { id: "langgraph" } },
  }));
  const previous = invokeHandler;
  let starts = 0;
  let prepares = 0;
  invokeHandler = async (command, args) => {
    if (command === "start_stack" && ++starts >= 1)
      throw {
        said: "ArkAgent was updated to v0.1.26. Choose Update and start to download its new software, once; your digital employees, conversations and keys stay as they are.",
      };
    if (command === "prepare_installation" && ++prepares >= 1)
      throw {
        said: "The new software could not be downloaded. Check the connection.",
      };
    return previous(command, args);
  };
  const view = await renderApp();
  expect((await view.findByRole("alert")).textContent).toContain(
    "could not be downloaded",
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  // Tried by itself once, and no more: the person decides when to try again.
  expect(prepares).toBe(1);
  expect(starts).toBe(1);
  // The same screen a pressed Update and start reaches when its download fails.
  expect(
    view.getByRole("heading", { name: "ArkAgent is not ready yet" }),
  ).toBeTruthy();
});

test("menu Stop retains the installed root for explicit Start without the wizard", async () => {
  const root = "/tmp/menu-stopped-installation";
  setupRootConfiguration(root, async () => ({
    ...savedOpenAiConfiguration(),
    saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
    launch: { harness: { id: "mastra" } },
    autoStart: false,
  }));
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "show_openbot") return null;
    return previous(command, args);
  };
  const view = await renderApp();
  expect(
    view.getByRole("heading", { name: "ArkAgent is stopped" }),
  ).toBeTruthy();
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );
  await userEvent.click(view.getByRole("button", { name: "Start ArkAgent" }));
  expect(getStartStackPayload()).toMatchObject({
    root,
    harness: { id: "mastra" },
  });
  expect(invokeCalls).toContainEqual({
    command: "show_openbot",
    args: { language: "en" },
  });
  expect(installationCalls()).toHaveLength(0);
  expect(view.queryByRole("button", { name: "Ask" })).toBeNull();
});

test("completed local installation resumes at the AI choice when it has never launched", async () => {
  setupRootConfiguration("/tmp/installed-before-signin", async () => ({
    ...emptyConfiguration(),
    installation: { harness: { id: "mastra" } },
  }));
  const view = await renderApp();
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
  expect(installationCalls()).toHaveLength(0);
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );
});

test.each(["model"])(
  "a runtime %s authentication notification focuses refresh without adopting the running app",
  async (connection) => {
    useInterruptedShutdownSetup();
    const previous = invokeHandler;
    invokeHandler = async (command, args) => {
      if (command === "last_failure")
        return { said: "Connection was refused.", connection };
      if (command === "already_running") return true;
      return previous(command, args);
    };
    const view = await renderApp();
    expect(
      view.getByRole("heading", { name: "Refresh your AI connection" }),
    ).toBeTruthy();
    expect(
      invokeCalls.some((call) =>
        ["start_stack", "show_openbot", "already_running"].includes(
          call.command,
        ),
      ),
    ).toBe(false);
    expect(installationCalls()).toHaveLength(0);
    expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
  },
);

test("an unavailable saved model connection opens only its refresh screen and returns to the existing app", async () => {
  const root = "/tmp/installed-refresh";
  setupRootConfiguration(root, async () => ({
    ...savedOpenAiConfiguration(),
    saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
    launch: { harness: { id: "mastra" } },
  }));
  const previous = invokeHandler;
  let starts = 0;
  invokeHandler = async (command, args) => {
    if (command === "start_stack" && starts++ === 0)
      throw {
        said: "That saved OpenAI API key is no longer available.",
        connection: "model",
      };
    if (command === "show_openbot") return null;
    return previous(command, args);
  };
  const view = await renderApp();
  expect(
    view.getByRole("heading", { name: "Refresh your AI connection" }),
  ).toBeTruthy();
  expect(view.getByRole("alert").textContent).toContain("no longer available");
  expect(view.queryByText(/Step \d of 3/)).toBeNull();
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
  await userEvent.type(
    view.getByLabelText("OpenAI API key"),
    "refreshed-provider-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await waitFor(() =>
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(2),
  );
  const startsMade = invokeCalls.filter(
    (call) => call.command === "start_stack",
  );
  expect(startsMade[1].args).toMatchObject({
    root,
    harness: { id: "mastra" },
    model: { apiKey: "refreshed-provider-key" },
  });
  expect(invokeCalls).toContainEqual({
    command: "show_openbot",
    args: { language: "en" },
  });
  expect(installationCalls()).toHaveLength(0);
  expect(view.queryByRole("button", { name: "Ask" })).toBeNull();
});

test("reopening a retained root waits for its saved setup without flashing the wizard", async () => {
  const root = "/tmp/reopen-pending-configuration";
  const configuration = deferred<ReturnType<typeof savedOpenAiConfiguration>>();
  setupRootConfiguration(root, async () => configuration.promise);
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "selected_root") return root;
    return previous(command, args);
  };
  const view = await renderApp();
  expect(
    view.getByRole("heading", { name: "Getting ArkAgent ready" }),
  ).toBeTruthy();
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
  await act(async () => configuration.resolve(savedOpenAiConfiguration()));
  // A retained folder with no successful launch still needs the setup screens.
  expect(await view.findByRole("button", { name: "Continue" })).toBeTruthy();
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );
});

function useInterruptedShutdownSetup() {
  const root = "/tmp/interrupted-shutdown-root";
  const notice = "ArkAgent had trouble shutting down last time.";
  setupRootConfiguration("/tmp/default-root", async () => ({
    values: {},
    saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
    launch: { harness: { id: "mastra" } },
  }));
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "selected_root") return root;
    if (command === "last_failure") return { said: notice };
    if (command === "show_openbot") return null;
    return previous(command, args);
  };
  return { root, notice };
}

test("an interrupted shutdown restores saved setup for explicit recovery", async () => {
  const { root, notice } = useInterruptedShutdownSetup();
  const view = await renderApp();
  expect(view.getByRole("alert").textContent).toContain(notice);
  expect(view.queryByRole("heading", { name: WELCOME }) !== null).toBe(false);
  expect(
    view.getByRole("heading", { name: "ArkAgent is stopped" }),
  ).toBeTruthy();
  const start = view.getByRole("button", { name: "Start ArkAgent" });
  expect(start).toHaveProperty("disabled", false);
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );

  await userEvent.click(start);

  expect(getStartStackPayload()).toEqual({
    root,
    harness: { id: "mastra" },
    model: { provider: "openai", login: "api-key", saved: true },
  });
  expect(
    invokeCalls.filter((call) => call.command === "start_stack"),
  ).toHaveLength(1);
  expect(
    invokeCalls.some((call) =>
      /prepare_|sign_in|^providers$|^harnesses$/.test(call.command),
    ),
  ).toBe(false);
  expect(view.queryByText(notice)).toBeNull();
  expect(invokeCalls).toContainEqual({
    command: "show_openbot",
    args: { language: "en" },
  });
  expect(view.queryByRole("button", { name: "Ask" }) !== null).toBe(false);
});

test.each(["model", "root"])(
  "changing the saved %s during recovery only repeats Ask for a different installation",
  async (changed) => {
    useInterruptedShutdownSetup();
    const view = await renderApp();
    const user = userEvent.setup({ document: view.container.ownerDocument });
    if (changed === "model") {
      await user.click(
        view.getByRole("button", { name: "Change AI connection" }),
      );
      await user.type(view.getByLabelText("OpenAI API key"), "new-model-key");
      await user.click(view.getByRole("button", { name: "Continue" }));
    } else if (changed === "root") {
      await user.click(
        view.getByRole("button", { name: "Change installation" }),
      );
      const input = view.getByLabelText("Installation folder");
      await user.clear(input);
      await user.type(input, "/tmp/changed-recovery-root");
      await user.click(view.getByRole("button", { name: "Continue" }));
      // A different folder is installed first, and then it starts.
      await view.findByRole("button", { name: "Ask" });
    }

    expect(getStartStackPayload()).toMatchObject(
      changed === "root"
        ? { root: "/tmp/changed-recovery-root" }
        : { model: { apiKey: "new-model-key" } },
    );
    expect(invokeCalls.some((call) => call.command === "show_openbot")).toBe(
      changed !== "root",
    );
    expect(view.queryByRole("button", { name: "Ask" }) !== null).toBe(
      changed === "root",
    );
  },
);

test.each(["supervisor", "windows"])(
  "automatic reopen respects the existing %s blocker",
  async (blocker) => {
    setupRootConfiguration("/tmp/reopen-blocked", async () => ({
      ...savedOpenAiConfiguration(),
      saved: { ...savedOpenAiConfiguration().saved, model: "open-ai-api-key" },
      launch: { harness: { id: "langgraph" } },
    }));
    const previous = invokeHandler;
    invokeHandler = async (command, args) => {
      if (blocker === "supervisor" && command === "last_failure")
        return { said: "The supervisor stopped retrying." };
      if (blocker === "windows" && command === "windows_blocker")
        return "wsl-absent";
      if (command === "windows_blocker_instruction")
        return "Install WSL before continuing.";
      return previous(command, args);
    };
    const view = await renderApp();
    await waitFor(() =>
      expect(
        invokeCalls.some((call) => call.command === "already_running"),
      ).toBe(true),
    );
    expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
      false,
    );
    expect(installationCalls()).toHaveLength(0);
    expect(
      view.getByText(
        blocker === "supervisor"
          ? "The supervisor stopped retrying."
          : "Install WSL before continuing.",
      ),
    ).toBeTruthy();
  },
);

test("setup reports nothing about the person to anyone, whatever they choose", async () => {
  useCompatibleEndpointSetup({});
  const privateUrl = "https://private-model.example/v1";
  const privateKey = "synthetic-secret-endpoint-key";
  const view = await enterCompatibleEndpoint(privateUrl, privateKey);
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByRole("button", { name: "Ask" });
  // No command the window sends is a usage report, and none of what was typed went anywhere but the
  // commands that set the stack up.
  expect(
    invokeCalls.filter((call) =>
      /telemetry|setup_event|analytics/i.test(call.command),
    ),
  ).toEqual([]);
  // And there is no wording promising or asking about it.
  expect(view.queryByRole("checkbox")).toBeNull();
  expect(view.queryByText(/telemetry|usage data|analytics/i)).toBeNull();
});

type StartStackPayload = {
  root?: unknown;
  harness?: unknown;
  model: {
    provider?: unknown;
    login?: unknown;
    apiKey?: unknown;
    baseUrl?: unknown;
    containerBaseUrl?: unknown;
    model?: unknown;
    saved?: unknown;
  };
};

function isStartStackPayload(value: unknown): value is StartStackPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    "model" in value &&
    typeof value.model === "object" &&
    value.model !== null
  );
}

function getStartStackPayload() {
  const args = invokeCalls.find((call) => call.command === "start_stack")?.args;
  if (!isStartStackPayload(args)) {
    throw new Error("start_stack payload was not captured");
  }
  return args;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function savedOpenAiConfiguration() {
  return {
    values: {},
    saved: {
      modelApiKeys: { openai: true, anthropic: false },
      modelSessions: { openai: false, anthropic: false },
    },
  };
}

function emptyConfiguration() {
  return {
    values: {},
    saved: {
      modelApiKeys: { openai: false, anthropic: false },
      modelSessions: { openai: false, anthropic: false },
    },
  };
}

test("leftover database recovery requires confirmation and keeps setup ready to retry", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  const reset = deferred<void>();
  let starts = 0;
  invokeHandler = async (command, args) => {
    if (command === "start_stack" && ++starts === 1)
      throw {
        said: "A previous ArkAgent database remains without its encryption key.",
        database_reset: "fixture_postgres-data",
      };
    if (command === "reset_leftover_database") return reset.promise;
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  const resets = () =>
    invokeCalls.filter((call) => call.command === "reset_leftover_database");
  await userEvent.click(
    await view.findByRole("button", { name: "Reset leftover database" }),
  );
  expect(view.getByText(/permanently deletes/)).toBeTruthy();
  expect(resets()).toHaveLength(0);
  await userEvent.click(view.getByRole("button", { name: "Keep saved data" }));
  expect(resets()).toHaveLength(0);
  expect(view.queryByRole("button", { name: "Delete saved data" })).toBeNull();
  await userEvent.click(
    view.getByRole("button", { name: "Reset leftover database" }),
  );
  await userEvent.click(
    view.getByRole("button", { name: "Delete saved data" }),
  );
  expect(resets()).toEqual([
    {
      command: "reset_leftover_database",
      args: {
        root: "/tmp/openbot-app-test",
        volume: "fixture_postgres-data",
        confirmed: true,
      },
    },
  ]);
  expect(
    view.getByRole("button", { name: "Deleting saved data…" }),
  ).toHaveProperty("disabled", true);
  expect(view.getByRole("button", { name: "Try again" })).toHaveProperty(
    "disabled",
    true,
  );
  await act(async () => reset.resolve());
  expect(
    view.queryByRole("button", { name: "Reset leftover database" }),
  ).toBeNull();
  expect(view.queryByRole("alert")).toBeNull();
  expect(starts).toBe(1);
  await userEvent.click(view.getByRole("button", { name: "Try again" }));
  await view.findByRole("button", { name: "Ask" });
  expect(installationCalls()).toHaveLength(1);
});

const LEFT_BEHIND = {
  said: "An earlier set-up on this computer was closed before it finished, and what it left is in the way. ArkAgent can clear it and go on.",
  detail: "Error: openbot already exists on hypervisor",
  leftover_machine: "found",
};

test("what an unfinished set-up left is cleared only after a yes, with a copy, and set-up goes on by itself", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  const repaired = deferred<{ copy: string | null }>();
  let installs = 0;
  let tries = 0;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation" && ++installs === 1)
      throw LEFT_BEHIND;
    if (command === "repair_leftover_machine") return repaired.promise;
    if (command === "delete_machine_copy") {
      if (++tries === 1) throw { said: "The copy is in use." };
      return null;
    }
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  const repairs = () =>
    invokeCalls.filter((call) => call.command === "repair_leftover_machine");
  await userEvent.click(await view.findByRole("button", { name: "Repair" }));
  // It may be somebody's work, and the page says so before anything happens.
  expect(view.getByText(/chats and digital employees/)).toBeTruthy();
  expect(view.getByText(/keeps a copy/)).toBeTruthy();
  expect(repairs()).toHaveLength(0);
  await userEvent.click(
    view.getByRole("button", { name: "Leave it as it is" }),
  );
  expect(repairs()).toHaveLength(0);
  await userEvent.click(view.getByRole("button", { name: "Repair" }));
  await userEvent.click(
    view.getByRole("button", { name: "Keep a copy and clear it" }),
  );
  expect(repairs()).toEqual([
    {
      command: "repair_leftover_machine",
      args: { confirmed: true, withoutCopy: false },
    },
  ]);
  expect(view.getByRole("button", { name: "Clearing it…" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(installs).toBe(1);
  await act(async () => repaired.resolve({ copy: "C:\\copies\\kept.tar" }));
  await view.findByRole("button", { name: "Ask" });
  expect(installs).toBe(2);
  // Where it is, what is in it, and a way to be rid of it: asked once more, and only that file.
  expect(view.getByText(/C:\\copies\\kept\.tar/)).toBeTruthy();
  expect(
    view.getByText(
      /This copy is not protected and may hold your chats and sign-ins\./,
    ),
  ).toBeTruthy();
  const deletions = () =>
    invokeCalls.filter((call) => call.command === "delete_machine_copy");
  await userEvent.click(view.getByRole("button", { name: "Delete this copy" }));
  await userEvent.click(view.getByRole("button", { name: "Keep it" }));
  expect(deletions()).toHaveLength(0);
  await userEvent.click(view.getByRole("button", { name: "Delete this copy" }));
  await userEvent.click(
    view.getByRole("button", { name: "Delete it for good" }),
  );
  expect(await view.findByText(/copy is in use/)).toBeTruthy();
  expect(view.getByText(/C:\\copies\\kept\.tar/)).toBeTruthy();
  await userEvent.click(
    view.getByRole("button", { name: "Delete it for good" }),
  );
  await waitFor(() =>
    expect(view.queryByText(/C:\\copies\\kept\.tar/)).toBeNull(),
  );
  expect(deletions().map((call) => call.args)).toEqual([
    { copy: "C:\\copies\\kept.tar" },
    { copy: "C:\\copies\\kept.tar" },
  ]);
});

test("a copy an earlier repair kept is still shown when ArkAgent is opened again", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  invokeHandler = async (command, args) =>
    command === "kept_machine_copy"
      ? "C:\\copies\\older.tar"
      : previous(command, args);
  const view = await renderApp();
  await enterInstallation(view);
  expect(await view.findByText(/C:\\copies\\older\.tar/)).toBeTruthy();
  expect(view.getByRole("button", { name: "Delete this copy" })).toBeTruthy();
});

test("where set-up has finished before, support comes first and the repair second", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation")
      throw { ...LEFT_BEHIND, set_up_before: true };
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  const support = await view.findByRole("button", {
    name: "Contact support first",
  });
  expect(support.className).toBe("");
  expect(view.getByText(/has worked on this computer before/)).toBeTruthy();
  expect(view.queryByRole("button", { name: "Repair" })).toBeNull();
  expect(
    view.getByRole("button", { name: "Repair without support" }).className,
  ).toBe("quiet");
  await userEvent.click(support);
  expect(view.getByText(/support@blackark\.uk/)).toBeTruthy();
  // The repair is still there, with the same questions.
  await userEvent.click(
    view.getByRole("button", { name: "Repair without support" }),
  );
  expect(
    view.getByRole("button", { name: "Keep a copy and clear it" }),
  ).toBeTruthy();
  expect(
    invokeCalls.filter((call) => call.command === "repair_leftover_machine"),
  ).toHaveLength(0);
});

test("without room for a copy nothing is deleted until the person says yes to that as well", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  let installs = 0;
  const asked: unknown[] = [];
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation" && ++installs === 1)
      throw LEFT_BEHIND;
    if (command === "repair_leftover_machine") {
      asked.push(args);
      if (asked.length === 1)
        throw {
          said: "There is not enough free disk space to keep a copy. Nothing was deleted.",
          leftover_machine: "copy-failed",
        };
      return { copy: null };
    }
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await userEvent.click(await view.findByRole("button", { name: "Repair" }));
  await userEvent.click(
    view.getByRole("button", { name: "Keep a copy and clear it" }),
  );
  expect(await view.findByText(/not enough free disk space/)).toBeTruthy();
  expect(installs).toBe(1);
  // Back at the start: one more yes, to something that now says it cannot be undone.
  await userEvent.click(view.getByRole("button", { name: "Repair" }));
  expect(view.getByText(/cannot be undone/)).toBeTruthy();
  expect(asked).toHaveLength(1);
  await userEvent.click(
    view.getByRole("button", { name: "Delete it without a copy" }),
  );
  await view.findByRole("button", { name: "Ask" });
  expect(asked).toEqual([
    { confirmed: true, withoutCopy: false },
    { confirmed: true, withoutCopy: true },
  ]);
  expect(view.queryByText(/A copy of/)).toBeNull();
});

test("a repair that is refused says why, and other failures offer none", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation") throw LEFT_BEHIND;
    if (command === "repair_leftover_machine")
      throw {
        said: "The engine knows this machine after all, so there is nothing to clear. Try again. Nothing was deleted.",
      };
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await userEvent.click(await view.findByRole("button", { name: "Repair" }));
  await userEvent.click(
    view.getByRole("button", { name: "Keep a copy and clear it" }),
  );
  expect(await view.findByText(/nothing to clear/)).toBeTruthy();
  expect(view.queryByRole("button", { name: "Repair" })).toBeNull();
  expect(view.getByRole("button", { name: "Try again" })).toHaveProperty(
    "disabled",
    false,
  );
});

test("the window says that ArkAgent is closing while one step finishes", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  const installing = deferred<null>();
  invokeHandler = async (command, args) =>
    command === "prepare_installation"
      ? installing.promise
      : previous(command, args);
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await act(async () => {
    const payload = {
      step: "quit",
      ok: true,
      running: true,
      detail: "Finishing one step of the set-up first.",
    };
    for (const listener of progressListeners) listener({ payload });
  });
  expect(view.getByText("Closing ArkAgent")).toBeTruthy();
  await act(async () => installing.resolve(null));
  await view.findByRole("button", { name: "Ask" });
});

test("database recovery failure is shown without restarting services", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "start_stack")
      throw {
        said: "A previous database remains.",
        database_reset: "fixture_postgres-data",
      };
    if (command === "reset_leftover_database")
      throw {
        said: "The database is still in use. Close the other ArkAgent installation first.",
      };
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://model.example/v1",
    "synthetic-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await userEvent.click(
    await view.findByRole("button", { name: "Reset leftover database" }),
  );
  await userEvent.click(
    view.getByRole("button", { name: "Delete saved data" }),
  );
  expect(await view.findByText(/database is still in use/)).toBeTruthy();
  expect(
    invokeCalls.filter((call) => call.command === "start_stack"),
  ).toHaveLength(1);
  expect(view.getByRole("button", { name: "Try again" })).toHaveProperty(
    "disabled",
    false,
  );
});

function setupRootConfiguration(
  rootA: string,
  loadConfiguration: (root: string) => Promise<unknown>,
) {
  invokeHandler = async (command, args) => {
    if (command === "prepare_installation") return null;
    if (command === "detect_engine") {
      return {
        engine: "docker",
        responding: true,
        engine_socket: null,
        detail: "Docker is answering.",
      };
    }
    if (command === "default_root") return rootA;
    if (command === "selected_root") return null;
    if (command === "already_configured") {
      if (
        typeof args !== "object" ||
        args === null ||
        !("root" in args) ||
        typeof args.root !== "string"
      ) {
        throw new Error("already_configured requires a root");
      }
      return loadConfiguration(args.root);
    }
    if (command === "already_running") return false;
    if (command === "windows_blocker") return null;
    if (command === "last_failure") return null;
    if (command === "harnesses") {
      return [
        {
          id: "langgraph",
          name: "LangGraph",
          summary: "Default digital employee",
          image: null,
          health_path: null,
          credential: "any-provider",
          maintainer: "first-party",
          mark: null,
          port: 8000,
        },
      ];
    }
    if (command === "providers") {
      return [
        {
          id: "openai",
          name: "OpenAI",
          summary: "Use OpenAI.",
          logins: ["api-key"],
          mark: null,
          caution: null,
        },
      ];
    }
    if (command === "start_stack") return null;
    throw new Error(`unexpected command ${command}`);
  };
}

test("Windows detection failure blocks setup and displays its diagnostic", async () => {
  setupRootConfiguration("/tmp/openbot-windows-detection-test", async () =>
    emptyConfiguration(),
  );
  const setupHandler = invokeHandler;
  const problem = {
    said: "ArkAgent could not check Windows virtualization support.",
    detail: "powershell exited with 17: synthetic CIM access denied",
  };
  invokeHandler = async (command, args) => {
    if (command === "windows_blocker") throw problem;
    return setupHandler(command, args);
  };

  const view = await renderApp();
  const alert = await view.findByRole("alert");
  expect(alert.textContent).toContain(problem.said);
  await userEvent.click(view.getByText("Technical details"));
  expect(alert.textContent).toContain(problem.detail);
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
  expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
  expect(
    view.queryByText(/firmware settings|wsl --install|wsl --update/),
  ).toBeNull();
  expect(
    invokeCalls.some((call) => call.command === "windows_blocker_instruction"),
  ).toBe(false);
});

test("a failed Windows blocker instruction is visible instead of an empty blocker", async () => {
  setupRootConfiguration("/tmp/openbot-windows-detection-test", async () =>
    emptyConfiguration(),
  );
  const setupHandler = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "windows_blocker") return "wsl-absent";
    if (command === "windows_blocker_instruction") {
      throw { said: "The blocker instruction could not be read." };
    }
    return setupHandler(command, args);
  };
  const view = await renderApp();
  expect((await view.findByRole("alert")).textContent).toContain(
    "The blocker instruction could not be read.",
  );
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
});

test("a successfully detected missing WSL feature keeps its setup instruction", async () => {
  setupRootConfiguration("/tmp/openbot-windows-detection-test", async () =>
    emptyConfiguration(),
  );
  const setupHandler = invokeHandler;
  const instruction =
    "Run wsl --install, restart Windows, and start ArkAgent again.";
  invokeHandler = async (command, args) => {
    if (command === "windows_blocker") return "wsl-absent";
    if (command === "windows_blocker_instruction") return instruction;
    return setupHandler(command, args);
  };
  const view = await renderApp();
  expect(await view.findByText(instruction)).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
});

test("disabled Virtual Machine Platform displays its feature-specific fix and blocks setup", async () => {
  setupRootConfiguration("/tmp/openbot-vmp-detection-test", async () =>
    emptyConfiguration(),
  );
  const setupHandler = invokeHandler;
  const instruction =
    "Virtual Machine Platform is switched off. Open Windows Terminal or PowerShell as an administrator, run `dism.exe /online /enable-feature /featurename:VirtualMachinePlatform /all /norestart`, restart Windows, and start ArkAgent again.";
  invokeHandler = async (command, args) => {
    if (command === "windows_blocker")
      return "virtual-machine-platform-disabled";
    if (command === "windows_blocker_instruction") {
      expect(args).toEqual({ blocker: "virtual-machine-platform-disabled" });
      return instruction;
    }
    return setupHandler(command, args);
  };
  const view = await renderApp();
  expect(await view.findByText(instruction)).toBeTruthy();
  expect(
    view.getByRole("heading", {
      name: "Virtual Machine Platform is switched off",
    }),
  ).toBeTruthy();
  expect(view.queryByRole("alert")).toBeNull();
  expect(view.queryByRole("heading", { name: WELCOME })).toBeNull();
  expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
  expect(
    invokeCalls.some((call) =>
      ["prepare_installation", "prepare_engine", "start_stack"].includes(
        call.command,
      ),
    ),
  ).toBe(false);
});

type ExistingConfigurationValues = {
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_BASE_URL?: string;
};

function useCompatibleEndpointSetup(
  existingValues: ExistingConfigurationValues,
) {
  invokeHandler = async (command) => {
    if (command === "prepare_installation") return null;
    if (command === "detect_engine") {
      return {
        engine: "docker",
        responding: true,
        engine_socket: null,
        detail: "Docker is answering.",
      };
    }
    if (command === "default_root") return "/tmp/openbot-app-test";
    if (command === "already_configured") {
      return {
        values: existingValues,
        saved: {
          modelApiKeys: { openai: true, anthropic: false },
          modelSessions: { openai: false, anthropic: false },
        },
      };
    }
    if (command === "already_running") return false;
    if (command === "windows_blocker") return null;
    if (command === "last_failure") return null;
    if (command === "harnesses") {
      return [
        {
          id: "langgraph",
          name: "LangGraph",
          summary: "Default digital employee",
          image: null,
          health_path: null,
          credential: "any-provider",
          maintainer: "first-party",
          mark: null,
          port: 8000,
        },
      ];
    }
    if (command === "providers") {
      return [
        {
          id: "openai-compatible",
          name: "OpenAI-compatible",
          summary: "Use your own endpoint.",
          logins: ["endpoint"],
          mark: null,
          caution: null,
        },
      ];
    }
    if (command === "start_stack") return null;
    throw new Error(`unexpected command ${command}`);
  };
}

async function enterCompatibleEndpoint(
  baseUrl: string,
  endpointKey = "",
  containerBaseUrl = "",
) {
  const view = await renderApp();

  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  await completeInstallation(view);
  await userEvent.click(
    await view.findByRole("radio", { name: /OpenAI-compatible/ }),
  );
  await userEvent.type(view.getByLabelText("Base URL"), baseUrl);
  if (containerBaseUrl) {
    await userEvent.type(
      view.getByLabelText("Container Base URL, if different"),
      containerBaseUrl,
    );
  }
  await userEvent.type(view.getByLabelText("Model name"), "local-model");
  if (endpointKey) {
    await userEvent.type(
      view.getByLabelText("API key, if the endpoint needs one"),
      endpointKey,
    );
  }
  return view;
}

async function startWithCompatibleEndpoint(
  endpointKey = "",
  baseUrl = "https://models.example/v1",
  containerBaseUrl = "",
) {
  const view = await enterCompatibleEndpoint(
    baseUrl,
    endpointKey,
    containerBaseUrl,
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
}

function useSavedCompatibleEndpointSetup(
  baseUrl = "https://models.example/v1",
  model = "saved-model",
  keyed = true,
  savedModel = "compatible-endpoint",
  containerBaseUrl: string | undefined = undefined,
) {
  useCompatibleEndpointSetup({});
  const setupHandler = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "already_configured") {
      return {
        values: {
          OPENAI_BASE_URL: baseUrl,
          ...(containerBaseUrl === undefined
            ? {}
            : { OPENAI_CONTAINER_BASE_URL: containerBaseUrl }),
          BOT_MODEL: model,
        },
        saved: {
          model: savedModel,
          modelApiKeys: { compatible: keyed },
          modelSessions: {},
        },
      };
    }
    return setupHandler(command, args);
  };
}

test.each([true, false])(
  "saved compatible endpoint reaches Start with scoped public fields (keyed=%s)",
  async (keyed) => {
    useSavedCompatibleEndpointSetup(undefined, undefined, keyed);
    const view = await renderApp();
    await userEvent.click(view.getByRole("button", { name: "Continue" }));
    await completeInstallation(view);
    expect(view.getByLabelText("Base URL")).toHaveProperty(
      "value",
      "https://models.example/v1",
    );
    expect(view.getByLabelText("Model name")).toHaveProperty(
      "value",
      "saved-model",
    );
    expect(
      view.getByLabelText("API key, if the endpoint needs one"),
    ).toHaveProperty("value", "");
    await userEvent.click(view.getByRole("button", { name: "Continue" }));
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(1);
    expect(getStartStackPayload()).toEqual({
      root: "/tmp/openbot-app-test",
      harness: { id: "langgraph" },
      model: {
        provider: "openai-compatible",
        login: "endpoint",
        baseUrl: "https://models.example/v1",
        model: "saved-model",
        ...(keyed ? { saved: true } : {}),
      },
    });
  },
);

test.each([
  ["", "saved-model"],
  ["https://models.example/v1", ""],
  ["https://models.example/v1", "   "],
  ["ftp://models.example/v1", "saved-model"],
  ["https://", "saved-model"],
])(
  "incomplete saved endpoint stays on the provider screen (%s, %s)",
  async (baseUrl, model) => {
    useSavedCompatibleEndpointSetup(baseUrl, model);
    const view = await renderApp();
    await userEvent.click(view.getByRole("button", { name: "Continue" }));
    await completeInstallation(view);
    expect(view.getByRole("button", { name: "Continue" })).toHaveProperty(
      "disabled",
      true,
    );
    await userEvent.click(view.getByRole("button", { name: "Continue" }));
    expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
    expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
      false,
    );
  },
);

test("an unsupported saved model kind does not become a startable endpoint", async () => {
  useSavedCompatibleEndpointSetup(
    undefined,
    undefined,
    true,
    "unsupported-model",
  );
  const view = await renderApp();
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await completeInstallation(view);
  expect(view.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
  expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
    false,
  );
});

test("Change the model after an Ask failure stops the stack and reaches the provider picker", async () => {
  invokeHandler = async (command) => {
    if (command === "prepare_installation") return null;
    if (command === "detect_engine") {
      return {
        engine: "docker",
        responding: true,
        engine_socket: null,
        detail: "Docker is answering.",
      };
    }
    if (command === "default_root") return "/tmp/openbot-app-test";
    if (command === "already_configured") {
      return {
        values: {
          OPENAI_API_KEY: "sk-test",
        },
        saved: {
          modelApiKeys: { openai: true, anthropic: false },
          modelSessions: { openai: false, anthropic: false },
        },
      };
    }
    if (command === "already_running") return false;
    if (command === "windows_blocker") return null;
    if (command === "last_failure") return null;
    if (command === "harnesses") {
      return [
        {
          id: "langgraph",
          name: "LangGraph",
          summary: "Default digital employee",
          image: null,
          health_path: null,
          credential: "any-provider",
          maintainer: "first-party",
          mark: null,
          port: 8000,
        },
      ];
    }
    if (command === "providers") {
      return [
        {
          id: "openai",
          name: "OpenAI",
          summary: "Use OpenAI.",
          logins: ["api-key"],
          mark: null,
          caution: null,
        },
      ];
    }
    if (command === "start_stack") return null;
    if (command === "ask_the_bot") {
      throw { said: "The model could not answer.", detail: "401" };
    }
    if (command === "stop_stack") return null;
    throw new Error(`unexpected command ${command}`);
  };

  const view = await renderApp();

  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  await completeInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await userEvent.click(await view.findByRole("button", { name: "Ask" }));
  await userEvent.click(
    await view.findByRole("button", { name: "Change the model" }),
  );

  await waitFor(() =>
    expect(invokeCalls.some((call) => call.command === "stop_stack")).toBe(
      true,
    ),
  );
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  expect(view.getByRole("radio", { name: /OpenAI/ })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Stop ArkAgent" })).toBeNull();
});

test("mount navigates to ArkAgent only when the selected root is already owned and running", async () => {
  const root = "/tmp/openbot-owned-running-root";
  setupRootConfiguration(root, async () => emptyConfiguration());
  const setupHandler = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "already_running") {
      expect(args).toEqual({ root });
      return true;
    }
    return setupHandler(command, args);
  };

  await renderApp();
  await waitFor(() =>
    expect(invokeCalls).toContainEqual({
      command: "show_openbot",
      args: { language: "en" },
    }),
  );
});

test("mount leaves setup visible when the shared port answers without selected root ownership", async () => {
  const root = "/tmp/openbot-unowned-running-root";
  setupRootConfiguration(root, async () => emptyConfiguration());

  const view = await renderApp();

  expect(await view.findByRole("button", { name: "Continue" })).toBeTruthy();
  expect(invokeCalls.some((call) => call.command === "show_openbot")).toBe(
    false,
  );
});

for (const staleProbe of [false, true]) {
  test(`recovery mount keeps setup available after ${staleProbe ? "a stale positive" : "a negative"} adoption probe`, async () => {
    setupRootConfiguration("/tmp/openbot-worker-recovery", async () =>
      emptyConfiguration(),
    );
    const setupHandler = invokeHandler;
    const failure = {
      said: "Part of ArkAgent (worker) stopped and could not be started again. Try starting ArkAgent once more.",
    };
    invokeHandler = async (command, args) => {
      if (command === "already_running") return staleProbe;
      if (command === "last_failure") return failure;
      if (command === "show_openbot") throw failure;
      return setupHandler(command, args);
    };
    const view = await renderApp();
    await waitFor(() =>
      expect(
        invokeCalls.some((call) => call.command === "already_running"),
      ).toBe(true),
    );
    if (staleProbe) {
      await waitFor(() =>
        expect(
          invokeCalls.some((call) => call.command === "show_openbot"),
        ).toBe(true),
      );
    }
    expect(view.getByRole("button", { name: "Continue" })).toBeTruthy();
    expect(view.getByRole("alert").textContent).toContain(failure.said);
    expect(view.queryByRole("button", { name: "Stop ArkAgent" })).toBeNull();
  });
}

test("saved credentials start ArkAgent without raw protected secrets on mount", async () => {
  invokeHandler = async (command) => {
    if (command === "prepare_installation") return null;
    if (command === "detect_engine") {
      return {
        engine: "docker",
        responding: true,
        engine_socket: null,
        detail: "Docker is answering.",
      };
    }
    if (command === "default_root") return "/tmp/openbot-app-test";
    if (command === "already_configured") {
      return {
        values: {},
        saved: {
          modelApiKeys: { openai: true, anthropic: false },
          modelSessions: { openai: false, anthropic: false },
        },
      };
    }
    if (command === "already_running") return false;
    if (command === "windows_blocker") return null;
    if (command === "last_failure") return null;
    if (command === "harnesses") {
      return [
        {
          id: "langgraph",
          name: "LangGraph",
          summary: "Default digital employee",
          image: null,
          health_path: null,
          credential: "any-provider",
          maintainer: "first-party",
          mark: null,
          port: 8000,
        },
      ];
    }
    if (command === "providers") {
      return [
        {
          id: "openai",
          name: "OpenAI",
          summary: "Use OpenAI.",
          logins: ["api-key"],
          mark: null,
          caution: null,
        },
      ];
    }
    if (command === "start_stack") return null;
    throw new Error(`unexpected command ${command}`);
  };

  const view = await renderApp();

  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  await completeInstallation(view);
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.click(view.getByRole("button", { name: "Continue" }));

  await waitFor(() =>
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(1),
  );
  // The saved key is named, never carried: the window never held it.
  expect(getStartStackPayload().model).toMatchObject({ saved: true });
  expect(JSON.stringify(getStartStackPayload())).not.toMatch(/sk-/);
  expect(
    invokeCalls.filter((call) => call.command === "already_configured"),
  ).toHaveLength(1);
});

async function chooseModelAfterRootEdit(
  view: Awaited<ReturnType<typeof renderApp>>,
  apiKey?: string,
) {
  expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  const field = view.queryByLabelText(
    "OpenAI API key",
  ) as HTMLInputElement | null;
  // The page is the same one the key was typed on before the folder was edited, so it may be there already.
  if (apiKey && field && field.value !== apiKey)
    await userEvent.type(field, apiKey);
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByRole("button", { name: "Ask" });
}

test("root edits reload saved configuration for that root and ignore stale saved responses", async () => {
  const rootA = "/tmp/openbot-root-a";
  const rootB = "/tmp/openbot-root-b";
  const rootC = "/tmp/openbot-root-c";
  const savedForRootA = deferred<ReturnType<typeof savedOpenAiConfiguration>>();
  const emptyForRootB = deferred<ReturnType<typeof emptyConfiguration>>();
  const savedForRootC = deferred<ReturnType<typeof savedOpenAiConfiguration>>();

  setupRootConfiguration(rootA, async (requestedRoot) => {
    if (requestedRoot === rootA) return savedForRootA.promise;
    if (requestedRoot === rootB) return emptyForRootB.promise;
    if (requestedRoot === rootC) return savedForRootC.promise;
    throw new Error(`unexpected already_configured root ${requestedRoot}`);
  });

  const view = await renderApp();
  await act(async () => {
    savedForRootA.resolve(savedOpenAiConfiguration());
  });

  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  expect(view.getByText(/A saved OpenAI API key will be used/)).toBeTruthy();
  // The folder is changed on the same page, under Advanced, and the old folder's saved key stops being
  // promised the moment it is.
  const rootField = view.getByLabelText("Installation folder");
  const user = userEvent.setup({
    document: view.container.ownerDocument,
  });
  await user.clear(rootField);
  await user.type(rootField, rootB);
  await act(async () => {
    rootField.blur();
  });

  await waitFor(() =>
    expect(
      invokeCalls.filter((call) => call.command === "already_configured"),
    ).toContainEqual({ command: "already_configured", args: { root: rootB } }),
  );
  expect(view.queryByText(/A saved OpenAI API key will be used/)).toBeNull();
  expect(view.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    true,
  );

  await user.clear(rootField);
  await user.type(rootField, rootC);
  await act(async () => {
    rootField.blur();
  });

  await waitFor(() =>
    expect(
      invokeCalls.filter((call) => call.command === "already_configured"),
    ).toContainEqual({ command: "already_configured", args: { root: rootC } }),
  );
  await act(async () => {
    emptyForRootB.resolve(emptyConfiguration());
  });
  expect(view.queryByText(/A saved OpenAI API key will be used/)).toBeNull();

  await act(async () => {
    savedForRootC.resolve(savedOpenAiConfiguration());
  });
  await chooseModelAfterRootEdit(view);

  expect(getStartStackPayload()).toMatchObject({
    root: rootC,
    model: {
      provider: "openai",
      login: "api-key",
      saved: true,
    },
  });
});

test("same-process setup remount prefers the retained selected root", async () => {
  const rootA = "/tmp/openbot-default-root";
  const rootB = "/tmp/openbot-retained-root";
  setupRootConfiguration(rootA, async (requestedRoot) => {
    if (requestedRoot !== rootB)
      throw new Error(`unexpected already_configured root ${requestedRoot}`);
    return savedOpenAiConfiguration();
  });
  const setupHandler = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "selected_root") return rootB;
    return setupHandler(command, args);
  };

  const view = await renderApp();
  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  expect(view.getByLabelText("Installation folder")).toHaveProperty(
    "value",
    rootB,
  );
  await userEvent.click(await view.findByRole("radio", { name: /OpenAI/ }));
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByRole("button", { name: "Ask" });

  expect(
    invokeCalls.filter((call) => call.command === "already_configured"),
  ).toEqual([{ command: "already_configured", args: { root: rootB } }]);
  expect(getStartStackPayload().root).toBe(rootB);
});

test.each([
  {
    name: "initial folder reload",
    pendingRoot: "a",
    finalRoot: "b",
    savedModel: false,
  },
  {
    name: "blur-started load",
    pendingRoot: "b",
    finalRoot: "c",
    savedModel: true,
  },
  {
    name: "away-and-back edit",
    pendingRoot: "a",
    finalRoot: "a",
    savedModel: false,
  },
])(
  "root edits invalidate the $name before blur",
  async ({ pendingRoot, finalRoot, savedModel }) => {
    const rootA = "/tmp/openbot-root-a";
    const rootB = "/tmp/openbot-root-b";
    const currentRoot = `/tmp/openbot-root-${finalRoot}`;
    const requests: Array<{
      root: string;
      response: Deferred<ReturnType<typeof savedOpenAiConfiguration>>;
    }> = [];
    setupRootConfiguration(rootA, async (root) => {
      const response = deferred<ReturnType<typeof savedOpenAiConfiguration>>();
      requests.push({ root, response });
      return response.promise;
    });

    const view = await renderApp();
    const user = userEvent.setup({ document: view.container.ownerDocument });
    // Bootstrap must finish checking installation before exposing any wizard controls.
    await act(async () =>
      requests[0].response.resolve(
        savedModel ? savedOpenAiConfiguration() : emptyConfiguration(),
      ),
    );
    await user.click(await view.findByRole("button", { name: "Continue" }));
    await user.click(await view.findByRole("radio", { name: /OpenAI/ }));
    expect(
      Boolean(view.queryByText(/A saved OpenAI API key will be used/)),
    ).toBe(savedModel);
    if (!savedModel) {
      await user.type(
        view.getByLabelText("OpenAI API key"),
        "sk-synthetic-current-model",
      );
    }
    // The folder is on the same page, under Advanced.
    const rootField = view.getByLabelText("Installation folder");

    if (pendingRoot === "a") {
      await user.click(rootField);
      await act(async () => rootField.blur());
    }

    await user.clear(rootField);
    await user.type(rootField, rootB);
    if (pendingRoot === "b") {
      await act(async () => rootField.blur());
    }
    if (currentRoot !== rootB) {
      await user.clear(rootField);
      await user.type(rootField, currentRoot);
    }
    const pending = requests[requests.length - 1];
    expect(pending.root).toBe(`/tmp/openbot-root-${pendingRoot}`);
    const requestCountBeforeBlur = requests.length;

    function expectBlockedSetup() {
      expect(rootField).toHaveProperty("value", currentRoot);
      expect(view.container.ownerDocument.activeElement === rootField).toBe(
        true,
      );
      // The saved key of the folder being left is no longer promised while another is being typed.
      expect(
        view.queryByText(/A saved OpenAI API key will be used/),
      ).toBeNull();
      expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
      expect(requests).toHaveLength(requestCountBeforeBlur);
      expect(invokeCalls.some((call) => call.command === "start_stack")).toBe(
        false,
      );
    }

    expectBlockedSetup();
    await act(async () =>
      pending.response.resolve({
        ...savedOpenAiConfiguration(),
        values: { OPENAI_BASE_URL: "https://stale.example/v1" },
      }),
    );
    expectBlockedSetup();

    if (savedModel) {
      // A different root's saved settings cannot restore the model cleared by an edit.
      await act(async () => rootField.blur());
      await act(async () =>
        requests[requests.length - 1].response.resolve(emptyConfiguration()),
      );
      await user.click(await view.findByRole("radio", { name: /OpenAI/ }));
      expect(
        view.queryByText(/A saved OpenAI API key will be used/),
      ).toBeNull();
      expect(view.getByRole("button", { name: "Continue" })).toHaveProperty(
        "disabled",
        true,
      );
      await user.click(view.getByLabelText("Installation folder"));
      await act(async () => view.getByLabelText("Installation folder").blur());
    } else {
      await act(async () => rootField.blur());
    }
    expect(requests[requests.length - 1].root).toBe(currentRoot);
    await act(async () =>
      requests[requests.length - 1].response.resolve(
        savedOpenAiConfiguration(),
      ),
    );
    if (savedModel) {
      await user.click(await view.findByRole("radio", { name: /OpenAI/ }));
      await user.click(view.getByRole("button", { name: "Continue" }));
      await view.findByRole("button", { name: "Ask" });
    } else {
      await chooseModelAfterRootEdit(view, "sk-synthetic-current-model");
    }
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(1);
    expect(getStartStackPayload()).toEqual({
      root: currentRoot,
      harness: { id: "langgraph" },
      model: savedModel
        ? { provider: "openai", login: "api-key", saved: true }
        : {
            provider: "openai",
            login: "api-key",
            apiKey: "sk-synthetic-current-model",
          },
    });
  },
);

function useBringYourOwnHarnessSetup() {
  invokeHandler = async (command) => {
    if (command === "prepare_installation") return null;
    if (command === "detect_engine") {
      return {
        engine: "docker",
        responding: true,
        engine_socket: null,
        detail: "Docker is answering.",
      };
    }
    if (command === "default_root") return "/tmp/openbot-app-test";
    if (command === "already_configured") {
      return {
        values: {},
        saved: {
          modelApiKeys: { openai: false, anthropic: false },
          modelSessions: { openai: false, anthropic: false },
        },
      };
    }
    if (command === "already_running") return false;
    if (command === "windows_blocker") return null;
    if (command === "last_failure") return null;
    if (command === "harnesses") {
      return [
        {
          id: "langgraph",
          name: "LangGraph",
          summary: "Default digital employee",
          image: null,
          health_path: null,
          credential: "any-provider",
          maintainer: "first-party",
          mark: null,
          port: 8000,
        },
        {
          id: "byo-url",
          name: "An agent you already run",
          summary: "Give its address.",
          image: null,
          health_path: null,
          credential: "their-endpoint",
          maintainer: "community",
          mark: null,
          port: null,
        },
      ];
    }
    if (command === "providers") {
      return [
        {
          id: "openai-compatible",
          name: "OpenAI-compatible",
          summary: "Use your own endpoint.",
          logins: ["endpoint"],
          mark: null,
          caution: null,
        },
      ];
    }
    if (command === "start_stack") return null;
    throw new Error(`unexpected command ${command}`);
  };
}

async function enterBringYourOwnHarnessEndpoint(agentUrl: string) {
  const view = await renderApp();

  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  // The framework is chosen on the AI page, behind Advanced, and not on a page of its own.
  await userEvent.click(
    await view.findByText(/Agent framework: ArkAgent chooses/),
  );
  await userEvent.click(
    await view.findByRole("radio", { name: /An agent you already run/ }),
  );

  const agentEndpoint = view.getByLabelText("AG-UI endpoint");
  if (agentUrl) {
    await userEvent.type(agentEndpoint, agentUrl.replaceAll("[", "[["));
  }
  expect(agentEndpoint).toHaveProperty("value", agentUrl);
  return view;
}

/** The AI half of the same page, for a test about the framework half. */
async function chooseProviderEndpointBesideTheFramework(
  view: Awaited<ReturnType<typeof renderApp>>,
) {
  await userEvent.click(
    await view.findByRole("radio", { name: /OpenAI-compatible/ }),
  );
  await userEvent.type(
    view.getByLabelText("Base URL"),
    "https://provider.example/v1",
  );
  await userEvent.type(view.getByLabelText("Model name"), "local-model");
}

test.each([
  "",
  "http://",
  "https://",
  "httpx://models.example/v1",
  "httpfoo://models.example/v1",
  "https://exa mple.example/v1",
  "HTTP://agent.example/ag-ui",
  "https:agent.example/ag-ui",
])("bring-your-own agent refuses startup for URL %s", async (agentUrl) => {
  useBringYourOwnHarnessSetup();
  const view = await enterBringYourOwnHarnessEndpoint(agentUrl);

  await chooseProviderEndpointBesideTheFramework(view);
  // The AI is complete and the framework's address is not: Continue is held back, on this one page.
  const continueButton = view.getByRole("button", { name: "Continue" });
  expect(continueButton).toHaveProperty("disabled", true);
  await userEvent.click(continueButton);
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  expect(installationCalls()).toEqual([]);
  expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
  expect(invokeCalls.filter((call) => call.command === "start_stack")).toEqual(
    [],
  );
});

test.each([
  ["https://agent.example/ag-ui", "https://agent.example/ag-ui"],
  ["http://localhost:11434/v1", "http://localhost:11434/v1"],
  ["https://models.example/v1", "https://models.example/v1"],
  ["https://bücher.example/ag-ui", "https://bücher.example/ag-ui"],
  ["http://[::1]:8000/ag-ui", "http://[::1]:8000/ag-ui"],
  ["  http://localhost:8000/ag-ui  ", "http://localhost:8000/ag-ui"],
])(
  "bring-your-own agent collects a distinct AG-UI endpoint for startup: %s",
  async (agentUrl, expectedAgentUrl) => {
    useBringYourOwnHarnessSetup();
    const view = await enterBringYourOwnHarnessEndpoint(agentUrl);

    await chooseProviderEndpointBesideTheFramework(view);
    const continueButton = view.getByRole("button", { name: "Continue" });
    expect(continueButton).toHaveProperty("disabled", false);
    await userEvent.click(continueButton);
    await view.findByRole("button", { name: "Ask" });

    const payload = getStartStackPayload();
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(1);
    expect(payload).toEqual({
      root: "/tmp/openbot-app-test",
      harness: { id: "byo-url", agentUrl: expectedAgentUrl },
      model: {
        provider: "openai-compatible",
        login: "endpoint",
        baseUrl: "https://provider.example/v1",
        model: "local-model",
      },
    });
    expect(payload.model).not.toHaveProperty("apiKey");
  },
);

test.each([
  "http://",
  "https://",
  "httpx://models.example/v1",
  "httpfoo://models.example/v1",
  "https://exa mple.example/v1",
])("custom compatible endpoint refuses startup for URL %s", async (baseUrl) => {
  useCompatibleEndpointSetup({});
  const view = await enterCompatibleEndpoint(baseUrl);

  const continueButton = view.getByRole("button", { name: "Continue" });
  expect(continueButton).toHaveProperty("disabled", true);
  await userEvent.click(continueButton);
  expect(view.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  expect(view.queryByRole("button", { name: "Start ArkAgent" })).toBeNull();
  expect(invokeCalls.filter((call) => call.command === "start_stack")).toEqual(
    [],
  );
});

test.each(["http://localhost:11434/v1", "https://models.example/v1"])(
  "custom compatible endpoint startup for URL %s does not submit a saved OpenAI API key",
  async (baseUrl) => {
    useCompatibleEndpointSetup({
      OPENAI_API_KEY: "sk-synthetic-openai",
    });

    await startWithCompatibleEndpoint("", baseUrl);

    const payload = getStartStackPayload();
    expect(
      invokeCalls.filter((call) => call.command === "start_stack"),
    ).toHaveLength(1);
    expect(payload).toEqual({
      root: "/tmp/openbot-app-test",
      harness: { id: "langgraph" },
      model: {
        provider: "openai-compatible",
        login: "endpoint",
        baseUrl,
        model: "local-model",
      },
    });
    expect(payload.model).not.toHaveProperty("apiKey");
    expect(JSON.stringify(payload)).not.toContain("sk-synthetic-openai");
  },
);

test("custom compatible endpoint startup can route containers to a different public URL", async () => {
  useCompatibleEndpointSetup({});

  await startWithCompatibleEndpoint(
    "",
    "http://127.0.0.1:11434/v1",
    "http://ollama:11434/v1",
  );

  const payload = getStartStackPayload();
  expect(payload.model).toEqual({
    provider: "openai-compatible",
    login: "endpoint",
    baseUrl: "http://127.0.0.1:11434/v1",
    containerBaseUrl: "http://ollama:11434/v1",
    model: "local-model",
  });
});

test("saved compatible endpoint restores the optional container URL", async () => {
  useSavedCompatibleEndpointSetup(
    "http://127.0.0.1:11434/v1",
    "qwen3-vl:2b",
    false,
    "compatible-endpoint",
    "http://ollama:11434/v1",
  );

  const view = await renderApp();
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await completeInstallation(view);

  expect(
    view.getByLabelText("Container Base URL, if different"),
  ).toHaveProperty("value", "http://ollama:11434/v1");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));

  expect(getStartStackPayload().model).toMatchObject({
    provider: "openai-compatible",
    login: "endpoint",
    baseUrl: "http://127.0.0.1:11434/v1",
    containerBaseUrl: "http://ollama:11434/v1",
    model: "qwen3-vl:2b",
  });
});

test("custom compatible endpoint startup submits an explicitly typed endpoint key", async () => {
  useCompatibleEndpointSetup({
    OPENAI_API_KEY: "sk-synthetic-openai",
  });

  await startWithCompatibleEndpoint("endpoint-key");

  const payload = getStartStackPayload();
  expect(payload.model).toMatchObject({
    provider: "openai-compatible",
    login: "endpoint",
    apiKey: "endpoint-key",
    baseUrl: "https://models.example/v1",
    model: "local-model",
  });
  expect(JSON.stringify(payload)).not.toContain("sk-synthetic-openai");
});

for (const provider of [
  { id: "openai", name: "OpenAI" },
  { id: "anthropic", name: "Anthropic" },
]) {
  for (const login of ["api-key"] as const) {
    test(`unknown legacy ${provider.name} ${login} reuse stays passive until Continue`, async () => {
      setupRootConfiguration("/tmp/synthetic-legacy-root", async () => ({
        values: {},
        saved: {},
      }));
      const setupHandler = invokeHandler;
      invokeHandler = async (command, args) => {
        if (command === "providers")
          return [
            {
              ...provider,
              summary: "Synthetic provider",
              logins: ["api-key"],
              mark: null,
              caution: null,
            },
          ];
        if (command === "start_stack")
          throw {
            said: "Synthetic saved credential is unavailable.",
            detail: "Synthetic denial",
          };
        return setupHandler(command, args);
      };
      const view = await renderApp();
      await userEvent.click(
        await view.findByRole("button", { name: "Continue" }),
      );
      await completeInstallation(view);
      await userEvent.click(
        await view.findByRole("radio", { name: new RegExp(provider.name) }),
      );
      await userEvent.click(
        view.getByRole("button", {
          name: `Use a saved ${provider.name} API key`,
        }),
      );
      // Choosing to reuse a saved key reads nothing and starts nothing: that waits for Continue.
      expect(
        invokeCalls.some((call) =>
          /sign_in|start_stack|ask_the_bot/.test(call.command),
        ),
      ).toBe(false);
      await userEvent.click(view.getByRole("button", { name: "Continue" }));
      await view.findByText("Synthetic saved credential is unavailable.");
      expect(getStartStackPayload()).toMatchObject({
        model: { provider: provider.id, login, saved: true },
      });
      expect(getStartStackPayload().model).not.toHaveProperty("token");
      expect(getStartStackPayload().model).not.toHaveProperty("apiKey");
      // And the person can change the AI from where they are, with nothing about anyone else's account
      // to sign in to.
      expect(view.getByRole("button", { name: "Change the AI" })).toBeTruthy();
      expect(view.queryByText(/CopilotKit/i)).toBeNull();
    });
  }
}

test("Start credential failures do not expose a restore action", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "start_stack")
      throw {
        said: "Saved credential needs authorization.",
        detail: "synthetic item refusal",
        [["reco", "very"].join("")]: {
          ticket: "synthetic-one-use",
          operation: "read",
          setting: "OPENAI_API_KEY",
          label: "Restore access to saved setup",
          explanation:
            "This Mac is protecting a credential from your saved ArkAgent setup. Restoring access may ask macOS to confirm this app. Your saved data stays in place.",
        },
      };
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint(
    "https://models.example/v1",
    "synthetic-model-key",
  );
  await userEvent.click(view.getByRole("button", { name: "Continue" }));

  expect(
    await view.findByText("Saved credential needs authorization."),
  ).toBeTruthy();
  expect(
    view.queryByRole("button", { name: "Restore access to saved setup" }),
  ).toBeNull();
  expect(
    invokeCalls.some((c) => c.command === ["reco", "ver_credential"].join("")),
  ).toBe(false);
  expect(
    invokeCalls.filter(
      (c) => c.command === ["cancel", "_credential", "_reco", "very"].join(""),
    ),
  ).toEqual([]);
});

test("the Enter that finishes a composed character does not ask the digital employee", async () => {
  useCompatibleEndpointSetup({});
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "ask_the_bot") return "42";
    return previous(command, args);
  };
  const view = await enterCompatibleEndpoint("https://models.example/v1");
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  const question = await view.findByLabelText("Your question");
  // Keys land on the focused field.
  await userEvent.click(question);

  // Japanese, Chinese and Korean are typed through an input method, where Enter confirms the
  // character being built. Chromium marks that keydown `isComposing`; the macOS WebKit webview
  // sends it after compositionend with key code 229. Neither should send the question.
  await act(async () => {
    fireEvent.keyDown(question, { key: "Enter", isComposing: true });
    fireEvent.keyDown(question, { key: "Enter", keyCode: 229 });
  });

  expect(invokeCalls.filter((call) => call.command === "ask_the_bot")).toEqual(
    [],
  );
});

test("no screen of setup asks for, or mentions, a CopilotKit account, a project key or an organization sign-in", async () => {
  useCompatibleEndpointSetup({});
  const view = await renderApp();
  const seen: string[] = [];
  const look = () => seen.push(view.container.textContent ?? "");
  look();
  await userEvent.click(await view.findByRole("button", { name: "Continue" }));
  look();
  await userEvent.click(
    await view.findByRole("radio", { name: /OpenAI-compatible/ }),
  );
  await userEvent.type(
    view.getByLabelText("Base URL"),
    "https://models.example/v1",
  );
  await userEvent.type(view.getByLabelText("Model name"), "local-model");
  look();
  await userEvent.click(view.getByRole("button", { name: "Continue" }));
  await view.findByRole("button", { name: "Ask" });
  look();
  for (const text of seen) {
    expect(text).not.toMatch(
      /CopilotKit|Intelligence|project key|organi[sz]ation/i,
    );
  }
  // Nothing was offered, so nothing was asked of the machine either: no sign-in of any kind, and
  // the start carries no address, key or organization for a service somebody else runs.
  expect(
    invokeCalls.filter((call) =>
      /intelligence|organization/i.test(call.command),
    ),
  ).toEqual([]);
  expect(Object.keys(getStartStackPayload()).sort()).toEqual([
    "harness",
    "model",
    "root",
  ]);
});

/*
 * A staff computer joins the company's ArkAgent (Amgad, 24 Nov 2026, option A): the join code from the
 * administrator's Settings, then Team, and nothing set up on this computer.
 */
test("a staff computer joins the company's ArkAgent with its join code, and sets up nothing here", async () => {
  setupRootConfiguration("/tmp/join-ask", async () => emptyConfiguration());
  const previous = invokeHandler;
  invokeHandler = async (command, args) => {
    if (command === "joined_company") return null;
    if (command === "join_company") return null;
    return previous(command, args);
  };
  const view = await renderApp();
  await userEvent.click(
    await view.findByRole("button", { name: "Join my company's ArkAgent" }),
  );
  const join = view.getByRole("button", { name: "Join" });
  // Nothing to join with yet.
  expect(join.hasAttribute("disabled")).toBe(true);
  await userEvent.type(
    view.getByLabelText("Join code"),
    "ARK-abcdefghijklmnopqrstuvwxyz",
  );
  await userEvent.click(join);
  await waitFor(() =>
    expect(
      invokeCalls.find((call) => call.command === "join_company")?.args,
    ).toMatchObject({
      root: "/tmp/join-ask",
      code: "ARK-abcdefghijklmnopqrstuvwxyz",
    }),
  );
  expect(installationCalls()).toEqual([]);
});

test("a computer that joined before goes straight back; when the company's is off it says so and can try again", async () => {
  setupRootConfiguration("/tmp/join-saved", async () => emptyConfiguration());
  const previous = invokeHandler;
  let joins = 0;
  invokeHandler = async (command, args) => {
    if (command === "joined_company") return "ARK-savedcodesavedcodesaved";
    if (command === "join_company") {
      joins += 1;
      if (joins === 1)
        throw { said: "Your company's ArkAgent did not answer." };
      return null;
    }
    if (command === "leave_company") return null;
    return previous(command, args);
  };
  const view = await renderApp();
  await view.findByText("Your company's ArkAgent did not answer.");
  expect(joins).toBe(1);
  await userEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(joins).toBe(2));

  // Or this computer stops joining, and setup is offered again.
  await userEvent.click(
    view.getByRole("button", {
      name: "Set up ArkAgent on this computer instead",
    }),
  );
  await view.findByRole("button", { name: "Continue" });
  expect(invokeCalls.some((call) => call.command === "leave_company")).toBe(
    true,
  );
});
