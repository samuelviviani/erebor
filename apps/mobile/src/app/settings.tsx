import Constants from "expo-constants";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Switch, View } from "react-native";
import { Bell, BellRing, KeyRound, LogOut, Monitor, Moon, ScanFace, Smartphone, Sun } from "lucide-react-native";
import { Row, Section, Segmented, SwitchRow, Txt } from "@/components/ui";
import { fleet } from "@/lib/api";
import { errorText, useLang, useT } from "@/lib/i18n";
import { disablePush, enablePush } from "@/lib/push";
import { useApp, type Prefs } from "@/lib/store";
import { space, useColors } from "@/lib/theme";

export default function Settings() {
  const t = useT();
  const c = useColors();
  const lang = useLang();
  const { prefs, setPrefs, list, mode, setMode } = useApp();
  const [pushBusy, setPushBusy] = useState(false);
  const tryIt = async (f: () => Promise<unknown>) => {
    setPushBusy(true);
    try {
      await f();
    } catch (e) {
      Alert.alert(errorText(lang, e));
    }
    setPushBusy(false);
  };
  // The test goes out from a computer, the way a real problem would.
  const tester = list?.devices.find((d) => d.conn === "online" && d.kind !== "asic");

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: t("settings.title") }} />

      <Section title={t("settings.language")}>
        <View style={styles.pad}>
          <Segmented<Prefs["lang"]>
            value={prefs.lang}
            onChange={(lang) => setPrefs({ lang })}
            options={[
              { value: "system", label: t("settings.system"), icon: Smartphone },
              { value: "it", label: "🇮🇹 Italiano" },
              { value: "en", label: "🇬🇧 English" },
            ]}
          />
        </View>
      </Section>

      <Section title={t("settings.theme")}>
        <View style={styles.pad}>
          <Segmented<Prefs["theme"]>
            value={prefs.theme}
            onChange={(theme) => setPrefs({ theme })}
            options={[
              { value: "dark", label: t("settings.dark"), icon: Moon },
              { value: "light", label: t("settings.light"), icon: Sun },
              { value: "system", label: t("settings.system"), icon: Monitor },
            ]}
          />
        </View>
      </Section>

      <Section title={t("settings.security")} footer={t("settings.biometric_hint")}>
        <SwitchRow icon={{ icon: ScanFace, color: "green" }} label={t("settings.biometric")} last value={prefs.biometric} onChange={(biometric) => setPrefs({ biometric })} />
      </Section>

      {mode === "real" ? (
        <Section title={t("settings.notifications")} footer={t("settings.push_hint")}>
          <Row
            icon={{ icon: Bell, color: "red" }}
            label={t("settings.push")}
            last={!prefs.pushToken || !tester}
            right={
              <Switch
                testID="settings-push"
                value={!!prefs.pushToken}
                disabled={pushBusy}
                onValueChange={(on) => tryIt(on ? enablePush : disablePush)}
                trackColor={{ true: c.go }}
              />
            }
          />
          {prefs.pushToken && tester ? (
            <Row icon={{ icon: BellRing, color: "blue" }} label={t("settings.push_test")} tone="accent" last onPress={() => tryIt(() => fleet.engine(tester.id, "test_notify"))} />
          ) : null}
        </Section>
      ) : null}

      {list?.identity && mode === "real" ? (
        <Section title={t("settings.identity")} footer={t("settings.identity_hint")}>
          <Row icon={{ icon: KeyRound, color: "gray" }} label={<Txt style={{ fontFamily: "Menlo" }}>{list.identity}</Txt>} last />
        </Section>
      ) : null}

      {mode === "demo" ? (
        <Section title={t("settings.demo")}>
          <Row
            testID="settings-exit-demo"
            icon={{ icon: LogOut, color: "blue" }}
            label={t("settings.exit_demo")}
            tone="accent"
            last
            onPress={async () => {
              await setMode(null);
              router.replace("/welcome");
            }}
          />
        </Section>
      ) : null}

      <Txt tone="faint" size={13} style={{ textAlign: "center" }}>
        {t("settings.about", { v: Constants.expoConfig?.version ?? "" })}
      </Txt>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl, paddingBottom: 48 },
  pad: { padding: space.md },
});
