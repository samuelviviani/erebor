// Push notifications: each paired computer pushes its own problems to this phone through
// Expo's push service (notify::expo in the core), the same short texts as the desktop notifications, at
// most once per problem every 10 minutes and never in its quiet hours. No server of ours.
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { fleet } from "./api";
import { useApp } from "./store";

// Shown also while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** Ask permission, get the token, give it to every paired computer. Error codes as strings. */
export async function enablePush(): Promise<void> {
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  if (!projectId) throw "push_unconfigured";
  const { granted } = await Notifications.requestPermissionsAsync();
  if (!granted) throw "push_denied";
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  await handOut(data);
  useApp.getState().setPrefs({ pushToken: data });
}

export async function disablePush(): Promise<void> {
  await fleet.push(null);
  useApp.getState().setPrefs({ pushToken: "" });
}

/** After pairing a new computer: it gets the token too. */
export async function sharePushToken(): Promise<void> {
  const token = useApp.getState().prefs.pushToken;
  if (token) await handOut(token).catch(() => {});
}

async function handOut(token: string) {
  const r = await fleet.push(token);
  // Computers that are off now get it at the next app start (_layout.tsx); fail only
  // if none took it.
  if (r.length && r.every((x) => x.error)) throw r[0].error;
}
