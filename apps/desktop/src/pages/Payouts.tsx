import { ChevronDown, ChevronRight, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { CoinAdvice } from "../components/Advice";
import { useCoinOptions } from "../components/CoinChange";
import { CoinIcon } from "../components/CoinIcon";
import { CoinSheet, poolName, useCoinPools } from "../components/CoinWallets";
import { useLiveConfig } from "../components/LiveConfig";
import { PayoutFlow } from "../components/ComputerFigures";
import { PayoutCard, payoutCoin } from "../components/PayoutCard";
import { destinationOf, payoutMode } from "../components/PayoutChoice";
import { Group } from "../components/rows";
import { dayValue, type CoinOption } from "../lib/api";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";

/** Coins offered before "Show the others": the best paid ones. */
const TOP = 4;

/** The coins that end up on the main payout, best paid first, and what they become there. */
function MainFlow({ options }: { options: CoinOption[] }) {
  const { c } = useLiveConfig();
  const now = useApp((s) => s.status?.coin.id);
  const ownCoin = !c.wallet && destinationOf(c) ? c.coin : null;
  if (!c.wallet && !ownCoin) return null;
  const main = options
    .filter((o) => !o.blocker && !o.mainPayoutBlocker && !c.coinWallets?.[o.coin.id])
    .sort((a, b) => (dayValue(b) ?? -1e9) - (dayValue(a) ?? -1e9))
    .map((o) => o.coin.id);
  // The one it mines, while the list loads; Tari's two variants are one coin here.
  const ids = ownCoin ? [ownCoin] : main.length ? main : now ? [now] : [];
  const coins = [...new Set(ids.map((id) => id.split("-")[0]))].slice(0, 4);
  return (
    <PayoutFlow
      coins={coins.map((id) => (
        <CoinIcon key={id} id={id} size={38} />
      ))}
      dest={
        <CoinIcon id={payoutCoin(payoutMode(c.wallet), c.wallet, ownCoin) ?? "BTC"} size={48} />
      }
    />
  );
}

/**
 * Where the open computer's earnings go: one main payout, then only the coins that differ
 * from it. Which coin it mines is chosen in Home's panel.
 */
export default function Payouts() {
  const t = useT();
  const { c } = useLiveConfig();
  const options = useCoinOptions();
  const pools = useCoinPools();
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);

  // What it can mine first, from the best paid.
  const worth = (o: CoinOption) => (o.blocker ? -1e9 : (dayValue(o) ?? -1e8));
  const coins = [...options].sort((a, b) => worth(b) - worth(a));
  const differs = (o: CoinOption) =>
    !!c.coinWallets?.[o.coin.id] || !!c.autoExclude?.includes(o.coin.id);
  const rest = coins.filter((o) => !differs(o));
  const offered = all ? rest : rest.slice(0, TOP);
  const open = options.find((o) => o.coin.id === sheet);

  const about = ({ coin: { id } }: CoinOption) =>
    [
      c.coinWallets?.[id]
        ? t("coins.ownWallet", { p: poolName(c.coinPools?.[id], pools[id] ?? []) })
        : t("coins.mainPayout"),
      c.autoExclude?.includes(id) && t("coins.excluded"),
    ]
      .filter(Boolean)
      .join(" · ");
  const label = (o: CoinOption) => `${t("mix.change")}, ${o.coin.name}`;

  return (
    <div className="space-y-7">
      <CoinAdvice card={false} warnOnly />
      <Group title={t("section.payouts")}>
        <div className="py-5 empty:hidden">
          <MainFlow options={options} />
        </div>
        <div className="py-4">
          <PayoutCard />
        </div>
      </Group>

      {coins.some(differs) && (
        <Group title={t("coins.exceptions")}>
          {coins.filter(differs).map((o) => (
            <button
              key={o.coin.id}
              type="button"
              aria-label={label(o)}
              aria-describedby={`about-${o.coin.id}`}
              onClick={() => setSheet(o.coin.id)}
              className="press -mx-2 flex min-h-16 items-center gap-3.5 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-fill"
            >
              <CoinIcon id={o.coin.id} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{o.coin.name}</span>
                <span id={`about-${o.coin.id}`} className="block text-sm text-muted">
                  {about(o)}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </button>
          ))}
        </Group>
      )}

      {rest.length > 0 && (
        <section aria-labelledby="own-wallet">
          <h3 id="own-wallet" className="text-[15px] font-semibold">
            {t("coins.sendElsewhere")}
          </h3>
          <p className="mt-0.5 text-sm text-muted">{t("coins.sendElsewhere.hint")}</p>
          <div className="mt-3.5 flex flex-wrap gap-2">
            {offered.map((o) => (
              <button
                key={o.coin.id}
                type="button"
                aria-label={label(o)}
                title={o.blocker ? t(`coin.blocker.${o.blocker}`) : undefined}
                onClick={() => setSheet(o.coin.id)}
                className={
                  "press flex h-11 items-center gap-2.5 rounded-full bg-fill pr-4 pl-2 font-semibold transition-colors hover:bg-surface-3" +
                  (o.blocker ? " text-muted" : "")
                }
              >
                <CoinIcon
                  id={o.coin.id}
                  size={28}
                  className={o.blocker ? "opacity-60" : undefined}
                />
                {o.coin.name}
              </button>
            ))}
            {offered.length < rest.length && (
              <button
                type="button"
                onClick={() => setAll(true)}
                className="press flex h-11 items-center gap-1.5 rounded-full px-4 text-muted transition-colors hover:bg-fill hover:text-fg"
              >
                {t("coins.more", { n: rest.length - offered.length })}
                <ChevronDown className="size-4" aria-hidden />
              </button>
            )}
          </div>
        </section>
      )}

      <p className="flex items-start gap-2 text-sm leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        {t("wallet.noncustodial")}
      </p>
      {open && (
        <CoinSheet option={open} pools={pools[open.coin.id] ?? []} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}
