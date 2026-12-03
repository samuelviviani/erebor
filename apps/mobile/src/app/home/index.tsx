import { router, Stack } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Chart } from "@/components/Chart";
import { DeviceAvatar } from "@/components/CoinIcon";
import { choose } from "@/components/Sheet";
import { Appear, Button, Card, Empty, Icon, Row, Section, Segmented, Stat, tempTone, Ticker, Txt } from "@/components/ui";
import { fleet, type DeviceRow, type FleetList } from "@/lib/api";
import { useCommand } from "@/lib/command";
import { ago, hashrate, money, temp, watts } from "@/lib/format";
import { errorText, LOCALES, useLang, useT } from "@/lib/i18n";
import { usePoll } from "@/lib/live";
import { useApp } from "@/lib/store";
import { radius, space, useColors } from "@/lib/theme";
import { Bell as BellIcon, BellDot, CircleCheck, CirclePlus, Gauge, Monitor, Play, Scale, ScanQrCode, Settings, Sparkles, Square, TrendingUp, WifiOff, Zap } from "lucide-react-native";

const MONTH_DAYS = 30;

export default function Home() {
  const t = useT();
  const lang = useLang();
  const c = useColors();
  const run = useCommand();
  const { list, error, mode, refresh, setMode } = useApp();
  const [pulling, setPulling] = useState(false);

  const onRefresh = async () => {
    setPulling(true);
    await refresh();
    setPulling(false);
  };

  // Start or stop every computer that can, after one confirmation.
  const all = async () => {
    const pcs = (list?.devices ?? []).filter((d) => d.conn === "online");
    const i = await choose(undefined, [{ label: t("home.start_all"), icon: Play }, { label: t("home.stop_all"), icon: Square, destructive: true }], t("confirm.cancel"));
    if (i == null) return;
    const action = i === 0 ? "start" : "stop";
    const ids = pcs.filter((d) => d.actions[action].supported).map((d) => d.id);
    if (!ids.length) return;
    await run({
      title: t(i === 0 ? "confirm.start_all" : "confirm.stop_all", { n: ids.length }),
      destructive: action === "stop",
      run: async () => {
        const failed = (await fleet.mining(ids, action)).filter((r) => r.state === "failed");
        if (failed.length) throw failed.map((r) => `${r.name}: ${errorText(lang, r.error)}`).join("\n");
      },
    });
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={c.muted} />}>
      <Stack.Screen
        options={{
          headerLeft: () => (
            <Pressable testID="home-settings" accessibilityRole="button" accessibilityLabel={t("settings.title")} onPress={() => router.push("/settings")} hitSlop={12} style={styles.headerButton}>
              <Icon icon={Settings} size={22} tone="accent" />
            </Pressable>
          ),
          headerRight: () => <Bell />,
        }}
      />

      {mode === "demo" ? (
        <View style={[styles.banner, { backgroundColor: c.accentSoft }]}>
          <Icon icon={Sparkles} size={16} tone="accent" />
          <Txt tone="accent" size={15} style={{ flex: 1 }}>{t("home.demo")}</Txt>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={async () => {
              await setMode(null);
              router.replace("/welcome");
            }}>
            <Txt tone="accent" size={15} weight="600">{t("home.demo_exit")}</Txt>
          </Pressable>
        </View>
      ) : null}

      {!list ? (
        error ? (
          <Empty icon={WifiOff} title={t("home.unreachable")} body={errorText(lang, error)} />
        ) : (
          <ActivityIndicator style={{ marginTop: 64 }} />
        )
      ) : list.devices.length === 0 ? (
        <Empty icon={Monitor} title={t("home.empty")} body={t("home.empty_body")}>
          <View style={{ marginTop: space.md, alignSelf: "stretch" }}>
            <Button icon={ScanQrCode} title={t("welcome.pair")} onPress={() => router.push("/pair")} />
          </View>
        </Empty>
      ) : (
        <Overview list={list} all={all} />
      )}
      {list && error ? <Txt tone="warn" size={13} center>{errorText(lang, error)}</Txt> : null}
    </ScrollView>
  );
}

function Overview({ list, all }: { list: FleetList; all: () => void }) {
  const t = useT();
  const locale = LOCALES[useLang()];
  const c = useColors();
  const o = list.overview;
  const m = o.money[0];
  const cur = m?.currency ?? "EUR";
  const net = m?.netDay ?? null;
  const eur = (v: number | null) => money(v, cur, locale);
  // What a kWh may cost before mining stops paying: revenue over the energy it takes.
  const kwhDay = (o.powerW * 24) / 1000;
  const breakeven = m?.revenueDay != null && kwhDay > 0 && o.mining > 0 ? m.revenueDay / kwhDay : null;
  const margin = m?.revenueDay && net != null ? (net / m.revenueDay) * 100 : null;

  return (
    <>
      <Appear i={0}>
        <Card style={{ gap: space.xs, paddingBottom: space.md }}>
          <Txt tone="muted" size={15} weight="500">{t("home.net")}</Txt>
          <Ticker testID="home-net" value={net} format={eur} size={44} weight="700" rounded tone={net == null ? "fg" : net >= 0 ? "go" : "stop"} />
          <Txt tone="muted" size={15}>
            {net != null ? t("home.month", { v: eur(net * MONTH_DAYS) }) : t("home.no_price")}
          </Txt>
          <FleetChart />
          <View style={[styles.split, { borderColor: c.border }]}>
            <Split label={t("home.revenue")} value={eur(m?.revenueDay ?? null)} />
            <Txt tone="faint" size={20}>−</Txt>
            <Split label={t("home.cost")} value={eur(m?.costDay ?? null)} />
            <Txt tone="faint" size={20}>=</Txt>
            <Split label={t("home.margin")} value={margin == null ? "—" : `${Math.round(margin)}%`} tone={margin == null ? "fg" : margin >= 0 ? "go" : "stop"} />
          </View>
        </Card>
      </Appear>

      <Appear i={1} style={styles.grid}>
        <Stat icon={{ icon: Zap, tone: "warn" }} label={t("home.power")} value={watts(o.powerW)} sub={t("home.kwh_day", { v: kwhDay.toFixed(1) })} />
        <Stat
          icon={{ icon: Scale, tone: "accent" }}
          label={t("home.breakeven")}
          value={breakeven == null ? "—" : `${money(breakeven, cur, locale)}`}
          sub={t("home.breakeven_sub")}
        />
      </Appear>
      <Appear i={2} style={styles.grid}>
        <Stat icon={{ icon: CircleCheck, tone: "go" }} label={t("home.mining")} value={`${o.mining}/${o.total}`} sub={o.offline ? t("home.offline_n", { n: o.offline }) : t("home.all_online")} tone={o.offline ? "warn" : "fg"} />
        <Stat
          icon={{ icon: Gauge, tone: "accent" }}
          label={t("home.hashrate")}
          value={o.hashrate.length === 1 ? hashrate(o.hashrate[0].hashrate) : String(o.hashrate.length)}
          sub={o.hashrate.length === 1 ? o.hashrate[0].algo : t("home.algos")}
        />
      </Appear>

      {o.hashrate.length > 1 ? (
        <Appear i={3}>
          <Section title={t("home.hashrate")}>
            {o.hashrate.map((h, i, a) => (
              <Row key={h.algo} label={h.algo} sub={t("home.on_devices", { n: h.devices })} value={hashrate(h.hashrate)} last={i === a.length - 1} />
            ))}
          </Section>
        </Appear>
      ) : null}

      <Appear i={4}>
        <Section
          title={t("home.devices")}
          right={
            <Pressable testID="home-all" accessibilityRole="button" onPress={all} hitSlop={10}>
              <Txt tone="accent" size={15}>{t("home.all")}</Txt>
            </Pressable>
          }>
          {list.devices.map((d) => (
            <DeviceItem key={d.id} d={d} last={false} locale={locale} />
          ))}
          <Row testID="home-add" left={<Icon icon={CirclePlus} size={22} tone="accent" />} label={t("welcome.pair")} tone="accent" last onPress={() => router.push("/pair")} />
        </Section>
      </Appear>
    </>
  );
}

/** Alerts, with how many warnings are new since they were last opened. */
function Bell() {
  const t = useT();
  const c = useColors();
  const unseen = useApp((s) => s.events.filter((e) => e.id > s.seenEvent && e.level !== "info").length);
  return (
    <Pressable
      testID="home-alerts"
      accessibilityRole="button"
      accessibilityLabel={unseen ? t("alerts.unseen", { n: unseen }) : t("alerts.title")}
      onPress={() => router.push("/alerts")}
      hitSlop={12}
      style={styles.headerButton}>
      <Icon icon={unseen ? BellDot : BellIcon} size={22} tone="accent" />
      {unseen ? (
        <View style={[styles.badge, { backgroundColor: c.stop }]}>
          <Txt size={11} weight="700" tone="onAccent">{unseen > 9 ? "9+" : String(unseen)}</Txt>
        </View>
      ) : null}
    </Pressable>
  );
}

function Split({ label, value, tone = "fg" }: { label: string; value: string; tone?: "fg" | "go" | "stop" }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Txt tone="muted" size={12}>{label}</Txt>
      <Txt tone={tone} size={15} weight="600" numberOfLines={1}>{value}</Txt>
    </View>
  );
}

/** Every device together over the last day or week: net per day, power or hashrate. */
function FleetChart() {
  const t = useT();
  const c = useColors();
  const locale = LOCALES[useLang()];
  const cur = useApp((s) => s.list?.overview.money[0]?.currency ?? "EUR");
  const [metric, setMetric] = useState<"net" | "power">("net");
  const h = usePoll(() => fleet.fleetHistory(86400), 60_000, "fleet");
  const pts = h.data?.points ?? [];
  const series = pts.map((p) => (metric === "net" ? (p.revenueDay != null && p.costDay != null ? p.revenueDay - p.costDay : null) : p.powerW));
  if (series.filter((v) => v != null).length < 2) return null;
  return (
    <View style={{ gap: space.sm, marginTop: space.sm }}>
      <Chart
        points={series}
        ts={pts.map((p) => p.ts)}
        locale={locale}
        height={120}
        zero={metric === "net"}
        color={metric === "net" ? c.go : c.warn}
        format={metric === "net" ? (v) => money(v, cur, locale) : watts}
      />
      <Segmented
        value={metric}
        onChange={setMetric}
        options={[
          { value: "net", label: t("home.chart.net"), icon: TrendingUp },
          { value: "power", label: t("home.chart.power"), icon: Zap },
        ]}
      />
    </View>
  );
}

function DeviceItem({ d, last, locale }: { d: DeviceRow; last: boolean; locale: string }) {
  const t = useT();
  const online = d.conn === "online";
  const mining = online && d.mining === "mining";
  const sub = !online
    ? `${t(`fleet.conn.${d.conn}`)}${d.lastSeen ? ` · ${ago(d.lastSeen).replace("now", t("now"))}` : ""}`
    : mining
      ? [d.coin ?? d.algo, hashrate(d.hashrate), temp(d.tempC)].filter(Boolean).join(" · ")
      : `${t(`fleet.mining.${d.mining}`)} · ${watts(d.powerW)}`;
  const hot = tempTone(d.tempC, d.maxTempC) !== "fg";
  const c = useColors();
  return (
    <Row
      testID={`device-${d.name}`}
      accessibilityLabel={`${d.name}, ${sub}`}
      onPress={() => router.push({ pathname: "/home/[id]", params: { id: d.id } })}
      left={<DeviceAvatar d={d} />}
      label={<Txt weight="600" numberOfLines={1}>{d.name}</Txt>}
      sub={<Txt tone={hot ? "warn" : "muted"} size={13} numberOfLines={1}>{sub}</Txt>}
      value={
        online && d.netDay != null ? (
          <Txt size={15} weight="600" tone={d.netDay >= 0 ? "go" : "stop"}>{money(d.netDay, d.currency, locale)}</Txt>
        ) : undefined
      }
      chevron
      last={last}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: 48 },
  banner: { flexDirection: "row", alignItems: "center", padding: space.md, borderRadius: radius.md, gap: space.sm },
  grid: { flexDirection: "row", gap: space.md },
  headerButton: { paddingHorizontal: 4 },
  badge: { position: "absolute", top: -6, right: -8, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" },
  split: { flexDirection: "row", alignItems: "center", gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, marginTop: space.xs },
});
