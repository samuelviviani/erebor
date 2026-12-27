import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { BadgeCheck, Ellipsis, FileCog, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { api, inApp, own, type CoinOption, type MinerKind, type PoolInfo } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useApp, useAppPick, useRemote } from "../lib/store";
import { useLiveConfig } from "./LiveConfig";
import { Group, Item, Sub } from "./rows";
import { Checkbox } from "./shadcn/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";
import { AntivirusCard, JobProgress, useMiner } from "./shared";
import { Button, Input, Select, Switch, Tip } from "./ui";

const KINDS = ["xmrig", "srbminer", "lolminer"] as const;

/** For people who already mine (a computer's Advanced): miners and the Monero pool. */
export function MinerTools() {
  const t = useT();
  const { c, save, round } = useLiveConfig();
  const [coins, setCoins] = useState<CoinOption[]>([]);
  useEffect(() => {
    api
      .coinOptions()
      .then(setCoins)
      .catch(() => {});
  }, []);
  return (
    <>
      <div className="space-y-3">
        <AntivirusCard before />
        <Group title={t("mining.installed")} help="miner">
          {KINDS.map((k) => (
            <MinerRow
              key={k}
              kind={k}
              mines={coins.filter((o) => o.coin.miner === k).map((o) => o.coin.name)}
            />
          ))}
          <UpdateRow />
          <Item label={t("settings.autoUpdateMiners")} hint={t("settings.autoUpdateMiners.desc")}>
            <Switch
              aria-label={t("settings.autoUpdateMiners")}
              checked={c.autoUpdateMiners}
              onCheckedChange={(autoUpdateMiners) => save({ ...c, autoUpdateMiners })}
            />
          </Item>
        </Group>
      </div>
      <PoolGroup key={round} />
    </>
  );
}

/**
 * Whether there is something newer, and the button that puts it to work now. A miner's new
 * build comes inside a new Erebor, with its hash: so the check looks for that too.
 */
function UpdateRow() {
  const t = useT();
  const remote = useRemote();
  const { config, toast } = useAppPick("config", "toast");
  const job = useApp((s) => s.status?.job);
  const [app, setApp] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const miners = [useMiner("xmrig"), useMiner("srbminer"), useMiner("lolminer")];
  const behind = config?.demoMode ? [] : miners.flatMap((m) => (m?.outdated && m.pinned ? m : []));
  const jobBusy = !!job && !job.done;
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const look = () =>
    run(async () => {
      try {
        setApp((await check())?.version ?? null);
        setChecked(true);
      } catch {
        toast("error", t("mining.updates.offline"));
      }
    });
  const [label, hint, action, act] = behind.length
    ? ([
        t("mining.updates.ready", {
          m: behind.map((m) => `${m.label} ${m.pinnedVersion}`).join(", "),
        }),
        t("mining.updates.ready.hint"),
        t("mining.updates.now"),
        () => run(api.updateMiners),
      ] as const)
    : app
      ? ([
          t("mining.updates.app", { v: app }),
          t("mining.updates.source"),
          t("mining.updates.app.now"),
          () =>
            run(async () => {
              await own.prepareUpdate().catch(() => {});
              await relaunch();
            }),
        ] as const)
      : ([
          t(checked ? "mining.updates.none" : "mining.updates"),
          t("mining.updates.source"),
          t("mining.updates.check"),
          look,
        ] as const);
  if (job?.kind === "install" && jobBusy)
    return (
      <div className="py-3.5">
        <JobProgress />
      </div>
    );
  return (
    <Item label={label} hint={hint}>
      {/* Another computer updates its own Erebor: from here there is nothing to look for. */}
      {(behind.length > 0 || (!remote && inApp())) && (
        <Button
          size="sm"
          variant={behind.length || app ? "default" : "secondary"}
          onClick={act}
          loading={busy}
          disabled={jobBusy}
        >
          {action}
        </Button>
      )}
    </Item>
  );
}

/** A miner on one line: what it mines, its version, and what is left to do about it. */
function MinerRow({ kind, mines }: { kind: MinerKind; mines: string[] }) {
  const t = useT();
  const [menu, setMenu] = useState(false);
  const miner = useMiner(kind);
  if (!miner) return null;
  const { m, label, pinned, pinnedVersion, busy, install, select } = miner;
  return (
    <Item
      label={label}
      hint={!m.path && !pinned ? t("mining.install.unavailable", { m: label }) : mines.join(", ")}
    >
      {m.path && (
        <Tip content={t(m.verified ? "mining.verified" : "mining.unverified")}>
          <span className="num flex items-center gap-1.5 text-sm text-muted">
            {m.version}
            {m.verified ? (
              <BadgeCheck className="size-4 text-accent" aria-label={t("mining.verified")} />
            ) : (
              <TriangleAlert className="size-4 text-warn" aria-label={t("mining.unverified")} />
            )}
          </span>
        </Tip>
      )}
      {/* An older one is updated from the row below, with the others. */}
      {pinned && (!m.path || !m.verified) && (
        <Tip content={t("mining.install.tip", { v: pinnedVersion })}>
          <Button size="sm" variant="secondary" onClick={install} disabled={busy}>
            {t(m.path ? "mining.install.ours" : "mining.install.short")}
          </Button>
        </Tip>
      )}
      {(select || m.path) && (
        <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={t("mining.file.of", { m: label })}>
              <Ellipsis />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 space-y-3 rounded-2xl">
            {m.path && (
              <p className="font-mono text-xs leading-relaxed break-all text-muted select-all">
                {m.path}
              </p>
            )}
            {select && (
              <Button
                size="sm"
                className="w-full"
                disabled={busy}
                onClick={() => (setMenu(false), void select())}
              >
                <FileCog /> {t("mining.select.short")}
              </Button>
            )}
          </PopoverContent>
        </Popover>
      )}
    </Item>
  );
}

/** Monero (CPU) pool: graphics-card coins always use Kryptex or their own pool. */
function PoolGroup() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const [catalog, setCatalog] = useState<PoolInfo[]>([]);
  // The one being typed: saved once it has both a host and a port.
  const [pool, setPool] = useState(c.pool);
  const [reach, setReach] = useState<number | "no" | null>(null);
  useEffect(() => {
    api
      .poolCatalog()
      .then(setCatalog)
      .catch(() => {});
  }, []);
  const { host, port } = c.pool;
  useEffect(() => {
    let alive = true;
    setReach(null);
    if (host && port)
      api.checkPool(host, port).then(
        (ms) => alive && setReach(ms),
        () => alive && setReach("no"),
      );
    return () => void (alive = false);
  }, [host, port]);
  const commit = (next = pool) => {
    setPool(next);
    if (next.host && next.port && JSON.stringify(next) !== JSON.stringify(c.pool))
      void save({ ...c, pool: next });
  };
  const pick = (id: string) => {
    const p = catalog.find((x) => x.id === id);
    if (p) commit({ ...pool, id: p.id, host: p.host, port: p.port, tls: p.tls });
    else setPool({ ...pool, id: "custom", host: "", port: 0, tls: false });
  };
  const custom = pool.id === "custom";
  const fee = catalog.find((p) => p.id === pool.id)?.feePercent;
  return (
    <Group
      title={t("mining.pool")}
      help="pool"
      aside={
        reach != null &&
        pool.host === host && (
          <span role="status" className={reach === "no" ? "text-danger" : undefined}>
            {reach === "no" ? t("mining.pool.unreachable") : t("onb.pool.ok", { ms: reach })}
          </span>
        )
      }
    >
      <Item
        label={fee == null ? t("adv.pool") : `${t("adv.pool")} · ${t("adv.fee", { v: fee })}`}
        hint={t("mining.pool.xmrOnly")}
      >
        <Select
          label={t("mining.pool")}
          className="w-auto"
          value={custom ? "custom" : pool.id}
          onChange={pick}
          items={[
            ...catalog.map((p) => ({ value: p.id, label: p.name })),
            { value: "custom", label: t("adv.custom") },
          ]}
        />
      </Item>
      {custom && (
        <Sub>
          <div className="flex items-center gap-2.5">
            <Input
              aria-label={t("adv.custom.host")}
              placeholder="pool.example.com"
              className="min-w-0 flex-1 font-mono text-xs"
              value={pool.host}
              onChange={(e) => setPool({ ...pool, host: e.target.value.trim() })}
              onBlur={() => commit()}
              spellCheck={false}
            />
            <Input
              aria-label={t("adv.custom.port")}
              placeholder="3333"
              inputMode="numeric"
              className="w-20 font-mono text-xs"
              value={pool.port || ""}
              onChange={(e) =>
                setPool({
                  ...pool,
                  port: Math.min(65535, Number(e.target.value.replace(/\D/g, "")) || 0),
                })
              }
              onBlur={() => commit()}
            />
            <label className="flex items-center gap-2 text-sm text-muted">
              <Checkbox
                checked={pool.tls}
                onCheckedChange={(v) => commit({ ...pool, tls: v === true })}
              />
              TLS
            </label>
          </div>
        </Sub>
      )}
    </Group>
  );
}
