import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState } from "react-native";
import { fleet } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { sharePushToken } from "@/lib/push";
import { useApp } from "@/lib/store";
import { Screens } from "@/components/Screens";
import { MenuRoot } from "@/components/Sheet";
import { useColors, useScheme } from "@/lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

/** How often the open app refreshes the devices (the controller streams them every few s). */
const POLL_MS = 5000;

export default function RootLayout() {
  const ready = useApp((s) => s.ready);
  const mode = useApp((s) => s.mode);
  const scheme = useScheme();
  const c = useColors();
  const t = useT();

  useEffect(() => {
    useApp.getState().load().finally(() => SplashScreen.hideAsync().catch(() => {}));
  }, []);

  // Refresh only while the app is in the foreground: no background traffic.
  useEffect(() => {
    if (!mode) return;
    const { refresh } = useApp.getState();
    refresh();
    // Computers that were off when push was turned on get the token now.
    if (mode === "real") sharePushToken();
    let timer = setInterval(refresh, POLL_MS);
    const sub = AppState.addEventListener("change", (s) => {
      clearInterval(timer);
      if (s === "active") {
        // iOS froze the connections while in the background: reconnect now, not at the
        // next backoff step.
        if (useApp.getState().mode === "real") fleet.refresh().catch(() => {});
        refresh();
        timer = setInterval(refresh, POLL_MS);
      }
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [mode]);

  if (!ready) return null;
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: c.bg, card: c.bg, text: c.fg, border: c.border, primary: c.accent },
  };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <MenuRoot>
      <Screens>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
        {/* No large title: with the round header buttons it left an empty band above the content. */}
        <Stack.Screen name="home/index" options={{ title: "Erebor" }} />
        <Stack.Screen name="pair" options={{ presentation: "modal", title: t("pair.title") }} />
      </Screens>
      </MenuRoot>
    </ThemeProvider>
  );
}
