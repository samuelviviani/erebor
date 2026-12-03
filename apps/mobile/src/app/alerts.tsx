import { router, Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { SectionList, StyleSheet, View } from "react-native";
import { Empty, Icon, Row, Segmented, Txt } from "@/components/ui";
import type { FleetEvent } from "@/lib/api";
import { ago } from "@/lib/format";
import { errorText, LOCALES, translate, useLang, useT, type Key } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { radius, space, useColors } from "@/lib/theme";
import { BellOff, Info, List, OctagonX, TriangleAlert } from "lucide-react-native";

const ICONS = {
  info: { icon: Info, tone: "accent" },
  warning: { icon: TriangleAlert, tone: "warn" },
  error: { icon: OctagonX, tone: "danger" },
} as const;

const DAY = 86400;

export default function Alerts() {
  const t = useT();
  const lang = useLang();
  const c = useColors();
  const events = useApp((s) => s.events);
  const markSeen = useApp((s) => s.markSeen);
  const [filter, setFilter] = useState<"all" | "problems">("all");
  useFocusEffect(useCallback(() => markSeen(), [markSeen, events]));

  // Grouped by day like Notification Center: today, yesterday, then the date.
  const today = new Date().setHours(0, 0, 0, 0) / 1000;
  const label = (ts: number) =>
    ts >= today ? t("alerts.today") : ts >= today - DAY ? t("alerts.yesterday") : new Date(ts * 1000).toLocaleDateString(LOCALES[lang], { weekday: "long", day: "numeric", month: "long" });
  const sections: { title: string; data: FleetEvent[] }[] = [];
  for (const e of events.filter((x) => filter === "all" || x.level !== "info")) {
    const title = label(e.ts);
    if (sections.at(-1)?.title !== title) sections.push({ title, data: [] });
    sections.at(-1)!.data.push(e);
  }

  return (
    <>
      <Stack.Screen options={{ title: t("alerts.title") }} />
      <SectionList
        contentInsetAdjustmentBehavior="automatic"
        sections={sections}
        keyExtractor={(e) => String(e.id)}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View style={{ padding: space.lg, paddingBottom: space.sm }}>
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: t("alerts.all"), icon: List },
                { value: "problems", label: t("alerts.problems"), icon: TriangleAlert },
              ]}
            />
          </View>
        }
        renderSectionHeader={({ section }) => (
          <Txt tone="muted" size={13} style={{ textTransform: "uppercase", marginTop: space.lg, marginBottom: 7, marginHorizontal: space.xl + space.sm }}>{section.title}</Txt>
        )}
        renderItem={({ item, index, section }) => (
          <View
            style={{
              marginHorizontal: space.lg,
              backgroundColor: c.surface,
              overflow: "hidden",
              borderTopLeftRadius: index === 0 ? radius.md : 0,
              borderTopRightRadius: index === 0 ? radius.md : 0,
              borderBottomLeftRadius: index === section.data.length - 1 ? radius.md : 0,
              borderBottomRightRadius: index === section.data.length - 1 ? radius.md : 0,
            }}>
            <Item e={item} last={index === section.data.length - 1} />
          </View>
        )}
        ListEmptyComponent={<Empty icon={BellOff} title={t("alerts.empty")} body={t("alerts.empty_body")} />}
        contentContainerStyle={{ paddingBottom: 48 }}
      />
    </>
  );
}

function Item({ e, last }: { e: FleetEvent; last: boolean }) {
  const lang = useLang();
  const t = useT();
  const known = useApp((s) => !!e.deviceId && !!s.list?.devices.some((d) => d.id === e.deviceId));
  const key = `fleet.ev.${e.code}`;
  const title = translate(lang, key) === key ? e.code : translate(lang, key as Key);
  const i = ICONS[e.level];
  const when = ago(e.ts);
  return (
    <Row
      left={<Icon icon={i.icon} tone={i.tone} size={22} />}
      label={<Txt weight="600" size={15}>{title}</Txt>}
      sub={[e.deviceName, e.detail && errorText(lang, e.detail)].filter(Boolean).join(" · ") || undefined}
      value={<Txt tone="faint" size={13} style={styles.when}>{when === "now" ? t("now") : when}</Txt>}
      chevron={known}
      onPress={known ? () => router.push({ pathname: "/home/[id]", params: { id: e.deviceId! } }) : undefined}
      last={last}
    />
  );
}

const styles = StyleSheet.create({
  when: { alignSelf: "flex-start" },
});
