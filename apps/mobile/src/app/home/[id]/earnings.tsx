import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Chart } from "@/components/Chart";
import { Card, Empty, Page, Row, Section, Segmented, Txt } from "@/components/ui";
import { pc, type StatsReport } from "@/lib/api";
import { btc, duration, hashrate, kwh, money } from "@/lib/format";
import { LOCALES, useLang, useT, type Key } from "@/lib/i18n";
import { useConfig, useDevice, usePoll } from "@/lib/live";
import { space, useColors } from "@/lib/theme";
import { BadgeCheck, ChartColumn, Clock, Gauge, Thermometer, TrendingUp } from "lucide-react-native";

const RANGES = { day: 86400, week: 7 * 86400, month: 30 * 86400, year: 365 * 86400 } as const;
type Range = keyof typeof RANGES;

/** First second of the month `back` months ago, local time. */
function monthStart(back: number) {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime() / 1000;
}

/** What a computer has earned: mined − electricity = net, per period and per month. */
export default function Earnings() {
  const t = useT();
  const c = useColors();
  const locale = LOCALES[useLang()];
  const { id } = useDevice();
  const cur = useConfig(id).cfg?.energy.currency ?? "EUR";
  const [range, setRange] = useState<Range>("week");
  const [metric, setMetric] = useState<"net" | "hash" | "temp">("net");
  const r = usePoll(() => pc.stats(id, RANGES[range]), 60_000, `${id}:${range}`).data;
  const [months, setMonths] = useState<{ start: number; r: StatsReport }[]>([]);

  useEffect(() => {
    // This month and the five before it, each from its first day to the next one's.
    const now = Date.now() / 1000;
    Promise.all(
      [0, 1, 2, 3, 4, 5].map(async (back) => {
        const start = monthStart(back);
        const end = back === 0 ? now : monthStart(back - 1);
        return { start, r: await pc.stats(id, Math.max(60, end - start), end) };
      }),
    ).then((m) => setMonths(m.filter((x) => x.r.earnings.miningSecs > 0)), () => {});
  }, [id]);

  const eur = (v: number | null | undefined) => money(v, cur, locale);
  const e = r?.earnings;
  const pts = r?.series ?? [];
  // The period's average price and tariff turn the per-bucket amounts into a running net.
  const price = e && e.netValue != null && e.netBtc > 0 ? e.netValue / e.netBtc : null;
  const tariff = e && e.energyCost != null && e.energyKwh ? e.energyCost / e.energyKwh : null;
  let mined = 0;
  let used = 0;
  const net = pts.map((p) => {
    mined += p.userBtc;
    used += (p.energyWh ?? 0) / 1000;
    return price != null ? mined * price - (tariff != null ? used * tariff : 0) : null;
  });
  const series = metric === "net" ? net : metric === "hash" ? pts.map((p) => p.hashrate) : pts.map((p) => p.tempC);
  const shares = r ? r.hash.accepted + r.hash.rejected : 0;

  return (
    <Page title={t("nav.earnings")}>
      <Segmented
        value={range}
        onChange={setRange}
        options={(Object.keys(RANGES) as Range[]).map((k) => ({ value: k, label: t(`earn.range.${k}`) }))}
      />
      {!r ? (
        <ActivityIndicator />
      ) : !e || e.miningSecs <= 0 ? (
        <Empty icon={ChartColumn} title={t("earn.empty")} />
      ) : (
        <>
          <Card>
            <Term label={t("earn.mined")} value={e.netValue != null ? eur(e.netValue) : btc(e.netBtc)} sub={e.netBtc > 0 ? btc(e.netBtc) : undefined} />
            <Term label={`− ${t("earn.power")}`} value={eur(e.energyCost)} sub={e.energyKwh != null ? `${kwh(e.energyKwh)} · ${t(`earn.source.${e.energySource}`)}` : undefined} />
            <View style={{ height: 1, backgroundColor: c.border }} />
            <Term big label={`= ${t("earn.net")}`} value={eur(e.netProfit)} tone={e.netProfit == null ? "fg" : e.netProfit >= 0 ? "go" : "stop"} sub={e.netProfit == null ? t("detail.no_price") : undefined} />
          </Card>
          <Section>
            <Row icon={{ icon: Clock, color: "blue" }} label={t("earn.time")} value={duration(e.miningSecs)} />
            <Row icon={{ icon: Gauge, color: "green" }} label={t("earn.avg_speed")} value={hashrate(r.hash.avg)} sub={t("earn.max_speed", { v: hashrate(r.hash.max) })} />
            <Row
              icon={{ icon: BadgeCheck, color: "teal" }}
              label={t("detail.shares")}
              value={r.hash.accepted.toLocaleString(locale)}
              sub={shares ? t("earn.rejected", { p: ((r.hash.rejected / shares) * 100).toFixed(1) }) : undefined}
              last
            />
          </Section>
          <Card>
            <Segmented
              value={metric}
              onChange={setMetric}
              options={[
                { value: "net", label: t("earn.chart.net"), icon: TrendingUp },
                { value: "hash", label: t("detail.chart.hashrate"), icon: Gauge },
                { value: "temp", label: t("detail.chart.temp"), icon: Thermometer },
              ]}
            />
            <Chart
              key={`${metric}${range}`}
              points={series}
              ts={pts.map((p) => p.ts)}
              locale={locale}
              color={metric === "net" ? c.go : metric === "hash" ? c.accent : c.danger}
              format={metric === "net" ? eur : metric === "hash" ? hashrate : (v) => `${Math.round(v)} °C`}
            />
          </Card>
        </>
      )}

      {months.length ? (
        <Section title={t("earn.months")} footer={t("earn.months_hint")}>
          {months.map(({ start, r: m }, i) => (
            <Row
              key={start}
              label={<Txt style={{ textTransform: "capitalize" }}>{new Date(start * 1000).toLocaleDateString(locale, { month: "long", year: "numeric" })}</Txt>}
              sub={`${duration(m.earnings.miningSecs)} · ${t("earn.mined")} ${m.earnings.netValue != null ? eur(m.earnings.netValue) : btc(m.earnings.netBtc)} · ${t("earn.power")} ${eur(m.earnings.energyCost)}`}
              value={<Txt weight="600" tone={m.earnings.netProfit == null ? "fg" : m.earnings.netProfit >= 0 ? "go" : "stop"}>{eur(m.earnings.netProfit)}</Txt>}
              last={i === months.length - 1}
            />
          ))}
        </Section>
      ) : null}

      {r?.sessions.length ? (
        <Section title={t("earn.sessions")}>
          {r.sessions.slice(0, 20).map((s, i, all) => {
            const k = `earn.end.${s.endReason}` as Key;
            return (
              <Row
                key={s.id}
                label={new Date(s.started * 1000).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                sub={[s.miner, s.ended ? (s.endReason ? (t(k) === k ? s.endReason.replaceAll("_", " ") : t(k)) : null) : t("earn.running")].filter(Boolean).join(" · ")}
                value={s.ended ? duration(s.ended - s.started) : <Txt tone="go">{t("earn.running")}</Txt>}
                last={i === all.length - 1}
              />
            );
          })}
        </Section>
      ) : null}
    </Page>
  );
}

function Term({ label, value, sub, tone = "fg", big }: { label: string; value: string; sub?: string; tone?: "fg" | "go" | "stop"; big?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: space.md }}>
      <Txt tone="muted" size={15} style={{ flex: 1 }}>{label}</Txt>
      <View style={{ alignItems: "flex-end" }}>
        <Txt size={big ? 28 : 20} weight={big ? "700" : "600"} rounded tone={tone}>{value}</Txt>
        {sub ? <Txt tone="faint" size={12}>{sub}</Txt> : null}
      </View>
    </View>
  );
}
