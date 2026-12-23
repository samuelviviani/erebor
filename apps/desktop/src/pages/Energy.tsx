import { Plus, X } from "lucide-react";
import { useLiveConfig } from "../components/LiveConfig";
import { PriceHours } from "../components/ComputerFigures";
import { SolarRows } from "../components/EnergySensors";
import { DAYS, Group, Item, NumberField, type Props, TimeRange, Toggles } from "../components/rows";
import { Button, cx } from "../components/ui";
import { type PriceBand } from "../lib/api";
import { useLocale, useT } from "../lib/i18n";
import { useApp } from "../lib/store";

/** What electricity costs: prices, solar panels, heat. */
export default function Energy() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const status = useApp((s) => s.status);
  const cur = c.energy.currency === "USD" ? "$" : "€";

  return (
    <Group title={t("section.energy")} help="power" aside={<PriceNow cur={cur} />}>
      {(c.energy.pricePerKwh != null || c.energy.bands.length > 0) && (
        <div className="py-4">
          <PriceHours c={c} status={status} className="h-28" />
        </div>
      )}
      <Item label={t("settings.price.short")} hint={t("settings.price.hint")}>
        <NumberField
          label={t("settings.price")}
          prefix={cur}
          suffix="/kWh"
          placeholder="0,25"
          value={c.energy.pricePerKwh}
          onCommit={(pricePerKwh) => save({ ...c, energy: { ...c.energy, pricePerKwh } })}
        />
      </Item>
      <Bands c={c} save={save} cur={cur} />
      <SolarRows c={c} save={save} cur={cur} />
    </Group>
  );
}

/** Time-of-day prices copied from the user's bill: one block per band, its fields labelled. */
function Bands({ c, save, cur }: Props & { cur: string }) {
  const t = useT();
  const bands = c.energy.bands;
  const set = (next: PriceBand[]) => save({ ...c, energy: { ...c.energy, bands: next } });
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
                startMinute: 19 * 60,
                endMinute: 8 * 60,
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
          key={`${i}-${b.startMinute}-${b.endMinute}-${b.price}`}
          role="group"
          aria-label={t("energy.band", { n: i + 1 })}
          className="space-y-3 py-4"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <TimeRange
              start={b.startMinute}
              end={b.endMinute}
              onStart={(startMinute) => patch(i, { startMinute })}
              onEnd={(endMinute) => patch(i, { endMinute })}
            />
            <span className="ml-auto">
              <NumberField
                label={t("settings.price")}
                prefix={cur}
                suffix="/kWh"
                value={b.price}
                onCommit={(v) => patch(i, { price: v ?? 0 })}
              />
            </span>
          </div>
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
              <X />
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
