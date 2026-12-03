import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { useColors } from "@/lib/theme";

/** The app's one navigation stack, with native headers (large title on the overview). */
export function Screens({ children }: { children?: ReactNode }) {
  const c = useColors();
  return (
    <Stack
      screenOptions={{
        headerLargeTitleShadowVisible: false,
        headerShadowVisible: false,
        headerStyle: { backgroundColor: c.bg },
        headerTintColor: c.accent,
        headerTitleStyle: { color: c.fg },
        headerLargeTitleStyle: { color: c.fg },
        contentStyle: { backgroundColor: c.bg },
      }}>
      {children}
    </Stack>
  );
}
