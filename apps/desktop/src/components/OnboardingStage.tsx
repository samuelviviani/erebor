import { Wallet } from "lucide-react";
import type { ReactNode } from "react";
import type { Discovery } from "../lib/api";
import { COIN_NAME } from "../lib/day";
import { useT } from "../lib/i18n";
import { CoinIcon } from "./CoinIcon";
import { EstimateDetails, EstimateFigure, EstimateLines, EstimateNote } from "./Estimate";
import { payoutCoin } from "./PayoutCard";
import { payoutMode, type Destination } from "./PayoutChoice";
import { Spinner } from "./shadcn/spinner";
import { cx } from "./ui";

/*
 * The left side of the setup: each step drawn with the pieces of the app itself, following
 * what is chosen beside. The first is this computer's own estimate.
 */

const coinColor = (id: string) => `var(--coin-${id.toLowerCase()}, var(--bar))`;

function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        "rounded-3xl border border-line bg-surface shadow-[var(--shadow-lg)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** What this computer can earn: the first thing Erebor says. */
export function EarnStage({ d }: { d: Discovery | null }) {
  const t = useT();
  if (!d) return <Spinner className="size-7 text-muted" aria-label={t("est.missing.loading")} />;
  return (
    <div className="w-full max-w-[560px] space-y-8">
      <EstimateFigure d={d} />
      {d.coins.length > 0 && (
        <>
          <Card className="px-5 py-1">
            <EstimateLines d={d} />
          </Card>
          <div>
            <EstimateNote d={d} />
            <EstimateDetails d={d} />
          </div>
        </>
      )}
    </div>
  );
}

/** Each coin, and what mines it. */
const COINS = [
  ["PRL", "gpu"],
  ["QUANTUS", "gpu"],
  ["CFX", "gpu"],
  ["XMR", "cpu"],
] as const;
const ROW = 72;

/** Every coin running into where it is paid: follows what is typed. */
export function PayoutStage({ dest }: { dest: Destination | null }) {
  const t = useT();
  const mode = dest && payoutMode(dest.wallet);
  const to = dest && mode && (payoutCoin(mode, dest.wallet, dest.coin) ?? "BTC");
  const lit = (id: string) => !dest?.coin || dest.coin === id;
  const mid = (COINS.length * ROW) / 2;
  return (
    <div className="flex items-center">
      <ul>
        {COINS.map(([id, device]) => (
          <li
            key={id}
            className={cx(
              "flex items-center gap-3.5 transition-opacity duration-500",
              !lit(id) && "opacity-25",
            )}
            style={{ height: ROW }}
          >
            <CoinIcon id={id} size={46} />
            <span className="w-[136px]">
              <span className="block text-[15px] leading-5 font-semibold">{COIN_NAME[id]}</span>
              <span className="block truncate text-xs text-muted">{t(`coins.${device}`)}</span>
            </span>
          </li>
        ))}
      </ul>
      <svg width={150} height={COINS.length * ROW} fill="none" aria-hidden className="shrink-0">
        {COINS.map(([id], i) => {
          const y = ROW * (i + 0.5);
          const d = `M4 ${y}C80 ${y} 70 ${mid} 146 ${mid}`;
          return (
            <g
              key={id}
              stroke={coinColor(id)}
              strokeLinecap="round"
              className={cx("transition-opacity duration-500", !lit(id) && "opacity-0")}
            >
              <path d={d} strokeWidth="2" opacity="0.35" />
              <path
                d={d}
                pathLength={100}
                strokeWidth="5"
                className="coin-flow"
                style={{ animationDelay: `${i * -0.75}s` }}
              />
            </g>
          );
        })}
      </svg>
      <div className="flex w-[150px] flex-col items-center text-center">
        {to ? (
          <CoinIcon key={to} id={to} size={104} className="pop-in shadow-[var(--shadow-lg)]" />
        ) : (
          <span className="grid size-[104px] place-items-center rounded-full border-2 border-dashed border-line-strong text-muted">
            <Wallet className="size-10" strokeWidth={1.5} aria-hidden />
          </span>
        )}
        {/* Out of the flow, so the circle stays on the wires. */}
        <span className="relative block h-0 w-full">
          <span className="absolute inset-x-0 top-3.5">
            <span className="block text-lg font-bold">
              {to
                ? (COIN_NAME[to] ?? { BTC: "Bitcoin", LTC: "Litecoin", DOGE: "Dogecoin" }[to] ?? to)
                : t("wallet.none")}
            </span>
            {dest && mode && (
              <span className="block text-sm text-muted">
                {dest.coin ? t("sheet.own", { c: dest.coin }) : t(`payout.${mode}.short`)}
              </span>
            )}
          </span>
        </span>
      </div>
    </div>
  );
}
