// Commands that change a real computer: a confirmation when it matters (start, stop,
// coin, removal), then Face ID / fingerprint when enabled, then haptic feedback for the
// outcome. A successful Face ID covers the next minute, so a few settings in a row don't
// ask every time. Limits are enforced by the computer (AppConfig::validate), not here.
import * as Haptics from "expo-haptics";
import * as LocalAuthentication from "expo-local-authentication";
import { Alert, Platform } from "react-native";
import { errorText, useLang, translate } from "./i18n";
import { useApp } from "./store";

const GRACE_MS = 60_000;
let trustedUntil = 0;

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
  if (Date.now() < trustedUntil) return true;
  if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return true;
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: cancel });
  if (r.success) trustedUntil = Date.now() + GRACE_MS;
  return r.success;
}

export interface CommandOpts {
  /** The question asked first; without it (a switch, a stepper) the change just happens. */
  title?: string;
  body?: string;
  /** Label of the confirming button (default "Confirm"). */
  ok?: string;
  destructive?: boolean;
  run: () => Promise<unknown>;
}

export function useCommand() {
  const lang = useLang();
  const { mode, prefs, refresh } = useApp();
  return async (opts: CommandOpts): Promise<boolean> => {
    const t = (k: Parameters<typeof translate>[1]) => translate(lang, k);
    if (opts.title && !(await confirm(opts.title, opts.body, opts.ok ?? t("confirm.ok"), t("confirm.cancel"), !!opts.destructive))) return false;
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

/** A light tick for selections (segments, chart scrubbing, steppers). */
export const tick = () => Haptics.selectionAsync().catch(() => {});
