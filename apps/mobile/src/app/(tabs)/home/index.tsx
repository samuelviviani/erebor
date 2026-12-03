import { router, Stack } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Button, Dot, Empty, Icon, Row, Section, Stat, stateTone, Txt } from "@/components/ui";
import type { DeviceRow } from "@/lib/api";
import { ago, hashrate, money, temp, watts } from "@/lib/format";
import { errorText, LOCALES, useLang, useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { radius, space, useColors } from "@/lib/theme";

export default function Home() {
  const t = useT();
  const lang = useLang();
  const c = useColors();
  const { list, error, mode, refresh, setMode } = useApp();
  const [pulling, setPulling] = useState(false);
  const locale = LOCALES[lang];

  const onRefresh = async () => {
    setPulling(true);
    await refresh();
    setPulling(false);
  };

  const m = list?.overview.money[0];
  const net = m?.netDay ?? null;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={c.muted} />}>
      <Stack.Screen
        options={{
          title: "Erebor",
          headerRight: () => (
            <Pressable testID="home-add" accessibilityRole="button" accessibilityLabel={t("welcome.pair")} onPress={() => router.push("/pair")} hitSlop={12}>
              <Icon ios="plus" md="add" size={22} tone="accent" />
            </Pressable>
          ),
        }}
      />

      {mode === "demo" ? (
        <View style={[styles.banner, { backgroundColor: c.accentSoft }]}>
          <Txt tone="accent" size={14} style={{ flex: 1 }}>{t("home.demo")}</Txt>
          <Pressable
            accessibilityRole="button"
            onPress={async () => {
              await setMode(null);
              router.replace("/welcome");
            }}>
            <Txt tone="accent" size={14} weight="600">{t("home.demo_exit")}</Txt>
          </Pressable>
        </View>
      ) : null}

      {!list ? (
        error ? (
          <Empty title={t("home.unreachable")} body={errorText(lang, error)} />
        ) : (
          <ActivityIndicator style={{ marginTop: 64 }} />
        )
      ) : list.devices.length === 0 ? (
        <Empty title={t("home.empty")} body={t("home.empty_body")}>
          <View style={{ marginTop: space.md, alignSelf: "stretch" }}>
            <Button title={t("welcome.pair")} onPress={() => router.push("/pair")} />
          </View>
        </Empty>
      ) : (
        <>
          <View style={[styles.hero, { backgroundColor: c.surface, borderColor: c.border }]}>
            <Txt tone="muted" size={14}>{t("home.net")}</Txt>
            <Txt testID="home-net" size={38} weight="700" tone={net == null ? "fg" : net >= 0 ? "go" : "stop"}>
              {money(net, m?.currency ?? "EUR", locale)}
            </Txt>
            <Txt tone="faint" size={13}>
              {t("home.revenue")} {money(m?.revenueDay, m?.currency ?? "EUR", locale)}  ·  {t("home.cost")} {money(m?.costDay, m?.currency ?? "EUR", locale)}
            </Txt>
          </View>

          <View style={styles.grid}>
            <Stat label={t("home.power")} value={watts(list.overview.powerW)} />
            <Stat label={t("home.online")} value={`${list.overview.online}/${list.overview.total}`} tone={list.overview.offline ? "warn" : "fg"} />
            <Stat label={t("home.mining")} value={String(list.overview.mining)} />
          </View>

          {list.overview.hashrate.length ? (
            <Section title={t("home.hashrate")}>
              {list.overview.hashrate.map((h, i, a) => (
                <Row key={h.algo} label={h.algo} value={hashrate(h.hashrate)} last={i === a.length - 1} />
              ))}
            </Section>
          ) : null}

          <Section title={t("home.devices")}>
            {list.devices.map((d, i, a) => (
              <DeviceItem key={d.id} d={d} last={i === a.length - 1} locale={locale} />
            ))}
          </Section>
          {error ? <Txt tone="warn" size={13} style={{ textAlign: "center" }}>{errorText(lang, error)}</Txt> : null}
        </>
      )}
    </ScrollView>
  );
}

function DeviceItem({ d, last, locale }: { d: DeviceRow; last: boolean; locale: string }) {
  const t = useT();
  const online = d.conn === "online";
  const sub = !online
    ? `${t(`fleet.conn.${d.conn}`)}${d.lastSeen ? ` · ${ago(d.lastSeen).replace("now", t("now"))}` : ""}`
    : d.mining === "mining"
      ? [d.coin ?? d.algo, hashrate(d.hashrate), temp(d.tempC)].filter(Boolean).join(" · ")
      : `${t(`fleet.mining.${d.mining}`)} · ${temp(d.tempC)}`;
  const hot = d.tempC != null && d.maxTempC != null && d.tempC >= d.maxTempC;
  return (
    <Row
      testID={`device-${d.name}`}
      onPress={() => router.push({ pathname: "/home/[id]", params: { id: d.id } })}
      left={<Dot tone={stateTone(d)} />}
      label={
        <>
          <Txt weight="600" numberOfLines={1}>{d.name}</Txt>
          <Txt tone={hot ? "warn" : "muted"} size={13} numberOfLines={1}>{sub}</Txt>
        </>
      }
      value={
        online && d.netDay != null ? (
          <Txt size={15} weight="500" tone={d.netDay >= 0 ? "go" : "stop"}>{money(d.netDay, d.currency, locale)}</Txt>
        ) : undefined
      }
      chevron
      last={last}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl, paddingBottom: 48 },
  banner: { flexDirection: "row", alignItems: "center", padding: space.md, borderRadius: radius.sm, gap: space.md },
  hero: { borderRadius: radius.lg, padding: space.xl, gap: space.xs, borderWidth: StyleSheet.hairlineWidth },
  grid: { flexDirection: "row", gap: space.sm, marginTop: -space.sm },
});
