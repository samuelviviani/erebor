// Apple's system palette (iOS dynamic colors, grouped backgrounds) and type scale, so the
// app reads like a built-in one. Light text tones use the accessible variants: the vivid
// ones are too pale on white for small text and are kept for fills (`tile`).
import { Platform, useColorScheme, type TextStyle } from "react-native";
import { useApp } from "./store";

const dark = {
  bg: "#000000",
  surface: "#1c1c1e",
  surface2: "#2c2c2e",
  surface3: "#3a3a3c",
  border: "rgba(84,84,88,0.6)",
  fg: "#ffffff",
  muted: "#98989f",
  faint: "#7c7c83",
  accent: "#0a84ff",
  accentSolid: "#0a84ff",
  accentSoft: "rgba(10,132,255,0.18)",
  onAccent: "#ffffff",
  go: "#30d158",
  hold: "#ffd60a",
  stop: "#ff453a",
  warn: "#ff9f0a",
  /** The desktop's Performance orange. */
  perf: "#ff8a3d",
  danger: "#ff453a",
  goSoft: "rgba(48,209,88,0.16)",
  stopSoft: "rgba(255,69,58,0.16)",
  warnSoft: "rgba(255,159,10,0.16)",
};

export type Colors = typeof dark;

const light: Colors = {
  bg: "#f2f2f7",
  surface: "#ffffff",
  surface2: "#e9e9ee",
  surface3: "#d8d8de",
  border: "rgba(60,60,67,0.22)",
  fg: "#000000",
  muted: "#6c6c70",
  faint: "#8a8a8e",
  accent: "#007aff",
  accentSolid: "#007aff",
  accentSoft: "rgba(0,122,255,0.12)",
  onAccent: "#ffffff",
  go: "#248a3d",
  hold: "#a05a00",
  stop: "#d70015",
  warn: "#c93400",
  perf: "#d0560f",
  danger: "#d70015",
  goSoft: "rgba(52,199,89,0.14)",
  stopSoft: "rgba(255,59,48,0.12)",
  warnSoft: "rgba(255,149,0,0.14)",
};

/** Fills behind white glyphs (settings-style icon tiles): the same in both appearances. */
export const tile = {
  blue: "#0a84ff",
  green: "#30c759",
  orange: "#ff9500",
  red: "#ff3b30",
  yellow: "#ffcc00",
  teal: "#30b0c7",
  indigo: "#5856d6",
  purple: "#af52de",
  pink: "#ff2d55",
  gray: "#8e8e93",
} as const;
export type TileColor = keyof typeof tile;

export function useScheme(): "dark" | "light" {
  const system = useColorScheme();
  const pref = useApp((s) => s.prefs.theme);
  return pref === "system" ? (system === "light" ? "light" : "dark") : pref;
}

export function useColors(): Colors {
  return useScheme() === "light" ? light : dark;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 12, lg: 22 } as const;

/** iOS text styles (Dynamic Type "Large"): size, weight. */
export const type = {
  largeTitle: { fontSize: 34, fontWeight: "700" },
  title1: { fontSize: 28, fontWeight: "700" },
  title2: { fontSize: 22, fontWeight: "700" },
  title3: { fontSize: 20, fontWeight: "600" },
  headline: { fontSize: 17, fontWeight: "600" },
  body: { fontSize: 17, fontWeight: "400" },
  callout: { fontSize: 16, fontWeight: "400" },
  subhead: { fontSize: 15, fontWeight: "400" },
  footnote: { fontSize: 13, fontWeight: "400" },
  caption: { fontSize: 12, fontWeight: "400" },
} satisfies Record<string, TextStyle>;

/** SF Pro Rounded for big figures on iOS (like Fitness and Weather); system font elsewhere. */
export const rounded = Platform.OS === "ios" ? "ui-rounded" : undefined;
export const mono = Platform.select({ ios: "Menlo", default: "monospace" });
