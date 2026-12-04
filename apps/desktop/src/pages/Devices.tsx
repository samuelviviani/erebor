import {
  Gauge,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Pencil,
  Play,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { Skeleton } from "../components/shadcn/skeleton";
import { useMemo, useRef, useState } from "react";
import { AddDevice } from "../components/AddDevice";
import {
  ConnBadge,
  DeviceIcon,
  GroupPicker,
  HistoryChart,
  More,
  kindLabel,
  MiningBadge,
  ResultsModal,
  SimBadge,
  Strip,
  tempTone,
  useAgo,
  useFleetPolling,
  useIssue,
  watts,
  type Issue,
} from "../components/fleet";
import { PageTitle } from "../components/Layout";
import { PowerKnob } from "../components/MinerStatus";
import { ButtonGroup } from "../components/shadcn/button-group";
import { Checkbox } from "../components/shadcn/checkbox";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../components/shadcn/context-menu";
import {
  Button,
  Card,
  ConfirmDialog,
  cx,
  Empty,
  Input,
  Segmented,
  Select,
  Notice,
  Tip,
} from "../components/ui";
import { ChangeSettings } from "../components/ChangeSettings";
import {
  errorText,
  fleet,
  openExternal,
  type DeviceGroup,
  type DeviceRow,
  type OpResult,
} from "../lib/api";
import { hashrate, money } from "../lib/format";
import { translateError, useLang, useT } from "../lib/i18n";
import { useOwnMines, useAppPick } from "../lib/store";

const LICENCE_URL = "https://github.com/samuelviviani/erebor/blob/main/LICENSE.md";

type Filter = "all" | "online" | "offline" | "mining" | "problems";
type SortKey = "name" | "status" | "hashrate" | "temp" | "power" | "net";
const ROW_H = 60;
/** Monthly figures are 30 days of today's rate, like Home's. */
const MONTH = 30;
/** Up to this many devices the list is short enough: no search, filters or selection. */
const FEW = 6;

/**
 * Every device managed from here, this computer included. First what needs looking at
 * (one line under the title), then the live figures in one band, the list with the
 * devices to check on top (search, filters and actions on a selection once it is long),
 * then the history. A row opens the device's page. Groups and profiles are tabs here.
 */
export default function Devices() {
  const t = useT();
  const lang = useLang();
  useFleetPolling();
  const {
    fleet: data,
    openDevice,
    refreshFleet,
    toast,
  } = useAppPick("fleet", "openDevice", "refreshFleet", "toast");
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [groupFilter, setGroupFilter] = useState<string>("");
  // Status first: the devices to check on top, then the ones mining.
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "status", desc: false });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<OpResult[] | null>(null);
  const [confirm, setConfirm] = useState<{
    label: string;
    run: () => Promise<OpResult[] | void>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tagText, setTagText] = useState("");
  // "Change settings…" open for these devices.
  const [changing, setChanging] = useState<string[] | null>(null);
  const issueOf = useIssue();

  const rows = data?.devices ?? [];
  const issues = new Map(
    rows.flatMap((r) => {
      const i = issueOf(r);
      return i ? [[r.id, i] as const] : [];
    }),
  );
  const tags = useMemo(() => [...new Set(rows.flatMap((r) => r.tags))].sort(), [rows]);
  const shown = useMemo(() => {
    // Short lists show no search or state filter: they don't apply, whatever was set
    // before. The group filter is there whenever groups or tags exist.
    const on = rows.length > FEW;
    const needle = on ? q.trim().toLowerCase() : "";
    const list = rows.filter((r) => {
      if (
        needle &&
        ![r.name, r.address, r.hardware, r.algo, r.coin, r.groupName, ...r.tags].some((s) =>
          s?.toLowerCase().includes(needle),
        )
      )
        return false;
      if (on && filter === "online" && r.conn !== "online") return false;
      if (on && filter === "offline" && r.conn === "online") return false;
      if (on && filter === "mining" && r.mining !== "mining") return false;
      if (on && filter === "problems" && !issues.has(r.id)) return false;
      if (groupFilter === "none" && r.group != null) return false;
      if (groupFilter.startsWith("g:") && String(r.group) !== groupFilter.slice(2)) return false;
      if (groupFilter.startsWith("t:") && !r.tags.includes(groupFilter.slice(2))) return false;
      return true;
    });
    const val = (r: DeviceRow): number | string => {
      switch (sort.key) {
        case "name":
          return r.name.toLowerCase();
        case "status": {
          const i = issues.get(r.id);
          const rank = i
            ? i.level === "err"
              ? 0
              : 1
            : r.mining === "mining" || r.mining === "starting"
              ? 2
              : 3;
          return `${rank}${r.name.toLowerCase()}`;
        }
        case "hashrate":
          return r.hashrate ?? -1;
        case "temp":
          return r.tempC ?? -1;
        case "power":
          return r.powerW ?? -1;
        case "net":
          return r.netDay ?? -1;
      }
    };
    return list.sort((a, b) => {
      const [x, y] = [val(a), val(b)];
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [rows, q, filter, groupFilter, sort, issues]);

  const sel = rows.filter((r) => selected.has(r.id));
  const toggle = (id: string) => {
    const s = new Set(selected);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSelected(s);
  };
  const allShown = shown.length > 0 && shown.every((r) => selected.has(r.id));

  const run = async (f: () => Promise<OpResult[] | void>) => {
    setBusy(true);
    try {
      const r = await f();
      if (r) setResults(r);
      await refreshFleet();
    } catch (e) {
      toast("error", translateError(lang, errorText(e)));
    } finally {
      setBusy(false);
    }
  };
  // One device from its row: no confirmation (like its own page), a toast says how it went.
  const power = async (r: DeviceRow, action: "start" | "stop") => {
    try {
      const [res] = await fleet.mining([r.id], action);
      if (res && res.state !== "completed")
        toast(
          "error",
          `${r.name}: ${translateError(lang, (res.error ?? res.state).split(":")[0])}`,
        );
      else toast("info", `${r.name}: ${t(action === "stop" ? "fleet.stopped" : "fleet.started")}`);
      await refreshFleet();
    } catch (e) {
      toast("error", translateError(lang, errorText(e)));
    }
  };
  // Disruptive operations ask first and name the devices they touch.
  const ask = (label: string, f: () => Promise<OpResult[] | void>) => setConfirm({ label, run: f });
  const ids = sel.map((r) => r.id);

  if (!data) {
    return (
      <div>
        <PageTitle>{t("fleet.title")}</PageTitle>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  const o = data.overview;
  const m = o.money[0];
  const fmtMoney = (v: number | null | undefined) =>
    v == null || !m ? undefined : money(v, m.currency, lang);
  const counts = {
    all: o.total,
    online: o.online,
    offline: o.offline,
    mining: o.mining,
    problems: issues.size,
  };
  // Different algorithms never add up: one figure each, the biggest share first.
  const hashes = [...o.hashrate]
    .sort((a, b) => b.devices - a.devices)
    .map((x) => `${hashrate(x.hashrate)} ${x.algo}`);
  const estimatedPart = o.powerDevices > 0 && o.powerMeasuredW < o.powerW;

  const many = rows.length > FEW;
  const pick = rows.length > 2;

  return (
    <div>
      <PageTitle
        action={
          <Button variant="default" onClick={() => setAdding(true)}>
            <Plus /> {t("fleet.add.title")}
          </Button>
        }
        sub={
          rows.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <FleetState
                issues={[...issues.values()]}
                total={o.total}
                onShow={many ? () => setFilter("problems") : undefined}
              />
              {o.simulated > 0 && (
                <Tip content={t("fleet.simulated.notice", { n: o.simulated })}>
                  <span className="inline-flex items-center gap-1.5 text-xs text-faint">
                    <SimBadge /> {t("fleet.simulated.short", { n: o.simulated })}
                  </span>
                </Tip>
              )}
            </span>
          )
        }
      >
        {t("fleet.title")}
      </PageTitle>

      {/* The whole fleet now, each figure with what it is made of. */}
      <Strip
        figures={[
          {
            key: "online",
            label: t("fleet.filter.online"),
            value: `${o.online} / ${o.total}`,
            tone: o.online < o.total ? "text-warn" : undefined,
            sub:
              o.offline > 0
                ? t("fleet.strip.offline", { n: o.offline })
                : t("fleet.strip.allOnline"),
          },
          {
            key: "mining",
            label: t("fleet.filter.mining"),
            value: o.mining,
            sub: hashes.length ? hashes.join(" · ") : t("fleet.strip.noneMining"),
            title: hashes.join("\n"),
          },
          {
            key: "power",
            label: t("fleet.power"),
            value: o.powerDevices ? watts(o.powerW) : "—",
            sub:
              m?.costDay != null
                ? t("fleet.strip.costMonth", { v: fmtMoney(m.costDay * MONTH) ?? "" })
                : estimatedPart
                  ? t("fleet.strip.partEstimated")
                  : undefined,
          },
          {
            // Money only: the devices mine different coins, their amounts don't add up.
            key: "revenue",
            label: t("fleet.strip.revenueMonth"),
            value: m?.revenueDay != null ? fmtMoney(m.revenueDay * MONTH) : "—",
            sub:
              m?.netDay != null ? (
                <span className={cx(m.netDay < 0 && "text-danger")}>
                  {t("fleet.strip.netMonth", { v: fmtMoney(m.netDay * MONTH) ?? "" })}
                </span>
              ) : undefined,
          },
        ]}
      />
      {data.licence.devices > data.licence.free && (
        <div className="mt-4">
          <Notice icon={<Receipt />}>
            {t("fleet.licence", { free: data.licence.free, n: data.licence.devices })}{" "}
            <button
              type="button"
              className="text-accent hover:underline"
              onClick={() => openExternal(LICENCE_URL)}
            >
              {t("fleet.licence.link")}
            </button>
          </Notice>
        </div>
      )}
      {o.money.length > 1 && (
        <p className="mt-2 text-xs text-faint">
          {t("fleet.manyCurrencies", { list: o.money.map((x) => x.currency).join(", ") })}
        </p>
      )}

      {(many || data.groups.length > 0 || tags.length > 0) && (
        <div className="mt-6 flex flex-wrap items-center gap-2">
          {many && (
            <label className="relative min-w-48 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint"
                aria-hidden
              />
              <Input
                className="w-full pl-9"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("fleet.search")}
                aria-label={t("fleet.search")}
              />
            </label>
          )}
          {(data.groups.length > 0 || tags.length > 0) && (
            <Select
              className="min-w-40"
              value={groupFilter}
              onChange={setGroupFilter}
              label={t("fleet.filter.group")}
              items={[
                { value: "", label: t("fleet.filter.allGroups") },
                { value: "none", label: t("fleet.ungrouped") },
                ...data.groups.map((g) => ({ value: `g:${g.id}`, label: g.name })),
                ...tags.map((tg) => ({ value: `t:${tg}`, label: `#${tg}` })),
              ]}
            />
          )}
          {/* Only the states some device is in. */}
          {many && (
            <Segmented
              size="sm"
              label={t("fleet.filter")}
              value={filter}
              onChange={setFilter}
              options={(["all", "online", "offline", "mining", "problems"] as const)
                .filter((f) => f === "all" || counts[f] > 0)
                .map((f) => ({ value: f, label: `${t(`fleet.filter.${f}`)} ${counts[f]}` }))}
            />
          )}
        </div>
      )}

      {/* A group picked in the filter: what can be done to it, right above its devices. */}
      {groupFilter.startsWith("g:") &&
        (() => {
          const g = data.groups.find((x) => String(x.id) === groupFilter.slice(2));
          return g ? (
            <GroupBar
              key={g.id}
              g={g}
              members={rows.filter((r) => r.group === g.id)}
              onGone={() => setGroupFilter("")}
            />
          ) : null;
        })()}

      {sel.length > 0 && (
        <div
          className="sticky top-14 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-2 shadow-[var(--highlight)]"
          role="toolbar"
          aria-label={t("fleet.selection")}
        >
          <span className="px-1 text-sm font-medium">{t("fleet.selected", { n: sel.length })}</span>
          <Button
            size="sm"
            variant="go"
            disabled={busy}
            onClick={() => run(() => fleet.mining(ids, "start"))}
          >
            <Play /> {t("fleet.start")}
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => ask(t("fleet.stop"), () => fleet.mining(ids, "stop"))}
          >
            <Square /> {t("fleet.stop")}
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => ask(t("fleet.restart"), () => fleet.mining(ids, "restart"))}
          >
            <RotateCcw /> {t("fleet.restart")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => setChanging(ids)}>
            <SlidersHorizontal /> {t("fleet.change")}
          </Button>
          {sel.some((d) => d.kind === "asic") && (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  ask(t("fleet.asic.lowPower"), () =>
                    fleet.asicAction(
                      sel.filter((d) => d.kind === "asic").map((d) => d.id),
                      { action: "powerMode", low: true },
                    ),
                  )
                }
              >
                <Gauge /> {t("fleet.asic.lowPower")}
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  run(() =>
                    fleet.asicAction(
                      sel.filter((d) => d.kind === "asic").map((d) => d.id),
                      { action: "powerMode", low: false },
                    ),
                  )
                }
              >
                <Gauge /> {t("fleet.asic.normalPower")}
              </Button>
            </>
          )}
          <GroupPicker
            className="h-8 rounded-full border-line-strong bg-surface-2 px-3 text-xs"
            onPick={(g) => run(async () => void (await fleet.assignGroup(ids, g)))}
          />
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const list = tagText
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean);
              if (list.length) run(async () => (await fleet.tag(ids, list), setTagText("")));
            }}
          >
            <Input
              className="h-8 w-32 rounded-full border-line-strong bg-surface-2 px-3 text-xs"
              value={tagText}
              onChange={(e) => setTagText(e.target.value)}
              placeholder={t("fleet.tags.ph")}
              aria-label={t("fleet.tags.add")}
            />
            <Button size="sm" variant="ghost" type="submit" aria-label={t("fleet.tags.add")}>
              <Tag />
            </Button>
          </form>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => setSelected(new Set())}
            aria-label={t("fleet.clearSelection")}
          >
            <X />
          </Button>
        </div>
      )}

      <div className="mt-6">
        {rows.length === 0 ? (
          <Empty>{t("fleet.empty")}</Empty>
        ) : shown.length === 0 ? (
          <Empty>{t("fleet.noMatch")}</Empty>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--highlight)]">
            <div
              role="row"
              className={cx(
                "grid items-center gap-2 border-b border-line px-3 py-2 text-2xs font-semibold tracking-wide text-faint uppercase",
                pick ? COLS_PICK : COLS,
              )}
            >
              {pick && (
                <Checkbox
                  checked={allShown}
                  aria-label={t("fleet.selectAll")}
                  onCheckedChange={() =>
                    setSelected(allShown ? new Set() : new Set(shown.map((r) => r.id)))
                  }
                />
              )}
              {(
                [
                  ["name", "fleet.col.name", ""],
                  ["status", "fleet.col.status", ""],
                  ["hashrate", "fleet.col.hashrate", "text-right"],
                  ["temp", "fleet.col.temp", "text-right max-lg:hidden"],
                  ["power", "fleet.col.power", "text-right"],
                  ["net", "fleet.col.net", "text-right max-lg:hidden"],
                ] as const
              ).map(([k, label, cls]) => (
                <button
                  key={k}
                  type="button"
                  className={cx(
                    "flex items-center gap-1 uppercase hover:text-fg",
                    cls.includes("text-right") && "justify-end",
                    cls,
                  )}
                  onClick={() =>
                    setSort({ key: k, desc: sort.key === k ? !sort.desc : k !== "name" })
                  }
                  aria-sort={sort.key === k ? (sort.desc ? "descending" : "ascending") : undefined}
                >
                  {t(label)}
                  {sort.key === k &&
                    (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                </button>
              ))}
              <span aria-hidden />
            </div>
            <Rows
              list={shown}
              selected={pick ? selected : null}
              toggle={toggle}
              open={openDevice}
              issues={issues}
              power={power}
            />
          </div>
        )}
      </div>

      <div className="mt-8">
        <HistoryChart id={null} />
      </div>

      <AddDevice open={adding} onClose={() => setAdding(false)} />
      {changing && (
        <ChangeSettings
          ids={changing}
          label={
            changing.length === 1
              ? t("fleet.change.titleOne", {
                  name: rows.find((r) => r.id === changing[0])?.name ?? "",
                })
              : t("fleet.change.title", { n: changing.length })
          }
          onClose={() => setChanging(null)}
          onDone={(r) => {
            setChanging(null);
            setResults(r);
            refreshFleet();
          }}
        />
      )}
      <ResultsModal results={results} onClose={() => setResults(null)} />
      <ConfirmDialog
        open={!!confirm}
        title={confirm ? t("fleet.confirm.title", { action: confirm.label, n: sel.length }) : ""}
        text={
          <span className="block max-h-40 overflow-y-auto">
            {sel.map((r) => r.name).join(", ")}
          </span>
        }
        confirmLabel={confirm?.label ?? ""}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm!;
          setConfirm(null);
          run(c.run);
        }}
      />
    </div>
  );
}

/**
 * Table rows. Long lists render only what is on screen (fixed row height), so hundreds of
 * devices stay smooth.
 */
type RowCtx = {
  issues: Map<string, Issue>;
  power: (r: DeviceRow, action: "start" | "stop") => Promise<void>;
};

function Rows({
  list,
  selected,
  toggle,
  open,
  ...ctx
}: {
  list: DeviceRow[];
  selected: Set<string> | null;
  toggle: (id: string) => void;
  open: (id: string) => void;
} & RowCtx) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const virtual = list.length > 120;
  const height = Math.min(list.length * ROW_H, 640);
  const first = virtual ? Math.max(0, Math.floor(top / ROW_H) - 5) : 0;
  const last = virtual
    ? Math.min(list.length, first + Math.ceil(height / ROW_H) + 10)
    : list.length;
  return (
    <div
      ref={ref}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      style={virtual ? { height, overflowY: "auto" } : undefined}
    >
      <div style={virtual ? { height: list.length * ROW_H, position: "relative" } : undefined}>
        {list.slice(first, last).map((r, i) => (
          <div
            key={r.id}
            style={
              virtual
                ? { position: "absolute", top: (first + i) * ROW_H, left: 0, right: 0 }
                : undefined
            }
          >
            <TableRow
              r={r}
              checked={selected ? selected.has(r.id) : null}
              onCheck={() => toggle(r.id)}
              onOpen={() => open(r.id)}
              {...ctx}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Columns with and without the selection box (Tailwind needs the whole class names). */
const COLS_PICK =
  "grid-cols-[28px_minmax(150px,1.3fr)_minmax(190px,1.7fr)_100px_52px_72px_76px_36px] max-lg:grid-cols-[28px_minmax(150px,1.3fr)_minmax(180px,1.7fr)_100px_72px_36px]";
const COLS =
  "grid-cols-[minmax(150px,1.3fr)_minmax(190px,1.7fr)_100px_52px_72px_76px_36px] max-lg:grid-cols-[minmax(150px,1.3fr)_minmax(180px,1.7fr)_100px_72px_36px]";

/** `checked` null: no selection box (short lists). */
function TableRow({
  r,
  checked,
  onCheck,
  onOpen,
  issues,
  power,
}: { r: DeviceRow; checked: boolean | null; onCheck: () => void; onOpen: () => void } & RowCtx) {
  const ownMines = useOwnMines();
  const t = useT();
  const lang = useLang();
  const ago = useAgo();
  const [busy, setBusy] = useState(false);
  const issue = issues.get(r.id);
  const manageOnly = r.id === "local" && !ownMines;
  const mining = r.mining === "mining" || r.mining === "starting";
  const cap = mining ? r.actions.stop : r.actions.start;
  // Under the state: why it needs looking at, else what it mines or when it was last heard.
  const why =
    issue?.text ??
    (r.conn !== "online" ? `${t("fleet.col.seen")} ${ago(r.lastSeen)}` : mining ? r.coin : null);
  const toggle = async () => {
    setBusy(true);
    await power(r, mining ? "stop" : "start");
    setBusy(false);
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          style={{ height: ROW_H }}
          className={cx(
            "group/row grid cursor-pointer items-center gap-2 border-b border-line px-3 text-sm transition-colors duration-150 last:border-0 hover:bg-surface-2/70",
            checked == null ? COLS : COLS_PICK,
            checked && "bg-accent-soft/60",
          )}
          onClick={onOpen}
        >
          {checked != null && (
            <Checkbox
              checked={checked}
              onCheckedChange={onCheck}
              onClick={(e) => e.stopPropagation()}
              aria-label={t("fleet.select", { name: r.name })}
            />
          )}
          <div className="flex min-w-0 items-center gap-2.5">
            <DeviceIcon row={r} className="size-4" />
            <div className="min-w-0">
              {/* The name gets the whole line; marks go on the line under it. */}
              <Tip content={r.name}>
                <button
                  type="button"
                  className="block max-w-full truncate text-left font-medium text-fg hover:underline"
                  onClick={(e) => (e.stopPropagation(), onOpen())}
                >
                  {r.name}
                </button>
              </Tip>
              <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-faint">
                <span className="shrink-0">{kindLabel(t, r.kind)}</span>
                {r.simulated && <SimBadge />}
                {r.groupName && <span className="truncate">· {r.groupName}</span>}
                <DeviceTags tags={r.tags} />
              </div>
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex">
              {r.conn === "online" ? (
                <MiningBadge mining={r.mining} manageOnly={manageOnly} />
              ) : (
                <ConnBadge conn={r.conn} />
              )}
            </div>
            {why && !manageOnly && (
              <Tip content={why}>
                <div
                  className={cx(
                    "mt-1 truncate text-xs",
                    issue ? (issue.level === "err" ? "text-danger" : "text-warn") : "text-faint",
                  )}
                >
                  {why}
                </div>
              </Tip>
            )}
          </div>
          <div className="num text-right">
            <div>{r.hashrate != null ? hashrate(r.hashrate) : "—"}</div>
            {r.algo && r.hashrate != null && <div className="text-2xs text-faint">{r.algo}</div>}
          </div>
          <div className={cx("num text-right max-lg:hidden", tempTone(r))}>
            {r.tempC != null ? `${Math.round(r.tempC)}°` : "—"}
          </div>
          <Tip
            content={
              r.powerW != null
                ? t(r.powerMeasured ? "fleet.power.measured" : "fleet.power.estimated")
                : undefined
            }
          >
            <div className="num text-right">
              {r.powerW != null ? watts(r.powerW) : "—"}
              {r.powerW != null && !r.powerMeasured && <span className="text-faint">*</span>}
            </div>
          </Tip>
          <Tip content={r.netDay != null && r.costDay == null ? t("fleet.net.noCost") : undefined}>
            <div
              className={cx(
                "num text-right max-lg:hidden",
                r.netDay != null && r.netDay < 0 && "text-danger",
              )}
            >
              {r.netDay != null ? money(r.netDay, r.currency, lang) : "—"}
              {r.netDay != null && r.costDay == null && <span className="text-faint">*</span>}
            </div>
          </Tip>
          {/* Start or stop right here: the same power key as the top bar, shown on hover or
          keyboard focus (the place kept). */}
          <div className="flex justify-end">
            {cap.supported && !manageOnly && (
              <Tip content={t(mining ? "fleet.stop" : "fleet.start")}>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${t(mining ? "fleet.stop" : "fleet.start")} ${r.name}`}

                  onClick={(e) => {
                    e.stopPropagation();
                    toggle();
                  }}
                  className="group press shrink-0 rounded-full opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 focus-visible:opacity-100 disabled:opacity-50"
                >
                  <PowerKnob running={mining} paused={false} busy={busy} size="sm" />
                </button>
              </Tip>
            )}
          </div>
        </div>
      </ContextMenuTrigger>
      {/* Right click: the row's actions without hunting for the hover key. */}
      <ContextMenuContent className="w-48 rounded-2xl p-1.5">
        <ContextMenuItem onSelect={onOpen} className="gap-2.5 rounded-xl px-2.5 py-2">
          <ExternalLink /> {t("fleet.open")}
        </ContextMenuItem>
        {checked != null && (
          <ContextMenuCheckboxItem
            checked={checked}
            onCheckedChange={onCheck}
            className="rounded-xl py-2"
          >
            {t("fleet.select", { name: r.name })}
          </ContextMenuCheckboxItem>
        )}
        {!manageOnly && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={busy || !cap.supported}
              variant={mining ? "destructive" : "default"}
              onSelect={toggle}
              className="gap-2.5 rounded-xl px-2.5 py-2"
            >
              {mining ? <Square /> : <Play />} {t(mining ? "fleet.stop" : "fleet.start")}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function DeviceTags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <Tip content={tags.join(", ")}>
      <span className="flex min-w-0 items-center gap-1 overflow-hidden">
        {tags.map((tag) => (
          <span
            key={tag}
            className="shrink-0 rounded-full border border-line bg-surface-2 px-1.5 py-0.5 text-2xs font-medium text-muted"
          >
            #{tag}
          </span>
        ))}
      </span>
    </Tip>
  );
}

/** One line under the title: all fine, or how many devices to check (a click filters them). */
function FleetState({
  issues,
  total,
  onShow,
}: {
  issues: Issue[];
  total: number;
  onShow?: () => void;
}) {
  const t = useT();
  const errs = issues.filter((i) => i.level === "err").length;
  if (issues.length === 0)
    return (
      <span className="inline-flex items-center gap-2">
        <span aria-hidden className="size-2 rounded-full bg-go" />
        {t("fleet.state.ok", { n: total })}
      </span>
    );
  const text = t("fleet.state.check", { n: issues.length });
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className={cx("size-2 rounded-full", errs ? "bg-danger" : "bg-warn")} />
      {onShow ? (
        <button
          type="button"
          onClick={onShow}
          className="font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg"
        >
          {text}
        </button>
      ) : (
        <span className="font-medium text-fg">{text}</span>
      )}
      <span className="text-faint">· {t("fleet.state.top")}</span>
    </span>
  );
}

/**
 * One group, shown above its devices when the list is filtered to it: its name and kWh
 * price (edited in place), start or stop all of it, and rename or delete in a small menu.
 */
function GroupBar({
  g,
  members,
  onGone,
}: {
  g: DeviceGroup;
  members: DeviceRow[];
  onGone: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const [name, setName] = useState(g.name);
  const [price, setPrice] = useState(g.energyPrice?.toString() ?? "");
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState<"stop" | "delete" | null>(null);
  const [results, setResults] = useState<OpResult[] | null>(null);
  const ids = members.map((d) => d.id);
  const mining = members.filter((d) => d.mining === "mining").length;
  const wrap = async (p: Promise<unknown>) => {
    try {
      const r = await p;
      if (Array.isArray(r)) setResults(r as OpResult[]);
      await refreshFleet();
    } catch (e) {
      toast("error", translateError(lang, errorText(e)));
    }
  };
  const savePrice = () => {
    const v = price.trim() === "" ? null : Number(price.replace(",", "."));
    if (v !== g.energyPrice && (v == null || Number.isFinite(v)))
      wrap(fleet.saveGroup({ ...g, energyPrice: v }));
  };
  return (
    <Card className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        {renaming ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim())
                wrap(fleet.saveGroup({ ...g, name: name.trim() })).then(() => setRenaming(false));
            }}
          >
            <Input
              autoFocus
              className="h-8 w-48"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setRenaming(false)}
              aria-label={t("fleet.groups.name")}
            />
            <Button size="sm" type="submit" variant="default">
              {t("save")}
            </Button>
          </form>
        ) : (
          <div className="truncate font-medium text-fg">{g.name}</div>
        )}
        <div className="num text-xs text-faint">
          {t("fleet.groups.count", { n: members.length, m: mining })}
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted">
        {t("fleet.groups.price")}
        <Input
          className="num h-8 w-24"
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          onBlur={savePrice}
          onKeyDown={(e) => e.key === "Enter" && savePrice()}
          placeholder="—"
        />
      </label>
      <div className="flex items-center gap-2">
        {/* Start and stop the whole group: one control in two halves. */}
        <ButtonGroup>
          <Button
            size="sm"
            variant="go"
            disabled={!ids.length}
            onClick={() => wrap(fleet.mining(ids, "start"))}
          >
            <Play /> {t("fleet.groups.startAllShort")}
          </Button>
          <Button size="sm" disabled={!ids.length} onClick={() => setConfirm("stop")}>
            <Square /> {t("fleet.groups.stopAllShort")}
          </Button>
        </ButtonGroup>
        <More
          items={[
            { label: t("fleet.groups.rename"), icon: <Pencil />, onClick: () => setRenaming(true) },
            {
              label: t("fleet.groups.delete"),
              icon: <Trash2 />,
              danger: true,
              onClick: () => setConfirm("delete"),
            },
          ]}
        />
      </div>
      <ResultsModal results={results} onClose={() => setResults(null)} />
      <ConfirmDialog
        open={!!confirm}
        danger={confirm === "delete"}
        title={
          confirm === "stop"
            ? t("fleet.groups.stopAll.title", { name: g.name, n: members.length })
            : t("fleet.groups.delete.title", { name: g.name })
        }
        text={
          confirm === "stop"
            ? members.map((d) => d.name).join(", ") || "—"
            : t("fleet.groups.delete.text")
        }
        confirmLabel={confirm === "stop" ? t("fleet.stop") : t("fleet.groups.delete")}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          if (c === "stop") wrap(fleet.mining(ids, "stop"));
          else wrap(fleet.deleteGroup(g.id)).then(onGone);
        }}
      />
    </Card>
  );
}
