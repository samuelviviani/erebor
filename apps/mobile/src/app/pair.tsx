import { CameraView, useCameraPermissions } from "expo-camera";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Button, Txt } from "@/components/ui";
import { fleet, nativeAvailable, setDemo } from "@/lib/api";
import { groupCode, pairingCode } from "@/lib/format";
import { errorText, useLang, useT } from "@/lib/i18n";
import { sharePushToken } from "@/lib/push";
import { useApp } from "@/lib/store";
import { radius, space, useColors } from "@/lib/theme";
import { Camera, Link, ScanQrCode, Sparkles } from "lucide-react-native";

export default function Pair() {
  const t = useT();
  const lang = useLang();
  const c = useColors();
  const { mode, setMode, refresh } = useApp();
  // Opened from the desktop's QR with the phone camera: erebor://pair?code=…
  const { code: linked } = useLocalSearchParams<{ code?: string }>();
  const [text, setText] = useState(() => groupCode(pairingCode(linked ?? "") ?? ""));
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);

  // Expo Go has no Rust controller (and Android has none yet): only the demo can "pair".
  const blocked = mode !== "demo" && !nativeAvailable;
  const expoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
  const code = pairingCode(text);

  const submit = async (value: string) => {
    const c = pairingCode(value);
    if (!c) return setError(errorText(lang, "pairing_code_invalid"));
    setBusy(true);
    setError(null);
    try {
      if (mode !== "demo") setDemo(false);
      await fleet.pair(c);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (mode !== "demo") {
        await setMode("real");
        sharePushToken();
      }
      else await refresh();
      // Opened from the camera (erebor://pair?code=…) there's nothing below to dismiss.
      if (router.canDismiss()) router.dismissAll();
      router.replace("/home");
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setError(errorText(lang, e));
      scanned.current = false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {blocked ? (
          <>
            <Txt tone="warn">{t(expoGo ? "pair.expo_go" : "pair.unavailable")}</Txt>
            <Button
              kind="secondary"
              icon={Sparkles}
              title={t("welcome.demo")}
              onPress={async () => {
                await setMode("demo");
                if (router.canDismiss()) router.dismissAll();
                router.replace("/home");
              }}
            />
          </>
        ) : (
          <>
            <Txt tone="muted">{t("pair.how")}</Txt>

            {scanning ? (
              permission?.granted ? (
                <CameraView
                  style={[styles.camera, { borderColor: c.border }]}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={({ data }) => {
                    if (scanned.current || !pairingCode(data)) return;
                    scanned.current = true;
                    setScanning(false);
                    setText(groupCode(pairingCode(data)!));
                    submit(data);
                  }}
                />
              ) : (
                <View style={[styles.camera, styles.center, { backgroundColor: c.surface, borderColor: c.border }]}>
                  <Txt tone="muted" style={{ textAlign: "center" }}>{t("pair.camera")}</Txt>
                  <Button kind="secondary" icon={Camera} title={t("pair.camera_allow")} onPress={requestPermission} />
                </View>
              )
            ) : (
              <Button testID="pair-scan" kind="secondary" icon={ScanQrCode} title={t("pair.scan")} onPress={() => setScanning(true)} />
            )}

            <View style={{ gap: space.sm }}>
              <Txt tone="muted" size={13} weight="600" style={{ textTransform: "uppercase", letterSpacing: 0.4 }}>{t("pair.code")}</Txt>
              <TextInput
                testID="pair-code"
                value={text}
                onChangeText={(v) => {
                  setError(null);
                  const raw = v.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 12);
                  setText(groupCode(raw));
                }}
                autoCapitalize="characters"
                autoCorrect={false}
                autoComplete="off"
                placeholder="XXXX-XXXX-XXXX"
                placeholderTextColor={c.faint}
                returnKeyType="go"
                onSubmitEditing={() => submit(text)}
                style={[styles.input, { color: c.fg, backgroundColor: c.surface, borderColor: error ? c.danger : c.border }]}
              />
              {error ? <Txt testID="pair-error" tone="danger" size={14}>{error}</Txt> : null}
            </View>

            <Button testID="pair-submit" icon={Link} title={t("pair.submit")} busy={busy} disabled={!code} onPress={() => submit(text)} />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.xl, gap: space.xl },
  camera: { height: 280, borderRadius: radius.lg, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  center: { alignItems: "center", justifyContent: "center", gap: space.md, padding: space.xl },
  input: {
    height: 56,
    borderRadius: radius.sm + 2,
    borderWidth: 1,
    paddingHorizontal: space.lg,
    fontSize: 22,
    letterSpacing: 2,
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    textAlign: "center",
  },
});
