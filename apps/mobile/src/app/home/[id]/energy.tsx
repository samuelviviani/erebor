import { ActivityIndicator, View } from "react-native";
import { Days, NumberRow, TextRow } from "@/components/rows";
import { Button, Page, Row, Section, Stepper, SwitchRow, Txt } from "@/components/ui";
import type { AppConfig, PriceBand } from "@/lib/api";
import { hhmm, money } from "@/lib/format";
import { LOCALES, useLang, useT } from "@/lib/i18n";
import { useConfig, useDevice, useStatus } from "@/lib/live";
import { space } from "@/lib/theme";
import { CalendarClock, Flame, MousePointer2, Plus, Sun, ThermometerSun, Trash2, TrendingDown, Zap } from "lucide-react-native";

const HALF_HOUR = 30;
const wrap = (m: number) => (m + 1440) % 1440;

interface Source {
  enabled: boolean;
  url: string;
  token: string;
  field: string;
}
type Solar = Source & { exportPositive: boolean; feedInPrice: number };
type Thermostat = Source & { onBelowC: number; offAboveC: number };

/** Electricity and every rule about when mining is worth it. */
export default function Energy() {
  const t = useT();
  const lang = useLang();
  const locale = LOCALES[lang];
  const { id } = useDevice();
  const { cfg, save } = useConfig(id);
  const s = useStatus(id).data;
  if (!cfg) return <Page title={t("nav.energy")}><ActivityIndicator /></Page>;

  const e = cfg.energy;
  const cur = e.currency;
  const days = t("days").split(",");
  const months = t("months").split(",");
  const setE = (p: Partial<AppConfig["energy"]>) => save((c) => ({ ...c, energy: { ...c.energy, ...p } }));
  const setS = (p: Partial<AppConfig["schedule"]>) => save((c) => ({ ...c, schedule: { ...c.schedule, ...p } }));
  const bands = e.bands;
  const setBand = (i: number, p: Partial<PriceBand>) => setE({ bands: bands.map((b, j) => (j === i ? { ...b, ...p } : b)) });
  const solar = e.solar as Solar | undefined;
  const thermo = e.thermostat as Thermostat | undefined;
  const setSolar = (p: Partial<Solar>) => save((c) => ({ ...c, energy: { ...c.energy, solar: { ...(c.energy.solar as Solar), ...p } } }));
  const setThermo = (p: Partial<Thermostat>) => save((c) => ({ ...c, energy: { ...c.energy, thermostat: { ...(c.energy.thermostat as Thermostat), ...p } } }));
  const overnight = (a: number, b: number) => (b <= a && a !== b ? t("energy.overnight", { t: hhmm(b) }) : undefined);
  const time = (label: string, v: number, set: (m: number) => void, last = false) => (
    <Row label={label} last={last} right={<Stepper label={label} value={v} min={-1440} max={2880} step={HALF_HOUR} format={(m) => hhmm(wrap(m))} onChange={(m) => set(wrap(m))} />} />
  );

  return (
    <Page title={t("nav.energy")}>
      <Section
        title={t("energy.price")}
        right={s?.energyPrice != null ? <Txt tone="muted" size={13}>{t("energy.now", { p: money(s.energyPrice, cur, locale) })}</Txt> : undefined}
        footer={t("energy.price_hint")}>
        <NumberRow testID="price" label={t("detail.price")} icon={{ icon: Zap, color: "green" }} locale={locale} value={e.pricePerKwh} unit={`${cur}/kWh`} placeholder="0,25" onCommit={(v) => setE({ pricePerKwh: v })} last />
      </Section>

      <Section title={t("energy.bands")} footer={t("energy.bands_hint")}>
        {bands.map((b, i) => (
          <View key={i}>
            <Row label={<Txt weight="600">{t("energy.band", { n: i + 1 })}</Txt>} sub={overnight(b.startMinute, b.endMinute)} right={<Button small kind="danger" icon={Trash2} title={t("energy.remove")} onPress={() => setE({ bands: bands.filter((_, j) => j !== i) })} />} />
            {time(t("energy.from"), b.startMinute, (m) => setBand(i, { startMinute: m }))}
            {time(t("energy.to"), b.endMinute, (m) => setBand(i, { endMinute: m }))}
            <Days labels={days} value={b.days} onChange={(d) => setBand(i, { days: d })} />
            <NumberRow label={t("detail.price")} locale={locale} value={b.price} unit={`${cur}/kWh`} onCommit={(v) => setBand(i, { price: v ?? 0 })} />
          </View>
        ))}
        <Row
          icon={{ icon: Plus, color: "blue" }}
          label={t("energy.add_band")}
          tone="accent"
          last
          onPress={() => setE({ bands: [...bands, { startMinute: 19 * 60, endMinute: 8 * 60, days: Array(7).fill(true), price: e.pricePerKwh ?? 0 }] })}
        />
      </Section>

      <Section title={t("energy.when")}>
        <SwitchRow
          icon={{ icon: TrendingDown, color: "pink" }}
          label={t("energy.unprofitable")}
          sub={t("energy.unprofitable_hint")}
          value={e.stopIfUnprofitable}
          onChange={(v) => setE({ stopIfUnprofitable: v })}
        />
        {e.stopIfUnprofitable ? <NumberRow label={t("energy.min_profit")} locale={locale} value={e.minProfitPerDay} unit={t("energy.per_day", { c: cur })} onCommit={(v) => setE({ minProfitPerDay: v ?? 0 })} /> : null}
        <SwitchRow icon={{ icon: CalendarClock, color: "orange" }} label={t("energy.schedule")} sub={t("energy.schedule_hint")} value={cfg.schedule.enabled} onChange={(v) => setS({ enabled: v })} />
        {cfg.schedule.enabled ? (
          <>
            {time(t("energy.from"), cfg.schedule.startMinute, (m) => setS({ startMinute: m }))}
            {time(t("energy.to"), cfg.schedule.endMinute, (m) => setS({ endMinute: m }))}
            <Days labels={days} value={cfg.schedule.days} onChange={(d) => setS({ days: d })} />
          </>
        ) : null}
        <SwitchRow
          icon={{ icon: MousePointer2, color: "teal" }}
          label={t("energy.idle")}
          sub={t("energy.idle_hint")}
          value={cfg.performance.idleMinutes != null}
          last={cfg.performance.idleMinutes == null}
          onChange={(v) => save((c) => ({ ...c, performance: { ...c.performance, idleMinutes: v ? 5 : null } }))}
        />
        {cfg.performance.idleMinutes != null ? (
          <Row
            label={t("energy.idle_after")}
            last
            right={<Stepper label={t("energy.idle_after")} value={cfg.performance.idleMinutes} min={1} max={240} step={1} format={(v) => `${v} min`} onChange={(v) => save((c) => ({ ...c, performance: { ...c.performance, idleMinutes: v } }))} />}
          />
        ) : null}
      </Section>

      <Section title={t("energy.heating")} footer={t("energy.heating_hint")}>
        <Row
          icon={{ icon: Flame, color: "red" }}
          label={t("energy.heating_credit")}
          right={<Stepper label={t("energy.heating_credit")} value={e.heatingCreditPercent} min={0} max={100} step={10} format={(v) => `${v}%`} onChange={(v) => setE({ heatingCreditPercent: v })} />}
        />
        <Days labels={months} short={3} value={e.heatingMonths} onChange={(m) => setE({ heatingMonths: m })} />
      </Section>

      {solar ? (
        <Section title={t("energy.solar")} footer={t("energy.solar_hint")}>
          <SwitchRow icon={{ icon: Sun, color: "yellow" }} label={t("energy.solar_on")} value={solar.enabled} last={!solar.enabled} onChange={(v) => setSolar({ enabled: v })} />
          {solar.enabled ? (
            <>
              <TextRow wide label={t("energy.url")} value={solar.url} placeholder="http://192.168.1.20/api" keyboard="url" onCommit={(v) => setSolar({ url: v })} />
              <TextRow label={t("energy.token")} value={solar.token} secure onCommit={(v) => setSolar({ token: v })} />
              <TextRow label={t("energy.field")} value={solar.field} placeholder="grid_power" onCommit={(v) => setSolar({ field: v })} />
              <SwitchRow label={t("energy.export_positive")} value={solar.exportPositive} onChange={(v) => setSolar({ exportPositive: v })} />
              <NumberRow label={t("energy.feed_in")} locale={locale} value={solar.feedInPrice} unit={`${cur}/kWh`} last onCommit={(v) => setSolar({ feedInPrice: v ?? 0 })} />
            </>
          ) : null}
        </Section>
      ) : null}

      {thermo ? (
        <Section title={t("energy.thermostat")} footer={t("energy.thermostat_hint")}>
          <SwitchRow icon={{ icon: ThermometerSun, color: "orange" }} label={t("energy.thermostat_on")} value={thermo.enabled} last={!thermo.enabled} onChange={(v) => setThermo({ enabled: v })} />
          {thermo.enabled ? (
            <>
              <TextRow wide label={t("energy.url")} value={thermo.url} keyboard="url" onCommit={(v) => setThermo({ url: v })} />
              <TextRow label={t("energy.token")} value={thermo.token} secure onCommit={(v) => setThermo({ token: v })} />
              <TextRow label={t("energy.field")} value={thermo.field} placeholder="state" onCommit={(v) => setThermo({ field: v })} />
              <Row label={t("energy.on_below")} right={<Stepper value={thermo.onBelowC} min={5} max={30} step={0.5} format={(v) => `${v} °C`} onChange={(v) => setThermo({ onBelowC: v })} />} />
              <Row label={t("energy.off_above")} last right={<Stepper value={thermo.offAboveC} min={5} max={35} step={0.5} format={(v) => `${v} °C`} onChange={(v) => setThermo({ offAboveC: v })} />} />
            </>
          ) : null}
        </Section>
      ) : null}
      <View style={{ height: space.sm }} />
    </Page>
  );
}
