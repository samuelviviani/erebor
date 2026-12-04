import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "./shadcn/command";
import { NotificationsMenu } from "./Notifications";
import { Kbd } from "./shadcn/kbd";
import {
  Sidebar as ShSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
} from "./shadcn/sidebar";
import { Toaster } from "./shadcn/sonner";
import {
  Bell,
  Network,
  ChartColumn,
  Check,
  ChevronUp,
  ChevronsUpDown,
  Coins,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  Plus,
  Settings as SettingsIcon,
  SlidersHorizontal,
  type LucideIcon,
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
import { translateError, useLang, useT } from "../lib/i18n";
import {
  anyUnsaved,
  useApp,
  useLocalMining,
  useOwnMines,
  useResolvedTheme,
  type Page,
  useAppPick,
} from "../lib/store";
import { IS_MAC } from "../lib/utils";
import { DeviceIcon } from "./fleet";
import { useUnread } from "./Alerts";
import { Guide } from "./Guide";
import { Updater } from "./Updater";
import { StatusBar } from "./MinerStatus";
import { cx, Tip } from "./ui";

/**
 * The sections of the computer picked in the switcher, in this order; left out when only
 * other devices are managed. The device list itself opens from the switcher.
 */
const NAV: { page: Page; icon: LucideIcon }[] = [
  { page: "dashboard", icon: LayoutDashboard },
  { page: "stats", icon: ChartColumn },
  { page: "coins", icon: Coins },
  { page: "computer", icon: Cpu },
  { page: "computerSettings", icon: SlidersHorizontal },
];
/** Pages about the app or every device, not the computer picked in the sidebar. */
const APP_PAGES: Page[] = ["devices", "device", "settings"];
/** Height + gap of one nav item, for the sliding highlight. */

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
  const {
    fleet: data,
    target,
    selectDevice,
    setPage,
    openDevice,
    refreshFleet,
    toast,
  } = useAppPick(
    "fleet",
    "target",
    "selectDevice",
    "setPage",
    "openDevice",
    "refreshFleet",
    "toast",
  );
  const shown = useShown();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) refreshFleet();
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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-haspopup="listbox"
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
      </PopoverTrigger>

      <PopoverContent align="start" sideOffset={4} className="w-64 rounded-2xl p-0">
        <Command className="rounded-2xl bg-transparent">
          <CommandInput placeholder={t("switcher.search")} aria-label={t("switcher.search")} />
          <CommandList aria-label={t("switcher.label")} className="max-h-80 p-1">
            <CommandEmpty>{t("switcher.empty")}</CommandEmpty>
            <CommandGroup className="p-0">
              {devices.map((d) => {
                const on = d.id === (target ?? "local");
                const manageOnly = d.id === "local" && !ownMines;
                const down =
                  manageOnly || (d.kind !== "asic" && d.id !== "local" && d.conn !== "online");
                return (
                  <CommandItem
                    key={d.id}
                    value={`${d.name} ${d.id}`}
                    disabled={down}
                    aria-selected={on}
                    onSelect={() => pick(d)}
                    className="gap-2.5 rounded-xl px-2.5 py-2"
                  >
                    <span className="relative shrink-0">
                      <DeviceIcon row={d} className="size-4 text-muted" />
                      <Dot row={d} className="absolute -right-1 -bottom-1 ring-2 ring-surface-2" />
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
                    {/* Net per day, coloured as on the Devices page: red while it loses money. */}
                    {d.netDay != null && (
                      <span className={cx("num text-xs", d.netDay < 0 ? "text-danger" : "text-fg")}>
                        {money(d.netDay, d.currency, lang)}
                      </span>
                    )}
                    <Check
                      className={cx("size-4 shrink-0 text-accent", !on && "invisible")}
                      aria-hidden
                    />
                  </CommandItem>
                );
              })}
            </CommandGroup>
            <CommandSeparator className="my-1" />
            <CommandGroup className="p-0">
              <CommandItem
                value="__add"
                onSelect={() => go("devices")}
                className="gap-2.5 rounded-xl px-2.5 py-2 text-muted"
              >
                <Plus className="size-4 text-faint" aria-hidden />
                {t("switcher.add")}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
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
const MOD = IS_MAC ? "⌘" : "Ctrl+";

/** A sidebar entry (shadcn SidebarMenuButton); the shortcut shows as a tooltip. */
function NavButton({
  p,
  icon: Icon,
  on,
  hint,
  badge = 0,
  onClick,
  popover,
}: {
  p: Page | "notifications";
  icon: LucideIcon;
  on: boolean;
  hint: string;
  /** Unread count: a red pill. */
  badge?: number;
  onClick?: () => void;
  /** It opens the popover around it (`PopoverTrigger`) instead of a page. */
  popover?: boolean;
}) {
  const t = useT();
  const button = (
    <SidebarMenuButton
      isActive={on}
      onClick={onClick}
      aria-current={on ? "page" : undefined}
      aria-keyshortcuts={hint ? hint.replace("⌘", "Meta+") : undefined}
      aria-description={badge ? t("notifications.unread", { n: badge }) : undefined}
      className="press group/nav h-10 gap-3 rounded-xl px-3 text-muted hover:text-fg data-[active=true]:text-fg data-[active=true]:shadow-[0_0_0_1px_var(--border),0_1px_2px_rgb(0_0_0/0.08)] aria-expanded:bg-sidebar-accent aria-expanded:text-fg [&>svg]:size-[18px]"
    >
      <Icon
        className={cx(
          "transition-colors duration-300",
          on ? "text-accent" : "text-faint group-hover/nav:text-muted",
        )}
        aria-hidden
      />
      <span>{t(`nav.${p}`)}</span>
      {/* Opens a panel above: the arrow says so, and turns while it is open. */}
      {popover && (
        <span
          aria-hidden
          className="ml-auto flex text-faint transition-transform duration-300 ease-[var(--ease)] group-aria-expanded/nav:rotate-180"
        >
          <ChevronUp className="size-4" />
        </span>
      )}
    </SidebarMenuButton>
  );
  return (
    <SidebarMenuItem>
      <Tip
        content={hint ? <Kbd className="bg-transparent text-bg">{hint}</Kbd> : undefined}
        side="right"
      >
        {popover ? <PopoverTrigger asChild>{button}</PopoverTrigger> : button}
      </Tip>
      {badge > 0 && (
        <SidebarMenuBadge
          aria-hidden
          className={cx(
            "top-2.5 rounded-full bg-danger px-1.5 text-2xs font-semibold text-white peer-hover/menu-button:text-white",
            popover && "right-8",
          )}
        >
          {badge > 99 ? "99+" : badge}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}

function Sidebar() {
  const t = useT();
  const { page, setPage } = useAppPick("page", "setPage");
  // The app's own version, whichever computer is shown.
  const info = useApp((s) => (s.target == null ? s.info : s.ownInfo));
  const nav = useNav();
  const current = page === "device" ? "devices" : page;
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
    <ShSidebar collapsible="none" className="relative z-10 shrink-0 border-r border-line-strong">
      <nav aria-label="Erebor" className="flex min-h-0 flex-1 flex-col">
        {/* Drag strip: room for the traffic lights on macOS, a handle to move the window. */}
        {IS_MAC && <div data-tauri-drag-region className="h-9 shrink-0" />}
        <SidebarHeader
          data-tauri-drag-region
          className="h-[60px] flex-row items-center gap-2.5 px-4 py-0"
        >
          <Logo className="pointer-events-none h-7 w-auto shrink-0" />
          <span className="pointer-events-none min-w-0">
            <span className="block text-base leading-tight font-semibold tracking-tight">
              Erebor
            </span>
            <span className="num block text-2xs leading-tight text-faint">
              v{info?.version ?? "—"}
            </span>
          </span>
        </SidebarHeader>

        <SidebarContent className="gap-0 overflow-visible">
          {all && (
            <SidebarGroup className="px-3 pt-0 pb-2">
              <SidebarMenu>
                <NavButton
                  p="devices"
                  icon={Network}
                  on={onDevices}
                  hint=""
                  onClick={() => setPage("devices")}
                />
              </SidebarMenu>
            </SidebarGroup>
          )}

          {/* One panel: the computer on top, its sections hanging from it (a tree line), so
              it reads that every section shows that computer. */}
          <SidebarGroup
            key={target ?? "local"}
            aria-label={t("switcher.label")}
            className={cx(
              "mx-3 mt-1 w-auto rounded-2xl border border-line bg-surface-2/40 p-1.5",
              switched && "computer-in",
            )}
          >
            {/* Above the sections while they animate in: its menu opens over them. */}
            <div className="switch-item relative z-20">
              <DeviceSwitcher />
            </div>
            {nav.length > 0 && (
              <SidebarMenuSub className="mr-0 ml-[21px] translate-x-0 gap-1 border-line-strong pr-0 pl-3">
                {nav.map(({ page: p, icon: Icon }, i) => (
                  <SidebarMenuSubItem
                    key={p}
                    style={{ "--i": i + 1 } as CSSProperties}
                    className={cx(
                      "switch-item",
                      // Only the open section is joined to the line.
                      current === p &&
                        "after:absolute after:top-1/2 after:-left-3 after:w-2 after:border-t after:border-accent",
                    )}
                  >
                    <Tip
                      content={
                        i < 9 ? (
                          <Kbd className="bg-transparent text-bg">{`${MOD}${i + 1}`}</Kbd>
                        ) : undefined
                      }
                      side="right"
                    >
                      <SidebarMenuSubButton
                        asChild
                        isActive={current === p}
                        className="group/nav h-10 w-full translate-x-0 gap-3 rounded-xl px-3 text-muted hover:text-fg data-[active=true]:border data-[active=true]:border-line data-[active=true]:font-medium data-[active=true]:text-fg [&>svg]:size-[18px]"
                      >
                        <button
                          type="button"
                          onClick={() => setPage(p)}
                          aria-current={current === p ? "page" : undefined}
                          aria-keyshortcuts={
                            i < 9 ? `${MOD}${i + 1}`.replace("⌘", "Meta+") : undefined
                          }
                        >
                          <Icon
                            className={cx(
                              "transition-colors duration-300",
                              current === p
                                ? "text-accent"
                                : "text-faint group-hover/nav:text-muted",
                            )}
                            aria-hidden
                          />
                          <span>{t(`nav.${p}`)}</span>
                        </button>
                      </SidebarMenuSubButton>
                    </Tip>
                  </SidebarMenuSubItem>
                ))}
              </SidebarMenuSub>
            )}
          </SidebarGroup>
        </SidebarContent>

        {/* Bottom: the app's own pages, apart from the computer's sections. */}
        <SidebarFooter className="px-3 pb-3">
          <SidebarMenu>
            {/* A panel, not a page: notifications are a side thing. */}
            <NotificationsMenu>
              <NavButton
                p="notifications"
                icon={Bell}
                on={false}
                hint={`${MOD}.`}
                badge={unread}
                popover
              />
            </NotificationsMenu>
            <NavButton
              p="settings"
              icon={SettingsIcon}
              on={page === "settings"}
              hint={`${MOD},`}
              onClick={() => setPage("settings")}
            />
          </SidebarMenu>
        </SidebarFooter>
      </nav>
    </ShSidebar>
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

/** ⌘1…5 open the sections, ⌘, the settings (⌘. the notifications: `NotificationsMenu`) (Ctrl on Windows and Linux). */
function useShortcuts() {
  const setPage = useApp((s) => s.setPage);
  const nav = useNav();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
      const n = Number(e.key);
      const target =
        e.key === "," ? "settings" : n >= 1 && n <= nav.length ? nav[n - 1].page : null;
      if (!target) return;
      e.preventDefault();
      setPage(target);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [setPage, nav]);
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
  const lang = useLang();
  const pending = useApp(anyUnsaved);
  const nudge = useApp((s) => s.nudge);
  const { applyDraft, resetDraft, toast } = useAppPick("applyDraft", "resetDraft", "toast");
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
    <SidebarProvider
      className="shell h-full min-h-0 overflow-hidden"
      style={{ "--sidebar-width": "15.5rem" } as CSSProperties}
    >
      <Sidebar />
      <SidebarInset ref={main} className="canvas block min-w-0 flex-1 overflow-y-auto">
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
              <Tip content={t("demo.banner")}>
                <div
                  className="flex shrink-0 items-center gap-1 rounded-full border border-warn/30 bg-warn/8 py-0.5 pr-0.5 pl-2.5 text-xs font-medium text-warn"
                  role="status"
                  aria-label={t("demo.banner")}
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
              </Tip>
            )}
          </div>
        </div>
        <div key={page} className="page-in mx-auto max-w-5xl px-6 py-8 md:px-10 md:py-10">
          {children}
        </div>
        <UnsavedBar />
      </SidebarInset>
      <Toaster position="bottom-right" closeButton />
      {/* The beginner tour is about mining on this computer. */}
      {local && <Guide />}
    </SidebarProvider>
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
  const t = useT();
  const page = useApp((s) => s.page);
  // A computer's section says whose it is ("Earnings · PC1"); app pages are nobody's.
  const name = useShown()?.name;
  const whose = name && !APP_PAGES.includes(page) ? name : null;
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-display text-2xl leading-tight">
          {children}
          {whose && (
            <>
              {" "}
              <span className="text-muted">{t("page.of", { name: whose })}</span>
            </>
          )}
        </h1>
        {sub && <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}
