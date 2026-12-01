import { ArrowLeft, ArrowUpRight, CircleAlert, Pencil, Play, RotateCcw, SlidersHorizontal, Square, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { ChangeSettings } from "../components/ChangeSettings";
import { ActionButton, ConnBadge, DeviceIcon, GroupPicker, HistoryChart, kindLabel, MiningBadge, More, ResultsModal, SimBadge, Strip, tempLimit, tempTone, useAgo, useFleetPolling, useIssue, useLang, useLimits, watts } from "../components/fleet";
import { Group } from "../components/rows";
import { Button, Card, CardTitle, compactInput, ConfirmDialog, cx, Field, inputClass, Notice, Row } from "../components/ui";
import { errorText, fleet, type AsicStatus, type DeviceKind, type DeviceRow, type FleetEvent, type OpResult } from "../lib/api";
import { hashrate, money } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";

/**
 * One device: who it is and what it is doing (and why it needs looking at), its live
 * figures in one band, the history, then mining and hardware facts side by side, its
 * place in the fleet and what happened to it.
 */
export default function DeviceDetail() {
  const t = useT();
  const lang = useLang();
  useFleetPolling();
  const { fleet: data, deviceId, setPage, refreshFleet, toast, selectDevice } = useApp();
  const row = data?.devices.find((d) => d.id === deviceId);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState("");
  const [rename, setRename] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [results, setResults] = useState<OpResult[] | null>(null);
  const ago = useAgo();
  const limits = useLimits();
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
      const failed = Array.isArray(r) ? r.find((x: { state: string }) => x.state !== "completed") : null;
      if (failed) toast("error", translateError(lang, String(failed.error ?? failed.state).split(":")[0]));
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
  const gateway = row.gateway ? (data?.devices.find((d) => d.id === row.gateway)?.name ?? row.gateway) : null;
  const issue = issueOf(row, limits);
  const shares = row.accepted + row.rejected;
  const rejectedPct = shares > 0 ? (row.rejected / shares) * 100 : null;
  const max = tempLimit(row, limits);

  return (
    <div>
      <BackLink />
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
                act("rename", () => fleet.rename(row.id, rename), t("fleet.renamed")).then(() => setRename(null));
              }}
              className="flex items-center gap-2"
            >
              <input autoFocus className={compactInput} value={rename} onChange={(e) => setRename(e.target.value)} aria-label={t("fleet.rename")} maxLength={64} />
              <Button size="sm" type="submit" variant="primary">
                {t("save")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRename(null)}>
                {t("cancel")}
              </Button>
            </form>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {row.conn === "online" ? <MiningBadge mining={row.mining} /> : <ConnBadge conn={row.conn} />}
            {row.simulated && <SimBadge />}
            <span className="truncate">
              {kindLabel(t, row.kind)}
              {row.conn === "online" && row.coin ? ` · ${row.coin}` : ""}
              {row.conn === "online" && row.algo ? ` · ${row.algo}` : ""}
              {row.conn !== "online" ? ` · ${t("fleet.col.seen")} ${ago(row.lastSeen)}` : ""}
            </span>
            {/* Why it needs looking at, in words (an error has its own notice below). */}
            {issue && row.conn === "online" && !row.error && (
              <span className={cx("inline-flex items-center gap-1.5", issue.level === "err" ? "text-danger" : "text-warn")}>
                <CircleAlert className="size-3.5" aria-hidden />
                {issue.text}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {power.supported && (
            <Button
              variant={mining ? "secondary" : "go"}
              loading={busy === "power"}
              onClick={() => act("power", () => fleet.mining([row.id], mining ? "stop" : "start"), t(mining ? "fleet.stopped" : "fleet.started"))}
            >
              {mining ? <Square /> : <Play />} {t(mining ? "fleet.stop" : "fleet.start")}
            </Button>
          )}
          {canOpen && (
            <Button variant="primary" loading={busy === "open"} onClick={() => act("open", () => selectDevice(local ? null : row.id))} title={t("remote.open.hint")}>
              <ArrowUpRight /> {t("remote.open")}
            </Button>
          )}
          <More
            items={[
              { label: t("fleet.change"), icon: <SlidersHorizontal />, onClick: () => setChanging(true) },
              { label: t("fleet.restart"), icon: <RotateCcw />, cap: row.actions.restart, onClick: () => act("power", () => fleet.mining([row.id], "restart"), t("fleet.restarted")) },
              { label: t("fleet.rename"), icon: <Pencil />, onClick: () => setRename(row.name) },
              { label: t("fleet.remove"), icon: <Trash2 />, cap: row.actions.remove, danger: true, onClick: () => setConfirmRemove(true) },
            ]}
          />
        </div>
      </header>

      <div className="space-y-8">
        {row.simulated && <Notice tone="warn">{t("fleet.simulated.hint")}</Notice>}
        {row.error && (
          <Notice tone={row.conn === "online" ? "warn" : "err"}>
            {translateError(lang, row.error)}
            {row.conn === "unauthorized" && <span className="mt-1 block text-xs text-muted">{t("fleet.unauthorized.help")}</span>}
          </Notice>
        )}

        {/* Now, in one band: each figure with what it is made of. */}
        <Strip
          figures={[
            {
              key: "hash",
              label: t("fleet.hashrate"),
              value: row.hashrate != null ? hashrate(row.hashrate) : "—",
              sub: [row.algo, rejectedPct != null ? t("fleet.strip.rejected", { p: rejectedPct < 10 ? rejectedPct.toFixed(1) : Math.round(rejectedPct) }) : null].filter(Boolean).join(" · ") || undefined,
            },
            {
              key: "temp",
              label: t("fleet.col.temp"),
              value: row.tempC != null ? `${Math.round(row.tempC)} °C` : "—",
              tone: tempTone(row, limits),
              sub: max != null ? t("fleet.strip.limit", { max }) : undefined,
            },
            {
              key: "power",
              label: t("fleet.power"),
              value: row.powerW != null ? watts(row.powerW) : "—",
              sub: row.powerW != null ? t(row.powerMeasured ? "fleet.strip.measured" : "fleet.strip.estimated") : undefined,
              title: row.powerW != null ? t(row.powerMeasured ? "fleet.power.measured" : "fleet.power.estimated") : undefined,
            },
            {
              key: "net",
              label: t("fleet.netDay"),
              value: fmt(row.netDay),
              tone: row.netDay != null && row.netDay < 0 ? "text-danger" : undefined,
              sub: row.revenueDay != null && row.costDay != null ? t("fleet.strip.breakdown", { r: fmt(row.revenueDay), c: fmt(row.costDay) }) : undefined,
            },
          ]}
        />

        <HistoryChart id={row.id} figures={false} />

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Group title={t("fleet.miningCard")}>
            <Fact label={t("fleet.coin")}>{row.coin ?? "—"}</Fact>
            <Fact label={t("fleet.pool")}>{row.pool ?? "—"}</Fact>
            <Fact label={t("fleet.shares")}>
              {row.accepted} / <span className={cx(row.rejected > 0 && "text-warn")}>{row.rejected}</span>
            </Fact>
            <Fact label={t("fleet.col.seen")}>{ago(row.lastSeen)}</Fact>
          </Group>
          <Group title={t("fleet.specs")}>
            <Fact label={t("fleet.add.kind")}>{isAsic || local ? kindLabel(t, row.kind) : <KindSelect row={row} />}</Fact>
            <Fact label={t("fleet.hardware")}>{row.hardware || "—"}</Fact>
            {row.os && <Fact label={t("fleet.os")}>{row.os}</Fact>}
            <Fact label={isAsic ? t("fleet.firmware") : t("fleet.agentVersion")}>{row.version ?? "—"}</Fact>
            {!local && <Fact label={t("fleet.add.address")}>{row.address}</Fact>}
            {gateway && <Fact label={t("fleet.add.via")}>{gateway}</Fact>}
          </Group>
        </div>

        {isAsic && <AsicPanel row={row} />}
        <Organize row={row} />
        <Operations id={row.id} />
      </div>

      {changing && (
        <ChangeSettings
          ids={[row.id]}
          label={t("fleet.change.titleOne", { name: row.name })}
          onClose={() => setChanging(false)}
          onDone={(r) => {
            setChanging(false);
            setResults(r);
            refreshFleet();
          }}
        />
      )}
      <ResultsModal results={results} onClose={() => setResults(null)} />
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
          act("remove", () => fleet.remove(row.id), t("fleet.removed")).then(() => setPage("devices"));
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

function BackLink() {
  const t = useT();
  const setPage = useApp((s) => s.setPage);
  return (
    <button type="button" onClick={() => setPage("devices")} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
      <ArrowLeft className="size-4" /> {t("fleet.back")}
    </button>
  );
}

function KindSelect({ row }: { row: DeviceRow }) {
  const t = useT();
  const { refreshFleet } = useApp();
  return (
    <select className={cx(compactInput, "h-8 text-xs")} value={row.kind} onChange={(e) => fleet.setKind(row.id, e.target.value as DeviceKind).then(refreshFleet)} aria-label={t("fleet.add.kind")}>
      {(["remote_pc", "server", "gpu_rig", "cpu_rig"] as const).map((k) => (
        <option key={k} value={k}>
          {kindLabel(t, k)}
        </option>
      ))}
    </select>
  );
}

/** Group, tags and the electricity price used for this device, as settings rows. */
function Organize({ row }: { row: DeviceRow }) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useApp();
  const [tag, setTag] = useState("");
  const [price, setPrice] = useState("");
  const wrap = (p: Promise<unknown>) => p.then(refreshFleet).catch((e) => toast("error", translateError(lang, errorText(e))));
  return (
    <Group title={t("fleet.organize")}>
      <Line label={t("fleet.group")}>
        <GroupPicker className={cx(compactInput, "min-w-44")} value={row.group} onPick={(g) => wrap(fleet.assignGroup([row.id], g))} />
      </Line>
      <Line label={t("fleet.tags")}>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {row.tags.map((x) => (
            <button
              key={x}
              type="button"
              title={t("fleet.tags.remove")}
              aria-label={`${t("fleet.tags.remove")}: #${x}`}
              onClick={() => wrap(fleet.tag([row.id], [x], true))}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-0.5 text-xs text-muted transition-colors hover:border-danger/40 hover:text-danger"
            >
              #{x} <span aria-hidden>×</span>
            </button>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (tag.trim()) wrap(fleet.tag([row.id], [tag.trim()])).then(() => setTag(""));
            }}
          >
            <input className={cx(compactInput, "h-8 w-32 text-xs")} value={tag} onChange={(e) => setTag(e.target.value)} placeholder={t("fleet.tags.ph")} aria-label={t("fleet.tags.add")} />
          </form>
        </div>
      </Line>
      <Line label={t("fleet.devicePrice")} hint={t("fleet.devicePrice.hint")}>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            wrap(fleet.setPrice(row.id, price.trim() === "" ? null : Number(price.replace(",", "."))));
          }}
        >
          <input className={cx(compactInput, "w-28")} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={t("fleet.devicePrice.ph")} aria-label={t("fleet.devicePrice")} />
          <Button size="sm" type="submit">
            {t("save")}
          </Button>
        </form>
      </Line>
    </Group>
  );
}

/** A settings row: what it is (and a hint) on the left, the control on the right. */
function Line({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 px-4 py-3">
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-fg">{label}</span>
        {hint && <span className="mt-0.5 block max-w-md text-xs leading-relaxed text-faint">{hint}</span>}
      </span>
      <div className="min-w-0 shrink-0">{children}</div>
    </div>
  );
}

/** ASIC: hashboards, fans, pools, and a new pool (wallet and worker in its user field). */
function AsicPanel({ row }: { row: DeviceRow }) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useApp();
  const [st, setSt] = useState<AsicStatus | null>(null);
  const [pool, setPool] = useState({ url: "", user: "", password: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = () => fleet.query<AsicStatus | null>(row.id, "asic").then(setSt).catch(() => {});
    load();
    const i = setInterval(load, 15_000);
    return () => clearInterval(i);
  }, [row.id]);
  const setNew = async () => {
    setBusy(true);
    try {
      const [r] = await fleet.applyPatch([row.id], { name: t("fleet.asic.changePool"), config: {}, asic: pool, algo: null, start: false });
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
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-faint">
              <tr>
                <th className="py-1 font-medium">#</th>
                <th className="py-1 text-right font-medium">{t("fleet.hashrate")}</th>
                <th className="py-1 text-right font-medium">{t("fleet.asic.board")}</th>
                <th className="py-1 text-right font-medium">{t("fleet.asic.chip")}</th>
                <th className="py-1 text-right font-medium">{t("fleet.asic.chips")}</th>
              </tr>
            </thead>
            <tbody className="num">
              {st.boards.map((b) => (
                <tr key={b.index} className="border-t border-line">
                  <td className="py-1.5">{b.index}</td>
                  <td className="text-right">{hashrate(b.hashrate)}</td>
                  <td className="text-right">{b.tempC != null ? `${Math.round(b.tempC)}°` : "—"}</td>
                  <td className="text-right">{b.chipTempC != null ? `${Math.round(b.chipTempC)}°` : "—"}</td>
                  <td className="text-right">{b.chips ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="mt-4 text-sm">
          <Row label={t("fleet.asic.fans")}>{st?.fansRpm.length ? st.fansRpm.map((f) => `${f} rpm`).join(" · ") : "—"}</Row>
          <Row label={t("fleet.asic.hwErrors")}>{st?.hardwareErrors ?? "—"}</Row>
          <Row label={t("fleet.asic.api")}>{st ? `${st.vendor}${st.apiVersion ? ` · API ${st.apiVersion}` : ""}` : "—"}</Row>
        </div>
      </Card>
      <Card>
        <CardTitle sub={t("fleet.asic.pools.sub")}>{t("fleet.asic.pools")}</CardTitle>
        <ul className="divide-y divide-line text-sm">
          {st?.pools.map((p) => (
            <li key={p.index} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="num truncate">{p.url}</span>
                {p.active && <span className="text-xs font-medium text-go">{t("fleet.asic.active")}</span>}
              </div>
              <div className="num truncate text-xs text-faint">
                {p.user} · {p.status}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-3 border-t border-line pt-4">
          <Field label={t("fleet.asic.url")}>
            <input className={inputClass} value={pool.url} onChange={(e) => setPool({ ...pool, url: e.target.value })} placeholder="stratum+tcp://pool.example:3333" spellCheck={false} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label={t("fleet.asic.user")} hint={t("fleet.asic.user.hint")}>
              <input className={inputClass} value={pool.user} onChange={(e) => setPool({ ...pool, user: e.target.value })} placeholder="bc1q….rig01" spellCheck={false} />
            </Field>
            <Field label={t("fleet.asic.password")}>
              <input className={inputClass} value={pool.password} onChange={(e) => setPool({ ...pool, password: e.target.value })} placeholder="x" />
            </Field>
          </div>
          <div className="flex justify-end">
            <ActionButton cap={row.actions.setPool} variant="primary" loading={busy} disabled={!pool.url || !pool.user} onClick={setNew}>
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
          <div className="skeleton h-4 w-1/3" />
        </div>
      ) : ev.length === 0 ? (
        <p className="px-4 py-3 text-sm text-faint">{t("fleet.history.empty")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {ev.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", e.level === "error" ? "bg-danger" : e.level === "warning" ? "bg-warn" : "bg-faint")} />
              <span className="min-w-0 flex-1 truncate text-fg">
                {t(`fleet.ev.${e.code}`) === `fleet.ev.${e.code}` ? e.code : t(`fleet.ev.${e.code}`)}
                {e.detail && <span className="text-faint"> · {translateError(lang, e.detail)}</span>}
              </span>
              <span className="num shrink-0 text-xs text-faint">{ago(e.ts)}</span>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}
