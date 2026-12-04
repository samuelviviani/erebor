import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { inApp } from "./lib/api";
import "./index.css";

async function boot() {
  // Before the dev mock below makes the browser look like the app.
  const real = inApp();
  // Browser preview during development only (no Tauri backend): simulated IPC,
  // clearly flagged as demo. Never included in production builds.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    const { installMockBackend } = await import("./dev/mockBackend");
    // ?demo opens straight on the app with simulated data (screenshots, design work).
    const q = new URLSearchParams(location.search);
    const demo = q.has("demo");
    // ?cfg={...} adds config fields (whole objects), e.g. to show options switched on.
    const cfg = q.get("cfg");
    installMockBackend(
      demo
        ? { onboardingCompleted: true, demoMode: true, ...(cfg ? JSON.parse(cfg) : {}) }
        : undefined,
      // ?demo: the site's screenshot set, one Antminer S21 Pro mining Bitcoin.
      // ?devices: the full simulated fleet (offline server, losing rig, hot ASIC…).
      // ?farm: a ~180-machine farm in racks (dev/mockFarm.ts).
      { devices: q.has("farm") ? "farm" : q.has("devices") ? true : demo ? "asic" : false },
    );
    // ?page=energy opens a section directly (no tour), for screenshots.
    const page = q.get("page");
    if (page) {
      localStorage.setItem("erebor.guideSeen", "1");
      const { useApp } = await import("./lib/store");
      // ?device=<id> with ?page=device: that device's page.
      useApp.setState({ page: page as never, deviceId: q.get("device") });
      // Startup sends a multi-computer setup to the device list (more than once): undo it for a few seconds.
      const unsub = useApp.subscribe((s) => {
        if (s.page === "devices" && page !== "devices") useApp.setState({ page: page as never });
      });
      setTimeout(unsub, 4000);
    }
  }
  // The macOS menu bar panel is the same bundle in another window (src-tauri/src/panel.rs).
  // `?tray` shows it in the browser preview (with ?demo for simulated data).
  // The launch window (src/Splash.tsx) too; `?splash` in the browser preview.
  const view = real
    ? getCurrentWindow().label
    : import.meta.env.DEV
      ? ["tray", "splash"].find((v) => new URLSearchParams(location.search).has(v))
      : undefined;
  if (view === "tray" || view === "splash") document.documentElement.dataset.view = view;
  const Root =
    view === "tray"
      ? (await import("./TrayPanel")).default
      : view === "splash"
        ? (await import("./Splash")).default
        : App;
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}
boot();
