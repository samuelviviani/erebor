// Design tokens from the desktop app (apps/desktop/src/index.css): black background,
// layered surfaces, blue for interaction, traffic lights only for mining state.
import { useColorScheme } from "react-native";
import { useApp } from "./store";

const dark = {
  bg: "#000000",
  surface: "#101013",
  surface2: "#1a1a1d",
  surface3: "#242426",
  border: "rgba(255,255,255,0.1)",
  fg: "#ececef",
  muted: "#a3a4ab",
  faint: "#7a7b83",
  accent: "#2997ff",
  accentSolid: "#0071e3",
  accentSoft: "rgba(41,151,255,0.14)",
  onAccent: "#ffffff",
  go: "#2fd47a",
  hold: "#f2c230",
  stop: "#f05252",
  warn: "#f59e42",
  danger: "#f06262",
};

export type Colors = typeof dark;

const light: Colors = {
  bg: "#f2f2f7",
  surface: "#ffffff",
  surface2: "#f3f3f5",
  surface3: "#e8e8ec",
  border: "rgba(0,0,0,0.08)",
  fg: "#1d1d1f",
  muted: "#55575e",
  faint: "#6e6e73",
  accent: "#0066cc",
  accentSolid: "#0071e3",
  accentSoft: "rgba(0,113,227,0.1)",
  onAccent: "#ffffff",
  go: "#12873f",
  hold: "#a86b00",
  stop: "#d32f2f",
  warn: "#c2560c",
  danger: "#d32f2f",
};

export function useScheme(): "dark" | "light" {
  const system = useColorScheme();
  const pref = useApp((s) => s.prefs.theme);
  return pref === "system" ? (system === "light" ? "light" : "dark") : pref;
}

export function useColors(): Colors {
  return useScheme() === "light" ? light : dark;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const radius = { sm: 10, md: 14, lg: 20 } as const;
