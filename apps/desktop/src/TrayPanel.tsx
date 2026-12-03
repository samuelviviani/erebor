import {
  ChevronRight,
  Cpu,
  Gauge,
  LayoutDashboard,
  Monitor,
  Play,
  Power,
  Server,
  Settings,
  Square,
  type LucideIcon,
} from "lucide-react";
import { Kbd } from "./components/shadcn/kbd";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { cx, Tip } from "./components/ui";
import { MODES } from "./components/ModeSelector";
import {
  api,
  errorText,
  fleet,
  trayPanel,
  type DeviceRow,
  type FleetList,
  type Preset,
  type Status,
} from "./lib/api";
import { btc, DASH, hashrate, money } from "./lib/format";
import { translateError, useLocale, useT } from "./lib/i18n";
import { minesHere, useApp } from "./lib/store";

/** Rows shown before "All devices". */
const MAX_DEVICES = 4;

/**
 * The macOS menu bar panel (src-tauri/src/panel.rs): this computer and the other devices
 * at a glance, start/stop and the mode, links into the app. Same engine and commands as
 * the main window, read only while the panel is open.
 */
export default function TrayPanel() {
  const t = useT();
  const locale = useLocale();
  const config = useApp((s) => s.config);
  const [status, setStatus] = useState<Status | null>(null);
  const [list, setList] = useState<FleetList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modes, setModes] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const [c, s, f] = await Promise.allSettled([
      api.getConfig(),
      api.getStatus(),
      fleet.list(),
    ]);
    if (c.status === "fulfilled") useApp.getState().setConfig(c.value);
    if (s.status === "fulfilled") setStatus(s.value);
    if (f.status === "fulfilled") setList(f.value);
  }, []);

  // Fresh on every opening, then every 2 s while it is open (it hides on losing focus).
  useEffect(() => {
    refresh();
    const id = setInterval(() => document.hasFocus() && refresh(), 2000);
    const onFocus = () => {
      setModes(false);
      refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  // Light or dark with the menu bar, not with the app's own theme.
  useEffect(() => {
    const q = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      (document.documentElement.dataset.theme = q.matches ? "dark" : "light");
    apply();
    q.addEventListener("change", apply);
    return () => q.removeEventListener("change", apply);
  }, []);

  // The window takes the height of the content.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const fit = () =>
      trayPanel("fit", {
        height: Math.ceil(el.getBoundingClientRect().height),
      });
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const open = (page?: string, id?: string) => trayPanel("open", { page, id });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") trayPanel("hide");
      else if (e.metaKey && e.key === "o") (e.preventDefault(), open());
      else if (e.metaKey && e.key === ",")
        (e.preventDefault(), open("settings"));
      else if (e.metaKey && e.key === "q")
        (e.preventDefault(), trayPanel("quit"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const lang = config?.language ?? "en";
  // Mining here is set up and not turned off (a laptop that only manages the others).
  const local = !!config?.onboardingCompleted && minesHere(config);
  const devices = list?.devices ?? [];
  const others = devices.some((d) => d.kind !== "local_pc");
  const o = list?.overview;
  const currency = config?.energy.currency ?? "EUR";
  const m = o?.money.find((x) => x.currency === currency) ?? o?.money[0];
  const net = m?.netDay ?? null;
  const gpu = status?.coin.device === "gpu";
  const preset: Preset | undefined = config
    ? gpu
      ? config.performance.gpuPreset
      : config.performance.preset
    : undefined;
  const on =
    !!status &&
    (status.state === "running" ||
      status.state === "paused" ||
      status.held != null);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      await refresh();
    } catch (e) {
      setError(translateError(lang, errorText(e)));
    } finally {
      setBusy(false);
    }
  };
  const setMode = (p: Preset) =>
    config &&
    act(() =>
      api.updateConfig({
        ...config,
        performance: {
          ...config.performance,
          [gpu ? "gpuPreset" : "preset"]: p,
        },
      }),
    );

  return (
    <div ref={body} className="flex max-w-[340px] flex-col gap-3 p-4 text-fg">
      {/* Name and state */}
      <header className="flex items-center gap-2">
        <Pickaxe className="size-5" />
        <span className="text-base font-semibold">Erebor</span>
        {status?.demo && (
          <Tip content={t("demo.short")}><span className="text-2xs text-faint">
            Demo
          </span></Tip>
        )}
        <span className="ml-auto">
          {config && (
            <StateLabel
              status={local ? status : null}
              mining={o?.mining ?? 0}
            />
          )}
        </span>
      </header>

      <Rule />

      {/* Figures: estimates are labelled as such, missing data is a dash */}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Figure
          label={t(
            net != null || m?.revenueDay == null ? "tray.net" : "tray.revenue",
          )}
        >
          <span
            className={cx(
              net != null && (net >= 0 ? "text-go" : "text-danger"),
            )}
          >
            {money(net ?? m?.revenueDay, m?.currency ?? currency, locale)}
          </span>
        </Figure>
        <Figure label={t("tray.hashrate")}>
          {o?.hashrate.length
            ? o.hashrate.map((h, i) => (
                <span
                  key={h.algo}
                  className={cx(
                    "block truncate",
                    i > 0 && "text-sm font-medium",
                  )}
                >
                  {hashrate(h.hashrate)}
                  {o.hashrate.length > 1 && (
                    <span className="ml-1.5 text-2xs font-normal text-faint">
                      {h.algo}
                    </span>
                  )}
                </span>
              ))
            : DASH}
        </Figure>
        <Figure label={t("tray.power")}>
          {o && o.powerW > 0
            ? `${o.powerMeasuredW < o.powerW ? "≈ " : ""}${Math.round(o.powerW)} W`
            : DASH}
        </Figure>
        {others || !local ? (
          <Figure label={t("tray.mining")}>
            {o ? t("tray.miningOf", { n: o.mining, total: o.total }) : DASH}
          </Figure>
        ) : (
          <Figure label={t("home.mined")}>{btc(status?.minedBtc)}</Figure>
        )}
      </dl>

      {/* Other devices */}
      {others && (
        <>
          <Rule />
          <section>
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="text-muted">{t("nav.devices")}</span>
              <span className="text-go">
                {t("tray.online", { n: o?.online ?? 0 })}
              </span>
            </div>
            <ul className="-mx-2">
              {sortDevices(devices)
                .slice(0, MAX_DEVICES)
                .map((d) => (
                  <DeviceLine
                    key={d.id}
                    d={d}
                    onOpen={() => open("device", d.id)}
                  />
                ))}
              {devices.length > MAX_DEVICES && (
                <li>
                  <Row onClick={() => open("devices")}>
                    <span className="text-muted">
                      {t("tray.all", { n: devices.length })}
                    </span>
                    <ChevronRight
                      className="ml-auto size-4 text-faint"
                      aria-hidden
                    />
                  </Row>
                </li>
              )}
            </ul>
          </section>
        </>
      )}

      {/* This computer: mode and the main control */}
      {local && status && (
        <>
          <Rule />
          <section className="flex flex-col gap-2">
            <div className="-mx-2">
              <Row onClick={() => setModes(!modes)} aria-expanded={modes}>
                <Gauge className="size-4 text-muted" aria-hidden />
                <span>
                  {t("home.mode")}
                  {gpu && <span className="ml-1 text-faint">· GPU</span>}
                </span>
                <span className="ml-auto text-muted">
                  {preset && t(`hw.mode.${preset}`)}
                  {preset === "custom" &&
                    ` ${gpu ? config!.performance.customGpuPercent : config!.performance.customThreadsPercent}%`}
                </span>
                <ChevronRight
                  className={cx(
                    "size-4 text-faint transition-transform",
                    modes && "rotate-90",
                  )}
                  aria-hidden
                />
              </Row>
              {modes && (
                <div
                  role="radiogroup"
                  aria-label={t("home.mode")}
                  className="flex flex-col pl-6"
                >
                  {(["eco", "balanced", "performance"] as const).map((p) => {
                    const Icon = MODES[p].icon;
                    return (
                      <Row
                        key={p}
                        role="radio"
                        aria-checked={preset === p}
                        disabled={busy}
                        onClick={() => setMode(p)}
                      >
                        <Icon
                          className={cx(
                            "size-4",
                            preset === p ? MODES[p].text : "text-faint",
                          )}
                          aria-hidden
                        />
                        <span className={cx(preset !== p && "text-muted")}>
                          {t(`hw.mode.${p}`)}
                        </span>
                        {preset === p && (
                          <span className="ml-auto text-xs text-faint">✓</span>
                        )}
                      </Row>
                    );
                  })}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => act(on ? api.stopMining : api.startMining)}
              className="press flex h-10 items-center justify-center gap-2 rounded-xl bg-fg/10 text-sm font-medium transition-colors hover:bg-fg/15 disabled:opacity-60"
            >
              {on ? (
                <Square className="size-3.5" aria-hidden />
              ) : (
                <Play className="size-3.5" aria-hidden />
              )}
              {busy ? "…" : t(on ? "dash.stop.long" : "dash.start.long")}
            </button>
            {error && (
              <p role="alert" className="text-xs text-danger">
                {error}
              </p>
            )}
          </section>
        </>
      )}

      <Rule />
      <nav className="-mx-2 flex flex-col">
        <Row onClick={() => open()}>
          <LayoutDashboard className="size-4 text-muted" aria-hidden />
          {t("tray.open")}
          <Shortcut>⌘ O</Shortcut>
        </Row>
        <Row onClick={() => open("settings")}>
          <Settings className="size-4 text-muted" aria-hidden />
          {t("nav.settings")}
          <Shortcut>⌘ ,</Shortcut>
        </Row>
        <Row onClick={() => trayPanel("quit")}>
          <Power className="size-4 text-muted" aria-hidden />
          {t("tray.quit")}
          <Shortcut>⌘ Q</Shortcut>
        </Row>
      </nav>
    </div>
  );
}

/** This computer's state (or, when it does not mine, how many devices do). */
function StateLabel({
  status,
  mining,
}: {
  status: Status | null;
  mining: number;
}) {
  const t = useT();
  let tone = "text-faint";
  let text: string;
  if (!status) {
    text = mining > 0 ? t("tray.miningN", { n: mining }) : t("state.stopped");
    if (mining > 0) tone = "text-go";
  } else if (status.held) {
    [tone, text] = ["text-hold", t("dash.waiting")];
  } else if (status.resumeInSecs != null) {
    [tone, text] = [
      "text-hold",
      t("dash.resumeIn", { m: Math.ceil(status.resumeInSecs / 60) }),
    ];
  } else if (status.state === "running") {
    [tone, text] = ["text-go", t("state.running")];
  } else if (status.state === "paused") {
    [tone, text] = ["text-hold", t("state.paused")];
  } else if (status.state === "error") {
    [tone, text] = ["text-stop", t("state.error")];
  } else {
    text = t("state.stopped");
  }
  return (
    <span className={cx("flex items-center gap-1.5 text-xs", tone)}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {text}
    </span>
  );
}

/** This computer first, then mining, online, and the rest. */
function sortDevices(list: DeviceRow[]) {
  const rank = (d: DeviceRow) =>
    d.kind === "local_pc"
      ? 0
      : d.mining === "mining"
        ? 1
        : d.conn === "online"
          ? 2
          : 3;
  return [...list].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}

const KIND_ICON: Partial<Record<DeviceRow["kind"], LucideIcon>> = {
  server: Server,
  gpu_rig: Server,
  cpu_rig: Server,
  asic: Cpu,
};

function DeviceLine({ d, onOpen }: { d: DeviceRow; onOpen: () => void }) {
  const t = useT();
  const manageOnly = useApp((s) => d.kind === "local_pc" && !minesHere(s.config));
  const locale = useLocale();
  const Icon = KIND_ICON[d.kind] ?? Monitor;
  const online = d.conn === "online";
  // Offline: when it was last heard from, never the old figures as if they were live.
  const right = !online
    ? [
        t(`fleet.conn.${d.conn}`),
        d.lastSeen
          ? new Date(d.lastSeen * 1000).toLocaleTimeString(locale, {
              hour: "2-digit",
              minute: "2-digit",
            })
          : null,
      ]
    : [
        manageOnly
          ? t("switcher.manageOnly")
          : d.mining === "mining"
            ? hashrate(d.hashrate)
            : t(`fleet.mining.${d.mining}`),
        d.tempC != null ? `${Math.round(d.tempC)}°C` : null,
      ];
  const dot = !online
    ? "bg-stop"
    : d.mining === "mining"
      ? "bg-go"
      : d.mining === "error"
        ? "bg-warn"
        : "bg-faint";
  return (
    <li>
      <Row onClick={onOpen}>
        <Icon className="size-4 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{d.name}</span>
          <span className="block truncate text-xs text-faint">
            {d.hardware}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs">
          <span className="num block">{right[0]}</span>
          <span className="num block text-faint">{right[1]}</span>
        </span>
        <span
          className={cx("size-1.5 shrink-0 rounded-full", dot)}
          aria-hidden
        />
      </Row>
    </li>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-muted">{label}</dt>
      <dd className="num mt-0.5 truncate text-lg font-semibold">{children}</dd>
    </div>
  );
}

function Row({
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-fg/8 focus-visible:bg-fg/8 focus-visible:outline-none disabled:opacity-60",
        className,
      )}
    >
      {children}
    </button>
  );
}

const Rule = () => <hr className="border-line" />;
const Shortcut = ({ children }: { children: ReactNode }) => (
  <Kbd className="ml-auto bg-transparent text-faint">{children}</Kbd>
);

/** The menu bar glyph (brand/erebor-tray.svg): a pickaxe in two strokes. */
function Pickaxe({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M3.5 20.5 L16 8" />
      <path d="M7.6 4.2 Q18.4 5.6 19.8 16.4" />
    </svg>
  );
}
