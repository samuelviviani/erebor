// Commands that change a real computer: explicit confirmation, then Face ID / fingerprint
// when enabled, then haptic feedback for the outcome. Limits are enforced by the computer
// (AppConfig::validate), not here.
import * as Haptics from "expo-haptics";
import * as LocalAuthentication from "expo-local-authentication";
import { Alert, Platform } from "react-native";
import { errorText, useLang, translate } from "./i18n";
import { useApp } from "./store";

function confirm(title: string, body: string | undefined, ok: string, cancel: string, destructive: boolean): Promise<boolean> {
  // Alert.alert does nothing on web (browser preview): just go ahead there.
  if (Platform.OS === "web") return Promise.resolve(true);
  return new Promise((resolve) =>
    Alert.alert(title, body, [
      { text: cancel, style: "cancel", onPress: () => resolve(false) },
      { text: ok, style: destructive ? "destructive" : "default", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

/** True when the owner confirmed (or the phone has no biometrics set up: the dialog stays). */
async function authenticate(prompt: string, cancel: string): Promise<boolean> {
  if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return true;
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: cancel });
  return r.success;
}

export function useCommand() {
  const lang = useLang();
  const { mode, prefs, refresh } = useApp();
  return async (opts: { title: string; body?: string; destructive?: boolean; run: () => Promise<unknown> }): Promise<boolean> => {
    const t = (k: Parameters<typeof translate>[1]) => translate(lang, k);
    if (!(await confirm(opts.title, opts.body, t("confirm.ok"), t("confirm.cancel"), !!opts.destructive))) return false;
    // Demo devices aren't real: no need to prove who you are (and reviewers can't).
    if (mode === "real" && prefs.biometric && !(await authenticate(t("auth.prompt"), t("confirm.cancel")))) {
      Alert.alert(errorText(lang, "auth_cancelled"));
      return false;
    }
    try {
      await opts.run();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await refresh();
      return true;
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      Alert.alert(errorText(lang, e));
      return false;
    }
  };
}
