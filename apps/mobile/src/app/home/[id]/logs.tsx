import { Stack } from "expo-router";
import { useEffect, useRef, type ComponentRef } from "react";
import { ScrollView, View } from "react-native";
import { Empty, Txt } from "@/components/ui";
import { pc } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { useDevice, usePoll } from "@/lib/live";
import { mono, radius, space, useColors } from "@/lib/theme";
import { FileText } from "lucide-react-native";

/** The miner's own output on that computer, newest at the bottom, refreshed every 5 s. */
export default function Logs() {
  const t = useT();
  const c = useColors();
  const { id } = useDevice();
  const lines = usePoll(() => pc.logs(id), 5000, id).data;
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    list.current?.scrollToEnd({ animated: false });
  }, [lines?.length]);
  return (
    <>
      <Stack.Screen options={{ title: t("nav.logs"), headerLargeTitle: false }} />
      {lines && !lines.length ? (
        <Empty icon={FileText} title={t("logs.empty")} />
      ) : (
        <ScrollView ref={list} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: space.lg }}>
          <View style={{ backgroundColor: c.surface, borderRadius: radius.md, padding: space.md, gap: 2 }}>
            {(lines ?? []).map((l, i) => (
              <Txt key={i} size={12} style={{ fontFamily: mono, lineHeight: 17 }} tone={/error|fail|reject/i.test(l) ? "danger" : /accepted/i.test(l) ? "muted" : "fg"}>
                {l}
              </Txt>
            ))}
          </View>
        </ScrollView>
      )}
    </>
  );
}
