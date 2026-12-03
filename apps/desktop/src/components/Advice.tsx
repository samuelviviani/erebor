import { Lightbulb, Sparkles, X } from "lucide-react";
import { Skeleton } from "./shadcn/skeleton";
import { useState } from "react";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useCoinChange } from "./CoinChange";
import { CoinIcon } from "./CoinIcon";
import { payoutMode } from "./PayoutChoice";
import { Button, Card, cx, Explain, Tip } from "./ui";

/** Below this gain the current setup counts as "already the best". */
const MIN_GAIN = 5;

/** Tips the user hid, by what they advise: a different advice shows up again. */
const HIDDEN_KEY = "erebor.advice.hidden";
function readHidden(): string[] {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
  } catch {
    return [];
  }
}

/**
 * What is being mined and Erebor's advice for the most BTC on this PC: the coin (once
 * measured) and the payout. Manual coins and Monero payouts always get a warning.
 */
export function CoinAdvice({
  onChange,
  card = true,
  warnOnly,
}: {
  onChange?: () => void;
  card?: boolean;
  warnOnly?: boolean;
}) {
  const t = useT();
  const { config, status, setPage } = useApp();
  const { ask, dialog } = useCoinChange();
  const [hidden, setHidden] = useState(readHidden);
  if (!config || !status) return <Skeleton className="h-24" />;
  const a = status.advice;
  const coin = status.coin;
  const auto = status.autoCoin;
  // Paid in LTC/DOGE/USDT through unMineable: the same route as BTC for the advice.
  const mode = payoutMode(config.wallet);
  const mine = mode === "convert" ? "bitcoin" : mode;
  const gain =
    a.btcPerDay != null && a.currentBtcPerDay
      ? Math.round((a.btcPerDay / a.currentBtcPerDay - 1) * 100)
      : null;
  const better = gain != null && gain >= MIN_GAIN;
  const device = t(
    a.device === "gpu" ? "advice.device.gpu" : "advice.device.cpu",
  );
  const toWallet = {
    label: t("advice.changePayout"),
    run: () => setPage("coins"),
  };

  let tip: {
    /** What is advised, without numbers: hiding it holds until the advice changes. */
    id: string;
    warn: boolean;
    text: string;
    action?: { label: string; run: () => void };
  };
  if (mine === "monero") {
    tip = {
      id: "monero",
      warn: true,
      text: t(a.device === "gpu" ? "advice.monero.gpu" : "advice.monero.cpu"),
      action: toWallet,
    };
  } else if (!auto) {
    tip = {
      id: `manual:${coin.id}`,
      warn: true,
      text:
        a.coin && a.coin.id !== coin.id && better
          ? t("advice.manual.better", {
              c: coin.name,
              b: a.coin.name,
              g: gain!,
            })
          : t("advice.manual", { c: coin.name }),
      action: {
        label: t("advice.backToAuto"),
        run: () => ask("AUTO", t("coin.auto")),
      },
    };
  } else if (a.coin && a.payout !== mine && better) {
    tip = {
      id: `payout:${a.payout}`,
      warn: true,
      text: t("advice.payout.better", { p: t(`payout.${a.payout}`), g: gain! }),
      action: toWallet,
    };
  } else {
    tip = {
      id: `best:${a.coin?.id ?? ""}`,
      warn: false,
      text: a.coin
        ? t("advice.best", {
            c: a.coin.name,
            d: device,
            p: t(`advice.via.${mine}`),
          })
        : t("advice.measuring", { d: device, p: t(`advice.via.${mine}`) }),
    };
  }

  const hide = () => {
    // Only the latest few matter: old advice ids are dropped.
    const next = [...hidden.filter((h) => h !== tip.id), tip.id].slice(-20);
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {
      /* per-viewer convenience only */
    }
  };
  const showTip = (!warnOnly || tip.warn) && !hidden.includes(tip.id);

  if (!card && !showTip) return dialog;
  return (
    <div className="space-y-3">
      {card && (
        <Card className="flex items-center gap-4 p-4">
          <span className="relative shrink-0">
            <CoinIcon id={coin.id} size={44} className="shadow-[0_6px_16px_-6px_rgb(0_0_0/0.6)]" />
            {auto && (
              <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-surface bg-accent-solid text-accent-fg">
                <Sparkles className="size-3" />
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-base font-medium">
              <span className="truncate">{coin.name}</span>
              <span
                className={cx(
                  "shrink-0 text-xs font-normal",
                  auto ? "text-accent" : "text-warn",
                )}
              >
                {t(auto ? "coin.auto.chip" : "coin.manual.chip")}
              </span>
            </span>
            <span className="mt-0.5 block truncate text-xs text-faint">
              {t(coin.device === "gpu" ? "coins.gpu" : "coins.cpu")} ·{" "}
              {coin.algo}
            </span>
          </span>
          {onChange && (
            <Button size="sm" onClick={onChange}>
              {t("advice.change")}
            </Button>
          )}
        </Card>
      )}
      {showTip && (
        <div
          className={cx(
            "flex flex-wrap items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm leading-relaxed",
            tip.warn
              ? "border-warn/25 bg-warn/8"
              : "border-accent/20 bg-accent-soft",
          )}
          role="status"
        >
          <Lightbulb
            className={cx(
              "mt-0.5 size-4 shrink-0",
              tip.warn ? "text-warn" : "text-accent",
            )}
            aria-hidden
          />
          <p className="min-w-0 flex-1">
            <span className="font-medium">{t("advice.title")}</span> {tip.text}
          </p>
          <Explain term="auto" align="right" />
          {tip.action && (
            <Button
              variant="default"
              size="sm"
              className="w-full sm:w-auto"
              onClick={tip.action.run}
            >
              {tip.action.label}
            </Button>
          )}
          <Tip content={t("advice.hide")}><button
            type="button"
            onClick={hide}
            aria-label={t("advice.hide")}
           
            className="-mt-0.5 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <X className="size-3.5" aria-hidden />
          </button></Tip>
        </div>
      )}
      {dialog}
    </div>
  );
}
