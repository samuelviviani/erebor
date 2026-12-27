import { CheckCircle2, CircleAlert, Download, ExternalLink, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  api,
  openExternal,
  type CoinOption,
  type CoinPool,
  type CoinPoolChoice,
  type WalletError,
} from "../lib/api";
import { hashrate } from "../lib/format";
import { toastError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useLiveConfig } from "./LiveConfig";
import { payoutMode } from "./PayoutChoice";
import { Item } from "./rows";
import { Checkbox } from "./shadcn/checkbox";
import { MINER_LABEL } from "./shared";
import { Button, Field, Input, Notice, Segmented, Select, Switch } from "./ui";

const NO_CHOICE: CoinPoolChoice = {
  pool: "",
  region: "",
  host: "",
  port: 0,
  tls: false,
  backup: "",
};

/** Pools per coin from the engine, loaded once per page. */
export function useCoinPools() {
  const [pools, setPools] = useState<Record<string, CoinPool[]>>({});
  useEffect(() => {
    api
      .coinPools()
      .then(setPools)
      .catch(() => {});
  }, []);
  return pools;
}

/** Name of the pool an own-wallet coin is mined on ("": the first listed). */
export function poolName(choice: CoinPoolChoice | undefined, list: CoinPool[]) {
  if (choice?.pool === "custom") return choice.host;
  return (list.find((p) => p.pool === choice?.pool) ?? list[0])?.name ?? "—";
}

/**
 * Everything about one coin, under its row: where its earnings go (the main payout, or an
 * own address on a chosen pool) and whether the automatic choice may pick it. Applied as it
 * is changed; an own address only once it is valid.
 */
export function CoinEditor({ option, pools }: { option: CoinOption; pools: CoinPool[] }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const { c, save } = useLiveConfig();
  // An address is checked before it is saved: over the settings as they are by then.
  const latest = useRef(c);
  latest.current = c;
  const { coin } = option;
  const saved = c.coinWallets?.[coin.id] ?? "";
  const savedChoice = c.coinPools?.[coin.id] ?? NO_CHOICE;
  const mode = payoutMode(c.wallet);
  // Whether the main payout alone reaches this coin, as the engine decides it.
  const mainBlocked = option.mainPayoutBlocker != null;

  const [own, setOwn] = useState(!!saved || mainBlocked);
  const wanted = useRef(own);
  const [value, setValue] = useState(saved);
  const [choice, setChoice] = useState<CoinPoolChoice>(savedChoice);
  const [state, setState] = useState<{ ok: boolean; msg: string } | null>(null);
  // "" is the first listed pool (Kryptex when the coin is there); none listed: custom.
  const first = pools[0]?.pool ?? "custom";
  const ch = { ...choice, pool: choice.pool || first };

  const check = (address: string) =>
    api.validateCoinWallet(coin.id, address).then(
      () => ({ ok: true, msg: t("coinWallet.ok", { c: coin.name }) }),
      (e: WalletError | string) => ({
        ok: false,
        msg: t(`wallet.err.${typeof e === "string" ? e : e.code}`),
      }),
    );
  useEffect(() => {
    const address = value.trim();
    if (!own || !address) return setState(null);
    let alive = true;
    const id = setTimeout(() => check(address).then((r) => alive && setState(r)), 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [value, own]);

  /** The own wallet and its pool, if they are complete and valid. */
  const saveOwn = async (next: CoinPoolChoice = ch) => {
    const address = value.trim();
    const custom = next.pool === "custom";
    if (!address || (custom && !(next.host.trim() && next.port > 0))) return;
    const r = await check(address);
    if (!wanted.current) return;
    setState(r);
    // Said also when the page was left meanwhile: that address is not in use.
    if (!r.ok) return toast("error", `${coin.name}: ${r.msg}`);
    const now = latest.current;
    const regions = pools.find((p) => p.pool === next.pool)?.hosts.map(([x]) => x) ?? [];
    const coinPools = {
      ...now.coinPools,
      [coin.id]: {
        pool: next.pool === first ? "" : next.pool,
        region: custom || !regions.includes(next.region) ? "" : next.region,
        host: custom ? next.host.trim() : "",
        port: custom ? next.port : 0,
        tls: custom && next.tls,
        backup: next.backup === next.pool ? "" : next.backup,
        observer: next.pool === "p2pool" && !!next.observer,
      },
    };
    const coinWallets = { ...now.coinWallets, [coin.id]: address };
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    if (same(coinWallets, now.coinWallets) && same(coinPools, now.coinPools)) return;
    await save({ ...now, coinWallets, coinPools });
  };
  const pick = (toOwn: boolean) => {
    setOwn(toOwn);
    wanted.current = toOwn;
    // What was typed stays on the page: picking the wallet again brings it back.
    if (toOwn) return void saveOwn();
    const { [coin.id]: _w, ...coinWallets } = c.coinWallets ?? {};
    const { [coin.id]: _p, ...coinPools } = c.coinPools ?? {};
    if (saved) void save({ ...c, coinWallets, coinPools });
  };
  const setAuto = (on: boolean) => {
    const others = (c.autoExclude ?? []).filter((id) => id !== coin.id);
    void save({ ...c, autoExclude: on ? others : [...others, coin.id] });
  };

  // The saved pool's public balance page, when it has one.
  const balance =
    saved && savedChoice.pool !== "custom"
      ? (pools.find((p) => p.pool === savedChoice.pool) ?? pools[0])?.balanceUrl?.replace(
          "{a}",
          encodeURIComponent(saved),
        )
      : undefined;

  const pool = pools.find((p) => p.pool === ch.pool);
  const custom = ch.pool === "custom";
  const regions = pool?.hosts.map(([r]) => r) ?? [];
  const change = (next: CoinPoolChoice) => {
    setChoice(next);
    void saveOwn(next);
  };
  const about = pool
    ? [
        pool.feePercent != null ? t("adv.fee", { v: pool.feePercent }) : t("adv.fee.kryptex"),
        pool.scheme,
        pool.minPayout != null && t("adv.minShort", { v: pool.minPayout, c: coin.id }),
      ]
        .filter(Boolean)
        .join(" · ")
    : t("adv.custom.login");

  return (
    <div className="space-y-1 pt-1 pb-3">
      <Missing option={option} />
      <Segmented
        label={t("sheet.payTo")}
        value={own ? "own" : "main"}
        onChange={(v) => pick(v === "own")}
        options={[
          { value: "main", label: t("sheet.main") },
          { value: "own", label: t("sheet.own", { c: coin.id }) },
        ]}
      />
      {!own && mainBlocked && (
        <p className="pt-2 text-sm text-warn">
          {t("sheet.main.blocked", {
            p: c.wallet ? t(`payout.${mode}.short`) : t("wallet.none"),
            c: coin.id,
          })}
        </p>
      )}
      {own && (
        <div className="page-in">
          <div className="pt-3 pb-1">
            <Field
              label={t("coinWallet.address", { c: coin.name })}
              hint={
                state ? (
                  <span className={state.ok ? "text-go" : "text-danger"} role="status">
                    {state.ok ? (
                      <CheckCircle2 className="mr-1 inline size-3.5" aria-hidden />
                    ) : (
                      <XCircle className="mr-1 inline size-3.5" aria-hidden />
                    )}
                    {state.msg}
                    {state.ok && coin.id === "QUBITCOIN" && ` ${t("coinWallet.hint.QUBITCOIN")}`}
                  </span>
                ) : pool?.needsAddress === false ? (
                  t("adv.p2pool.address")
                ) : coin.id === "QUBITCOIN" ? (
                  t("coinWallet.hint.QUBITCOIN")
                ) : (
                  t(saved || mainBlocked ? "coinWallet.hint" : "sheet.own.pending")
                )
              }
            >
              <Input
                className="font-mono text-xs"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onBlur={() => (value.trim() ? void saveOwn() : setValue(saved))}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                spellCheck={false}
                autoComplete="off"
              />
            </Field>
            {balance && (
              <Button size="sm" className="mt-3" onClick={() => openExternal(balance)}>
                <ExternalLink /> {t("sheet.balance")}
              </Button>
            )}
          </div>
          <Item label={t("adv.pool")} hint={about}>
            <Select
              label={t("adv.pool")}
              className="w-auto"
              value={ch.pool}
              onChange={(id) => change({ ...ch, pool: id, region: "" })}
              items={[
                ...pools.map((p) => ({ value: p.pool, label: p.name })),
                { value: "custom", label: t("adv.custom") },
              ]}
            />
          </Item>
          {ch.pool === "p2pool" && (
            <Item label={t("adv.p2pool.observer")} hint={t("adv.p2pool.observer.hint")}>
              <Switch
                aria-label={t("adv.p2pool.observer")}
                checked={!!ch.observer}
                onCheckedChange={(observer) => change({ ...ch, observer })}
              />
            </Item>
          )}
          {custom && (
            <div className="flex items-center gap-2.5 pb-3">
              <Input
                aria-label={t("adv.custom.host")}
                placeholder="pool.example.com"
                className="min-w-0 flex-1 font-mono text-xs"
                value={ch.host}
                onChange={(e) => setChoice({ ...ch, host: e.target.value })}
                onBlur={() => void saveOwn()}
                spellCheck={false}
              />
              <Input
                aria-label={t("adv.custom.port")}
                placeholder="3333"
                inputMode="numeric"
                className="w-20 font-mono text-xs"
                value={ch.port || ""}
                onChange={(e) =>
                  setChoice({
                    ...ch,
                    port: Math.min(65535, Number(e.target.value.replace(/\D/g, "")) || 0),
                  })
                }
                onBlur={() => void saveOwn()}
              />
              <label className="flex items-center gap-2 text-sm text-muted">
                <Checkbox
                  checked={ch.tls}
                  onCheckedChange={(v) => change({ ...ch, tls: v === true })}
                />
                TLS
              </label>
            </div>
          )}
          {regions.length > 1 && (
            <Item label={t("adv.region")}>
              <Select
                label={t("adv.region")}
                className="w-auto"
                value={regions.includes(ch.region) ? ch.region : regions[0]}
                onChange={(region) => change({ ...ch, region })}
                items={regions.map((r) => ({ value: r, label: t(`region.${r}`) }))}
              />
            </Item>
          )}
          <Item label={t("adv.backup")}>
            <Select
              label={t("adv.backup")}
              className="w-auto"
              value={ch.backup}
              onChange={(backup) => change({ ...ch, backup })}
              items={[
                { value: "", label: t("adv.backup.none") },
                ...pools
                  .filter((p) => p.pool !== ch.pool && p.needsAddress)
                  .map((p) => ({ value: p.pool, label: p.name })),
              ]}
            />
          </Item>
        </div>
      )}
      <Item label={t("sheet.auto")} hint={t("sheet.auto.desc")}>
        <Switch
          aria-label={t("sheet.auto")}
          checked={!c.autoExclude?.includes(coin.id)}
          onCheckedChange={setAuto}
        />
      </Item>
    </div>
  );
}

/**
 * What mining this coin still takes on this computer; nothing when it is all there. Not
 * what stops it (its row says that), nor where it is paid (just below).
 */
function Missing({ option }: { option: CoinOption }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const { coin } = option;
  const [busy, setBusy] = useState(false);
  const miner = MINER_LABEL[coin.miner];
  const lacks = option.requirements.filter(
    (r) => r.status !== "ok" && r.kind !== "payout" && r.code !== option.blocker,
  );
  const slow = option.doubtfulHashrate;
  if (!lacks.length && slow == null) return null;
  const act = async (f: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await f();
      toast("info", done);
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  return (
    <div className="pb-3">
      <Notice tone="warn" icon={<CircleAlert />}>
        <div className="space-y-3">
          {lacks.map((r) => (
            <div key={r.kind} className="flex items-center justify-between gap-3">
              <p>
                {r.status === "missing"
                  ? t(`coin.blocker.${r.code}`)
                  : t(`req.${r.code}`, { m: miner, c: coin.id })}
              </p>
              {r.code === "miner_missing" && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    act(() => api.installMiner(coin.miner), t("req.installing", { m: miner }))
                  }
                >
                  <Download /> {t("req.install")}
                </Button>
              )}
            </div>
          ))}
          {slow != null && (
            <div className="space-y-2">
              <p>{t("sheet.doubtful", { h: hashrate(slow) })}</p>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  act(() => api.remeasureCoin(coin.id), t("sheet.remeasured", { c: coin.name }))
                }
              >
                {t("sheet.remeasure")}
              </Button>
            </div>
          )}
        </div>
      </Notice>
    </div>
  );
}
