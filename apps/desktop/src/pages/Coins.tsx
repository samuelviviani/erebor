import {
  Bitcoin,
  Coins as CoinsIcon,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Gpu,
  Plus,
  Server,
  Settings2,
  ShieldCheck,
  ShieldHalf,
  Hand,
  Sparkles,
  Wallet as WalletIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { CoinAdvice } from "../components/Advice";
import { useCoinChange, useCoinOptions } from "../components/CoinChange";
import { CoinIcon } from "../components/CoinIcon";
import { CoinSheet, PAYOUT_BLOCKERS, poolName, useCoinPools } from "../components/CoinWallets";
import { PageTitle } from "../components/Layout";
import {
  applyDestination,
  destinationOf,
  PayoutChoice,
  payoutMode,
  type Destination,
  type PayoutMode,
} from "../components/PayoutChoice";
import { KRYPTEX_LOGIN } from "../components/shared";
import { Badge, Button, cx, Explain, Modal, Tip } from "../components/ui";
import { errorText, openExternal, type CoinOption } from "../lib/api";
import { hashrate, money } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useApp, useAppPick } from "../lib/store";

/**
 * Coins and wallets, one page: where earnings go by default (it decides which coins can
 * be mined), then every coin with where it is paid. A coin's row opens its sheet (own
 * wallet and pool, automatic choice); in "I choose" the row also selects the coin.
 */
export default function Coins() {
  const t = useT();
  const config = useApp((s) => s.config);
  const options = useCoinOptions();
  const pools = useCoinPools();
  const { ask, dialog } = useCoinChange();
  const [sheet, setSheet] = useState<CoinOption | null>(null);
  const c = config!;
  const locale = c.language === "en" ? "en-US" : "it-IT";
  const currency = c.energy.currency ?? "EUR";
  const selected = c.coin ?? "AUTO";
  // "I choose" can be opened before picking: nothing is saved until a coin is chosen.
  const [manual, setManual] = useState(selected !== "AUTO");
  const showManual = manual || selected !== "AUTO";
  const exclude = new Set(c.autoExclude ?? []);
  const best = useApp((s) => s.status?.advice.coin?.id);
  const mode = payoutMode(c.wallet);

  const destination = (o: CoinOption) => {
    const own = c.coinWallets?.[o.coin.id];
    if (own)
      return t("coins.dest.own", {
        c: o.coin.id,
        p: poolName(c.coinPools?.[o.coin.id], pools[o.coin.id] ?? []),
      });
    return c.wallet ? t(`coins.dest.${mode}`) : t("coins.dest.none");
  };

  // Mineable first, then coins that only need a wallet, then the ones this PC can't mine.
  const byValue = (a: CoinOption, b: CoinOption) =>
    rank(a) - rank(b) || (b.valuePerDay ?? -1) - (a.valuePerDay ?? -1);

  // Only while it runs: stopped, the card above says which coin comes next.
  const now = useApp((s) => (s.status?.state === "running" ? s.status.coin.id : undefined));
  const sorted = (device: "gpu" | "cpu" | "asic") =>
    options
      .filter((o) => (device === "asic" ? o.coin.asic : o.coin.device === device && !o.coin.asic))
      .sort(byValue);

  // One table per device: coin, where it is paid, what it earns a day on this PC.
  const table = (device: "gpu" | "cpu" | "asic", list: CoinOption[]) => (
    <div
      className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--highlight)]"
      role={showManual ? "radiogroup" : undefined}
      aria-label={t(`coins.${device}`)}
    >
      <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_8rem_2.25rem] gap-4 px-4 py-2 text-xs text-faint sm:grid">
        <span>{t("coins.col.coin")}</span>
        <span>{t("coins.col.paid")}</span>
        <span className="text-right">{t("coins.col.day")}</span>
        <span />
      </div>
      {list.map((o) => (
        <Row
          key={o.coin.id}
          option={o}
          manual={showManual}
          selected={selected === o.coin.id}
          now={o.coin.id === now}
          best={o.coin.id === best}
          excluded={exclude.has(o.coin.id) && !o.coin.asic}
          destination={destination(o)}
          onSelect={() => ask(o.coin.id, o.coin.name)}
          onOpen={() => setSheet(o)}
          value={o.valuePerDay != null ? `≈ ${money(o.valuePerDay, currency, locale)}` : "—"}
          speed={o.hashrate != null ? hashrate(o.hashrate) : t("coin.notMeasured")}
        />
      ))}
    </div>
  );

  const section = (device: "gpu" | "cpu" | "asic", list: CoinOption[]) => (
    <section key={device} aria-labelledby={`coins-${device}`}>
      <h3
        id={`coins-${device}`}
        className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-sm font-semibold [&>svg]:size-4 [&>svg]:text-faint"
      >
        {device === "gpu" ? <Gpu /> : device === "cpu" ? <Cpu /> : <Server />}
        {t(`coins.${device}`)}
      </h3>
      {table(device, list)}
    </section>
  );
  // What this PC can mine first: a section ranks by its most reachable coin.
  const sections = (["gpu", "cpu", "asic"] as const)
    .map((d) => ({ d, list: sorted(d) }))
    .filter((x) => x.list.length > 0)
    .sort((a, b) => Math.min(...a.list.map(rank)) - Math.min(...b.list.map(rank)));

  return (
    <>
      <PageTitle sub={t("coins.intro")}>{t("coins.title")}</PageTitle>

      <MineCard
        manual={showManual}
        onMode={(m) => {
          if (m === "auto") {
            setManual(false);
            if (selected !== "AUTO") ask("AUTO", t("coin.auto"));
          } else setManual(true);
        }}
        options={options}
        exclude={exclude}
        locale={locale}
        currency={currency}
      />

      <div className="mt-4">
        <PayoutCard />
      </div>

      <div className="mt-10 space-y-8">
        <CoinAdvice card={false} warnOnly />
        {sections.map((x) => section(x.d, x.list))}
      </div>

      <p className="mt-10 flex items-center gap-2 px-1 text-xs text-faint">
        <ShieldCheck className="size-4 shrink-0 text-go" />
        {t("wallet.noncustodial")}
      </p>

      {sheet && (
        <CoinSheet
          option={sheet}
          pools={pools[sheet.coin.id] ?? []}
          onClose={() => setSheet(null)}
        />
      )}
      {dialog}
    </>
  );
}

/** How many coins automatic shows as the next in line. */
const CONTENDERS = 3;

/**
 * Automatic or manual, and the coin that follows from it, large: the one mining now with
 * what it earns a day. In automatic, the next most profitable coins this PC can mine: the
 * ones Erebor would switch to.
 */
function MineCard({
  manual,
  onMode,
  options,
  exclude,
  locale,
  currency,
}: {
  manual: boolean;
  onMode: (m: "auto" | "manual") => void;
  options: CoinOption[];
  exclude: Set<string>;
  locale: string;
  currency: string;
}) {
  const t = useT();
  const status = useApp((s) => s.status);
  const chosen = useApp((s) => s.config?.coin ?? "AUTO");
  const coin = status?.coin;
  // "Manual" opened but nothing picked yet: the list below is where to pick.
  const picking = manual && chosen === "AUTO";
  const option = options.find((o) => o.coin.id === coin?.id);
  const p = status?.projection;
  const net = p?.energyCostPerDay != null ? p.netPerDay : null;
  const perDay = net ?? p?.valuePerDay ?? option?.valuePerDay ?? null;
  const fmt = (v: number) => money(v, currency, locale);
  const contenders = options
    .filter((o) => !o.blocker && !o.coin.asic && !exclude.has(o.coin.id) && o.coin.id !== coin?.id)
    .filter((o) => o.valuePerDay != null)
    .sort((a, b) => b.valuePerDay! - a.valuePerDay!)
    .slice(0, CONTENDERS);
  const base = option?.valuePerDay ?? null;
  const tab = (m: "auto" | "manual", label: string) => {
    const on = (m === "manual") === manual;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={on}
        onClick={() => !on && onMode(m)}
        className={cx(
          "-mb-px border-b-2 px-1 pb-2.5 text-sm transition-colors",
          on ? "border-accent font-medium text-fg" : "border-transparent text-faint hover:text-fg",
        )}
      >
        {label}
      </button>
    );
  };

  return (
    <section
      aria-labelledby="mine"
      className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--highlight)]"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-line px-5 pt-4">
        <h2 id="mine" className="flex items-center gap-1.5 pb-2.5 text-sm font-semibold">
          {t("coins.mine")}
          <Explain term="auto" align="left" />
        </h2>
        <div role="tablist" aria-label={t("coins.mine")} className="flex gap-5">
          {tab("auto", t("coin.auto.chip"))}
          {tab("manual", t("coins.manual"))}
        </div>
      </div>

      <div className="px-5 py-5">
        <p className="flex items-start gap-2 text-xs leading-relaxed text-faint [&>svg]:mt-px [&>svg]:size-3.5 [&>svg]:shrink-0">
          {manual ? <Hand className="text-warn" /> : <Sparkles className="text-accent" />}
          {t(manual ? "coins.manual.warn" : "coins.auto.line")}
        </p>

        {picking ? (
          <p className="mt-5 rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-sm text-muted">
            {t("coins.manual.pick")}
          </p>
        ) : (
          coin && (
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl bg-surface-2 px-4 py-4">
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                <CoinIcon id={coin.id} size={44} />
                <div className="min-w-0">
                  <p className="text-xs font-medium tracking-wide text-faint uppercase">
                    {t(
                      status?.state === "running"
                        ? "coins.hero.now"
                        : manual
                          ? "coins.hero.chosen"
                          : "coins.hero.next",
                    )}
                  </p>
                  <p className="truncate text-xl font-semibold">{coin.name}</p>
                  <p className="text-xs text-faint">
                    {coin.id} · {coin.algo}
                    {option?.hashrate != null && ` · ${hashrate(option.hashrate)}`}
                  </p>
                </div>
              </div>
              {perDay != null && (
                <div className="num text-right">
                  <p
                    className={cx(
                      "text-2xl font-semibold",
                      perDay > 0 ? "text-go" : perDay < 0 ? "text-danger" : "text-fg",
                    )}
                  >
                    ≈ {fmt(perDay)}
                  </p>
                  <p className="text-xs text-faint">
                    {t(net != null ? "coins.hero.net" : "coins.hero.gross")}
                  </p>
                </div>
              )}
            </div>
          )
        )}

        {!manual && contenders.length > 0 && (
          <div className="mt-5">
            <h3 className="mb-2 text-xs font-medium tracking-wide text-faint uppercase">
              {t("coins.next")}
            </h3>
            <ul className="divide-y divide-line">
              {contenders.map((o) => (
                <li key={o.coin.id} className="flex items-center gap-3 py-2.5">
                  <CoinIcon id={o.coin.id} size={24} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {o.coin.name}{" "}
                    <span className="text-xs text-faint">
                      {o.coin.id} · {o.coin.algo}
                    </span>
                  </span>
                  {base != null && base > 0 && (
                    <span className="num text-xs text-faint">
                      {Math.round(((o.valuePerDay! - base) / base) * 100) > 0 ? "+" : ""}
                      {Math.round(((o.valuePerDay! - base) / base) * 100)}%
                    </span>
                  )}
                  <span className="num w-20 text-right text-sm text-muted">
                    ≈ {fmt(o.valuePerDay!)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

const PAYOUT_ICON: Record<PayoutMode, ReactNode> = {
  kryptex: <WalletIcon className="size-5" />,
  bitcoin: <Bitcoin className="size-5" />,
  convert: <CoinsIcon className="size-5" />,
  monero: <ShieldHalf className="size-5" />,
};

/** Where to see the balance for each payout type (opened in the browser). */
function balanceUrl(mode: PayoutMode, wallet: string): string | null {
  if (mode === "kryptex") return KRYPTEX_LOGIN;
  if (mode === "bitcoin")
    return `https://unmineable.com/coins/BTC/address/${encodeURIComponent(wallet)}`;
  if (mode === "convert") {
    const [coin, address] = wallet.split(":");
    return `https://unmineable.com/coins/${coin.toUpperCase()}/address/${encodeURIComponent(address)}`;
  }
  return null;
}

function short(a: string) {
  return a.length > 22 ? `${a.slice(0, 10)}…${a.slice(-8)}` : a;
}

/** The main payout: where every coin without its own wallet is paid. */
function PayoutCard() {
  const t = useT();
  const { config, saveConfig, toast } = useAppPick("config", "saveConfig", "toast");
  const c = config!;
  const mode = payoutMode(c.wallet);
  // No main payout but a chosen coin with its own wallet: that is where earnings go.
  const shown = destinationOf(c);
  const ownCoin = !c.wallet && shown ? c.coin : null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shown);
  const [dest, setDest] = useState<Destination | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = c.wallet ? balanceUrl(mode, c.wallet) : null;

  const startEdit = () => {
    setDraft(shown);
    setDest(null);
    setEditing(true);
  };
  const save = async () => {
    if (!dest) return;
    setSaving(true);
    try {
      await saveConfig(applyDestination(c, dest));
      setEditing(false);
      toast("info", t("wallet.saved"));
    } catch (e) {
      toast("error", translateError(c.language, errorText(e)));
    } finally {
      setSaving(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the address stays selectable */
    }
  };

  return (
    <section
      aria-labelledby="payout"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-[var(--highlight)]"
    >
      <span
        aria-hidden
        className={cx(
          "flex w-5 shrink-0 justify-center [&>svg]:size-5",
          shown ? "text-btc" : "text-warn",
        )}
      >
        {ownCoin ? <CoinsIcon className="size-5" /> : PAYOUT_ICON[mode]}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span id="payout" className="text-sm text-muted">
            {t("wallet.goesTo")}
          </span>
          <span className="text-sm font-semibold">
            {ownCoin
              ? t("payout.coin.short", { c: ownCoin })
              : c.wallet
                ? t(`payout.${mode}.short`)
                : t("wallet.none")}
          </span>
          {shown && (
            <Tip content={shown}>
              <button
                type="button"
                onClick={copy}

                aria-label={`${t("wallet.copy")} ${shown}`}
                className="flex min-w-0 items-center gap-1.5 rounded-full border border-line bg-bg/50 px-2.5 py-0.5 font-mono text-xs text-muted transition-colors hover:border-line-strong hover:text-fg"
              >
                <span className="truncate">{short(shown)}</span>
                {copied ? (
                  <Check className="size-3.5 shrink-0 text-go" />
                ) : (
                  <Copy className="size-3.5 shrink-0" />
                )}
              </button>
            </Tip>
          )}
          <Explain
            term={
              mode === "bitcoin" || mode === "convert"
                ? "btc"
                : mode === "kryptex"
                  ? "kryptex"
                  : "wallet"
            }
            align="left"
          />
        </div>
        <p className="mt-0.5 text-xs text-faint">
          {ownCoin
            ? t("wallet.oneLine.coin", { c: ownCoin })
            : c.wallet
              ? t(`wallet.oneLine.${mode}`)
              : t("coins.payout.missing")}
        </p>
      </div>
      <div className="flex gap-1.5">
        {url && (
          <Button size="sm" variant="ghost" onClick={() => openExternal(url)}>
            <ExternalLink /> {t("wallet.balance")}
          </Button>
        )}
        <Button size="sm" variant={shown ? "outline" : "default"} onClick={startEdit}>
          {shown ? t("wallet.change") : t("wallet.set")}
        </Button>
      </div>

      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        closeLabel={t("confirm.cancel")}
        wide
        title={t("wallet.edit.title")}
        actions={
          <>
            <Button variant="ghost" onClick={() => setEditing(false)}>
              {t("confirm.cancel")}
            </Button>
            <Button
              variant="default"
              onClick={save}
              loading={saving}
              disabled={!dest || draft.trim() === shown}
            >
              {t("wallet.save")}
            </Button>
          </>
        }
      >
        <p className="mb-4">{t("confirm.wallet.body")}</p>
        <PayoutChoice value={draft} onChange={setDraft} onDestination={setDest} />
      </Modal>
    </section>
  );
}

/** What stops this coin here. Missing hardware comes first: a wallet wouldn't help. */
function rowBlocker(o: CoinOption) {
  return (
    o.requirements.find((r) => r.status === "missing" && r.kind !== "payout")?.code ?? o.blocker
  );
}

/** 0: mineable now; 1: only needs a wallet; 2: this PC can't mine it. */
function rank(o: CoinOption) {
  const b = rowBlocker(o);
  return !b ? 0 : PAYOUT_BLOCKERS.includes(b) ? 1 : 2;
}

function Row({
  option: o,
  manual,
  selected,
  now,
  best,
  excluded,
  destination,
  value,
  speed,
  onSelect,
  onOpen,
}: {
  option: CoinOption;
  manual: boolean;
  selected: boolean;
  now: boolean;
  best: boolean;
  excluded: boolean;
  destination: string;
  value: string;
  speed: string;
  onSelect: () => void;
  onOpen: () => void;
}) {
  const t = useT();
  const { coin } = o;
  const blocker = rowBlocker(o);
  // An own wallet fixes a payout blocker; a hardware one leaves nothing to do.
  const fixable = rank(o) === 1;
  const dead = rank(o) === 2;
  return (
    <div
      className={cx(
        "relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors duration-200 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_8rem_2.25rem]",
        manual && selected ? "bg-accent-soft" : manual && !blocker && "hover:bg-surface-2/70",
      )}
    >
      {/* Coin */}
      <div className={cx("flex min-w-0 items-center gap-3", dead && "opacity-55")}>
        <CoinIcon id={coin.id} size={28} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {manual ? (
              // Stretched button: the whole row selects the coin.
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!!blocker}
                onClick={onSelect}
                className="text-left text-sm font-medium after:absolute after:inset-0 disabled:cursor-not-allowed"
              >
                {coin.name}
              </button>
            ) : (
              <span className="text-sm font-medium">{coin.name}</span>
            )}
            <span className="text-xs text-faint">{coin.id}</span>
            {now && <Badge variant="success">{t("coins.auto.now")}</Badge>}
            {best && !now && !blocker && <Badge>{t("coins.auto.best")}</Badge>}
            {excluded && <Badge>{t("coins.excluded")}</Badge>}
          </div>
          <p className="truncate text-xs text-faint">
            {coin.algo}
            {!blocker && !o.minerInstalled && ` · ${t("coin.needsMiner")}`}
          </p>
        </div>
      </div>

      {/* Paid to, or what is missing */}
      <Tip content={blocker ? t(`coin.blocker.${blocker}`) : destination}>
        <p
          className={cx(
            "col-span-2 row-start-2 truncate text-xs sm:col-span-1 sm:row-start-auto sm:text-sm",
            blocker ? (fixable ? "text-warn" : "text-faint") : "text-muted",
          )}
        >
          {blocker ? t(`coin.blocker.${blocker}`) : destination}
        </p>
      </Tip>

      {/* Per day */}
      <div className="num hidden text-right sm:block">
        {!blocker && (
          <>
            <span className="block text-sm font-semibold">{value}</span>
            <span className="block text-xs text-faint">{speed}</span>
          </>
        )}
      </div>

      {fixable ? (
        // Same footprint as the settings button: the column is only 2.25rem wide.
        <Tip content={t("coins.addWallet")}>
          <button
            type="button"
            onClick={onOpen}
            aria-label={`${t("coins.addWallet")} ${coin.name}`}

            className="relative z-10 row-start-1 flex size-9 shrink-0 items-center justify-center justify-self-end rounded-full border border-accent/40 bg-accent-soft text-accent transition-colors hover:bg-accent-solid hover:text-accent-fg sm:row-start-auto"
          >
            <Plus className="size-4" />
          </button>
        </Tip>
      ) : (
        // Also on coins this PC can't mine: the sheet lists what is missing.
        <Tip content={t("coins.settings", { c: coin.name })}>
          <button
            type="button"
            onClick={onOpen}
            aria-label={t("coins.settings", { c: coin.name })}

            className="relative z-10 row-start-1 flex size-9 shrink-0 items-center justify-center justify-self-end rounded-full text-faint transition-colors hover:bg-surface-3 hover:text-fg sm:row-start-auto"
          >
            {manual && selected ? (
              <Check className="size-4 text-accent" />
            ) : (
              <Settings2 className="size-4" />
            )}
          </button>
        </Tip>
      )}
    </div>
  );
}
