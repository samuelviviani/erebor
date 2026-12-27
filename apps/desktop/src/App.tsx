import { listen } from "@tauri-apps/api/event";
import { Skeleton } from "./components/shadcn/skeleton";
import { Component, Suspense, useEffect, useRef, type ReactNode } from "react";
import { Layout } from "./components/Layout";
import { Logo } from "./components/Logo";
import { Button } from "./components/ui";
import { alertText } from "./lib/alerts";
import { translateError, useT } from "./lib/i18n";
import { fleet, inApp, launchReady, on } from "./lib/api";
import {
  isComputerPage,
  minesHere,
  useApp,
  useAppPick,
  ownWorks,
  useResolvedTheme,
  type Page,
  type Place,
} from "./lib/store";
import { eventText } from "./components/Alerts";
import Earnings from "./pages/Earnings";
import Home from "./pages/Home";
import Onboarding from "./pages/Onboarding";
import Settings from "./pages/Settings";
import { ComputerSheet } from "./pages/ComputerSheet";
import { everyVisible } from "./lib/visible";

/** The two places, each with its own panel on the right. */
const PLACES = { dashboard: Home, stats: Earnings };
export default function App() {
  const { init, refreshStatus, config, page, place, status, loadError, toast, setupLocal } =
    useAppPick(
      "init",
      "refreshStatus",
      "config",
      "page",
      "place",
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
    return everyVisible(refreshStatus, 2000);
  }, [init, refreshStatus]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const working = useApp(ownWorks);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-working", working);
  }, [working]);

  // Another computer's alerts arrive as device events (useFleetAlerts): new baseline.
  useEffect(() => {
    lastAlert.current = null;
  }, [target]);

  // Backend alerts → toasts (only new ones; the first status sets the baseline).
  useEffect(() => {
    if (!status || target != null) return;
    const maxId = Math.max(0, ...status.alerts.map((a) => a.id));
    if (lastAlert.current != null) {
      for (const a of status.alerts.filter((a) => a.id > lastAlert.current!)) {
        const text = alertText(a);
        if (text) toast(a.level, text);
      }
    }
    lastAlert.current = maxId;
  }, [status, toast, target]);

  // The menu bar panel opens a page here (src-tauri/src/panel.rs, "open").
  useEffect(() => {
    if (!inApp()) return;
    const off = listen<{ page: Page; id: string | null }>("navigate", ({ payload: p }) => {
      const s = useApp.getState();
      if (p.id) s.openDevice(p.id);
      else s.setPage(p.page);
    }).catch(() => null);
    return () => void off.then((f) => f?.());
  }, []);

  const fleetOn = useApp((s) => !minesHere(s.config) || (s.fleet?.devices.length ?? 0) > 1);
  useFleetAlerts(fleetOn);
  useOtherEngines();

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
  const view = (p: Place | "settings") => {
    const Page = { ...PLACES, settings: Settings }[p];
    return (
      <PageBoundary key={p}>
        <Suspense fallback={<Skeleton className="h-8 w-40" />}>
          <Page />
        </Suspense>
      </PageBoundary>
    );
  };
  // A computer and the settings lie over the place they were opened from, which stays as it was.
  const under = page in PLACES ? (page as Place) : place;
  return (
    <Layout page={under}>
      {view(under)}
      {isComputerPage(page) && (
        <PageBoundary key="computer">
          <ComputerSheet page={page} />
        </PageBoundary>
      )}
      {page === "settings" && view(page)}
    </Layout>
  );
}

/**
 * A page that throws shows a short message instead of a blank window; the top bar (and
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
        <p className="text-sm text-danger">{translateError(error)}</p>
        <div className="flex justify-center gap-2">
          <Button onClick={() => init()}>{t("computer.retry")}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The computers not shown, from their own engines: what they have to say is said wherever
 * it happens. The shown one's come with its status.
 */
function useOtherEngines() {
  const others = useApp((s) =>
    (s.fleet?.devices ?? [])
      .filter((d) => d.id !== (s.target ?? "local") && (d.id === "local" || d.conn === "online"))
      .map((d) => d.id)
      .join("|"),
  );
  useEffect(() => {
    if (!others) return;
    let alive = true;
    const load = () => {
      for (const id of others.split("|"))
        Promise.all([on.status(id), on.config(id)])
          .then(([status, config]) => {
            if (alive)
              useApp.setState((s) => ({ engines: { ...s.engines, [id]: { status, config } } }));
          })
          .catch(() => {});
    };
    load();
    const stop = everyVisible(load, 20_000);
    return () => {
      alive = false;
      stop();
    };
  }, [others]);
}

/**
 * Device events into the store (for the notifications page and badge), and new warnings
 * and errors as toasts (the first read sets the baseline).
 */
function useFleetAlerts(on: boolean) {
  const t = useT();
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
            const text = eventText(t, e);
            if (text) toast(e.level, `${e.deviceName ?? ""}: ${text}`);
          }
        }
        last.current = max;
      } catch {
        // Device management unavailable: nothing to report.
      }
    };
    poll();
    return everyVisible(poll, 5000);
  }, [on]);
}
