import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installMockBackend } from "./dev/mockBackend";
import TrayPanel from "./TrayPanel";

// jsdom has none: the theme may follow the system's.
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

test("menu bar panel: start, the break and the rules without opening Erebor", async () => {
  const backend = installMockBackend({ onboardingCompleted: true, demoMode: true });
  render(<TrayPanel />);
  fireEvent.click(await screen.findByRole("button", { name: "Start mining" }));
  expect(await screen.findByRole("button", { name: "Stop mining" })).toBeInTheDocument();
  // The breaks stay folded until asked for.
  expect(screen.queryByRole("button", { name: "1 h" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Pause for…" }));
  fireEvent.click(screen.getByRole("button", { name: "1 h" }));
  expect(await screen.findByRole("button", { name: /Start mining|Resume now/ })).toBeVisible();
  fireEvent.click(screen.getByRole("switch", { name: "Only when I'm not using it" }));
  await waitFor(() => expect(backend.config.performance.idleMinutes).toBe(5));
});

test("menu bar panel: nothing set up yet offers the setup, not a dead Start", async () => {
  installMockBackend();
  render(<TrayPanel />);
  expect(await screen.findByRole("button", { name: "Set up this computer" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start mining" })).not.toBeInTheDocument();
});

test("menu bar panel: another computer is stopped only from beside its figures", async () => {
  const backend = installMockBackend(
    { onboardingCompleted: true, demoMode: true, mineHere: false },
    { devices: "fleet" },
  );
  render(<TrayPanel />);
  const line = await screen.findByRole("button", { name: /^gaming-pc/ });
  // Nothing stops anything at a glance, one or all of them.
  expect(screen.queryByRole("button", { name: /Stop/ })).not.toBeInTheDocument();
  fireEvent.click(line);
  expect(screen.getByText("Temperature")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Stop gaming-pc" }));
  expect(await screen.findByRole("button", { name: "Start gaming-pc" })).toBeInTheDocument();
  expect(backend.calls).toContain("fleet_mining");
});
