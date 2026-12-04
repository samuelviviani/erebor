import { listen } from "@tauri-apps/api/event";
import { inApp } from "./api";

/**
 * Whether the window is on screen. Closed to the tray or minimised, the pages stop
 * polling: the engine goes on mining, recording its history and alerting on its own (the
 * tray and the system notifications read it directly), and the pages catch up the moment
 * the window is back.
 */
let shown = typeof document === "undefined" || document.visibilityState !== "hidden";
const watchers = new Set<(shown: boolean) => void>();

function setShown(v: boolean) {
  if (v === shown) return;
  shown = v;
  for (const w of watchers) w(v);
}

if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () =>
    setShown(document.visibilityState !== "hidden"),
  );
// Hiding the window to the tray doesn't change the page's visibility on every system:
// the app says it (`window-visible`, src-tauri/src/main.rs).
if (inApp()) void listen<boolean>("window-visible", (e) => setShown(e.payload));

/** Call `f` whenever the window is hidden or shown again; returns the unsubscribe. */
export function onShown(f: (shown: boolean) => void) {
  watchers.add(f);
  return () => {
    watchers.delete(f);
  };
}

/**
 * `setInterval` that runs only while the window is shown, and once at once when it is
 * back. Returns the cleanup, for `useEffect`.
 */
export function everyVisible(f: () => unknown, ms: number): () => void {
  let id: ReturnType<typeof setInterval> | undefined;
  const start = () => {
    id = setInterval(f, ms);
  };
  const off = onShown((v) => {
    clearInterval(id);
    id = undefined;
    if (v) {
      void f();
      start();
    }
  });
  if (shown) start();
  return () => {
    clearInterval(id);
    off();
  };
}
