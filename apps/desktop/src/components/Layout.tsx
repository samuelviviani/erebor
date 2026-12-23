import { getCurrentWindow } from "@tauri-apps/api/window";
import { FlaskConical, Settings2 } from "lucide-react";
import { useEffect, type MouseEvent, type ReactNode } from "react";
import { inApp } from "../lib/api";
import { useT } from "../lib/i18n";
import { useApp, useLocalMining, useResolvedTheme, type Place } from "../lib/store";
import { IS_MAC } from "../lib/utils";
import { Attention } from "./Attention";
import { Guide } from "./Guide";
import { NotificationsMenu } from "./Notifications";
import { Kbd } from "./shadcn/kbd";
import { Toaster } from "./shadcn/sonner";
import { Segmented, Tip } from "./ui";
import { Updater } from "./Updater";

/** The app's two places, always in the bar on top. */
const NAV = ["dashboard", "stats"] as const satisfies Place[];
const MOD = IS_MAC ? "⌘" : "Ctrl+";

/** The computer the pages show, as its fleet row (this one: id "local"). */
export function useShown() {
  return useApp((s) => s.fleet?.devices.find((d) => d.id === (s.target ?? "local")));
}

export function Logo({ className }: { className?: string }) {
  // Cream ink on the dark theme, navy ink on the light one (brand/erebor-mark-*.svg).
  const theme = useResolvedTheme();
  return <img src={`/logo-${theme}.svg`} alt="" aria-hidden className={className} />;
}

/** ⌘1 and ⌘2 open the places, ⌘, the settings (Ctrl on Windows and Linux). */
function useShortcuts() {
  const setPage = useApp((s) => s.setPage);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
      const target = e.key === "," ? "settings" : NAV[Number(e.key) - 1];
      if (!target) return;
      e.preventDefault();
      setPage(target);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [setPage]);
}

/**
 * The top bar works as a title bar: pressing anywhere that isn't a control moves the
 * window, a double click zooms it.
 */
export function moveWindow(e: MouseEvent) {
  if (e.button !== 0 || !inApp()) return;
  if (
    (e.target as Element).closest("button, a, input, select, textarea, [role=menu], [role=button]")
  )
    return;
  const w = getCurrentWindow();
  void (e.detail === 2 ? w.toggleMaximize() : w.startDragging());
}

/** Simulated data: said in the bar, with the way out. */
function DemoBadge() {
  const t = useT();
  const demo = useApp((s) => s.status?.demo);
  const exitDemo = useApp((s) => s.exitDemo);
  if (!demo) return null;
  return (
    // Short line; the full sentence is the tooltip and the accessible name.
    <Tip content={t("demo.banner")}>
      <div
        className="flex shrink-0 items-center gap-1.5 text-xs text-muted"
        role="status"
        aria-label={t("demo.banner")}
      >
        <FlaskConical className="size-3.5" aria-hidden />
        <span aria-hidden>{t("demo.short")}</span>
        <button
          type="button"
          className="rounded-full bg-fill px-2.5 py-1 font-medium text-fg transition-colors hover:bg-surface-3"
          onClick={exitDemo}
        >
          {t("demo.exit")}
        </button>
      </div>
    </Tip>
  );
}

function Toolbar({ page }: { page: Place }) {
  const t = useT();
  const setPage = useApp((s) => s.setPage);
  return (
    <header
      onMouseDown={moveWindow}
      className="relative z-20 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-line px-4"
    >
      <span />
      <nav aria-label="Erebor">
        <Segmented
          size="lg"
          label={t("nav.places")}
          value={page}
          onChange={(p) => setPage(p)}
          options={NAV.map((p) => ({ value: p, label: t(`nav.${p}`) }))}
        />
      </nav>
      <div className="flex items-center justify-end gap-3">
        <DemoBadge />
        <Updater />
        <div className="flex">
          <NotificationsMenu />
          <Tip content={<Kbd className="bg-transparent text-bg">{`${MOD},`}</Kbd>}>
            <button
              type="button"
              aria-label={t("nav.settings")}
              onClick={() => setPage("settings")}
              className="press grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
            >
              <Settings2 className="size-5" strokeWidth={1.7} aria-hidden />
            </button>
          </Tip>
        </div>
      </div>
    </header>
  );
}

/** `page`: the place shown; what is open over it is in `children` too. */
export function Layout({ page, children }: { page: Place; children: ReactNode }) {
  const local = useLocalMining();
  useShortcuts();
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <Toolbar page={page} />
      <div className="relative min-h-0 flex-1">
        <div key={page} className="page-in h-full">
          {children}
        </div>
      </div>
      <Toaster position="bottom-right" closeButton />
      {/* The beginner tour is about mining on this computer. */}
      {local && <Guide />}
    </div>
  );
}

/** A place: what it shows on the left, the picked thing's panel on the right. */
export function Split({
  children,
  aside,
  asideLabel,
}: {
  children: ReactNode;
  aside: ReactNode;
  asideLabel: string;
}) {
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="canvas relative min-h-0 flex-1 overflow-y-auto">
          {/* On a wide screen the day stays readable at a glance instead of stretching. */}
          <div className="mx-auto flex min-h-full max-w-[1240px] flex-col gap-6 px-5 pt-7 pb-5 pl-7">
            {children}
          </div>
        </main>
        <Attention />
      </div>
      <aside
        aria-label={asideLabel}
        className="flex w-[300px] shrink-0 flex-col gap-6 overflow-y-auto overscroll-contain border-l border-line bg-surface px-6 pt-7 pb-5 lg:w-80"
      >
        {aside}
      </aside>
    </div>
  );
}
