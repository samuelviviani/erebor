import {
  Bell,
  Network,
  ChartColumn,
  Check,
  ChevronsUpDown,
  CircleCheck,
  CircleX,
  Coins,
  Cpu,
  FlaskConical,
  Home,
  Plus,
  Settings as SettingsIcon,
  SlidersHorizontal,
  TriangleAlert,
  type LucideIcon,
  X,
  Zap,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type CSSProperties,
} from "react";
import { errorText, inApp, type DeviceRow } from "../lib/api";
import { money } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import {
  anyUnsaved,
  useApp,
  useLocalMining,
  useOwnMines,
  useResolvedTheme,
  type Page,
} from "../lib/store";
import { DeviceIcon, useLang } from "./fleet";
import { useUnread } from "./Alerts";
import { Guide } from "./Guide";
import { Updater } from "./Updater";
import { StatusBar } from "./MinerStatus";
import { cx } from "./ui";

/**
 * The sections of the computer picked in the switcher, in this order; left out when only
 * other devices are managed. The device list itself opens from the switcher.
 */
const NAV: { page: Page; icon: LucideIcon }[] = [
  { page: "dashboard", icon: Home },
  { page: "coins", icon: Coins },
  { page: "computer", icon: Cpu },
  { page: "energy", icon: Zap },
  { page: "stats", icon: ChartColumn },
  { page: "computerSettings", icon: SlidersHorizontal },
];
/** Pages about the app or every device, not the computer picked in the sidebar. */
const APP_PAGES: Page[] = ["devices", "device", "settings", "notifications"];
/** Height + gap of one nav item, for the sliding highlight. */
const STEP = 44;

function useNav() {
  return useLocalMining() ? NAV : [];
}

/** The computer the pages show, as its fleet row (this one: id "local"). */
export function useShown() {
  return useApp((s) => s.fleet?.devices.find((d) => d.id === (s.target ?? "local")));
}

/**
 * Which computer every section shows: this one or another managed computer (ASICs open
 * their device page). One list for the whole app, the same one the phone app will use.
 */
function DeviceSwitcher() {
  const t = useT();
  const lang = useLang();
  const { fleet: data, target, selectDevice, setPage, openDevice, refreshFleet, toast } = useApp();
  const shown = useShown();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    refreshFleet();
    box.current?.querySelector<HTMLButtonElement>("[aria-selected=true]")?.focus();
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const items = [
        ...(box.current?.querySelectorAll<HTMLButtonElement>("[role=option]:not(:disabled)") ?? []),
      ];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open, refreshFleet]);

  // A computer that only manages the others is listed last, greyed, and can't be picked.
  const ownMines = useOwnMines();
  const devices = [...(data?.devices ?? [])].sort(
    (a, b) => Number(!ownMines && a.id === "local") - Number(!ownMines && b.id === "local"),
  );
  const pick = async (d: DeviceRow) => {
    setOpen(false);
    if (d.kind === "asic") return openDevice(d.id);
    try {
      await selectDevice(d.id === "local" ? null : d.id);
    } catch (e) {
      toast("error", `${d.name}: ${translateError(lang, String(e))}`);
    }
  };
  const go = (p: Page) => {
    setOpen(false);
    setPage(p);
  };
  const name = shown?.name ?? t("switcher.thisComputer");

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t("switcher.label")}: ${name}`}
        className={cx(
          "press flex h-11 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm transition-colors hover:bg-surface-3",
        )}
      >
        <span className="relative shrink-0">
          <DeviceIcon row={shown ?? { kind: "local_pc" }} className="size-[18px] text-muted" />
          <Dot row={shown} className="absolute -right-1 -bottom-1 ring-2 ring-sidebar" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{name}</span>
          <span className="block truncate text-2xs text-faint">
            {target != null
              ? t("switcher.remote")
              : ownMines
                ? t("switcher.thisComputer")
                : t("switcher.manageOnly")}
          </span>
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-faint" aria-hidden />
      </button>

      {open && (
        <div
          className={cx(
            "absolute top-full left-0 z-30 mt-1 w-64 rounded-2xl border border-line-strong bg-surface p-1.5 shadow-[var(--shadow-lg)]",
          )}
        >
          <div role="listbox" aria-label={t("switcher.label")} className="max-h-80 overflow-y-auto">
            {devices.map((d) => {
              const on = d.id === (target ?? "local");
              const manageOnly = d.id === "local" && !ownMines;
              const down =
                manageOnly || (d.kind !== "asic" && d.id !== "local" && d.conn !== "online");
              return (
                <button
                  key={d.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  disabled={down}
                  title={
                    manageOnly ? t("fleet.local.off") : down ? t(`fleet.conn.${d.conn}`) : undefined
                  }
                  onClick={() => pick(d)}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2 disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <span className="relative shrink-0">
                    <DeviceIcon row={d} className="size-4 text-muted" />
                    <Dot row={d} className="absolute -right-1 -bottom-1 ring-2 ring-surface" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{d.name}</span>
                    <span className="block truncate text-2xs text-faint">
                      {manageOnly
                        ? t("switcher.manageOnly")
                        : d.id === "local"
                          ? t("switcher.thisComputer")
                          : down
                            ? t(`fleet.conn.${d.conn}`)
                            : (d.coin ?? t(`fleet.mining.${d.mining}`))}
                    </span>
                  </span>
                  {d.netDay != null && (
                    <span className="num text-xs text-muted">
                      {money(d.netDay, d.currency, lang)}
                    </span>
                  )}
                  {on && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
                </button>
              );
            })}
          </div>
          <div className="my-1 h-px bg-line" />
          <button
            type="button"
            onClick={() => go("devices")}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:bg-surface-2"
          >
            <Plus className="size-4 text-faint" aria-hidden />
            {t("switcher.add")}
          </button>
        </div>
      )}
    </div>
  );
}

/** Mining (green), stopped (grey), trouble (red), connecting (amber). */
function Dot({ row, className }: { row: DeviceRow | undefined; className?: string }) {
  const c = !row
    ? "bg-faint"
    : row.conn === "connecting"
      ? "bg-warn"
      : row.conn !== "online" || row.mining === "error"
        ? "bg-danger"
        : row.mining === "mining"
          ? "bg-go"
          : "bg-faint";
  return <span aria-hidden className={cx("block size-2 rounded-full", c, className)} />;
}

export function Logo({ className }: { className?: string }) {
  // Cream ink on the dark theme, navy ink on the light one (brand/erebor-mark-*.svg).
  const theme = useResolvedTheme();
  return <img src={`/logo-${theme}.svg`} alt="" aria-hidden className={className} />;
}

/** macOS: the window has no title bar, the traffic lights sit in the sidebar. */
export const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent);
const MOD = IS_MAC ? "⌘" : "Ctrl+";

function NavButton({
  p,
  icon: Icon,
  on,
  hint,
  badge = 0,
  onClick,
}: {
  p: Page;
  icon: LucideIcon;
  on: boolean;
  hint: string;
  /** Unread count: a red pill. */
  badge?: number;
  onClick: () => void;
}) {
  const t = useT();
  const label = t(`nav.${p}`);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={on ? "page" : undefined}
      aria-keyshortcuts={hint.replace("⌘", "Meta+")}
      title={hint}
      aria-description={badge ? t("notifications.unread", { n: badge }) : undefined}
      className={cx(
        "press group relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition-colors duration-200",
        // Collapsed: a square icon button, not a stretched bar.
        "w-full",
        on ? "font-medium text-fg" : "text-muted hover:bg-nav-active/50 hover:text-fg",
      )}
    >
      <Icon
        className={cx(
          "size-[18px] shrink-0 transition-colors duration-300",
          on ? "text-accent" : "text-faint group-hover:text-muted",
        )}
        aria-hidden
      />
      <span className="truncate">{label}</span>
      {badge > 0 && (
        <span
          aria-hidden
          className="num ml-auto rounded-full bg-danger px-1.5 text-2xs leading-[18px] font-semibold text-white"
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

function Sidebar() {
  const { page, setPage } = useApp();
  // The app's own version, whichever computer is shown.
  const info = useApp((s) => (s.target == null ? s.info : s.ownInfo));
  const nav = useNav();
  const current = page === "device" ? "devices" : page;
  const idx = nav.findIndex((n) => n.page === current);
  const unread = useUnread();
  // More than one computer (or none mining here): the overview of all of them sits above
  // the panel, since it is about every computer, not the one picked in it.
  const localOn = useLocalMining();
  const all = useApp((s) => (s.fleet?.devices.length ?? 0) > 1) || !localOn;
  const onDevices = page === "devices" || page === "device";
  // Another computer picked: its panel comes in again, every time and either way (not on
  // the app's first paint). The panel is keyed by computer, so each switch remounts it.
  const target = useApp((s) => s.target);
  const first = useRef(target);
  const moved = useRef(false);
  if (first.current !== target) moved.current = true;
  const switched = moved.current;

  return (
    <nav
      aria-label="Erebor"
      className="relative z-10 flex w-56 shrink-0 flex-col border-r border-line-strong bg-sidebar"
    >
      {/* Drag strip: room for the traffic lights on macOS, a handle to move the window. */}
      {IS_MAC && <div data-tauri-drag-region className="h-9 shrink-0" />}
      <div data-tauri-drag-region className="flex h-[60px] items-center gap-2.5 px-4">
        <Logo className="pointer-events-none h-7 w-auto shrink-0" />
        <span className="pointer-events-none min-w-0">
          <span className="block text-base leading-tight font-semibold tracking-tight">Erebor</span>
          <span className="num block text-2xs leading-tight text-faint">
            v{info?.version ?? "—"}
          </span>
        </span>
      </div>

      {all && (
        <div className="mx-3 mb-2">
          <FooterItem on={onDevices}>
            <NavButton
              p="devices"
              icon={Network}
              on={onDevices}
              hint=""
              onClick={() => setPage("devices")}
            />
          </FooterItem>
        </div>
      )}

      {/* One panel: the computer on top, its sections hanging from it (a tree line), so
          it reads that every section shows that computer. */}
      <div
        key={target ?? "local"}
        className={cx(
          "mx-3 mt-1 rounded-2xl border border-line bg-surface-2/40 p-1.5",
          switched && "computer-in",
        )}
      >
        {/* Above the sections while they animate in: its menu opens over them. */}
        <div className="switch-item relative z-20">
          <DeviceSwitcher />
        </div>

        <ul
          className={cx(
            "relative space-y-1",
            // The line runs from under the computer's icon to the middle of the last section.
            "ml-[21px] pl-3 before:absolute before:top-0 before:bottom-5 before:left-0 before:border-l before:border-line-strong",
            nav.length === 0 && "hidden",
          )}
        >
          {idx >= 0 && (
            <li
              aria-hidden
              className={cx(
                "pointer-events-none absolute top-0 h-10 rounded-xl border border-line bg-nav-active shadow-[0_1px_2px_rgb(0_0_0/0.08)] transition-transform duration-400 ease-[var(--ease)]",
                "right-0 left-3",
              )}
              style={{ transform: `translateY(${idx * STEP}px)` }}
            />
          )}
          {nav.map(({ page: p, icon }, i) => (
            <li
              key={p}
              style={{ "--i": i + 1 } as CSSProperties}
              className={cx(
                "switch-item relative",
                // Only the open section is joined to the line.
                current === p &&
                  "after:absolute after:top-1/2 after:-left-3 after:w-2 after:border-t after:border-accent",
              )}
            >
              <NavButton
                p={p}
                icon={icon}
                on={current === p}
                hint={i < 9 ? `${MOD}${i + 1}` : ""}
                onClick={() => setPage(p)}
              />
            </li>
          ))}
        </ul>
      </div>

      {/* Bottom: the app's own pages, apart from the computer's sections. */}
      <div className="mt-auto space-y-1 px-3 pb-3">
        <FooterItem on={page === "notifications"}>
          <NavButton
            p="notifications"
            icon={Bell}
            on={page === "notifications"}
            hint={`${MOD}.`}
            badge={unread}
            onClick={() => setPage("notifications")}
          />
        </FooterItem>
        <FooterItem on={page === "settings"}>
          <NavButton
            p="settings"
            icon={SettingsIcon}
            on={page === "settings"}
            hint={`${MOD},`}
            onClick={() => setPage("settings")}
          />
        </FooterItem>
      </div>
    </nav>
  );
}

/** The top bar's computer, on every page: which one the state and the power key are about. */
function BarComputer() {
  const shown = useShown();
  const many = useApp((s) => s.target != null || (s.fleet?.devices.length ?? 0) > 1);
  if (!shown || !many) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 border-r border-line pr-3 text-sm font-medium">
      <DeviceIcon row={shown} className="size-4 text-muted" />
      <span className="max-w-40 truncate">{shown.name}</span>
    </span>
  );
}

/** A bottom entry, highlighted in place (the sliding highlight is for the sections). */
function FooterItem({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div
      className={cx(
        "min-w-0 rounded-xl border",
        on ? "border-line bg-nav-active shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "border-transparent",
      )}
    >
      {children}
    </div>
  );
}

/** ⌘1…6 open the sections, ⌘. the notifications, ⌘, the settings (Ctrl on Windows and Linux). */
function useShortcuts() {
  const setPage = useApp((s) => s.setPage);
  const nav = useNav();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
      const n = Number(e.key);
      const target =
        e.key === ","
          ? "settings"
          : e.key === "."
            ? "notifications"
            : n >= 1 && n <= nav.length
              ? nav[n - 1].page
              : null;
      if (!target) return;
      e.preventDefault();
      setPage(target);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [setPage, nav]);
}

const TOAST_ICON = {
  info: <CircleCheck className="size-4 text-accent" />,
  warning: <TriangleAlert className="size-4 text-warn" />,
  error: <CircleX className="size-4 text-danger" />,
};

/**
 * Notifications as one quiet stack: the newest in front, older ones tucked behind it.
 * Pointer or focus on the stack fans it out and pauses auto-dismiss.
 */
function Toasts() {
  const t = useT();
  const { toasts, dismissToast, holdToasts } = useApp();
  const [open, setOpen] = useState(false);
  const list = [...toasts].reverse(); // newest first
  const expand = (on: boolean) => {
    setOpen(on);
    holdToasts(on);
  };
  useEffect(() => {
    if (!toasts.length) setOpen(false);
  }, [toasts.length]);
  return (
    <section
      aria-label={t("notifications")}
      aria-live="polite"
      onMouseEnter={() => expand(true)}
      onMouseLeave={() => expand(false)}
      onFocus={() => expand(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && expand(false)}
      className="fixed right-5 bottom-5 z-40 w-[340px] max-w-[calc(100vw-32px)]"
    >
      <div className={open ? "flex flex-col-reverse gap-2" : "relative"}>
        {list.map((x, i) => {
          const behind = !open && i > 0;
          return (
            <div
              key={x.id}
              role={x.level === "error" ? "alert" : undefined}
              aria-hidden={behind || undefined}
              style={
                behind
                  ? {
                      transform: `translateY(${-10 * Math.min(i, 2)}px) scale(${1 - 0.05 * Math.min(i, 2)})`,
                      transformOrigin: "top",
                      zIndex: -i,
                      opacity: i > 2 ? 0 : 1,
                    }
                  : undefined
              }
              className={cx(
                "toast-in float relative flex items-start gap-3 overflow-hidden rounded-2xl py-3 pr-3 pl-4 text-sm leading-snug transition-[transform,opacity] duration-300 ease-[var(--ease)]",
                behind && "absolute inset-0",
              )}
            >
              <span className={cx("mt-px shrink-0", behind && "invisible")}>
                {TOAST_ICON[x.level]}
              </span>
              <span className={cx("min-w-0 flex-1", behind && "invisible")}>
                {x.text}
                {x.count > 1 && (
                  <span className="num ml-1.5 rounded-full bg-surface-3 px-1.5 py-px text-2xs text-muted">
                    ×{x.count}
                  </span>
                )}
              </span>
              {!open && i === 0 && list.length > 1 && (
                <span className="num shrink-0 rounded-full bg-surface-3 px-1.5 text-2xs text-faint">
                  +{list.length - 1}
                </span>
              )}
              <button
                type="button"
                tabIndex={behind ? -1 : 0}
                aria-label={t("close")}
                onClick={() => dismissToast(x.id)}
                className={cx(
                  "-my-0.5 shrink-0 rounded-full p-1 text-faint transition-colors hover:bg-surface-3 hover:text-fg",
                  behind && "invisible",
                )}
              >
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The top bar works as a title bar: pressing anywhere that isn't a control moves the
 * window, a double click zooms it. (`data-tauri-drag-region` covers only the element
 * itself, not the status line inside it.)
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

/**
 * Settings edited but not applied (like Discord): a bar at the bottom of the page with
 * Reset and Save. It rises in; trying to leave meanwhile shakes it red. Saved or reset, it
 * sinks out of sight as it is: its going away is the confirmation.
 */
function UnsavedBar() {
  const t = useT();
  const lang = useApp((s) => s.config?.language ?? "en");
  const pending = useApp(anyUnsaved);
  const nudge = useApp((s) => s.nudge);
  const { applyDraft, resetDraft, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  // True while it sinks away (its buttons no longer react).
  const [closing, setClosing] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (ms: number, f: () => void) => timers.current.push(setTimeout(f, ms));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    if (!nudge) return;
    setShake(false);
    const raf = requestAnimationFrame(() => setShake(true)); // restarts the shake
    const id = setTimeout(() => setShake(false), 1200);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(id);
    };
  }, [nudge]);
  // A new edit while it closes: it is back, open.
  useEffect(() => {
    if (pending && closing) {
      timers.current.forEach(clearTimeout);
      setClosing(false);
    }
  }, [pending, closing]);
  if (!pending && !closing) return null;
  // Matches `.bar-out` in index.css.
  const close = () => {
    setClosing(true);
    later(460, () => setClosing(false));
  };
  return (
    <div className="pointer-events-none sticky bottom-6 z-30 flex justify-center px-6">
      <div
        role="alert"
        aria-hidden={closing || undefined}
        className={cx(
          "pointer-events-auto flex w-full max-w-3xl items-center gap-3 rounded-xl border py-2 pr-2 pl-4 shadow-[var(--shadow-lg)] transition-colors duration-300",
          closing ? "bar-out pointer-events-none" : "bar-in",
          shake ? "shake border-danger bg-danger text-white" : "border-line-strong bg-surface",
        )}
      >
        <p className="min-w-0 flex-1 text-sm font-semibold">{t("unsaved.text")}</p>
        <button
          type="button"
          onClick={() => {
            resetDraft();
            close();
          }}
          disabled={busy}
          className={cx(
            "px-3 text-sm font-medium hover:underline disabled:opacity-50",
            shake ? "text-white" : "text-accent",
          )}
        >
          {t("unsaved.reset")}
        </button>
        <button
          type="button"
          className="rounded-lg bg-[#248046] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1a6334] disabled:opacity-50"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await applyDraft();
              close();
            } catch (e) {
              toast("error", translateError(lang, errorText(e)));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("unsaved.apply")}
        </button>
      </div>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const t = useT();
  const demo = useApp((s) => s.status?.demo);
  const exitDemo = useApp((s) => s.exitDemo);
  const page = useApp((s) => s.page);
  const deviceId = useApp((s) => s.deviceId);
  const target = useApp((s) => s.target);
  const local = useLocalMining();
  useShortcuts();
  // Every section opens at its top, not where the previous one was scrolled to. A layout
  // effect: it runs before a page's own effects, so a page asked to open on one of its
  // parts (`anchor`) still scrolls there.
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [page, deviceId, target]);
  return (
    <div className="shell flex h-full overflow-hidden">
      <Sidebar />
      <main ref={main} className="canvas min-w-0 flex-1 overflow-y-auto">
        <div onMouseDown={moveWindow} className="sticky top-0 z-20 border-b border-line bg-bg">
          <div className="mx-auto flex min-h-12 max-w-5xl items-center gap-3 px-6 md:px-10">
            {/* The picked computer and its mining state, only on its own sections: the
                device list, App settings and notifications are about no one computer. */}
            {!APP_PAGES.includes(page) && <BarComputer />}
            <div className="min-w-0 flex-1">
              {/* The shown computer's mining state: only when it mines (or is set up to). */}
              {local && !APP_PAGES.includes(page) && <StatusBar control={page !== "dashboard"} />}
            </div>
            <Updater />
            {demo && (
              // Short line; the full sentence is the tooltip and the accessible name.
              <div
                className="flex shrink-0 items-center gap-1 rounded-full border border-warn/30 bg-warn/8 py-0.5 pr-0.5 pl-2.5 text-xs font-medium text-warn"
                role="status"
                aria-label={t("demo.banner")}
                title={t("demo.banner")}
              >
                <FlaskConical className="size-3.5" aria-hidden />
                <span aria-hidden>{t("demo.short")}</span>
                <button
                  className="ml-1 rounded-full bg-warn/12 px-2.5 py-1 transition-colors hover:bg-warn/20"
                  onClick={exitDemo}
                >
                  {t("demo.exit")}
                </button>
              </div>
            )}
          </div>
        </div>
        <div key={page} className="page-in mx-auto max-w-5xl px-6 py-8 md:px-10 md:py-10">
          {children}
        </div>
        <UnsavedBar />
      </main>
      <Toasts />
      {/* The beginner tour is about mining on this computer. */}
      {local && <Guide />}
    </div>
  );
}

export function PageTitle({
  children,
  action,
  sub,
}: {
  children: ReactNode;
  action?: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-2xl leading-tight">{children}</h1>
        {sub && <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}
