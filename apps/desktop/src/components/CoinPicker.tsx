import { Check, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { money } from "../lib/format";
import { LOCALES, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { useCoinChange, useCoinOptions } from "./CoinChange";
import { CoinIcon } from "./CoinIcon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./shadcn/dropdown-menu";
import { cx } from "./ui";

/** How many coins the menu lists; the rest are on the Coins page. */
const TOP = 6;

/**
 * The coin in Home's title, as a menu: automatic first, then the coins this PC can mine,
 * best paid first, with what each earns a day. Choosing one asks before restarting the miner.
 */
export function CoinPicker() {
  const t = useT();
  const { config, status, setPage } = useAppPick("config", "status", "setPage");
  const options = useCoinOptions();
  const { ask, dialog } = useCoinChange();
  const [open, setOpen] = useState(false);
  if (!config || !status) return null;
  const coin = status.coin;
  const auto = status.autoCoin;
  const locale = LOCALES[config.language];
  const currency = config.energy.currency ?? "EUR";
  const list = options
    .filter((o) => !o.blocker && !o.coin.asic)
    .sort((a, b) => (b.valuePerDay ?? -1) - (a.valuePerDay ?? -1))
    .slice(0, TOP);
  const item = "gap-3 rounded-xl px-3 py-2 text-sm";

  return (
    <span className="relative inline-block align-bottom">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          aria-label={`${coin.name} · ${t("coin.change")}`}
          className="press -mx-1.5 inline-flex items-center gap-2 rounded-xl px-1.5 transition-colors hover:bg-surface-2"
        >
          <span className="relative">
            <CoinIcon id={coin.id} size={30} />
            {auto && (
              <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border-2 border-bg bg-surface-3 text-fg">
                <RefreshCw className="size-2.5" aria-hidden />
              </span>
            )}
          </span>
          {coin.name}
          <ChevronDown
            className={cx(
              "size-5 text-faint transition-transform duration-200",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          className="w-[24rem] max-w-[calc(100vw-2rem)] rounded-2xl p-1.5 font-sans font-normal tracking-normal"
        >
          <DropdownMenuItem
            role="menuitemradio"
            aria-checked={auto}
            onSelect={() => ask("AUTO", t("coin.auto"))}
            className={item}
          >
            {/* Automatic re-checks and switches: the icon says that, the coin it picks is beside. */}
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-3 text-fg">
              <RefreshCw className="size-3.5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t("coin.auto")}</span>
              <span className="block text-xs text-faint">{t("coin.auto.menu")}</span>
            </span>
            {auto && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
          </DropdownMenuItem>
          <DropdownMenuSeparator className="mx-3" />
          {list.map((o) => {
            const on = !auto && o.coin.id === coin.id;
            return (
              <DropdownMenuItem
                key={o.coin.id}
                role="menuitemradio"
                aria-checked={on}
                onSelect={() => ask(o.coin.id, o.coin.name)}
                className={item}
              >
                <CoinIcon id={o.coin.id} size={24} />
                <span className="min-w-0 flex-1 truncate">
                  {o.coin.name} <span className="text-xs text-faint">{o.coin.id}</span>
                </span>
                <span className="num shrink-0 text-xs text-muted">
                  {o.valuePerDay != null ? `≈ ${money(o.valuePerDay, currency, locale)}` : "—"}
                </span>
                <Check
                  className={cx("size-4 shrink-0 text-accent", !on && "invisible")}
                  aria-hidden
                />
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator className="mx-3" />
          <DropdownMenuItem onSelect={() => setPage("coins")} className={cx(item, "text-accent")}>
            <span className="flex-1">{t("coin.all")}</span>
            <ChevronRight className="size-4 text-accent" aria-hidden />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* The confirmation lives outside the heading it was opened from. */}
      {createPortal(dialog, document.body)}
    </span>
  );
}
