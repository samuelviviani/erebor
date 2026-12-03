import { relaunch } from "@tauri-apps/plugin-process";
import { Tip } from "./ui";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { inApp, own, systemNotify } from "../lib/api";
import { useT } from "../lib/i18n";

/** Hourly; a few seconds in the browser preview with ?update (dev/mockBackend.ts). */
const HOUR =
  import.meta.env.DEV && location.search.includes("update")
    ? 3000
    : 60 * 60 * 1000;

/** `check()` that gives up after `ms`: a slow network never holds the app at launch. */
export const checkWithin = (ms: number) =>
  Promise.race([
    check(),
    new Promise<null>((r) => setTimeout(() => r(null), ms)),
  ]);

/** Downloads `u`, reporting 0–1 once its size is known. */
export async function download(u: Update, onProgress: (p: number) => void) {
  let total = 0;
  let got = 0;
  await u.download((ev) => {
    if (ev.event === "Started") total = ev.data.contentLength ?? 0;
    if (ev.event === "Progress") {
      got += ev.data.chunkLength;
      if (total > 0) onProgress(Math.min(1, got / total));
    }
  });
}

/**
 * Self-update from signed GitHub releases, like Discord: the launch window (Splash.tsx)
 * applies an update it finds. One released while Erebor runs shows this download icon in
 * the top bar (plus a system notification, useful from the tray); a click restarts Erebor
 * into the launch window, which applies it. Interrupted mining resumes in the new version.
 */
export function Updater() {
  const t = useT();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!inApp()) return;
    // Hourly only: at launch the splash has just checked (and may be installing).
    const id = setInterval(async () => {
      try {
        const u = await check();
        if (!u) return;
        clearInterval(id);
        setVersion(u.version);
        await systemNotify(
          t("update.notify.title", { v: u.version }),
          t("update.notify.body"),
        );
      } catch {
        // offline, or notifications unavailable: the next check / the icon is enough
      }
    }, HOUR);
    return () => clearInterval(id);
  }, []);

  if (!version) return null;
  const label = t("update.icon", { v: version });
  return (
    <Tip content={label}><button
      type="button"
     
      aria-label={label}
      onClick={async () => {
        await own.prepareUpdate().catch(() => {});
        await relaunch();
      }}
      className="pop-in grid size-8 shrink-0 place-items-center rounded-full text-accent transition-colors hover:bg-accent/12"
    >
      <Download className="size-4" aria-hidden />
    </button></Tip>
  );
}
