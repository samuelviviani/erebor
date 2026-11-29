import { ArrowLeft, ArrowUpRight, MoreHorizontal, Pencil, Play, RotateCcw, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionButton, ConnBadge, DeviceIcon, HistoryChart, kindLabel, MiningBadge, SimBadge, Stat, useAgo, useFleetPolling, useLang } from "../components/fleet";
import { Button, Card, CardTitle, compactInput, ConfirmDialog, cx, Field, inputClass, Notice, Row } from "../components/ui";
import { errorText, fleet, type AsicStatus, type Capability, type DeviceKind, type DeviceRow, type FleetEvent } from "../lib/api";
import { hashrate, money } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";

/** One device: who it is and what it is doing, its specs, history, organisation and activity. */
export default function DeviceDetail() {
  const t = useT();
  const lang = useLang();
  useFleetPolling();
  const { fleet: data, deviceId, setPage, refreshFleet, toast, selectDevice } = useApp();
  const row = data?.devices.find((d) => d.id === deviceId);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState("");
  const [rename, setRename] = useState<string | null>(null);
  const ago = useAgo();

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
              {row.conn !== "online" ? ` · ${t("fleet.col.seen")} ${ago(row.lastSeen)}` : ""}
            </span>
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
              { label: t("fleet.restart"), icon: <RotateCcw />, cap: row.actions.restart, onClick: () => act("power", () => fleet.mining([row.id], "restart"), t("fleet.restarted")) },
              { label: t("fleet.rename"), icon: <Pencil />, onClick: () => setRename(row.name) },
              { label: t("fleet.remove"), icon: <Trash2 />, cap: row.actions.remove, danger: true, onClick: () => setConfirmRemove(true) },
            ]}
          />
        </div>
      </header>

      <div className="space-y-6">
        {row.simulated && <Notice tone="warn">{t("fleet.simulated.hint")}</Notice>}
        {row.error && (
          <Notice tone={row.conn === "online" ? "warn" : "err"}>
            {translateError(lang, row.error)}
            {row.conn === "unauthorized" && <span className="mt-1 block text-xs text-muted">{t("fleet.unauthorized.help")}</span>}
          </Notice>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t("fleet.hashrate")} value={row.hashrate != null ? hashrate(row.hashrate) : "—"} sub={row.algo ?? undefined} />
          <Stat label={t("fleet.col.temp")} value={row.tempC != null ? `${Math.round(row.tempC)} °C` : "—"} tone={row.tempC != null && row.tempC >= 85 ? "text-danger" : undefined} />
          <Stat label={t("fleet.power")} value={row.powerW != null ? `${Math.round(row.powerW)} W` : "—"} sub={row.powerW != null ? t(row.powerMeasured ? "fleet.power.measured" : "fleet.power.estimated") : undefined} />
          <Stat label={t("fleet.netDay")} value={fmt(row.netDay)} tone={row.netDay != null && row.netDay < 0 ? "text-danger" : undefined} />
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardTitle>{t("fleet.specs")}</CardTitle>
            <Row label={t("fleet.add.kind")}>{isAsic || local ? kindLabel(t, row.kind) : <KindSelect row={row} />}</Row>
            <Row label={t("fleet.hardware")}>{row.hardware || "—"}</Row>
            {row.os && <Row label={t("fleet.os")}>{row.os}</Row>}
            <Row label={isAsic ? t("fleet.firmware") : t("fleet.agentVersion")}>{row.version ?? "—"}</Row>
            {!local && <Row label={t("fleet.add.address")}>{row.address}</Row>}
            {gateway && <Row label={t("fleet.add.via")}>{gateway}</Row>}
          </Card>
          <Card>
            <CardTitle>{t("fleet.miningCard")}</CardTitle>
            <Row label={t("fleet.coin")}>{row.coin ?? "—"}</Row>
            <Row label={t("fleet.pool")}>{row.pool ?? "—"}</Row>
            <Row label={t("fleet.shares")}>
              {row.accepted} / <span className={cx(row.rejected > 0 && "text-warn")}>{row.rejected}</span>
            </Row>
            <Row label={t("fleet.revenueDay")}>{fmt(row.revenueDay)}</Row>
            <Row label={t("fleet.costDay")}>{fmt(row.costDay)}</Row>
            <Row label={t("fleet.col.seen")}>{ago(row.lastSeen)}</Row>
          </Card>
        </div>

        <HistoryChart id={row.id} />
        {isAsic && <AsicPanel row={row} />}
        <Organize row={row} />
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
          act("remove", () => fleet.remove(row.id), t("fleet.removed")).then(() => setPage("devices"));
        }}
      />
    </div>
  );
}

/** The less frequent actions, in a small menu; an unsupported one says why. */
function More({ items }: { items: { label: string; icon: ReactNode; onClick: () => void; cap?: Capability; danger?: boolean }[] }) {
  const t = useT();
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" aria-label={t("fleet.more")} title={t("fleet.more")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreHorizontal />
      </Button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-30 mt-1 w-52 rounded-2xl border border-line-strong bg-surface p-1.5 shadow-[var(--shadow-lg)]">
          {items.map((i) => {
            const off = !!i.cap && !i.cap.supported;
            return (
              <button
                key={i.label}
                type="button"
                role="menuitem"
                disabled={off}
                title={off && i.cap?.reason ? translateError(lang, i.cap.reason) : undefined}
                onClick={() => {
                  setOpen(false);
                  i.onClick();
                }}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2 disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:size-4",
                  i.danger ? "text-danger" : "text-fg",
                )}
              >
                {i.icon}
                {i.label}
              </button>
            );
          })}
        </div>
      )}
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

/** Group, tags and the electricity price used for this device. */
function Organize({ row }: { row: DeviceRow }) {
  const t = useT();
  const lang = useLang();
  const { fleet: data, refreshFleet, toast } = useApp();
  const [tag, setTag] = useState("");
  const [price, setPrice] = useState("");
  const wrap = (p: Promise<unknown>) => p.then(refreshFleet).catch((e) => toast("error", translateError(lang, errorText(e))));
  return (
    <Card>
      <CardTitle>{t("fleet.organize")}</CardTitle>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label={t("fleet.group")}>
          <select className={inputClass} value={row.group ?? ""} onChange={(e) => wrap(fleet.assignGroup([row.id], e.target.value ? Number(e.target.value) : null))}>
            <option value="">{t("fleet.ungrouped")}</option>
            {data?.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-muted">{t("fleet.tags")}</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {row.tags.map((x) => (
              <button key={x} type="button" title={t("fleet.tags.remove")} onClick={() => wrap(fleet.tag([row.id], [x], true))} className="rounded-full bg-surface-3 px-2 py-0.5 text-xs text-muted hover:bg-danger/14 hover:text-danger">
                #{x} ×
              </button>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (tag.trim()) wrap(fleet.tag([row.id], [tag.trim()])).then(() => setTag(""));
              }}
            >
              <input className={cx(compactInput, "h-7 w-28 text-xs")} value={tag} onChange={(e) => setTag(e.target.value)} placeholder={t("fleet.tags.ph")} aria-label={t("fleet.tags.add")} />
            </form>
          </div>
        </div>
        <Field label={t("fleet.devicePrice")} hint={t("fleet.devicePrice.hint")}>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              wrap(fleet.setPrice(row.id, price.trim() === "" ? null : Number(price.replace(",", "."))));
            }}
          >
            <input className={compactInput} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={t("fleet.devicePrice.ph")} />
            <Button size="sm" type="submit">
              {t("save")}
            </Button>
          </form>
        </Field>
      </div>
    </Card>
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
    <div className="grid gap-6 lg:grid-cols-2">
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
  const [ev, setEv] = useState<FleetEvent[]>([]);
  useEffect(() => {
    fleet.events(0, 500).then((e) => setEv(e.filter((x) => x.deviceId === id).slice(0, 30))).catch(() => {});
  }, [id]);
  return (
    <Card>
      <CardTitle>{t("fleet.history")}</CardTitle>
      {ev.length === 0 ? (
        <p className="text-sm text-faint">{t("fleet.history.empty")}</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {ev.map((e) => (
            <li key={e.id} className="flex items-baseline justify-between gap-3 py-2">
              <span className={cx(e.level === "error" ? "text-danger" : e.level === "warning" ? "text-warn" : "text-fg")}>
                {t(`fleet.ev.${e.code}`) === `fleet.ev.${e.code}` ? e.code : t(`fleet.ev.${e.code}`)}
                {e.detail && <span className="text-faint"> · {translateError(lang, e.detail)}</span>}
              </span>
              <span className="num shrink-0 text-xs text-faint">{ago(e.ts)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
