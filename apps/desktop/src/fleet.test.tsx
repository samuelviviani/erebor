import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { niceStep } from "./components/fleet";
import { installMockBackend } from "./dev/mockBackend";
import { useApp } from "./lib/store";

beforeEach(() => {
  useApp.setState({
    config: null,
    draft: null,
    nudge: 0,
    side: {},
    status: null,
    info: null,
    page: "dashboard",
    toasts: [],
    loadError: null,
    guide: false,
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
  fireEvent.click(await screen.findByRole("radio", { name: /Manage devices/ }));
  fireEvent.click(screen.getByRole("button", { name: /Open devices/ }));
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "All devices", level: 1 })).toBeInTheDocument(),
  );
  expect(backend.config.defaultView).toBe("devices");
  expect(backend.config.onboardingCompleted).toBe(false);
  expect(backend.config.mineHere).toBe(false);
  // Only managing devices: no section about mining on this computer, no status bar for it.
  for (const name of ["Home", "Coins & wallets", "Energy", "Computer", "Earnings"])
    expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  expect(screen.queryByText("Ready to start")).not.toBeInTheDocument();
  // Mining here can still be turned on later, from Settings: its setup follows.
  fireEvent.click(screen.getByRole("button", { name: "App settings" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Mine on this computer" }));
  expect(await screen.findByRole("button", { name: /Back to devices/ })).toBeInTheDocument();
});

test("device list: simulated devices flagged, hashrate per algorithm, confirmed bulk stop with per-device results", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  expect(await screen.findByText("4 simulated")).toBeInTheDocument();
  // Simulated devices don't count towards the free licence limit.
  expect(screen.queryByText(/commercial licence/)).not.toBeInTheDocument();
  // What needs looking at is said under the title and on its row, in words, listed first.
  expect(await screen.findByText("3 to check")).toBeInTheDocument();
  expect(screen.getByText(/Losing money/)).toBeInTheDocument();
  const names = screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.textContent ?? "");
  expect(names[0]).toMatch(/sim-offline/);
  // Different algorithms are never added together.
  expect(screen.getAllByText(/^(rx\/0|sha256d)$/).length).toBeGreaterThanOrEqual(2);

  fireEvent.click(screen.getByRole("checkbox", { name: "Select sim-rig-1" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select sim-offline" }));
  const bar = screen.getByRole("toolbar", { name: "Selected devices" });
  fireEvent.click(within(bar).getByRole("button", { name: /Stop/ }));
  // Disruptive: asks first, naming the devices.
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("sim-rig-1, sim-offline")).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Stop" }));
  const results = await screen.findByRole("dialog", { name: "1 of 2 done" });
  expect(within(results).getByText(/doesn't answer/)).toBeInTheDocument();
});

test("adding a computer needs only the 12-symbol code; ASIC actions it can't do are disabled with the reason", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Add device/ }));
  const dialog = await screen.findByRole("dialog");
  // No address to type: the code finds the computer.
  expect(within(dialog).queryByPlaceholderText("192.168.1.20")).not.toBeInTheDocument();
  const input = within(dialog).getByPlaceholderText("XXXX-XXXX-XXXX");
  fireEvent.change(input, { target: { value: "abcd efgh" } });
  expect(input).toHaveValue("ABCD-EFGH");
  expect(within(dialog).getByRole("button", { name: "Pair" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "abcdefghjkmn" } });
  expect(input).toHaveValue("ABCD-EFGH-JKMN");
  fireEvent.click(within(dialog).getByRole("button", { name: "Pair" }));
  expect(await screen.findByText("Device paired")).toBeInTheDocument();

  fireEvent.click(await screen.findByRole("button", { name: "sim-s19-hot" }));
  await screen.findByRole("heading", { name: "sim-s19-hot" });
  // It can't be stopped reliably: no power key on its page. The rest is under "more".
  const header = screen.getByRole("heading", { name: "sim-s19-hot" }).closest("header")!;
  expect(within(header).queryByRole("button", { name: /Start|Stop/ })).not.toBeInTheDocument();
  fireEvent.click(within(header).getByRole("button", { name: "More actions" }));
  await waitFor(() => expect(screen.getByRole("menuitem", { name: /Restart/ })).toBeEnabled());
  expect(screen.getByRole("menuitem", { name: /Remove/ })).toBeEnabled();
});

test("ASICs are found by the computer on their network and added with one click, no address typed", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Add device/ }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("radio", { name: "ASIC" }));
  const row = (await within(dialog).findByText("Antminer S19j Pro")).closest("li")!;
  // The one already in the list can't be added twice.
  expect(
    within(within(dialog).getByText("Antminer S19").closest("li")!).getByText("added"),
  ).toBeInTheDocument();
  fireEvent.click(within(row).getByRole("button", { name: "Add" }));
  expect(await screen.findByText("ASIC added")).toBeInTheDocument();
});

test("desktop can show a pairing code without the terminal", async () => {
  const backend = installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Add device/ }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Show code" }));
  expect(await within(dialog).findByText("ABCD-EFGH-JKMN")).toBeInTheDocument();
  expect(backend.calls).toContain("desktop_pair");
  expect(within(dialog).getByText(/Expires in \d+:\d\d/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
  expect(within(dialog).getByPlaceholderText("XXXX-XXXX-XXXX")).toBeInTheDocument();
});

test("chart axis steps are round: 1, 2 or 5 times a power of ten", () => {
  expect([0.7, 1.5, 3, 7, 1234, 0.004].map(niceStep)).toEqual([1, 2, 5, 10, 2000, 0.005]);
});

test("groups and settings start from the devices; notifications are a list, their settings are in Settings", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, defaultView: "devices" },
    { devices: true },
  );
  render(<App />);
  // No tabs: groups and profiles are actions on the devices.
  await screen.findByText("4 simulated");
  for (const name of ["Groups", "Mining profiles"])
    expect(screen.queryByRole("radio", { name })).not.toBeInTheDocument();
  // Not about the picked computer: no mining state or power key in the top bar here.
  expect(screen.queryByRole("status", { name: "Mining status" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select sim-rig-1" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select sim-pc-2" }));
  // A new group, named right in the selection bar, takes the selected devices.
  fireEvent.change(screen.getByRole("combobox", { name: "Move to group…" }), {
    target: { value: "new" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
    target: { value: "Rigs" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect((await screen.findAllByRole("option", { name: "Rigs" })).length).toBeGreaterThan(0);
  // Changing settings opens on the selection, with saved profiles optional.
  fireEvent.click(screen.getByRole("button", { name: /Change settings/ }));
  expect(
    await screen.findByRole("dialog", { name: "Change settings of 2 devices" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
  expect(
    await screen.findByRole("heading", { name: "Notifications", level: 1 }),
  ).toBeInTheDocument();
  // The page is the list; where notifications go is in Settings.
  expect(screen.queryByRole("switch", { name: "Desktop notifications" })).not.toBeInTheDocument();
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  fireEvent.click(screen.getByRole("button", { name: /Notification settings/ }));
  expect(await screen.findByRole("switch", { name: "Desktop notifications" })).toBeChecked();
  // Settings opens on its notifications part, not at the top.
  expect(scroll.mock.contexts.some((el) => (el as Element).id === "notifications")).toBe(true);
});

test("a computer shown before is still sampled in the background: back on it, its charts have no hole", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  const s = useApp.getState;
  await s().init();
  const here = s().history.length; // this computer, read while shown
  await s().selectDevice("agent:rig1");
  for (let i = 0; i < 3; i++) {
    await s().refreshStatus(); // the shown computer, and in the background this one
    await new Promise((r) => setTimeout(r, 0));
  }
  await s().selectDevice(null);
  expect(s().history.length).toBeGreaterThanOrEqual(here + 3);
  expect(s().history.some((x) => x.gap)).toBe(false);
});

test("a mode applied to devices sets the graphics card's too, and the maximum drops a leftover power limit", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  const { Fields } = await import("./components/ChangeSettings");
  const onChange = vi.fn();
  render(<Fields p={null} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "performance" } });
  await waitFor(() =>
    expect(onChange.mock.lastCall?.[0].config.performance).toEqual({
      preset: "performance",
      gpuPreset: "performance",
      gpuPowerLimitW: null,
    }),
  );
});

test("device settings wait for Save changes too, sending only what changed", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  const { fleet } = await import("./lib/api");
  render(<App />);
  await screen.findByText("4 simulated");
  act(() => useApp.getState().setPage("settings"));
  const sw = await screen.findByRole("switch", { name: "Find agents on this network" });
  const before = (await fleet.settings()).discovery;
  fireEvent.click(sw);
  expect(await screen.findByText("Careful — you have unsaved changes!")).toBeInTheDocument();
  expect((await fleet.settings()).discovery).toBe(before);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(async () => expect((await fleet.settings()).discovery).toBe(!before));
  await waitFor(() =>
    expect(screen.queryByText("Careful — you have unsaved changes!")).not.toBeInTheDocument(),
  );
});
