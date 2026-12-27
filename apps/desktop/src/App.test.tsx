import { clearMocks } from "@tauri-apps/api/mocks";
import { act, within, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { installMockBackend, VALID_WALLET } from "./dev/mockBackend";
import { useApp } from "./lib/store";

/** Home is up and its picked computer's controls have loaded. */
const home = () => screen.findByRole("radiogroup", { name: "Power level" });

beforeEach(() => {
  useApp.setState({
    config: null,
    status: null,
    info: null,
    page: "dashboard",
    loadError: null,
    history: [],
    coinBusy: null,
    place: "dashboard",
    fleet: null,
    deviceId: null,
    sensors: null,
    engines: {},
    target: null,
  });
});
afterEach(() => {
  clearMocks();
  localStorage.removeItem("erebor.firstStart");
});

const setUp = () => fireEvent.click(screen.getByRole("button", { name: "Set up this computer" }));
const finish = () => fireEvent.click(screen.getByRole("button", { name: "Finish" }));
const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));

test("onboarding: a screen each, Kryptex ID, miner installed automatically, no fee prompt", async () => {
  const backend = installMockBackend();
  render(<App />);
  await screen.findByText("What can your computer really earn?");
  expect(screen.queryByText(/of mining time supports the project/)).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  // Keys built from a prefix: a missing text would show its key.
  expect(screen.queryByText(/^(onb|est)\./)).not.toBeInTheDocument();
  // What electricity costs, asked for the estimate, is kept.
  const price = screen.getByRole("textbox", { name: /price/i });
  fireEvent.change(price, { target: { value: "0.25" } });
  setUp();

  // Account: invalid input is rejected, Next stays disabled until the ID/address is valid.
  const [input] = screen.getAllByRole("textbox");
  fireEvent.change(input, { target: { value: "not an address" } });
  expect(await screen.findByText(/Not a valid address/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Finish" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "krxTEST01" } });
  expect(await screen.findByText(/Valid Kryptex ID/)).toBeInTheDocument();
  finish();

  // Home: the pinned miner installs itself, and Start waits for it.
  await waitFor(() => expect(backend.calls).toContain("install_miner"), { timeout: 4000 });
  const start = await screen.findByRole("button", { name: "Start" }, { timeout: 5000 });
  await waitFor(() => expect(start).toBeEnabled());
  // The first Start explains the panel, one control at a time, and only then mines.
  fireEvent.click(start);
  expect(await screen.findByText("Erebor picks the coin")).toBeInTheDocument();
  expect(backend.calls).not.toContain("start_mining");
  next();
  expect(await screen.findByText("How hard it works")).toBeInTheDocument();
  next();
  expect(await screen.findByText("When it mines")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("switch", { name: "Mine only when it pays" }));
  await waitFor(() => expect(backend.config.energy.stopIfUnprofitable).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Start mining" }));
  expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
  expect(backend.config.wallet).toBe("krxTEST01");
  expect(backend.config.energy).toMatchObject({ pricePerKwh: 0.25, stopIfUnprofitable: true });
  expect(backend.config.onboardingCompleted).toBe(true);
  // Once: it doesn't come back.
  await waitFor(() => expect(localStorage.getItem("erebor.firstStart")).toBeNull());
});

test("onboarding: a Monero address mines Monero to that wallet", async () => {
  installMockBackend();
  render(<App />);
  await screen.findByText("What can your computer really earn?");
  setUp();
  fireEvent.change(screen.getAllByRole("textbox")[0], {
    target: { value: VALID_WALLET },
  });
  expect(await screen.findByText(/Monero address: the PC mines Monero/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Finish" })).toBeEnabled();
});

test("demo mode: start and stop from Home", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Start" }));

  expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
  expect(screen.getByRole("status", { name: /data is simulated/ })).toBeInTheDocument();
  // Right after start the status line says what is happening instead of going blank.
  expect(screen.getAllByText("Starting the miner…").length).toBeGreaterThan(0);
  await waitFor(() => expect(screen.getAllByText(/kH\/s/).length).toBeGreaterThan(0), {
    timeout: 5000,
  });

  // Just start and stop (or a break): no pause button.
  expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  fireEvent.click(await screen.findByRole("button", { name: "Start" }));
  expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
});

test("the app's settings and a computer are two windows over Home: each has only its own", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  // ⌘, / Ctrl+, opens Settings like any desktop app: only the app's.
  fireEvent.keyDown(window, { key: ",", ctrlKey: true });
  const settings = await screen.findByRole("dialog", { name: "Settings" });
  expect(screen.queryByText("Language")).not.toBeInTheDocument();
  // All of it at once: no sections to go through.
  expect(within(settings).getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
  expect(within(settings).getByRole("switch", { name: "Desktop notifications" })).toBeVisible();
  // Erasing asks first.
  fireEvent.click(within(settings).getByRole("button", { name: "Erase…" }));
  const erase = await screen.findByRole("alertdialog", { name: /Erase everything/ });
  fireEvent.click(within(erase).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(within(settings).getByText("Managed computers")).toBeInTheDocument();
  expect(within(settings).queryByText("Electricity")).not.toBeInTheDocument();
  fireEvent.keyDown(settings, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await home();
  // A computer opens the same way: everything about it in one window.
  fireEvent.click(screen.getByRole("button", { name: /settings$/ }));
  const sheet = await screen.findByRole("dialog");
  for (const text of ["Payouts", "Time bands", "Hours", "GPU power limit", "Automatic restart"])
    expect(await within(sheet).findByText(text)).toBeInTheDocument();
  expect(within(sheet).queryByText("Language")).not.toBeInTheDocument();
  // What is rarely touched stays folded.
  expect(screen.queryByText("XMRig")).not.toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole("button", { name: /^Advanced/ }));
  expect(await screen.findByText("XMRig")).toBeInTheDocument();
  for (const gone of ["Alerts", "Benchmark", "Export configuration"])
    expect(within(sheet).queryByText(gone)).not.toBeInTheDocument();
  // No release found: it says so, instead of leaving the question open.
  fireEvent.click(within(sheet).getByRole("button", { name: "Check now" }));
  expect(await within(sheet).findByText("Everything is up to date")).toBeInTheDocument();
  expect(screen.queryByText(/^section\./)).not.toBeInTheDocument();
  // Escape goes back to the rest of the window first, then closes it.
  fireEvent.keyDown(sheet, { key: "Escape" });
  await waitFor(() => expect(screen.queryByText("XMRig")).not.toBeInTheDocument());
  expect(within(sheet).getByRole("button", { name: "Advanced" })).toBeInTheDocument();
  fireEvent.keyDown(sheet, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(useApp.getState().page).toBe("dashboard");
});

test("today's plan uses the engine's window rule: Monday = 0, windows cross midnight", async () => {
  const { inWindow, gridPrice } = await import("./lib/day");
  const all = Array(7).fill(true);
  const monOnly = [true, false, false, false, false, false, false];
  // 22:00–06:00 started on Monday: Monday 23:00 and Tuesday 05:00 are in, Tuesday 07:00 is not.
  expect(inWindow(monOnly, 22 * 60, 6 * 60, 0, 23 * 60)).toBe(true);
  expect(inWindow(monOnly, 22 * 60, 6 * 60, 1, 5 * 60)).toBe(true);
  expect(inWindow(monOnly, 22 * 60, 6 * 60, 1, 7 * 60)).toBe(false);
  expect(inWindow(monOnly, 22 * 60, 6 * 60, 0, 5 * 60)).toBe(false);
  expect(inWindow(all, 60, 60, 3, 0)).toBe(true);
  const e = {
    pricePerKwh: 0.3,
    bands: [{ startMinute: 19 * 60, endMinute: 8 * 60, days: all, price: 0.1 }],
  } as unknown as Parameters<typeof gridPrice>[0];
  expect(gridPrice(e, 2, 20 * 60)).toBe(0.1);
  expect(gridPrice(e, 2, 12 * 60)).toBe(0.3);
});

test("demo banner: exit demo returns to the real onboarding when nothing real is configured", async () => {
  const backend = installMockBackend({
    onboardingCompleted: true,
    demoMode: true,
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Exit demo" }));
  expect(await screen.findByRole("button", { name: "Set up this computer" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /demo/i })).not.toBeInTheDocument();
  expect(backend.config.demoMode).toBe(false);
  expect(backend.config.onboardingCompleted).toBe(false);
});

test("payouts: main payout and each coin's wallet; what Home's panel sets is not repeated", async () => {
  installMockBackend({ onboardingCompleted: true, wallet: VALID_WALLET });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("payouts"));
  expect(await screen.findByText("Your earnings go to")).toBeInTheDocument();
  expect(await screen.findByText("Pearl")).toBeInTheDocument();
  const sheet = within(screen.getByRole("dialog"));
  expect(sheet.queryByRole("radio", { name: /Eco/ })).not.toBeInTheDocument();
  expect(sheet.queryByRole("combobox", { name: "Coin" })).not.toBeInTheDocument();
});

test("rules: idle and only-when-it-pays among Home's controls, the hours in the computer's window", async () => {
  const backend = installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  const idle = "Mine only when the PC is idle";
  fireEvent.click(await screen.findByRole("switch", { name: idle }));
  await waitFor(() => expect(backend.config.performance.idleMinutes).toBe(5));
  fireEvent.keyDown(screen.getByRole("combobox", { name: idle }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name: "After 15 min" }), { key: "Enter" });
  // Quick changes add up instead of overwriting each other.
  fireEvent.click(screen.getByRole("switch", { name: "Mine only when it pays", hidden: true }));
  await waitFor(() => expect(backend.config.energy.stopIfUnprofitable).toBe(true));
  expect(backend.config.performance.idleMinutes).toBe(15);
  act(() => useApp.getState().setPage("overview"));
  fireEvent.click(await screen.findByRole("switch", { name: "Schedule" }));
  await waitFor(() => expect(backend.config.schedule.enabled).toBe(true));
  const from = await screen.findByLabelText("from");
  fireEvent.blur(from, { target: { value: "21:30" } });
  await waitFor(() => expect(backend.config.schedule.startMinute).toBe(21 * 60 + 30));
  expect(backend.config.performance.idleMinutes).toBe(15);
});

test("time bands: an end is saved when let go, midnight as 0, and the next band takes the hours left", async () => {
  const backend = installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("energy"));
  const add = await screen.findByRole("button", { name: "Add" });
  const bands = () => backend.config.energy.bands.map((b) => [b.startMinute, b.endMinute]);
  fireEvent.click(add);
  await waitFor(() => expect(bands()).toEqual([[19 * 60, 8 * 60]]));
  const end = await screen.findByRole("slider", { name: "End" });
  fireEvent.change(end, { target: { value: "1440" } });
  expect(bands()).toEqual([[19 * 60, 8 * 60]]);
  fireEvent.pointerUp(end);
  await waitFor(() => expect(bands()).toEqual([[19 * 60, 0]]));
  expect(end).toHaveValue("1440");
  fireEvent.click(add);
  await waitFor(() => expect(bands()[1]).toEqual([0, 19 * 60]));
});

test("advice: a Monero payout is told how to get BTC; a manual coin is told to go back to automatic", async () => {
  const backend = installMockBackend({
    onboardingCompleted: true,
    wallet: VALID_WALLET,
    coin: "XMR",
    miner: {
      path: "/demo/xmrig",
      version: "6.27.0",
      sha256: null,
      verified: true,
    },
  });
  render(<App />);
  expect(await screen.findByText(/with a Monero address you receive XMR/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Change payout" }));
  expect((await screen.findAllByText("Monero address")).length).toBeGreaterThan(0);
  backend.config.wallet = "krxABC123";
  act(() => useApp.getState().setConfig(backend.config));
  act(() => useApp.getState().setPage("dashboard"));
  expect(await screen.findByText(/you picked Monero by hand/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use the automatic choice" }));
  fireEvent.click(await screen.findByRole("button", { name: "Yes, automatic choice" }));
  await waitFor(() => expect(backend.config.coin).toBe("AUTO"));
  // Back on automatic the advice has nothing to warn about: no tip on Home.
  await waitFor(() =>
    expect(screen.queryByText(/you picked Monero by hand/)).not.toBeInTheDocument(),
  );
});

test("help: question marks explain terms in plain words", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("energy"));
  const help = (await screen.findAllByRole("button", { name: /^What is: / }))[0];
  const name = help.getAttribute("aria-label")!.replace("What is: ", "");
  fireEvent.click(help);
  expect((await screen.findByRole("dialog", { name })).textContent!.length).toBeGreaterThan(40);
});

test("onboarding: earnings can go straight to a Bitcoin wallet", async () => {
  const backend = installMockBackend();
  render(<App />);
  await screen.findByText("What can your computer really earn?");
  setUp();
  // No service to pick: the address says where earnings go.
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  const input = screen.getAllByRole("textbox")[0];
  fireEvent.change(input, {
    target: { value: "bc1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0345" },
  });
  expect(await screen.findByText(/Valid Bitcoin address/)).toBeInTheDocument();
  finish();
  await waitFor(() =>
    expect(backend.config.wallet).toBe("bc1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0345"),
  );
});

test("Kryptex payout: the Bitcoin balance is spelled out in BTC", async () => {
  installMockBackend({
    onboardingCompleted: true,
    demoMode: true,
    wallet: "krxABC123",
  });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("stats"));
  expect(await screen.findByText("Sent to Kryptex in all")).toBeInTheDocument();
  expect(screen.getByText(/0\.00000011 BTC/)).toBeInTheDocument();
});

test("home: money net of electricity (or says it is not counted), the live figures, the sensors a click away", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  // No electricity price set: the figure is the revenue, and says how to count the power.
  expect(await screen.findByRole("heading", { name: "Revenue today" })).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: /Set the price/ })).toBeInTheDocument();
  expect(screen.queryByText("Erebor fee")).not.toBeInTheDocument();
  // The picked computer's line, clicked again: its charts unfold under it, and fold back.
  const line = screen.getAllByRole("button").find((b) => b.hasAttribute("aria-pressed"))!;
  expect(line).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(line);
  const load = () => screen.queryByText("Load", { selector: "p" });
  await waitFor(() => expect(load()).toBeInTheDocument());
  // Live charts fill in as readings arrive (one every 2 s).
  // It mines on the processor: only that has figures.
  expect(screen.getByText(/Demo CPU 8-Core/)).toBeInTheDocument();
  expect(screen.queryByText("Demo GPU")).not.toBeInTheDocument();
  // On the graphics card it has them, and the processor is a line under.
  act(() =>
    useApp.setState((s) => ({
      status: { ...s.status!, coin: { ...s.status!.coin, device: "gpu" as const } },
    })),
  );
  expect(screen.getByText("Demo GPU")).toBeInTheDocument();
  expect(screen.getByText(/Demo CPU 8-Core/)).toBeInTheDocument();
  expect(useApp.getState().page).toBe("dashboard");
  fireEvent.click(line);
  await waitFor(() => expect(load()).not.toBeInTheDocument());
  // The live figures beside do the same.
  fireEvent.click(screen.getByRole("button", { name: "Sensors" }));
  await waitFor(() => expect(load()).toBeInTheDocument());
  // They are not in the computer's window any more, its limits are.
  fireEvent.click(line);
  await waitFor(() => expect(load()).not.toBeInTheDocument());
  act(() => useApp.getState().setPage("computer"));
  expect(await screen.findByText("Temperature and limits")).toBeInTheDocument();
  expect(load()).not.toBeInTheDocument();
});

test("coins & wallets: the main payout can be changed from a clear dialog", async () => {
  const backend = installMockBackend({
    onboardingCompleted: true,
    wallet: "krxOLD123",
    miner: {
      path: "/demo/xmrig",
      version: "6.27.0",
      sha256: null,
      verified: true,
    },
  });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("payouts"));
  fireEvent.click(await screen.findByRole("button", { name: "Change" }));
  expect(
    await screen.findByRole("heading", {
      name: "Where do you want your earnings?",
    }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "krxNEW123" },
  });
  expect(await screen.findByText(/Valid Kryptex ID/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(backend.config.wallet).toBe("krxNEW123"));
});

test("coins & wallets: every coin opens, saying what mining it takes and what is missing", async () => {
  installMockBackend({
    onboardingCompleted: true,
    wallet: VALID_WALLET,
  });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("payouts"));
  // Its row says what stops it first, and inside only what else is missing.
  const row = await screen.findByRole("button", { name: "Wallet and pool, Conflux" });
  expect(row).toHaveTextContent("Needs a Kryptex ID or a Bitcoin address, or your own wallet");
  fireEvent.click(row);
  expect(await screen.findByText("Needs lolMiner")).toBeInTheDocument();
  expect(screen.getByText("Needs an NVIDIA or AMD graphics card")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Install/ })).toBeInTheDocument();
  // The own-wallet route is already selected, on the first listed pool.
  expect(screen.getByRole("radio", { name: "My CFX wallet" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(screen.getByRole("combobox", { name: "Pool" })).toHaveTextContent("Kryptex");
});

test("coins & wallets: a coin's row sets its own wallet, once valid, and leaves it out of automatic", async () => {
  const backend = installMockBackend({
    onboardingCompleted: true,
    wallet: VALID_WALLET,
    miner: {
      path: "/demo/xmrig",
      version: "6.27.0",
      sha256: null,
      verified: true,
    },
  });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("payouts"));
  fireEvent.click(await screen.findByRole("button", { name: "Wallet and pool, Monero" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Automatic mode may pick it" }));
  fireEvent.click(screen.getByRole("radio", { name: "My XMR wallet" }));
  const input = screen.getByRole("textbox", { name: /Monero address/ });
  fireEvent.change(input, { target: { value: "4bad" } });
  expect(await screen.findByText(/Not a valid address/)).toBeInTheDocument();
  fireEvent.blur(input);
  await waitFor(() => expect(backend.config.autoExclude).toEqual(["XMR"]));
  expect(backend.config.coinWallets).toEqual({});
  const good = `4${"a".repeat(94)}`;
  fireEvent.change(input, { target: { value: good } });
  expect(await screen.findByText("Valid Monero address")).toBeInTheDocument();
  fireEvent.blur(input);
  await waitFor(() => expect(backend.config.coinWallets).toEqual({ XMR: good }));
  expect(backend.config.autoExclude).toEqual(["XMR"]);
  // The main payout again, then back to the wallet: the address wasn't lost.
  fireEvent.click(screen.getByRole("radio", { name: "Main payout" }));
  await waitFor(() => expect(backend.config.coinWallets).toEqual({}));
  fireEvent.click(screen.getByRole("radio", { name: "My XMR wallet" }));
  await waitFor(() => expect(backend.config.coinWallets).toEqual({ XMR: good }));
  // Its line follows: the own wallet with its pool, and that automatic skips it.
  expect(await screen.findByText(/Own wallet, .+ · left out of automatic/)).toBeInTheDocument();
});

test("notifications: repeats merge into one toast with a count; each closes", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  act(() => {
    const { toast } = useApp.getState();
    toast("warning", "Pool non raggiungibile");
    toast("warning", "Pool non raggiungibile");
    toast("info", "Moneta cambiata");
  });
  expect(await screen.findByText("Pool non raggiungibile ×2")).toBeInTheDocument();
  expect(screen.getByText("Moneta cambiata")).toBeInTheDocument();
  expect(screen.queryByText("Pool non raggiungibile")).not.toBeInTheDocument();
  const n = screen.getAllByRole("button", { name: "Close toast" }).length;
  fireEvent.click(screen.getAllByRole("button", { name: "Close toast" })[0]);
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "Close toast" })).toHaveLength(n - 1),
  );
});

test("mode: while mining a change restarts the miner, so it is confirmed first; cancel keeps the mode", async () => {
  const backend = installMockBackend({
    onboardingCompleted: true,
    demoMode: true,
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Start" }));
  await waitFor(() => expect(backend.calls).toContain("start_mining"));
  fireEvent.click(await screen.findByRole("radio", { name: "Maximum" }));
  // The dialog's own button (its close cross has the same name).
  fireEvent.click((await screen.findAllByRole("button", { name: "Cancel" })).at(-1)!);
  expect(backend.config.performance.preset).toBe("balanced");
  fireEvent.click(screen.getByRole("radio", { name: "Maximum" }));
  fireEvent.click(await screen.findByRole("button", { name: "Yes, switch" }));
  await waitFor(() => expect(backend.config.performance.preset).toBe("performance"));
  // Custom starts at the current share: nothing restarts, so nothing is asked.
  fireEvent.click(screen.getByRole("button", { name: /^Set the power level by hand/ }));
  await waitFor(() => expect(backend.config.performance.preset).toBe("custom"));
  expect(backend.config.performance.customThreadsPercent).toBe(100);
  expect(screen.queryByRole("button", { name: "Yes, switch" })).not.toBeInTheDocument();
});

test("onboarding: what it earns comes first, follows the price and the hours, and starts nothing", async () => {
  const backend = installMockBackend();
  render(<App />);
  await screen.findByText("What can your computer really earn?");
  // No price yet: what is mined, called that, and no net made up.
  expect(await screen.findByText("A month, before electricity")).toBeInTheDocument();
  const price = screen.getByRole("textbox", { name: /Electricity price/ });
  fireEvent.change(price, { target: { value: "0.10" } });
  expect(await screen.findByText("Net a month, estimated")).toBeInTheDocument();
  expect(await screen.findByText(/a day, after every fee/)).toBeInTheDocument();
  fireEvent.change(price, { target: { value: "0.90" } });
  expect(await screen.findByText(/costs more than it earns/)).toBeInTheDocument();
  expect(backend.calls).not.toContain("start_mining");
  expect(backend.calls).not.toContain("install_miner");
  fireEvent.click(screen.getByRole("button", { name: "Set up this computer" }));
  expect(await screen.findByText("Where do earnings go?")).toBeInTheDocument();
});

test("earnings: the next payout says what is missing and never passes an estimate off as a balance", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true, wallet: "krxDEMO01" });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("stats"));
  const next = within(await screen.findByRole("region", { name: "Next payout" }));
  expect(next.getByText("73.68%")).toBeInTheDocument();
  expect(next.getByText(/6,580 sats to go/)).toBeInTheDocument();
  expect(next.getByText(/From the work Kryptex measured/)).toBeInTheDocument();
  fireEvent.click(next.getByRole("button", { name: "Details" }));
  expect(next.queryByRole("textbox")).toBeNull(); // nothing to copy by hand
});

test("earnings: past the minimum of a private balance there is no bar, it may be withdrawn already", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true, wallet: "krxDEMO02" });
  window.history.replaceState(null, "", "?payout=past");
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("stats"));
  const next = within(await screen.findByRole("region", { name: "Next payout" }));
  expect(next.getByText(/unless you already did/)).toBeInTheDocument();
  expect(next.queryByRole("progressbar")).toBeNull();
  window.history.replaceState(null, "", "/");
});

test("home: the coin menu has automatic first, then what this computer can mine, asked before it changes", async () => {
  const backend = installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Coin" }), { key: "Enter" });
  const menu = await screen.findByRole("listbox");
  const all = within(menu).getAllByRole("option");
  expect(all[0]).toHaveTextContent(/^Automatic/);
  expect(all[0]).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(within(menu).getByRole("option", { name: /^Monero/ }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("button", { name: "Yes, switch coin" }));
  await waitFor(() => expect(backend.config.coin).toBe("XMR"));
});

test("with more than one computer Home has a line for each; a click picks the one on the right", async () => {
  installMockBackend({ onboardingCompleted: true, demoMode: true }, { devices: true });
  render(<App />);
  await home();
  const rows = useApp.getState().fleet!.devices;
  for (const r of rows)
    expect(
      await screen
        .findByRole("button", { name: `Start ${r.name}` })
        .catch(() => screen.getByRole("button", { name: `Stop ${r.name}` })),
    ).toBeInTheDocument();
  expect(
    within(screen.getByRole("navigation", { name: "Erebor" })).getByText("Computers"),
  ).toBeInTheDocument();
});

test("a computer set to manage only opens on another one and can't be picked", async () => {
  installMockBackend(
    { onboardingCompleted: true, demoMode: true, mineHere: false },
    { devices: true },
  );
  render(<App />);
  await waitFor(() => expect(useApp.getState().target).not.toBeNull());
  expect(useApp.getState().page).toBe("dashboard");
  await home();
  // It has no day of its own: no line, nothing to start.
  const own = useApp.getState().fleet!.devices.find((d) => d.id === "local")!;
  expect(screen.queryByRole("button", { name: `Start ${own.name}` })).not.toBeInTheDocument();
});

test("home says what outside Erebor slows mining down: another miner, a card held below stock power", async () => {
  window.history.pushState({}, "", "/?outside");
  try {
    installMockBackend({ onboardingCompleted: true, demoMode: true });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    expect(
      await screen.findByText(/SRBMiner-MULTI \(25826\) is mining on this computer outside Erebor/),
    ).toBeInTheDocument();
    expect(screen.getByText(/runs at 160 W instead of its stock 200 W/)).toBeInTheDocument();
    expect(screen.getByText("nvidia-smi -pl 200")).toBeInTheDocument();
    // Erebor's own limit refused by the driver: let Erebor set it (Linux, once): on another
    // computer the command to run there, on this one a button.
    expect(screen.getByText(/You set 180 W, but the card runs at 200 W/)).toBeInTheDocument();
    if (useApp.getState().target != null) {
      expect(screen.getByText("erebor gpu allow")).toBeInTheDocument();
      await act(() => useApp.getState().selectDevice(null));
    }
    // (The mock answers for every computer with one engine: this one mines too.)
    fireEvent.click(
      await screen.findByRole("button", { name: "Let Erebor set it" }, { timeout: 4000 }),
    );
    expect(
      await screen.findByText("Done: Erebor sets the power limit from now on."),
    ).toBeInTheDocument();
  } finally {
    window.history.pushState({}, "", "/");
  }
});

test("a computer's settings apply at once; what restarts a running miner is asked first", async () => {
  const backend = installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<App />);
  await home();
  act(() => useApp.getState().setPage("computer"));
  const { autoRestart, stopOnOverheat } = backend.config.safety;
  // Two in a row: the second builds on the first, neither is lost.
  fireEvent.click(await screen.findByRole("switch", { name: "Automatic restart" }));
  fireEvent.click(screen.getByRole("switch", { name: /^Stop mining/ }));
  await waitFor(() => expect(backend.config.safety.stopOnOverheat).toBe(!stopOnOverheat));
  expect(backend.config.safety.autoRestart).toBe(!autoRestart);
  act(() => useApp.setState((s) => ({ status: { ...s.status!, state: "running" as const } })));
  const limit = () => screen.getByRole("textbox", { name: "GPU power limit" });
  const type = (value: string) => fireEvent.blur(limit(), { target: { value } });
  type("150");
  expect(await screen.findByText("Restart the miner?")).toBeInTheDocument();
  expect(backend.config.performance.gpuPowerLimitW).toBeNull();
  // Turned down: the field shows what is saved.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(limit()).toHaveValue(""));
  type("150");
  fireEvent.click(await screen.findByRole("button", { name: "Yes, switch" }));
  await waitFor(() => expect(backend.config.performance.gpuPowerLimitW).toBe(150));
  // The theme is the app's state: applied at once, no bar.
  act(() => useApp.getState().setPage("settings"));
  fireEvent.click(await screen.findByRole("radio", { name: /Light/ }));
  await waitFor(() => expect(backend.config.theme).toBe("light"));
});

test("the big figure's symbol changes the currency everywhere; the electricity bill keeps its own", async () => {
  const backend = installMockBackend({ onboardingCompleted: true, demoMode: true });
  backend.config.energy.pricePerKwh = 0.25;
  render(<App />);
  await home();
  const symbol = await screen.findByRole("combobox", { name: /Currency: EUR/ });
  await waitFor(() => expect(symbol).toBeEnabled());
  fireEvent.keyDown(symbol, { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("option", { name: /US Dollar/ }), { key: "Enter" });
  expect(await screen.findByRole("combobox", { name: /Currency: USD/ })).toBeInTheDocument();
  expect(localStorage.getItem("erebor.currency")).toBe("USD");
  act(() => useApp.getState().setPage("stats"));
  expect(await screen.findByRole("combobox", { name: /Currency: USD/ })).toBeInTheDocument();
  expect(backend.config.energy).toMatchObject({ currency: "EUR", pricePerKwh: 0.25 });
  act(() => useApp.setState({ currency: null }));
  localStorage.removeItem("erebor.currency");
});
