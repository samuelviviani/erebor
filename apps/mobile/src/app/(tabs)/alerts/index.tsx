import { Stack, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { Empty, Icon, Txt } from "@/components/ui";
import type { FleetEvent } from "@/lib/api";
import { ago } from "@/lib/format";
import { errorText, translate, useLang, useT, type Key } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { space, useColors } from "@/lib/theme";

const ICONS = {
  info: { ios: "info.circle", md: "info", tone: "muted" },
  warning: { ios: "exclamationmark.triangle.fill", md: "warning", tone: "warn" },
  error: { ios: "xmark.octagon.fill", md: "error", tone: "danger" },
} as const;

export default function Alerts() {
  const t = useT();
  const events = useApp((s) => s.events);
  const markSeen = useApp((s) => s.markSeen);
  useFocusEffect(useCallback(() => markSeen(), [markSeen, events]));

  return (
    <>
      <Stack.Screen options={{ title: t("tab.alerts") }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        data={events}
        keyExtractor={(e) => String(e.id)}
        renderItem={({ item }) => <Item e={item} />}
        ListEmptyComponent={<Empty title={t("alerts.empty")} body={t("alerts.empty_body")} />}
        contentContainerStyle={{ paddingVertical: space.sm }}
      />
    </>
  );
}

function Item({ e }: { e: FleetEvent }) {
  const lang = useLang();
  const t = useT();
  const c = useColors();
  const key = `fleet.ev.${e.code}`;
  const title = translate(lang, key) === key ? e.code : translate(lang, key as Key);
  const i = ICONS[e.level];
  const when = ago(e.ts);
  return (
    <View style={[styles.item, { borderColor: c.border }]}>
      <Icon ios={i.ios} md={i.md} tone={i.tone} size={20} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt weight="500">{title}</Txt>
        <Txt tone="muted" size={13} numberOfLines={2}>{[e.deviceName, e.detail && errorText(lang, e.detail)].filter(Boolean).join(" · ")}</Txt>
      </View>
      <Txt tone="faint" size={13}>{when === "now" ? t("now") : when}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: "row", alignItems: "flex-start", gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
});
