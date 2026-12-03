import { NativeTabs } from "expo-router/native-tabs";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { useColors } from "@/lib/theme";

export default function TabsLayout() {
  const t = useT();
  const c = useColors();
  // Warnings and errors the user hasn't looked at yet.
  const unseen = useApp((s) => s.events.filter((e) => e.id > s.seenEvent && e.level !== "info").length);
  return (
    <NativeTabs tintColor={c.accent} labelStyle={{ color: c.muted }}>
      <NativeTabs.Trigger name="home">
        <NativeTabs.Trigger.Label>{t("tab.home")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "server.rack", selected: "server.rack" }} md="dns" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="alerts">
        <NativeTabs.Trigger.Label>{t("tab.alerts")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "bell", selected: "bell.fill" }} md="notifications" />
        {unseen > 0 ? <NativeTabs.Trigger.Badge>{unseen > 9 ? "9+" : String(unseen)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>{t("tab.settings")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
