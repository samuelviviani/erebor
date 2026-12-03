import { router } from "expo-router";
import { Image, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Txt } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { space, useColors } from "@/lib/theme";
import { ScanQrCode, Sparkles } from "lucide-react-native";

export default function Welcome() {
  const t = useT();
  const c = useColors();
  const setMode = useApp((s) => s.setMode);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: c.bg }]}>
      <View style={styles.hero}>
        <Image source={require("@/assets/images/splash-icon.png")} style={styles.logo} accessibilityIgnoresInvertColors />
        <Txt size={34} weight="700">Erebor</Txt>
        <Txt size={20} weight="600" style={styles.center}>{t("welcome.tagline")}</Txt>
        <Txt tone="muted" style={styles.center}>{t("welcome.body")}</Txt>
      </View>
      <View style={{ gap: space.md }}>
        <Button testID="welcome-pair" icon={ScanQrCode} title={t("welcome.pair")} onPress={() => router.push("/pair")} />
        <Button
          testID="welcome-demo"
          kind="secondary"
          icon={Sparkles}
          title={t("welcome.demo")}
          onPress={async () => {
            await setMode("demo");
            router.replace("/home");
          }}
        />
        <Txt tone="faint" size={13} style={styles.center}>{t("welcome.private")}</Txt>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: space.xl, justifyContent: "space-between" },
  hero: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md },
  logo: { width: 112, height: 112, marginBottom: space.sm },
  center: { textAlign: "center" },
});
