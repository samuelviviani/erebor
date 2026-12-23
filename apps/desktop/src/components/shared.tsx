import { open } from "@tauri-apps/plugin-dialog";
import {
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  api,
  errorText,
  openExternal,
  type AntivirusInfo,
  type AppConfig,
  type MinerKind,
  type PoolInfo,
} from "../lib/api";
import { hashrate } from "../lib/format";
import { toastError, translateError, useLang, useT } from "../lib/i18n";
import { useApp, useRemote, useAppPick } from "../lib/store";
import { Badge, Button, Field, Input, Notice, Progress, Tip, Toggle } from "./ui";

/** Kryptex sign-in: after login it shows the account's real BTC balance. */
export const KRYPTEX_LOGIN = "https://www.kryptex.com/login";

/** Erebor's BTC figure is an estimate from the work done; the real one is on Kryptex. */
export function RealBalanceLink() {
  const t = useT();
  return (
    <button
      type="button"
      onClick={() => openExternal(KRYPTEX_LOGIN)}
      className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
    >
      {t("wallet.realBalance")} <ExternalLink className="size-3.5" />
    </button>
  );
}

/** Pool selection: curated catalog or custom host/port/TLS (the PC name is in Settings). */
export function PoolForm({
  pool,
  onChange,
}: {
  pool: AppConfig["pool"];
  onChange: (p: AppConfig["pool"]) => void;
}) {
  const t = useT();
  const [catalog, setCatalog] = useState<PoolInfo[]>([]);
  const [check, setCheck] = useState<{ ok: boolean; msg: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const lang = useLang();
  useEffect(() => {
    api
      .poolCatalog()
      .then(setCatalog)
      .catch(() => setCatalog([]));
  }, []);
  const custom = pool.id === "custom";
  const pick = (id: string) => {
    const p = catalog.find((c) => c.id === id);
    onChange(
      p ? { ...pool, id: p.id, host: p.host, port: p.port, tls: p.tls } : { ...pool, id: "custom" },
    );
    setCheck(null);
  };
  const runCheck = async () => {
    setChecking(true);
    try {
      const ms = await api.checkPool(pool.host.trim(), pool.port);
      setCheck({ ok: true, msg: t("onb.pool.ok", { ms }) });
    } catch (e) {
      setCheck({ ok: false, msg: translateError(lang, errorText(e)) });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        {catalog.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => pick(p.id)}
            aria-pressed={pool.id === p.id}
            className={`rounded-lg border p-3 text-left transition-colors ${pool.id === p.id ? "border-accent bg-accent-soft" : "border-line hover:border-faint"}`}
          >
            <div className="text-sm font-medium">{p.name}</div>
            <div className="mt-0.5 text-xs text-faint">
              {p.host}:{p.port}
              {p.tls ? " · TLS" : ""}
            </div>
          </button>
        ))}
        <button
          type="button"
          onClick={() => pick("custom")}
          aria-pressed={custom}
          className={`rounded-lg border p-3 text-left transition-colors ${custom ? "border-accent bg-accent-soft" : "border-line hover:border-faint"}`}
        >
          <div className="text-sm font-medium">{t("onb.pool.custom")}</div>
          <div className="mt-0.5 text-xs text-faint">host:port</div>
        </button>
      </div>
      {custom && (
        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <Field label={t("onb.pool.host")}>
            <Input
              value={pool.host}
              onChange={(e) => onChange({ ...pool, host: e.target.value.trim() })}
              placeholder="pool.example.org"
              spellCheck={false}
            />
          </Field>
          <Field label={t("onb.pool.port")}>
            <Input
              type="number"
              min={1}
              max={65535}
              value={pool.port || ""}
              onChange={(e) =>
                onChange({
                  ...pool,
                  port: Math.max(0, Math.min(65535, Number(e.target.value) || 0)),
                })
              }
            />
          </Field>
        </div>
      )}
      {custom && (
        <Toggle
          checked={pool.tls}
          onChange={(tls) => onChange({ ...pool, tls })}
          label={t("onb.pool.tls")}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={runCheck} loading={checking} disabled={!pool.host || !pool.port}>
          {t("onb.pool.check")}
        </Button>
        {check && (
          <span className={`text-xs ${check.ok ? "text-accent" : "text-danger"}`} role="status">
            {check.msg}
          </span>
        )}
      </div>
    </div>
  );
}

export function JobProgress() {
  const t = useT();
  const job = useApp((s) => s.status?.job);
  const lang = useLang();
  if (!job) return null;
  return (
    <div className="space-y-2 rounded-lg border border-line bg-bg p-3" aria-live="polite">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>{job.done ? t("job.done") : t(`job.${job.kind}`)}</span>
        <span className="num text-xs text-muted">
          {job.kind === "benchmark" && job.value != null && hashrate(job.value)}
          {job.kind === "tune" && job.value != null && `${job.value} W`}
          {job.kind === "install" &&
            job.value != null &&
            !job.done &&
            `${(job.value / 1e6).toFixed(1)} MB`}
        </span>
      </div>
      <Progress
        value={Math.max(3, Math.round(job.progress * 100))}
        className="bar-live h-1.5 bg-surface-3"
      />
      {job.error && <p className="text-xs text-danger">{translateError(lang, job.error)}</p>}
      {!job.done && (
        <Button variant="ghost" onClick={() => api.cancelJob()} disabled={job.kind === "install"}>
          {t("job.cancel")}
        </Button>
      )}
    </div>
  );
}

/** Steps for the third-party antivirus Windows reports (Defender exclusions don't apply). */
function avSteps(product: string): string {
  const p = product.toLowerCase();
  const known = ["avast", "avg", "norton", "kaspersky", "bitdefender", "eset", "mcafee"];
  const k = known.find((n) => p.includes(n)) ?? "generic";
  return `av.steps.${k === "avg" ? "avast" : k}`;
}

/**
 * Antivirus software flags every miner, official ones included. `before` (Windows, before
 * the first download): explain why and, with consent, exclude the miners folder from
 * Defender. Otherwise it shows only once a miner is blocked, at any time and on any
 * system: which one, why, and how to unblock it (Defender in one click, other antivirus
 * with their own steps). `onRetry`: the onboarding retries its own install instead.
 */
export function AntivirusCard({
  before,
  onSkip,
  onRetry,
}: {
  before?: boolean;
  onSkip?: () => void;
  onRetry?: () => void;
}) {
  const t = useT();
  const { info, config, status, setConfig, toast } = useAppPick(
    "info",
    "config",
    "status",
    "setConfig",
    "toast",
  );
  const remote = useRemote();
  const [busy, setBusy] = useState(false);
  const [av, setAv] = useState<AntivirusInfo | null>(null);
  const failed = [status?.error, status?.job?.error].includes("blocked_by_antivirus");
  const blocked = status?.blocked ?? [];
  const isBlocked = blocked.length > 0 || failed;
  const windows = !!info?.platform.startsWith("windows");
  const show = isBlocked || (before && windows && !remote && !!config && !config.defenderAllowed);
  useEffect(() => {
    if (show && !remote && !av) api.antivirusInfo().then(setAv, () => {});
  }, [show, remote, av]);
  if (!show) return null;

  const third = av?.products.filter((p) => !/defender/i.test(p)) ?? [];
  const defender = windows && !!av && third.length === 0;
  const act = async (allowDefender: boolean) => {
    setBusy(true);
    try {
      // Nothing installed to fetch again (a first install failed): allow, then retry it.
      if (onRetry || blocked.length === 0) {
        if (allowDefender) setConfig(await api.allowInDefender());
        onRetry?.();
      } else {
        await api.repairMiners(allowDefender);
      }
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(av?.minersDir ?? "");
      toast("info", t("av.copied"));
    } catch {
      /* clipboard unavailable: the path stays selectable */
    }
  };
  const names = blocked.map((k) => MINER_LABEL[k]).join(", ") || t("av.theMiner");
  return (
    <Notice tone={isBlocked ? "err" : "warn"}>
      <p className="flex items-center gap-2 font-medium">
        <ShieldAlert className={`size-4 shrink-0 ${isBlocked ? "text-danger" : "text-warn"}`} />
        {isBlocked ? t("av.blocked.title", { m: names }) : t("av.before.title")}
      </p>
      <p className="mt-1 text-muted">{isBlocked ? t("av.blocked.body") : t("av.before.body")}</p>
      <details className="mt-2 text-muted">
        <summary className="cursor-pointer text-fg">{t("av.why")}</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>{t("av.why.1")}</li>
          <li>{t("av.why.2")}</li>
          {windows && <li>{t("av.why.3")}</li>}
          <li>{t("av.why.4")}</li>
        </ul>
      </details>
      {remote ? (
        <p className="mt-2">{t("av.remote")}</p>
      ) : (
        av &&
        !defender && (
          <div className="mt-2 space-y-1">
            <p>{third.length ? t("av.third", { p: third.join(", ") }) : t("av.other")}</p>
            {third.length > 0 && <p className="text-muted">{t(avSteps(third[0]))}</p>}
            <code className="block select-all break-all rounded bg-surface-2 px-2 py-1 text-xs">
              {av.minersDir}
            </code>
          </div>
        )
      )}
      {!remote && av && (
        <div className="mt-3 flex flex-wrap gap-2">
          {defender ? (
            <Button variant="default" onClick={() => act(true)} loading={busy}>
              <ShieldCheck className="size-4" /> {isBlocked ? t("av.repair") : t("av.allow")}
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={copy}>
                <Copy className="size-4" /> {t("av.copy")}
              </Button>
              {isBlocked && (
                <Button variant="default" onClick={() => act(false)} loading={busy}>
                  <RotateCw className="size-4" /> {t("av.retry")}
                </Button>
              )}
            </>
          )}
          {onSkip && !isBlocked && (
            <Button variant="ghost" onClick={onSkip} disabled={busy}>
              {t("av.skip")}
            </Button>
          )}
        </div>
      )}
    </Notice>
  );
}

export const MINER_LABEL: Record<MinerKind, string> = {
  xmrig: "XMRig",
  srbminer: "SRBMiner-MULTI",
  lolminer: "lolMiner",
};

/** Install the pinned, hash-verified miner or select an existing binary. */
/** One miner's state and the two ways to get it: install the verified build, or pick a file. */
export function useMiner(kind: MinerKind) {
  const { info, config, setConfig, status } = useAppPick("info", "config", "setConfig", "status");
  const remote = useRemote();
  const busy = !!status?.job && !status.job.done;
  if (!info || !config) return null;
  const m = kind === "xmrig" ? config.miner : config[kind];
  const label = MINER_LABEL[kind];
  const pinned = info[`${kind}PinnedAvailable`];
  const pinnedVersion = info[`${kind}PinnedVersion`];
  // Installed by Erebor but older than this app's verified build.
  const outdated = !!m.path && m.verified && m.version !== pinnedVersion;
  const install = async () => {
    try {
      await api.installMiner(kind);
    } catch (e) {
      toastError(e);
    }
  };
  const select = async () => {
    const path = await open({
      multiple: false,
      directory: false,
      title: label,
    });
    if (typeof path !== "string") return;
    try {
      setConfig(await api.selectMiner(path, kind));
    } catch (e) {
      toastError(e);
    }
  };
  // A file on another computer can't be picked from here.
  return {
    m,
    label,
    pinned,
    pinnedVersion,
    outdated,
    busy,
    install,
    select: remote ? null : select,
  };
}

export function MinerSetup({ kind = "xmrig" }: { kind?: MinerKind }) {
  const t = useT();
  const status = useApp((s) => s.status);
  const miner = useMiner(kind);
  if (!miner) return null;
  const { m, label, pinned, pinnedVersion, outdated, busy, install, select } = miner;
  return (
    <div className="space-y-4">
      {m.path ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">
            {label} {m.version}
          </span>
          {m.verified ? (
            <Badge variant="success">
              <ShieldCheck className="size-3.5" /> {t("mining.verified")}
            </Badge>
          ) : (
            <Badge variant="warning">
              <ShieldAlert className="size-3.5" /> {t("mining.unverified")}
            </Badge>
          )}
          <Tip content={m.path}>
            <span className="w-full truncate font-mono text-xs text-faint">{m.path}</span>
          </Tip>
        </div>
      ) : (
        <p className="text-sm text-muted">{t("mining.notConfigured")}</p>
      )}
      {!pinned && (
        <p className="text-xs text-faint">{t("mining.install.unavailable", { m: label })}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Tip content={t("mining.install.tip", { v: pinnedVersion })}>
          <Button
            variant={m.path && !outdated ? "outline" : "default"}
            onClick={install}
            disabled={!pinned || busy}
          >
            <Download className="size-4" />{" "}
            {outdated
              ? t("mining.update", { m: label, v: pinnedVersion })
              : t("mining.install", { m: label })}
          </Button>
        </Tip>
        {select && (
          <Button onClick={select} disabled={busy}>
            <FolderOpen className="size-4" /> {t("mining.select", { m: label })}
          </Button>
        )}
      </div>
      {status?.job?.kind === "install" && <JobProgress />}
    </div>
  );
}
