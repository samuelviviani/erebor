import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { niceStep } from "./components/fleet";
import { installMockBackend } from "./dev/mockBackend";
import { useApp } from "./lib/store";

/** Home is up, its first readings included. */
const list = async () => {
  await screen.findByRole("button", { name: "Add a computer" });
  await waitFor(() => expect(useApp.getState().fleet).not.toBeNull());
};

/** Two recent device events, so there is something to notify. */
function showEvents() {
  const now = Math.floor(Date.now() / 1000);
  act(() =>
    useApp.setState({
      events: [
        {
          id: 9002,
          ts: now,
          deviceId: "sim-gaming-1",
          deviceName: "sim-gaming-1",
          level: "warning",
          code: "device_offline",
          detail: null,
        },
        {
          id: 9001,
          ts: now - 60,
          deviceId: "sim-pc-2",
          deviceName: "sim-pc-2",
          level: "info",
          code: "device_added",
          detail: null,
        },
      ],
    }),
  );
}

beforeEach(() => {
  useApp.setState({
    config: null,
    place: "dashboard",
    status: null,
    info: null,
    page: "dashboard",
    loadError: null,
    history: [],
    coinBusy: null,
    fleet: null,
    deviceId: null,
    setupLocal: false,
  });
});
afterEach(() => clearMocks());

test("first start: managing devices skips the mining setup and opens the device list", async () => {
  const backend = installMockBackend();
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Manage other PCs" }));
  await list();
  expect(backend.config.defaultView).toBe("devices");
  expect(backend.config.onboardingCompleted).toBe(false);
  expect(backend.config.mineHere).toBe(false);
  // Only managing devices: nothing about mining on this computer.
  expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
  // Mining here can still be turned on later, from Settings: its setup follows.
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Mine on this computer" }));
  expect(await screen.findByRole("button", { name: /Back to computers/ })).toBeInTheDocument();
});

test("home with devices: simulated ones flagged, offline said on its line, stop all with per-device results", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  render(<App />);
  await list();
  // Simulated devices don't count towards the free licence limit.
  expect(screen.queryByText(/commercial licence/)).not.toBeInTheDocument();
  const line = (name: string) =>
    screen
      .getAllByRole("button")
      .find((b) => b.hasAttribute("aria-pressed") && b.textContent?.startsWith(name))!;
  expect(line("sim-offline")).toHaveTextContent(/Offline|answer/i);
  // It has no state to change: its power key is off.
  expect(screen.getByRole("button", { name: /(Start|Stop) sim-offline/ })).toBeDisabled();
  fireEvent.click(line("sim-offline"));
  // Why, and what can be done about it, beside the list.
  expect(await screen.findByText(/Check that it is on and online/)).toBeInTheDocument();
  expect(screen.getByText(/Simulated/)).toBeInTheDocument();
  fireEvent.click(line("sim-gaming-1"));
  await waitFor(() => expect(useApp.getState().target).toBe("agent:rig1"));
});

test("adding a computer needs only the 12-symbol code", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Add a computer" }));
  const dialog = await screen.findByRole("dialog");
  // No address to type: the code finds the computer.
  expect(within(dialog).queryByPlaceholderText("192.168.1.20")).not.toBeInTheDocument();
  // One field; letters come out in capitals, dashes of an older screen are dropped.
  const input = within(dialog).getByRole("textbox", { name: "Pairing code" });
  fireEvent.change(input, { target: { value: "abcdefgh" } });
  expect(input).toHaveValue("ABCDEFGH");
  expect(within(dialog).getByRole("button", { name: "Pair" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "abcd-efgh-jkmn" } });
  expect(input).toHaveValue("ABCDEFGHJKMN");
  fireEvent.click(within(dialog).getByRole("button", { name: "Pair" }));
  expect(await screen.findByText("Device paired")).toBeInTheDocument();
});

test("desktop can show a pairing code without the terminal", async () => {
  const backend = installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Add a computer" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Show my code" }));
  expect(await within(dialog).findByText("ABCDEFGHJKMN")).toBeInTheDocument();
  expect(backend.calls).toContain("desktop_pair");
  expect(within(dialog).getByText(/Expires in \d+:\d\d/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
  expect(within(dialog).getByRole("textbox", { name: "Pairing code" })).toBeInTheDocument();
});

test("chart axis steps are round: 1, 2 or 5 times a power of ten", () => {
  expect([0.7, 1.5, 3, 7, 1234, 0.004].map(niceStep)).toEqual([1, 2, 5, 10, 2000, 0.005]);
});

test("notifications are a list, their settings are in Settings", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  await list();
  showEvents();
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
  // A panel over the page, not a page; where notifications go is in Settings.
  expect(await screen.findByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "Desktop notifications" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Notification settings/ }));
  expect(await screen.findByRole("switch", { name: "Desktop notifications" })).toBeChecked();
  // Another computer is picked: this app's own notifications are among the app's settings.
  expect(useApp.getState().page).toBe("settings");
});

test("notifications are one list in a panel: each can be deleted, or all after a confirmation", async () => {
  useApp.setState({ hiddenNotes: { before: 0, ids: [] } });
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  await list();
  showEvents();
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
  // Under the page only the problem, not the routine event.
  const urgent = screen.getByRole("region", { name: "Needs attention", hidden: true });
  expect(urgent).toHaveTextContent("sim-gaming-1 Went offline");
  expect(urgent).not.toHaveTextContent("Device added");
  const del = await screen.findAllByRole("button", { name: /^Delete:/ });
  // No split between problems and the rest.
  expect(screen.queryByRole("radio", { name: /Problems/ })).not.toBeInTheDocument();
  fireEvent.click(del[0]);
  await waitFor(() =>
    expect(screen.queryAllByRole("button", { name: /^Delete:/ })).toHaveLength(del.length - 1),
  );
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Notifications" })).getByRole("button", {
      name: "Delete all",
    }),
  );
  const confirm = await screen.findByRole("alertdialog", { name: "Delete all notifications?" });
  fireEvent.click(within(confirm).getByRole("button", { name: "Delete all" }));
  await waitFor(() => expect(useApp.getState().hiddenNotes.before).toBeGreaterThan(0));
  // Nothing left to act on: nothing under the page, just the bell.
  expect(screen.queryByRole("region", { name: "Needs attention" })).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("erebor.notificationsHidden")!).before).toBeGreaterThan(0);
});

test("back on a computer, its charts show what its engine recorded meanwhile: no hole", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  const s = useApp.getState;
  await s().init();
  await s().selectDevice("agent:rig1");
  await s().selectDevice(null);
  // The engine's 5 minutes, nothing polled from here in the background.
  expect(s().history.length).toBeGreaterThanOrEqual(150);
  expect(s().history.some((x) => x.gap)).toBe(false);
  const ts = s().history.map((x) => x.ts);
  expect(ts.every((t, i) => i === 0 || t >= ts[i - 1])).toBe(true);
});

test("managed computers' settings apply at once, over what the controller has now", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  const { fleet } = await import("./lib/api");
  render(<App />);
  await list();
  act(() => useApp.getState().setPage("settings"));
  const sw = await screen.findByRole("switch", { name: "Find computers on this network" });
  const before = await fleet.settings();
  // Changed elsewhere meanwhile: not undone by this one.
  await fleet.setSettings({ ...before, retentionDays: 77 });
  fireEvent.click(sw);
  await waitFor(async () =>
    expect(await fleet.settings()).toMatchObject({
      discovery: !before.discovery,
      retentionDays: 77,
    }),
  );
});

test("earnings are every computer's together; sessions can be narrowed to one", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  render(<App />);
  await list();
  act(() => useApp.getState().setPage("stats"));
  expect(await screen.findByText(/every computer/)).toBeInTheDocument();
  const box = (await screen.findByRole("heading", { name: "Mining sessions" })).closest("section")!;
  await waitFor(() => expect(within(box).getAllByRole("row").length).toBeGreaterThan(1));
  const names = () =>
    new Set(
      within(box)
        .getAllByRole("row")
        .map((r) => r.firstElementChild!.textContent),
    );
  expect(names().size).toBeGreaterThan(1);
  const before = within(box).getAllByRole("row").length;
  fireEvent.keyDown(within(box).getByRole("combobox"), { key: "Enter" });
  const options = within(await screen.findByRole("listbox")).getAllByRole("option");
  expect(options[0]).toHaveTextContent("Every computer");
  fireEvent.keyDown(options[1], { key: "Enter" });
  await waitFor(() => expect(within(box).getAllByRole("row").length).toBeLessThan(before));
});

test("an open computer: the arrows go to the next one without closing it", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  render(<App />);
  await list();
  act(() => useApp.getState().setPage("overview"));
  const before = useApp.getState().target;
  const sheet = await screen.findByRole("dialog");
  fireEvent.click(await screen.findByRole("button", { name: "Next computer" }));
  await waitFor(() => expect(useApp.getState().target).not.toBe(before));
  // The same window, not one closed and another opened.
  expect(screen.getByRole("dialog")).toBe(sheet);
  expect(await screen.findByText("Payouts")).toBeInTheDocument();
  expect(useApp.getState().page).toBe("overview");
});

test("demo mode is the app's: switched with another computer picked, it comes back to this one", async () => {
  const backend = installMockBackend(
    { onboardingCompleted: true, demoMode: true },
    { devices: true },
  );
  render(<App />);
  await list();
  await act(() => useApp.getState().selectDevice("agent:rig1"));
  act(() => useApp.getState().setPage("settings"));
  fireEvent.click(await screen.findByRole("switch", { name: "Demo mode" }));
  await waitFor(() => expect(backend.config.demoMode).toBe(false));
  await waitFor(() => expect(useApp.getState().target).toBeNull());
  await waitFor(() => expect(useApp.getState().config?.demoMode).toBe(false));
});
