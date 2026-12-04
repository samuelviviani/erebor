import {
  ArrowLeft,
  ArrowUpRight,
  CircleAlert,
  Folder,
  Gauge,
  Lightbulb,
  Monitor,
  Pencil,
  Play,
  RotateCcw,
  Settings2,
  Square,
  Tag,
  Trash2,
  Zap,
} from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "../components/shadcn/breadcrumb";
import { Skeleton } from "../components/shadcn/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/shadcn/table";
import { useEffect, useState, type ReactNode } from "react";
import {
  ActionButton,
  ConnBadge,
  DeviceIcon,
  GroupPicker,
  HistoryChart,
  kindLabel,
  MiningBadge,
  More,
  SimBadge,
  Strip,
  tempTone,
  useAgo,
  useFleetPolling,
  useIssue,
  watts,
} from "../components/fleet";
import { AlertRows } from "../components/Alerts";
import { Group, Item, NumberField } from "../components/rows";
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  cx,
  Field,
  Input,
  Notice,
  Row,
  Select,
  Tip,
} from "../components/ui";
import {
  errorText,
  fleet,
  type AsicStatus,
  type DeviceKind,
  type DeviceRow,
  type FleetEvent,
} from "../lib/api";
import { hashrate, money } from "../lib/format";
import { translateError, useLang, useT } from "../lib/i18n";
import { useApp, type Page, useAppPick } from "../lib/store";

/**
 * One device at a glance: who it is and what it is doing (and why it needs looking at),
 * its live figures, the history, mining and hardware facts, what happened to it. A
 * computer's settings live in its own sections (Settings, Energy…): buttons lead there.
 * ASICs have no such sections, so theirs (group, tags, price, pool) stay here.
 */
export default function DeviceDetail() {
  const t = useT();
  const lang = useLang();
  useFleetPolling();
  const {
    fleet: data,
    deviceId,
    setPage,
    refreshFleet,
    toast,
    selectDevice,
  } = useAppPick("fleet", "deviceId", "setPage", "refreshFleet", "toast", "selectDevice");
  const row = data?.devices.find((d) => d.id === deviceId);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState("");
  const [rename, setRename] = useState<string | null>(null);
  const ago = useAgo();
  const issueOf = useIssue();

  if (!row) {
    return (
      <div>
        <BackLink />
        <p className="text-sm text-faint">{data ? t("err.device_not_found") : "…"}</p>
      </div>
    );
  }
  const act = async (what: string, f: () => Promise<unknown>, ok?: string) => {
    setBusy(what);
    try {
      const r = await f();
      const failed = Array.isArray(r)
        ? r.find((x: { state: string }) => x.state !== "completed")
        : null;
      if (failed)
        toast("error", translateError(lang, String(failed.error ?? failed.state).split(":")[0]));
      else if (ok) toast("info", ok);
      await refreshFleet();
    } catch (e) {
      toast("error", translateError(lang, errorText(e)));
    } finally {
      setBusy("");
    }
  };
  const isAsic = row.kind === "asic";
  const local = row.kind === "local_pc";
  const fmt = (v: number | null) => (v == null ? "—" : money(v, row.currency, lang));

  const mining = row.mining === "mining" || row.mining === "starting";
  // One power key: what it does depends on the state, like the one in the top bar.
  const power = mining ? row.actions.stop : row.actions.start;
  const canOpen = !isAsic && (local || row.conn === "online");
  /** One of this computer's own sections (it becomes the computer the sidebar shows). */
  const goTo = (page: Page) =>
    act("open", async () => {
      await selectDevice(local ? null : row.id);
      if (page !== "dashboard") setPage(page);
    });
  const gateway = row.gateway
    ? (data?.devices.find((d) => d.id === row.gateway)?.name ?? row.gateway)
    : null;
  const issue = issueOf(row);
  const shares = row.accepted + row.rejected;
  const rejectedPct = shares > 0 ? (row.rejected / shares) * 100 : null;
  const max = row.maxTempC;

  return (
    <div>
      <BackLink name={row.name} />
      {/* Who it is and what it is doing; then the two things people do here (open it,
          start or stop it) and the rest behind "more". */}
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface shadow-[var(--highlight)]">
          <DeviceIcon row={row} className="size-7 text-muted" />
        </span>
        <div className="min-w-0 flex-1">
          {rename == null ? (
            <h1 className="truncate font-display text-2xl leading-tight">{row.name}</h1>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                act("rename", () => fleet.rename(row.id, rename), t("fleet.renamed")).then(() =>
                  setRename(null),
                );
              }}
              className="flex items-center gap-2"
            >
              <Input
                autoFocus
                className="w-auto"
                value={rename}
                onChange={(e) => setRename(e.target.value)}
                aria-label={t("fleet.rename")}
                maxLength={64}
              />
              <Button size="sm" type="submit" variant="default">
                {t("save")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRename(null)}>
                {t("cancel")}
              </Button>
            </form>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {row.conn === "online" ? (
              <MiningBadge mining={row.mining} />
            ) : (
              <ConnBadge conn={row.conn} />
            )}
            {row.simulated && <SimBadge />}
            <span className="truncate">
              {kindLabel(t, row.kind)}
              {row.conn === "online" && row.coin ? ` · ${row.coin}` : ""}
              {row.conn === "online" && row.algo ? ` · ${row.algo}` : ""}
              {row.conn !== "online" ? ` · ${t("fleet.col.seen")} ${ago(row.lastSeen)}` : ""}
            </span>
            {/* Why it needs looking at, in words (an error has its own notice below). */}
            {issue && row.conn === "online" && !row.error && (
              <span
                className={cx(
                  "inline-flex items-center gap-1.5",
                  issue.level === "err" ? "text-danger" : "text-warn",
                )}
              >
                <CircleAlert className="size-3.5" aria-hidden />
                {issue.text}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {power.supported && (
            <Button
              variant={mining ? "outline" : "go"}
              loading={busy === "power"}
              onClick={() =>
                act(
                  "power",
                  () => fleet.mining([row.id], mining ? "stop" : "start"),
                  t(mining ? "fleet.stopped" : "fleet.started"),
                )
              }
            >
              {mining ? <Square /> : <Play />}{" "}
              {t(
                mining
                  ? isAsic
                    ? "fleet.sleep"
                    : "fleet.stop"
                  : isAsic
                    ? "fleet.wake"
                    : "fleet.start",
              )}
            </Button>
          )}
          {canOpen && (
            <>
              <Tip content={t("fleet.settingsOf.hint")}>
                <Button onClick={() => goTo("computerSettings")} disabled={busy === "open"}>
                  <Settings2 /> {t("fleet.settingsOf")}
                </Button>
              </Tip>
              <Tip content={t("remote.open.hint")}>
                <Button
                  variant="default"
                  loading={busy === "open"}
                  onClick={() => goTo("dashboard")}
                >
                  <ArrowUpRight /> {t("remote.open")}
                </Button>
              </Tip>
            </>
          )}
          <More
            items={[
              {
                label: t("fleet.restart"),
                icon: <RotateCcw />,
                cap: row.actions.restart,
                onClick: () =>
                  act("power", () => fleet.mining([row.id], "restart"), t("fleet.restarted")),
              },
              // Antminer and WhatsMiner: the same channel as sleep/wake.
              ...(isAsic
                ? [
                    {
                      label: t("fleet.asic.lowPower"),
                      icon: <Gauge />,
                      cap: row.actions.start,
                      onClick: () =>
                        act(
                          "power",
                          () => fleet.asicAction([row.id], { action: "powerMode", low: true }),
                          t("fleet.asic.lowPower.done"),
                        ),
                    },
                    {
                      label: t("fleet.asic.normalPower"),
                      icon: <Gauge />,
                      cap: row.actions.start,
                      onClick: () =>
                        act(
                          "power",
                          () => fleet.asicAction([row.id], { action: "powerMode", low: false }),
                          t("fleet.asic.normalPower.done"),
                        ),
                    },
                    {
                      label: t("fleet.asic.locate"),
                      icon: <Lightbulb />,
                      cap: row.actions.start,
                      onClick: () =>
                        act(
                          "power",
                          () => fleet.asicAction([row.id], { action: "locate", on: true }),
                          t("fleet.asic.locate.done"),
                        ),
                    },
                  ]
                : []),
              { label: t("fleet.rename"), icon: <Pencil />, onClick: () => setRename(row.name) },
              {
                label: t("fleet.remove"),
                icon: <Trash2 />,
                cap: row.actions.remove,
                danger: true,
                onClick: () => setConfirmRemove(true),
              },
            ]}
          />
        </div>
      </header>

      <div className="space-y-8">
        {row.simulated && <Notice tone="warn">{t("fleet.simulated.hint")}</Notice>}
        {row.error && (
          <Notice tone={row.conn === "online" ? "warn" : "err"}>
            {translateError(lang, row.error)}
            {row.conn === "unauthorized" && (
              <span className="mt-1 block text-xs text-muted">{t("fleet.unauthorized.help")}</span>
            )}
          </Notice>
        )}

        {/* Now, in one band: each figure with what it is made of. */}
        <Strip
          figures={[
            {
              key: "hash",
              label: t("fleet.hashrate"),
              value: row.hashrate != null ? hashrate(row.hashrate) : "—",
              sub:
                [
                  row.algo,
                  rejectedPct != null
                    ? t("fleet.strip.rejected", {
                        p: rejectedPct < 10 ? rejectedPct.toFixed(1) : Math.round(rejectedPct),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined,
            },
            {
              key: "temp",
              label: t("fleet.col.temp"),
              value: row.tempC != null ? `${Math.round(row.tempC)} °C` : "—",
              tone: tempTone(row),
              sub: max != null ? t("fleet.strip.limit", { max }) : undefined,
            },
            {
              key: "power",
              label: t("fleet.power"),
              value: row.powerW != null ? watts(row.powerW) : "—",
              sub:
                row.powerW != null
                  ? t(row.powerMeasured ? "fleet.strip.measured" : "fleet.strip.estimated")
                  : undefined,
              title:
                row.powerW != null
                  ? t(row.powerMeasured ? "fleet.power.measured" : "fleet.power.estimated")
                  : undefined,
            },
            {
              key: "net",
              label: t("fleet.netDay"),
              value: fmt(row.netDay),
              tone: row.netDay != null && row.netDay < 0 ? "text-danger" : undefined,
              sub:
                row.revenueDay != null && row.costDay != null
                  ? t("fleet.strip.breakdown", { r: fmt(row.revenueDay), c: fmt(row.costDay) })
                  : undefined,
            },
          ]}
        />

        <HistoryChart id={row.id} />

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Group title={t("fleet.miningCard")}>
            <Fact label={t("fleet.coin")}>{row.coin ?? "—"}</Fact>
            <Fact label={t("fleet.pool")}>{row.pool ?? "—"}</Fact>
            <Fact label={t("fleet.shares")}>
              {row.accepted} /{" "}
              <span className={cx(row.rejected > 0 && "text-warn")}>{row.rejected}</span>
            </Fact>
            <Fact label={t("fleet.col.seen")}>{ago(row.lastSeen)}</Fact>
            <Fact label={t("fleet.price")}>
              {row.energyPrice != null ? (
                `${money(row.energyPrice, row.currency, lang)}/kWh`
              ) : isAsic ? (
                <span className="text-warn">{t("fleet.price.none")}</span>
              ) : (
                "—"
              )}
              {canOpen && (
                <button
                  type="button"
                  onClick={() => goTo("computerSettings")}
                  className="ml-2 text-accent hover:underline"
                >
                  {t(row.energyPrice != null ? "fleet.price.edit" : "fleet.price.set")}
                </button>
              )}
            </Fact>
          </Group>
          <Group title={t("fleet.specs")}>
            <Fact label={t("fleet.add.kind")}>{kindLabel(t, row.kind)}</Fact>
            <Fact label={t("fleet.hardware")}>{row.hardware || "—"}</Fact>
            {row.os && <Fact label={t("fleet.os")}>{row.os}</Fact>}
            <Fact label={isAsic ? t("fleet.firmware") : t("fleet.agentVersion")}>
              {row.version ?? "—"}
            </Fact>
            {!local && row.address && <Fact label={t("fleet.add.address")}>{row.address}</Fact>}
            {gateway && <Fact label={t("fleet.add.via")}>{gateway}</Fact>}
          </Group>
        </div>

        {isAsic && <AsicPanel row={row} />}
        {isAsic && <Organize row={row} />}
        {isAsic && <AsicAlerts row={row} />}
        <Operations id={row.id} />
      </div>

      <ConfirmDialog
        open={confirmRemove}
        danger
        title={t("fleet.remove.title", { name: row.name })}
        text={isAsic ? t("fleet.remove.asic") : t("fleet.remove.agent")}
        confirmLabel={t("fleet.remove")}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false);
          act("remove", () => fleet.remove(row.id), t("fleet.removed")).then(() =>
            setPage("devices"),
          );
        }}
      />
    </div>
  );
}

/** A label and its value on one line, the value cut short rather than wrapped. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-2 text-sm">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="num min-w-0 truncate text-right text-fg">{children}</span>
    </div>
  );
}

/** All devices › this one: the way back, and where the page sits. */
function BackLink({ name }: { name?: string }) {
  const t = useT();
  const setPage = useApp((s) => s.setPage);
  return (
    <Breadcrumb className="mb-4">
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <button
              type="button"
              onClick={() => setPage("devices")}
              className="inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="size-4" /> {t("fleet.back")}
            </button>
          </BreadcrumbLink>
        </BreadcrumbItem>
        {name && (
          <>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage className="max-w-60 truncate">{name}</BreadcrumbPage>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function KindSelect({ row }: { row: DeviceRow }) {
  const t = useT();
  const { refreshFleet } = useAppPick("refreshFleet");
  return (
    <Select
      className="w-40"
      value={row.kind}
      onChange={(v) => fleet.setKind(row.id, v as DeviceKind).then(refreshFleet)}
      label={t("fleet.add.kind")}
      items={(["remote_pc", "server", "gpu_rig", "cpu_rig"] as const).map((k) => ({
        value: k,
        label: kindLabel(t, k),
      }))}
    />
  );
}

/**
 * Where a device sits among the others: its type (computers), group and tags, and for an
 * ASIC the electricity price (a computer's is in its Energy settings). On an ASIC's page,
 * and in a computer's Settings.
 */
export function Organize({ row, title }: { row: DeviceRow; title?: string }) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const [tag, setTag] = useState("");
  const wrap = (p: Promise<unknown>) =>
    p.then(refreshFleet).catch((e) => toast("error", translateError(lang, errorText(e))));
  const isAsic = row.kind === "asic";
  // Empty: the group's or everyone's price, shown in grey so it isn't mistaken for none.
  const inherited =
    row.priceFrom && row.priceFrom !== "device" && row.energyPrice != null
      ? String(row.energyPrice)
      : undefined;
  return (
    <Group title={title ?? t("fleet.organize")}>
      {!isAsic && row.kind !== "local_pc" && (
        <Item icon={<Monitor />} tone="blue" label={t("fleet.add.kind")}>
          <KindSelect row={row} />
        </Item>
      )}
      <Item icon={<Folder />} tone="indigo" label={t("fleet.group")}>
        <GroupPicker
          className="w-40"
          value={row.group}
          onPick={(g) => wrap(fleet.assignGroup([row.id], g))}
        />
      </Item>
      <Item
        icon={<Tag />}
        tone="violet"
        label={t("fleet.tags")}
        hint={row.tags.length ? undefined : t("fleet.tags.hint")}
      >
        <div className="flex max-w-80 flex-wrap items-center justify-end gap-1.5">
          {row.tags.map((x) => (
            <Tip key={x} content={t("fleet.tags.remove")}>
              <button
                type="button"

                aria-label={`${t("fleet.tags.remove")}: #${x}`}
                onClick={() => wrap(fleet.tag([row.id], [x], true))}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 text-xs text-muted transition-colors hover:border-danger/40 hover:text-danger"
              >
                #{x} <span aria-hidden>×</span>
              </button>
            </Tip>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (tag.trim()) wrap(fleet.tag([row.id], [tag.trim()])).then(() => setTag(""));
            }}
          >
            <Input
              className="w-40"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder={t("fleet.tags.ph")}
              aria-label={t("fleet.tags.add")}
            />
          </form>
        </div>
      </Item>
      {isAsic && (
        <Item
          icon={<Zap />}
          tone="yellow"
          label={t("fleet.devicePrice")}
          hint={t("fleet.devicePrice.hint")}
        >
          <NumberField
            label={t("fleet.devicePrice")}
            value={row.priceFrom === "device" ? row.energyPrice : null}
            placeholder={inherited}
            suffix={`${row.currency === "USD" ? "$" : "€"}/kWh`}
            onCommit={(v) => wrap(fleet.setPrice(row.id, v))}
          />
        </Item>
      )}
    </Group>
  );
}

/** An ASIC's own alert thresholds, saved as soon as one changes (it has no settings page). */
function AsicAlerts({ row }: { row: DeviceRow }) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const a = {
    hashrateDropPercent: 30,
    powerRisePercent: 50,
    rejectedPercent: 5,
    cooldownMinutes: 30,
    ...row.alerts,
    maxTempC: row.maxTempC ?? 90,
  };
  return (
    <Group title={t("fleet.alerts.thresholds")} aside={t("fleet.alerts.thresholds.aside")}>
      <AlertRows
        value={a}
        onChange={(next) =>
          fleet
            .setAlerts(row.id, next)
            .then(refreshFleet)
            .catch((e) => toast("error", translateError(lang, errorText(e))))
        }
      />
    </Group>
  );
}

/** ASIC: hashboards, fans, pools, and a new pool (wallet and worker in its user field). */
function AsicPanel({ row }: { row: DeviceRow }) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const [st, setSt] = useState<AsicStatus | null>(null);
  const [pool, setPool] = useState({ url: "", user: "", password: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = () =>
      fleet
        .query<AsicStatus | null>(row.id, "asic")
        .then(setSt)
        .catch(() => {});
    load();
    const i = setInterval(load, 15_000);
    return () => clearInterval(i);
  }, [row.id]);
  const setNew = async () => {
    setBusy(true);
    try {
      const [r] = await fleet.applyPatch([row.id], {
        name: t("fleet.asic.changePool"),
        config: {},
        asic: pool,
        algo: null,
        start: false,
      });
      if (r.state === "completed") toast("info", t("fleet.asic.poolSet"));
      else toast("error", translateError(lang, (r.error ?? r.state).split(":")[0]));
      await refreshFleet();
      setSt(await fleet.query<AsicStatus | null>(row.id, "asic"));
    } catch (e) {
      toast("error", translateError(lang, errorText(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card>
        <CardTitle sub={st?.model ?? undefined}>{t("fleet.asic.boards")}</CardTitle>
        {!st?.boards.length ? (
          <p className="text-sm text-faint">{t("fleet.unsupported")}</p>
        ) : (
          <Table>
            <TableHeader className="text-xs [&_th]:text-faint">
              <TableRow>
                <TableHead className="py-1 font-medium">#</TableHead>
                <TableHead className="py-1 text-right font-medium">{t("fleet.hashrate")}</TableHead>
                <TableHead className="py-1 text-right font-medium">
                  {t("fleet.asic.board")}
                </TableHead>
                <TableHead className="py-1 text-right font-medium">
                  {t("fleet.asic.chip")}
                </TableHead>
                <TableHead className="py-1 text-right font-medium">
                  {t("fleet.asic.chips")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="num">
              {st.boards.map((b) => (
                <TableRow key={b.index}>
                  <TableCell className="py-1.5">{b.index}</TableCell>
                  <TableCell className="text-right">{hashrate(b.hashrate)}</TableCell>
                  <TableCell className="text-right">
                    {b.tempC != null ? `${Math.round(b.tempC)}°` : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {b.chipTempC != null ? `${Math.round(b.chipTempC)}°` : "—"}
                  </TableCell>
                  <TableCell className="text-right">{b.chips ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="mt-4 text-sm">
          <Row label={t("fleet.asic.fans")}>
            {st?.fansRpm.length ? st.fansRpm.map((f) => `${f} rpm`).join(" · ") : "—"}
          </Row>
          <Row label={t("fleet.asic.hwErrors")}>{st?.hardwareErrors ?? "—"}</Row>
          <Row label={t("fleet.asic.api")}>
            {st ? `${st.vendor}${st.apiVersion ? ` · API ${st.apiVersion}` : ""}` : "—"}
          </Row>
        </div>
      </Card>
      <Card>
        <CardTitle sub={t("fleet.asic.pools.sub")}>{t("fleet.asic.pools")}</CardTitle>
        <ul className="divide-y divide-line text-sm">
          {st?.pools.map((p) => (
            <li key={p.index} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="num truncate">{p.url}</span>
                {p.active && (
                  <span className="text-xs font-medium text-go">{t("fleet.asic.active")}</span>
                )}
              </div>
              <div className="num truncate text-xs text-faint">
                {p.user} · {p.status}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-3 border-t border-line pt-4">
          <Field label={t("fleet.asic.url")}>
            <Input
              value={pool.url}
              onChange={(e) => setPool({ ...pool, url: e.target.value })}
              placeholder="stratum+tcp://pool.example:3333"
              spellCheck={false}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label={t("fleet.asic.user")} hint={t("fleet.asic.user.hint")}>
              <Input
                value={pool.user}
                onChange={(e) => setPool({ ...pool, user: e.target.value })}
                placeholder="bc1q….rig01"
                spellCheck={false}
              />
            </Field>
            <Field label={t("fleet.asic.password")}>
              <Input
                value={pool.password}
                onChange={(e) => setPool({ ...pool, password: e.target.value })}
                placeholder="x"
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <ActionButton
              cap={row.actions.setPool}
              variant="default"
              loading={busy}
              disabled={!pool.url || !pool.user}
              onClick={setNew}
            >
              {t("fleet.asic.changePool")}
            </ActionButton>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Operations({ id }: { id: string }) {
  const t = useT();
  const ago = useAgo();
  const lang = useLang();
  const [ev, setEv] = useState<FleetEvent[] | null>(null);
  useEffect(() => {
    fleet
      .events(0, 500)
      .then((e) => setEv(e.filter((x) => x.deviceId === id).slice(0, 30)))
      .catch(() => setEv([]));
  }, [id]);
  return (
    <Group title={t("fleet.history")}>
      {ev == null ? (
        <div className="px-4 py-3">
          <Skeleton className="h-4 w-1/3" />
        </div>
      ) : ev.length === 0 ? (
        <p className="px-4 py-3 text-sm text-faint">{t("fleet.history.empty")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {ev.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <span
                aria-hidden
                className={cx(
                  "size-1.5 shrink-0 rounded-full",
                  e.level === "error"
                    ? "bg-danger"
                    : e.level === "warning"
                      ? "bg-warn"
                      : "bg-faint",
                )}
              />
              <span className="min-w-0 flex-1 truncate text-fg">
                {t(`fleet.ev.${e.code}`) === `fleet.ev.${e.code}`
                  ? e.code
                  : t(`fleet.ev.${e.code}`)}
                {e.detail && (
                  <span className="text-faint"> · {translateError(lang, e.detail)}</span>
                )}
              </span>
              <span className="num shrink-0 text-xs text-faint">{ago(e.ts)}</span>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}
