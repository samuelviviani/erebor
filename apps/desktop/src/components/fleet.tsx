import {
  Boxes,
  CircleCheck,
  CircleMinus,
  CircleX,
  Cpu,
  Gpu,
  HardDrive,
  Monitor,
  MoreHorizontal,
  Server,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  errorText,
  fleet,
  type Capability,
  type Conn,
  type DeviceKind,
  type DeviceRow,
  type FleetHistory,
  type MiningState,
  type OpResult,
} from "../lib/api";
import { hashrate, money } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./shadcn/dropdown-menu";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "./shadcn/chart";
import { Tabs, TabsList, TabsTrigger } from "./shadcn/tabs";
import { Badge, Button, Card, cx, Input, Modal, Segmented, Select, Tip } from "./ui";

export const KIND_ICON: Record<DeviceKind, typeof Cpu> = {
  local_pc: Monitor,
  remote_pc: Monitor,
  server: Server,
  gpu_rig: Gpu,
  cpu_rig: Cpu,
  asic: HardDrive,
};

/** Keep the device list fresh while a device page is open (every 3 s). */
export function useFleetPolling() {
  const refresh = useApp((s) => s.refreshFleet);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 3000);
    return () => clearInterval(id);
  }, [refresh]);
}

export function useLang() {
  return useApp((s) => s.config?.language ?? "en");
}

const connTone = (conn: Conn) =>
  conn === "online"
    ? "success"
    : conn === "connecting"
      ? "warning"
      : conn === "offline"
        ? "secondary"
        : "error";
const miningTone = (mining: MiningState) =>
  mining === "mining"
    ? "success"
    : mining === "error"
      ? "error"
      : mining === "idle"
        ? "secondary"
        : "warning";

export function ConnBadge({ conn }: { conn: Conn }) {
  const t = useT();
  return <Badge variant={connTone(conn)}>{t(`fleet.conn.${conn}`)}</Badge>;
}

/** What a device is doing; `manageOnly`: this computer, set to manage the others only. */
export function MiningBadge({ mining, manageOnly }: { mining: MiningState; manageOnly?: boolean }) {
  const t = useT();
  if (manageOnly) return <Badge variant="outline">{t("switcher.manageOnly")}</Badge>;
  return <Badge variant={miningTone(mining)}>{t(`fleet.mining.${mining}`)}</Badge>;
}

export function SimBadge() {
  const t = useT();
  return (
    <Tip content={t("fleet.simulated.hint")}>
      <span>
        <Badge variant="warning">{t("fleet.simulated")}</Badge>
      </span>
    </Tip>
  );
}

/** A button for an action a device may not support: disabled, with the reason as tooltip. */
export function ActionButton({
  cap,
  children,
  ...rest
}: { cap: Capability; children: ReactNode } & Parameters<typeof Button>[0]) {
  const lang = useLang();
  const why = !cap.supported && cap.reason ? translateError(lang, cap.reason) : undefined;
  return (
    <Tip content={why}>
      <span className="inline-flex">
        <Button {...rest} disabled={!cap.supported || rest.disabled} aria-description={why}>
          {children}
        </Button>
      </span>
    </Tip>
  );
}

const RESULT_ICON = {
  completed: <CircleCheck className="size-4 text-go" />,
  skipped: <CircleMinus className="size-4 text-faint" />,
  rolled_back: <Undo2 className="size-4 text-warn" />,
  failed: <CircleX className="size-4 text-danger" />,
};

/** What a bulk operation did, device by device. */
export function ResultsModal({
  results,
  onClose,
}: {
  results: OpResult[] | null;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  if (!results) return null;
  const ok = results.filter((r) => r.state === "completed").length;
  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t("close")}
      title={t("fleet.results.title", { ok, n: results.length })}
      wide
      actions={<Button onClick={onClose}>{t("close")}</Button>}
    >
      <ul className="divide-y divide-line">
        {results.map((r) => (
          <li key={r.id} className="flex items-start gap-3 py-2.5">
            <span className="mt-0.5">{RESULT_ICON[r.state]}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-fg">{r.name}</span>
              <span className="block text-xs text-faint">
                {t(`fleet.result.${r.state}`)}
                {r.error &&
                  ` · ${translateError(lang, r.error.split(":")[0])}${r.error.includes(":") ? ` (${r.error.split(":").slice(1).join(":")})` : ""}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/** "3 min ago" style age of a unix time. */
export function useAgo() {
  const t = useT();
  return (ts: number | null) => {
    if (!ts) return "—";
    const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (s < 60) return t("fleet.ago.s", { n: s });
    if (s < 3600) return t("fleet.ago.m", { n: Math.floor(s / 60) });
    if (s < 86400) return t("fleet.ago.h", { n: Math.floor(s / 3600) });
    return t("fleet.ago.d", { n: Math.floor(s / 86400) });
  };
}

export function kindLabel(t: ReturnType<typeof useT>, k: DeviceKind) {
  return t(`fleet.kind.${k}`);
}

export const RANGES = [
  { secs: 3600, key: "1h" },
  { secs: 86400, key: "24h" },
  { secs: 604800, key: "7d" },
  { secs: 2592000, key: "30d" },
] as const;

export type Metric = {
  key: string;
  label: string;
  ts: number[];
  values: (number | null)[];
  fmt: (v: number) => string;
  now?: string;
};

export const watts = (w: number) =>
  Math.abs(w) >= 10_000 ? `${(w / 1000).toFixed(1)} kW` : `${Math.round(w)} W`;

/**
 * History as one chart driven by tabs: each tab is a figure (its current value) and picks
 * what the chart shows. `live` overrides a tab's figure with the current reading (keyed
 * power, revenue, cost, net, temp, or `hash:<algo>`); otherwise the last bucket is shown.
 */
export function HistoryChart({
  id,
  live = {},
  figures = true,
}: {
  id: string | null;
  live?: Record<string, string | undefined>;
  figures?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const [range, setRange] = useState<(typeof RANGES)[number]["key"]>("24h");
  const [h, setH] = useState<FleetHistory | null>(null);
  const secs = RANGES.find((r) => r.key === range)!.secs;
  useEffect(() => {
    let alive = true;
    const load = () =>
      fleet
        .history(id, secs)
        .then((x) => alive && setH(x))
        .catch(() => {});
    load();
    const i = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(i);
    };
  }, [id, secs]);
  const currency = useApp((s) => s.fleet?.overview.money[0]?.currency ?? "EUR");
  const metrics = useMemo((): Metric[] => {
    const pts = h?.points ?? [];
    const ts = pts.map((p) => p.ts);
    const eur = (v: number) => money(v, currency, lang);
    return [
      { key: "power", label: t("fleet.power"), ts, values: pts.map((p) => p.powerW), fmt: watts },
      {
        key: "net",
        label: t("fleet.netDay"),
        ts,
        values: pts.map((p) =>
          p.revenueDay != null && p.costDay != null ? p.revenueDay - p.costDay : null,
        ),
        fmt: eur,
      },
      {
        key: "revenue",
        label: t("fleet.revenueDay"),
        ts,
        values: pts.map((p) => p.revenueDay),
        fmt: eur,
      },
      { key: "cost", label: t("fleet.costDay"), ts, values: pts.map((p) => p.costDay), fmt: eur },
      {
        key: "temp",
        label: t("fleet.tempMax"),
        ts,
        values: pts.map((p) => p.tempMax),
        fmt: (v: number) => `${Math.round(v)} °C`,
      },
      ...Object.entries(h?.hashrate ?? {}).map(([algo, s]) => ({
        key: `hash:${algo}`,
        label: `${t("fleet.hashrate")} · ${algo}`,
        ts: s.map((x) => x.ts),
        values: s.map((x) => x.hashrate),
        fmt: hashrate,
      })),
    ].map((m) => {
      const last = [...m.values].reverse().find((v) => v != null);
      return { ...m, now: live[m.key] ?? (last != null ? m.fmt(last) : undefined) };
    });
  }, [h, currency, lang, t, live]);
  return (
    <ChartPanel
      metrics={metrics}
      label={t("fleet.analytics")}
      long={secs > 86_400}
      controls={
        <Segmented
          size="sm"
          label={t("fleet.range")}
          value={range}
          onChange={setRange}
          options={RANGES.map((r) => ({ value: r.key, label: t(`fleet.range.${r.key}`) }))}
        />
      }
      note={t("fleet.estimates")}
      figures={figures}
    />
  );
}

/**
 * Figures as tabs over one chart: each tab shows a figure, the chosen one is charted.
 * Tabs with no figure and no data are left out.
 */
export function ChartPanel({
  metrics,
  label,
  long,
  controls,
  note,
  figures = true,
}: {
  metrics: Metric[];
  label: string;
  long: boolean;
  controls?: ReactNode;
  note?: ReactNode;
  /** False where the figures are already on screen: the metric is picked by name. */
  figures?: boolean;
}) {
  const t = useT();
  const [pick, setPick] = useState(metrics[0]?.key);
  const shown = metrics.filter((m) => m.now != null || m.values.some((v) => v != null));
  const cur = shown.find((m) => m.key === pick) ?? shown[0];
  const empty = !cur || cur.values.filter((v) => v != null).length < 2;
  if (!figures)
    return (
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-fg">{label}</h2>
          <div className="flex flex-wrap items-center gap-2">
            {shown.length > 1 && cur && (
              <Segmented
                size="sm"
                label={label}
                value={cur.key}
                onChange={setPick}
                options={shown.map((m) => ({ value: m.key, label: m.label }))}
              />
            )}
            {controls}
          </div>
        </div>
        {empty ? (
          <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-faint">
            {t("fleet.analytics.empty")}
          </p>
        ) : (
          <TrendChart
            key={cur.key}
            ts={cur.ts}
            values={cur.values}
            fmt={cur.fmt}
            label={cur.label}
            long={long}
          />
        )}
        {note && <p className="mt-3 text-xs text-faint">{note}</p>}
      </Card>
    );
  return (
    <Card className="overflow-hidden p-0">
      <Tabs value={cur?.key} onValueChange={setPick}>
        <TabsList
          aria-label={label}
          className={cx(
            "grid h-auto w-full grid-cols-2 group-data-[orientation=horizontal]/tabs:h-auto rounded-none border-b border-line bg-transparent p-0 sm:grid-cols-3",
            shown.length > 4 ? "lg:grid-cols-6" : "lg:grid-cols-4",
          )}
        >
          {shown.map((m) => (
            <TabsTrigger
              key={m.key}
              value={m.key}
              className="relative block h-auto min-w-0 rounded-none border-0 px-4 py-3 text-left shadow-none! hover:bg-surface-2/40 data-[state=active]:bg-surface-2/70 dark:data-[state=active]:bg-surface-2/70"
            >
              <span className="block truncate text-xs font-normal text-faint">{m.label}</span>
              <span className="num mt-0.5 block truncate text-base font-semibold tracking-tight text-fg">
                {m.now ?? "—"}
              </span>
              {m === cur && (
                <span
                  aria-hidden
                  className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-accent"
                />
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-fg">{cur?.label ?? label}</h2>
          {controls}
        </div>
        {empty ? (
          <p className="flex h-[200px] items-center justify-center text-center text-sm text-faint">
            {t("fleet.analytics.empty")}
          </p>
        ) : (
          <TrendChart
            key={cur.key}
            ts={cur.ts}
            values={cur.values}
            fmt={cur.fmt}
            label={cur.label}
            long={long}
          />
        )}
        {note && <p className="mt-3 text-xs text-faint">{note}</p>}
      </div>
    </Card>
  );
}

/** 1, 2 or 5 times a power of ten: round axis steps. */
export function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/**
 * Line over time with a light wash, round y ticks and time labels (shadcn Chart, Recharts).
 * The tooltip follows the pointer or the arrow keys; a gap in the data is a gap in the line.
 * `tone`: a text colour class, the line takes it.
 */
export function TrendChart({
  ts,
  values,
  fmt,
  label,
  long,
  tone = "text-accent",
  height = 200,
}: {
  ts: number[];
  values: (number | null)[];
  fmt: (v: number) => string;
  label: string;
  long: boolean;
  tone?: string;
  height?: number;
}) {
  const lang = useLang();
  const id = useId().replace(/:/g, "");
  const nums = values.filter((v): v is number => v != null);
  const step = niceStep((Math.max(...nums, 0) - Math.min(...nums, 0)) / 3 || 1);
  const top = Math.ceil(Math.max(...nums, 0) / step) * step || step;
  const bot = Math.floor(Math.min(...nums, 0) / step) * step;
  const ticks: number[] = [];
  for (let v = bot; v <= top + step / 2; v += step) ticks.push(v);
  const when = (s: number, o: Intl.DateTimeFormatOptions) =>
    new Date(s * 1000).toLocaleString(lang, o);
  const xFmt: Intl.DateTimeFormatOptions = long
    ? { day: "numeric", month: "short" }
    : { hour: "2-digit", minute: "2-digit" };
  const data = ts.map((t, i) => ({ t, v: values[i] }));
  const config = { v: { label, color: "currentColor" } } satisfies ChartConfig;
  return (
    <ChartContainer
      config={config}
      className={cx("aspect-auto w-full", tone)}
      style={{ height }}
      aria-label={nums.length ? `${label}: ${fmt(nums[0])} → ${fmt(nums[nums.length - 1])}` : label}
    >
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-v)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--color-v)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={40}
          tickFormatter={(s: number) => when(s, xFmt)}
          className="num"
        />
        <YAxis
          domain={[bot, top]}
          ticks={ticks}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={Math.max(48, 16 + 7.5 * Math.max(...ticks.map((v) => fmt(v).length)))}
          tickFormatter={fmt}
          className="num"
        />
        <ChartTooltip
          cursor={{ stroke: "var(--border-strong)" }}
          content={
            <ChartTooltipContent
              indicator="line"
              labelFormatter={(_, p) =>
                when(Number(p?.[0]?.payload?.t), {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              }
              formatter={(v) => <span className="num font-semibold text-fg">{fmt(Number(v))}</span>}
            />
          }
        />
        <Area
          dataKey="v"
          type="monotone"
          stroke="var(--color-v)"
          strokeWidth={2}
          fill={`url(#fill-${id})`}
          connectNulls={false}
          isAnimationActive={false}
          activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
        />
      </AreaChart>
    </ChartContainer>
  );
}

export type Figure = {
  key: string;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: string;
  title?: string;
};

/**
 * The live figures in one band, each with a line of context (what it is made of, how it
 * was measured): read left to right, not as four separate cards.
 */
export function Strip({ figures }: { figures: Figure[] }) {
  return (
    <dl className="panel grid grid-flow-col auto-cols-fr divide-x divide-line overflow-hidden">
      {figures.map((f) => (
        <Tip key={f.key} content={f.title}>
          <div className="min-w-0 px-5 py-4">
            <dt className="truncate text-xs text-faint">{f.label}</dt>
            <dd
              className={cx(
                "num mt-1.5 truncate text-xl leading-tight font-semibold tracking-tight",
                f.tone ?? "text-fg",
              )}
            >
              {f.value}
            </dd>
            {f.sub != null && (
              <dd className="num mt-1 line-clamp-2 text-xs leading-snug text-pretty text-muted">
                {f.sub}
              </dd>
            )}
          </div>
        </Tip>
      ))}
    </dl>
  );
}

/** Colour of a temperature: red at the device's alert limit, amber in the 10 °C before it. */
export function tempTone(r: Pick<DeviceRow, "tempC" | "maxTempC">) {
  const max = r.maxTempC ?? 85;
  if (r.tempC == null) return undefined;
  return r.tempC >= max ? "text-danger" : r.tempC >= max - 10 ? "text-warn" : undefined;
}

export type Issue = { level: "err" | "warn"; text: string };

/**
 * What needs looking at on a device, the most serious first; null when it is fine. The
 * same reasons the alerts use, in words, so the list says why without opening it.
 */
export function useIssue() {
  const t = useT();
  const lang = useLang();
  const ago = useAgo();
  return (r: DeviceRow): Issue | null => {
    if (r.conn !== "online")
      return {
        level: "err",
        text:
          r.conn === "offline"
            ? t("fleet.why.offline", { ago: ago(r.lastSeen) })
            : t(`fleet.conn.${r.conn}`),
      };
    if (r.mining === "error")
      return {
        level: "err",
        text: r.error ? translateError(lang, r.error) : t("fleet.mining.error"),
      };
    const max = r.maxTempC;
    if (r.tempC != null && max != null && r.tempC >= max)
      return { level: "warn", text: t("fleet.why.hot", { t: Math.round(r.tempC), max }) };
    if (r.error) return { level: "warn", text: translateError(lang, r.error) };
    const shares = r.accepted + r.rejected;
    if (r.alerts && shares >= 20 && (r.rejected / shares) * 100 >= r.alerts.rejectedPercent)
      return {
        level: "warn",
        text: t("fleet.why.rejected", { p: Math.round((r.rejected / shares) * 100) }),
      };
    if (r.netDay != null && r.netDay < 0 && r.mining === "mining")
      return { level: "warn", text: t("fleet.why.loss", { v: money(r.netDay, r.currency, lang) }) };
    return null;
  };
}

/** The less frequent actions, in a small menu; an unsupported one says why. */
/** `label`: a button with words (it opens towards `align`); else the "⋯" button. */
export function More({
  items,
  label,
  align = "right",
}: {
  items: {
    label: string;
    icon?: ReactNode;
    onClick: () => void;
    cap?: Capability;
    danger?: boolean;
  }[];
  label?: ReactNode;
  align?: "left" | "right";
}) {
  const t = useT();
  const lang = useLang();
  return (
    <DropdownMenu>
      <Tip content={label ? undefined : t("fleet.more")}>
        <DropdownMenuTrigger asChild>
          {label ? (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg data-[state=open]:bg-surface-2 data-[state=open]:text-fg"
            >
              {label}
            </button>
          ) : (
            <Button variant="ghost" aria-label={t("fleet.more")}>
              <MoreHorizontal />
            </Button>
          )}
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent
        align={align === "left" ? "start" : "end"}
        className="w-52 rounded-2xl p-1.5"
      >
        {items.map((i) => {
          const off = !!i.cap && !i.cap.supported;
          return (
            <DropdownMenuItem
              key={i.label}
              disabled={off}
              variant={i.danger ? "destructive" : "default"}
              title={off && i.cap?.reason ? translateError(lang, i.cap.reason) : undefined}
              onSelect={i.onClick}
              className="gap-2.5 rounded-xl px-2.5 py-2"
            >
              {i.icon}
              {i.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A group for one device or a selection: none, an existing one, or a new one named right
 * here. `value` undefined: an action ("Move to group…") rather than the current group.
 */
export function GroupPicker({
  value,
  onPick,
  className,
}: {
  value?: number | null;
  onPick: (id: number | null) => Promise<unknown>;
  className?: string;
}) {
  const t = useT();
  const lang = useLang();
  const { fleet: data, refreshFleet, toast } = useApp();
  const [naming, setNaming] = useState<string | null>(null);
  const fail = (e: unknown) => toast("error", translateError(lang, errorText(e)));
  if (naming != null)
    return (
      <form
        className="flex items-center gap-1.5"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = naming.trim();
          if (!name) return;
          try {
            const g = await fleet.saveGroup({ id: 0, name, energyPrice: null });
            setNaming(null);
            await onPick(g.id);
            await refreshFleet();
          } catch (err) {
            fail(err);
          }
        }}
      >
        <Input
          autoFocus
          className="h-8 w-40 text-xs"
          value={naming}
          onChange={(e) => setNaming(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setNaming(null)}
          placeholder={t("fleet.groups.ph")}
          aria-label={t("fleet.groups.name")}
        />
        <Button size="sm" type="submit" variant="default" disabled={!naming.trim()}>
          {t("fleet.groups.create")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setNaming(null)} aria-label={t("cancel")}>
          <X />
        </Button>
      </form>
    );
  return (
    <Select
      className={className}
      value={value === undefined ? "pick" : value == null ? "none" : String(value)}
      label={value === undefined ? t("fleet.assignGroup") : t("fleet.group")}
      onChange={(v) => {
        if (v === "new") setNaming("");
        else if (v !== "pick") onPick(v === "none" ? null : Number(v)).catch(fail);
      }}
      items={[
        ...(value === undefined ? [{ value: "pick", label: t("fleet.assignGroup") }] : []),
        { value: "none", label: t("fleet.ungrouped") },
        ...(data?.groups.map((g) => ({ value: String(g.id), label: g.name })) ?? []),
        { value: "new", label: t("fleet.groups.newOption") },
      ]}
    />
  );
}

export function DeviceIcon({
  row,
  className,
}: {
  row: Pick<DeviceRow, "kind">;
  className?: string;
}) {
  const Icon = KIND_ICON[row.kind] ?? Boxes;
  return <Icon className={cx("shrink-0 text-faint", className)} aria-hidden />;
}
