import { Stack } from "expo-router";
import { useColors } from "@/lib/theme";

/** Each tab is a stack with native headers (large titles on iOS). */
export default function TabStack() {
  const c = useColors();
  return (
    <Stack
      screenOptions={{
        headerLargeTitle: true,
        headerLargeTitleShadowVisible: false,
        headerShadowVisible: false,
        headerStyle: { backgroundColor: c.bg },
        headerTintColor: c.accent,
        headerTitleStyle: { color: c.fg },
        headerLargeTitleStyle: { color: c.fg },
        contentStyle: { backgroundColor: c.bg },
      }}
    />
  );
}
