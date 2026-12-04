import { listen } from "@tauri-apps/api/event";
import { Skeleton } from "./components/shadcn/skeleton";
import { Component, Suspense, useEffect, useRef, type ReactNode } from "react";
import { Layout, Logo } from "./components/Layout";
import { Button } from "./components/ui";
import { alertText } from "./lib/alerts";
import { translateError, useLang, useT } from "./lib/i18n";
import { fleet, inApp, launchReady } from "./lib/api";
import {
  useApp,
  minesHere,
  useLocalMining,
  useResolvedTheme,
  type Page,
  useAppPick,
} from "./lib/store";
import { eventText } from "./components/Alerts";
import Coins from "./pages/Coins";
import Computer from "./pages/Computer";
import Dashboard from "./pages/Dashboard";
import DeviceDetail from "./pages/DeviceDetail";
import Devices from "./pages/Devices";
import Earnings from "./pages/Earnings";
import Onboarding from "./pages/Onboarding";
import Settings from "./pages/Settings";
import ComputerSettings from "./pages/ComputerSettings";

const PAGES = {
  dashboard: Dashboard,
  stats: Earnings,
  coins: Coins,
  computer: Computer,
  computerSettings: ComputerSettings,
  settings: Settings,
  devices: Devices,
  device: DeviceDetail,
};
/** This computer's mining pages: they need its setup (onboarding) first. */
const LOCAL_PAGES = ["dashboard", "stats", "coins", "computer", "computerSettings"];

export default function App() {
  const { init, refreshStatus, config, page, status, loadError, toast, setupLocal } = useAppPick(
    "init",
    "refreshStatus",
    "config",
    "page",
    "status",
    "loadError",
    "toast",
    "setupLocal",
  );
  const lastAlert = useRef<number | null>(null);
  const theme = useResolvedTheme();
  const target = useApp((s) => s.target);

  useEffect(() => {
    // Loaded hidden behind the launch window (Splash.tsx); shown once its data is in and
    // the first page has had a moment to fetch its own.
    void init().finally(() => inApp() && setTimeout(launchReady, 600));
    const id = setInterval(refreshStatus, 2000);
    return () => clearInterval(id);
  }, [init, refreshStatus]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = config?.language ?? "en";
  }, [theme, config?.language]);

  // Another computer's alerts arrive as device events (useFleetAlerts): new baseline.
  useEffect(() => {
    lastAlert.current = null;
  }, [target]);

  // Backend alerts → toasts (only new ones; the first status sets the baseline).
  useEffect(() => {
    if (!status || target != null) return;
    const maxId = Math.max(0, ...status.alerts.map((a) => a.id));
    if (lastAlert.current != null) {
      const lang = config?.language ?? "en";
      for (const a of status.alerts.filter((a) => a.id > lastAlert.current!)) {
        const text = alertText(lang, a);
        if (text) toast(a.level, text);
      }
    }
    lastAlert.current = maxId;
  }, [status, config?.language, toast, target]);

  // The menu bar panel opens a page here (src-tauri/src/panel.rs, "open").
  useEffect(() => {
    if (!inApp()) return;
    const off = listen<{ page: Page; id: string | null }>("navigate", ({ payload: p }) => {
      const s = useApp.getState();
      if (p.page === "device" && p.id) s.openDevice(p.id);
      else s.setPage(p.page);
    }).catch(() => null);
    return () => void off.then((f) => f?.());
  }, []);

  const localOn = useLocalMining();
  const setPage = useApp((s) => s.setPage);
  // This computer's pages aren't shown when only other devices are managed.
  useEffect(() => {
    if (!localOn && LOCAL_PAGES.includes(page)) setPage("devices");
  }, [localOn, page, setPage]);
  const fleetOn = useApp((s) => !minesHere(s.config) || (s.fleet?.devices.length ?? 0) > 1);
  useFleetAlerts(fleetOn);

  if (loadError) return <Unreachable error={loadError} />;
  if (!config) {
    return (
      <div className="flex h-full items-center justify-center">
        <Skeleton className="h-8 w-40" />
      </div>
    );
  }
  // Managing devices needs no mining setup here; turning mining on here asks for it.
  // Another computer is set up from its pages (the Home shows what is missing).
  if (!config.onboardingCompleted && target == null && (minesHere(config) || setupLocal))
    return <Onboarding />;
  // Only other devices are managed: this computer's mining pages aren't there.
  const Page = !localOn && LOCAL_PAGES.includes(page) ? Devices : PAGES[page];
  return (
    <Layout>
      <PageBoundary key={page}>
        <Suspense fallback={<Skeleton className="h-8 w-40" />}>
          <Page />
        </Suspense>
      </PageBoundary>
    </Layout>
  );
}

/**
 * A page that throws shows a short message instead of a blank window; the sidebar (and
 * the tray) keep working, so mining can still be stopped. Reset by changing page.
 */
class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(e);
  }
  render() {
    return this.state.failed ? <PageFailed /> : this.props.children;
  }
}

function PageFailed() {
  const t = useT();
  return (
    <div className="p-8 text-sm" role="alert">
      <p className="text-danger">{t("app.pageFailed")}</p>
      <Button className="mt-4" onClick={() => location.reload()}>
        {t("computer.retry")}
      </Button>
    </div>
  );
}

/** The engine does not answer: say why and offer a retry. */
function Unreachable({ error }: { error: string }) {
  const t = useT();
  const init = useApp((s) => s.init);
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-sm space-y-4 text-center" role="alert">
        <Logo className="mx-auto h-10 w-auto" />
        <p className="text-sm text-danger">{translateError("en", error)}</p>
        <div className="flex justify-center gap-2">
          <Button onClick={() => init()}>{t("computer.retry")}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Device events into the store (for the notifications page and badge), and new warnings
 * and errors as toasts (the first read sets the baseline).
 */
function useFleetAlerts(on: boolean) {
  const t = useT();
  const lang = useLang();
  const toast = useApp((s) => s.toast);
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!on) return;
    const poll = async () => {
      try {
        const ev = await fleet.events(last.current ?? 0, last.current == null ? 300 : 50);
        const max = Math.max(last.current ?? 0, ...ev.map((e) => e.id));
        if (ev.length) {
          const known = new Set(useApp.getState().events.map((e) => e.id));
          const fresh = ev.filter((e) => !known.has(e.id));
          useApp.setState((s) => ({
            events: [...fresh, ...s.events].sort((a, b) => b.id - a.id).slice(0, 300),
          }));
        }
        if (last.current != null) {
          for (const e of ev.filter((e) => e.level !== "info" && e.id > last.current!).reverse()) {
            const text = eventText(t, lang, e);
            if (text) toast(e.level, `${e.deviceName ?? ""}: ${text}`);
          }
        }
        last.current = max;
      } catch {
        // Device management unavailable: nothing to report.
      }
    };
    poll();
    const id = setInterval(poll, 5000);
    return () => clearInterval(id);
  }, [on, lang]);
}
