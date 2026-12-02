import { getCurrentWindow } from "@tauri-apps/api/window";
import { relaunch } from "@tauri-apps/plugin-process";
import { useEffect, useState } from "react";
import { Logo } from "./components/Layout";
import { checkWithin, download } from "./components/Updater";
import { inApp, launchReady, own } from "./lib/api";
import { useT } from "./lib/i18n";
import type { Key } from "./lib/i18n/it";
import { useApp, useResolvedTheme } from "./lib/store";

/** How long launch waits for GitHub before opening Erebor anyway. */
const CHECK_MS = 6000;
/** Shortest showing: Erebor opens calmly, never as a flicker. */
const MIN_MS = 2000;
/** The main window not ready by then (it never should be): open it anyway. */
const GIVE_UP_MS = 20000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let started = false; // StrictMode runs effects twice in development

/**
 * The small window Erebor opens with, like Discord's: logo, one status line, a bar. It
 * looks for an update and applies it (then Erebor restarts into it again); otherwise it
 * waits for the main window, loading hidden meanwhile, to have its data, then closes and
 * main.rs shows it (`launch_ready`).
 * Same bundle as the app, window "splash" (tauri.conf.json); `?splash` in the browser.
 */
export default function Splash() {
  const t = useT();
  const theme = useResolvedTheme();
  const [line, setLine] = useState<{ key: Key; v?: string }>({
    key: "update.checking",
  });
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!inApp() || started) return;
    started = true;
    const open = () => {
      void launchReady();
      setTimeout(() => void getCurrentWindow().close(), GIVE_UP_MS);
    };
    void (async () => {
      // This computer's language and theme.
      own.getConfig().then(
        (c) => useApp.getState().setConfig(c),
        () => {},
      );
      const shown = sleep(MIN_MS);
      const u = await checkWithin(CHECK_MS).catch(() => null); // offline: open as is
      if (!u) {
        setLine({ key: "update.starting" });
        await shown;
        return open();
      }
      try {
        setLine({ key: "update.downloading", v: u.version });
        await download(u, setProgress);
        setLine({ key: "update.installing" });
        setProgress(1);
        await own.prepareUpdate().catch(() => {});
        await u.install();
        await relaunch();
      } catch {
        // The running version opens; its hourly check offers the update again.
        setLine({ key: "update.failed" });
        await sleep(2500);
        open();
      }
    })();
  }, []);

  // The card fills the 280×320 window; in the browser preview it sits in the middle.
  return (
    <div className="grid h-full place-items-center">
      <div
        onMouseDown={(e) =>
          e.button === 0 && inApp() && void getCurrentWindow().startDragging()
        }
        className="flex h-full max-h-80 w-full max-w-70 cursor-default flex-col items-center justify-center gap-7 rounded-2xl border border-line bg-bg px-6 text-center select-none"
        role="status"
        aria-live="polite"
      >
        <Logo className="splash-logo pointer-events-none h-20 w-auto" />
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm font-medium">
            {t(line.key, { v: line.v ?? "" })}
          </p>
          <div className="h-1 w-40 overflow-hidden rounded-full bg-surface-2">
            <div
              className="bar-live h-full rounded-full transition-[width] duration-300"
              style={{
                width:
                  progress == null ? "100%" : `${Math.round(progress * 100)}%`,
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
