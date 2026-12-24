import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { CurrencyPicker } from "../components/Currency";
import { useLiveConfig } from "../components/LiveConfig";
import { PriceHours } from "../components/ComputerFigures";
import { DAYS, Group, Item, NumberField, TimeRange, Toggles } from "../components/rows";
import { Button, cx } from "../components/ui";
import { type AppConfig, type PriceBand } from "../lib/api";
import { type Currency, SYMBOL, symbolOf, useMoney } from "../lib/currency";
import { useLocale, useT } from "../lib/i18n";
import { useApp } from "../lib/store";

/** What electricity costs: the price, and prices by time of day. */
export default function Energy() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const status = useApp((s) => s.status);
  const { cur: shown } = useMoney();
  const [picked, setPicked] = useState<Currency | null>(null);
  // The bill's own currency, apart from the one amounts are shown in: a tariff isn't
  // converted. Before the first price there is no bill: the one shown.
  const billed = c.energy.pricePerKwh != null || c.energy.bands.length > 0;
  const market = c.energy.dynamic?.enabled;
  const currency = billed || market ? c.energy.currency : (picked ?? shown);
  const cur = SYMBOL[currency];
  const set = (p: Partial<typeof c.energy>) =>
    save({ ...c, energy: { ...c.energy, currency, ...p } });

  return (
    <Group
      title={t("section.energy")}
      help="power"
      aside={<PriceNow cur={symbolOf(c.energy.currency)} />}
    >
      {(c.energy.pricePerKwh != null || c.energy.bands.length > 0) && (
        <div className="py-4">
          <PriceHours c={c} status={status} className="h-28" />
        </div>
      )}
      <Item label={t("settings.price.short")} hint={t("settings.price.hint")}>
        <NumberField
          label={t("settings.price")}
          prefix={
            market ? (
              cur // Market prices are in euros.
            ) : (
              <CurrencyPicker
                value={currency}
                onChange={(currency) => (setPicked(currency), billed && set({ currency }))}
                className="-mx-1.5 rounded-lg px-1.5 py-1 text-sm font-normal text-muted [&_svg]:size-3!"
              />
            )
          }
          suffix="/kWh"
          placeholder="0,25"
          value={c.energy.pricePerKwh}
          onCommit={(pricePerKwh) => set({ pricePerKwh })}
        />
      </Item>
      <Bands c={c} set={(bands) => set({ bands })} cur={cur} />
    </Group>
  );
}

/** Time-of-day prices copied from the user's bill: one block per band, its fields labelled. */
function Bands({ c, set, cur }: { c: AppConfig; set: (bands: PriceBand[]) => void; cur: string }) {
  const t = useT();
  const bands = c.energy.bands;
  const patch = (i: number, p: Partial<PriceBand>) =>
    set(bands.map((b, j) => (j === i ? { ...b, ...p } : b)));
  return (
    <>
      <Item label={t("energy.bands")} hint={t("energy.bands.hint")}>
        <Button
          size="sm"
          onClick={() =>
            set([
              ...bands,
              {
                // The hours the last one leaves out: over the same ones it would never apply.
                startMinute: bands.at(-1)?.endMinute ?? 19 * 60,
                endMinute: bands.at(-1)?.startMinute ?? 8 * 60,
                days: Array(7).fill(true),
                price: c.energy.pricePerKwh ?? 0,
              },
            ])
          }
        >
          <Plus /> {t("energy.bands.add")}
        </Button>
      </Item>
      {bands.map((b, i) => (
        <div
          key={i}
          role="group"
          aria-label={t("energy.band", { n: i + 1 })}
          className="space-y-3 py-4"
        >
          <TimeRange
            start={b.startMinute}
            end={b.endMinute}
            onStart={(startMinute) => patch(i, { startMinute })}
            onEnd={(endMinute) => patch(i, { endMinute })}
            aside={
              <NumberField
                key={b.price}
                label={t("settings.price")}
                prefix={cur}
                suffix="/kWh"
                value={b.price}
                onCommit={(v) => patch(i, { price: v ?? 0 })}
              />
            }
          />
          <div className="flex items-center justify-between">
            <Toggles
              labels={DAYS[c.language]}
              value={b.days}
              onChange={(days) => patch(i, { days })}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("energy.bands.remove")}
              onClick={() => set(bands.filter((_, j) => j !== i))}
              className="-mr-2 shrink-0 text-muted"
            >
              <Trash2 />
            </Button>
          </div>
        </div>
      ))}
    </>
  );
}

/** The price the decisions use right now, beside the price heading. */
function PriceNow({ cur }: { cur: string }) {
  const t = useT();
  const locale = useLocale();
  const price = useApp((s) => s.status?.energyPrice);
  const held = useApp((s) => s.status?.held);
  if (price == null) return null;
  return (
    <span className={cx("num", held === "unprofitable" && "text-warn")}>
      {t("energy.now", {
        p: `${cur} ${price.toLocaleString(locale, { maximumFractionDigits: 3, minimumFractionDigits: 2 })}`,
      })}
      {held === "unprofitable" && ` · ${t("held.unprofitable")}`}
    </span>
  );
}
