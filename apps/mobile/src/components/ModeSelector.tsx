// The desktop's ModeSelector on the phone: a power meter of twenty bars rising like a volume
// ramp, lit up to the share in the mode's colour, and under it the modes with a sliding
// selection. Dragging along the meter sets a custom share in steps of 5%.
import { Leaf, Scale, SlidersHorizontal, Zap, type LucideIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import type { Preset } from "@/lib/api";
import { tick } from "@/lib/command";
import { useT } from "@/lib/i18n";
import { space, useColors, type Colors } from "@/lib/theme";
import { Icon, Txt } from "./ui";

const ICONS: Record<Preset, LucideIcon> = { eco: Leaf, balanced: Scale, performance: Zap, custom: SlidersHorizontal };
export const SHARES: Record<Exclude<Preset, "custom">, number> = { eco: 25, balanced: 50, performance: 100 };
const LIST: Preset[] = ["eco", "balanced", "performance", "custom"];
const BARS = 20;
const snap = (v: number) => Math.min(100, Math.max(5, Math.round(v / 5) * 5));

/** Linear mix of two #rrggbb colours. */
function mix(a: string, b: string, k: number) {
  const t = Math.min(1, Math.max(0, k));
  const ch = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)).join(",")})`;
}

/** Eco green, Balanced blue, Performance orange; a custom share takes the colour of the mode it is closest to. */
function colorOf(mode: Preset, share: number, c: Colors) {
  if (mode === "eco") return c.go;
  if (mode === "balanced") return c.accent;
  if (mode === "performance") return c.perf;
  return share <= 50 ? mix(c.go, c.accent, (share - 25) / 25) : mix(c.accent, c.perf, (share - 50) / 50);
}

export function ModeSelector({ value, customPercent, onChange, onCustom, unit }: {
  value: Preset;
  customPercent: number;
  onChange: (p: Preset) => void;
  /** A custom share set on the meter (sets the preset to "custom" too). */
  onCustom: (percent: number) => void;
  /** What the share is of: "CPU" or "GPU". */
  unit: string;
}) {
  const t = useT();
  const c = useColors();
  const [width, setWidth] = useState(0);
  const [rowWidth, setRowWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const shown: Preset = drag != null ? "custom" : value;
  const share = drag ?? (value === "custom" ? customPercent : SHARES[value]);
  const color = colorOf(shown, share, c);

  // The selection slides under the chosen mode.
  const idx = LIST.indexOf(value);
  const seg = rowWidth / LIST.length;
  const x = useSharedValue(0);
  useEffect(() => {
    x.value = withSpring(idx * seg, { damping: 18, stiffness: 260, mass: 0.6 });
  }, [idx, seg, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  const at = (px: number) => snap((px / Math.max(1, width)) * 100 + 2.5);
  const move = (px: number) => {
    const v = at(px);
    if (v !== drag) tick();
    setDrag(v);
  };
  const release = (px: number) => {
    const v = at(px);
    setDrag(null);
    if (value !== "custom" || v !== customPercent) onCustom(v);
  };

  return (
    <View style={{ padding: 6 }}>
      <View style={{ paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.sm }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginBottom: space.sm }}>
          <Txt size={15} weight="600" style={{ color }}>{t(`mode.${shown}`)}</Txt>
          <Txt size={13} tone="muted">
            <Txt size={17} weight="600" style={{ color }}>{`${share}%`}</Txt> {unit}
          </Txt>
        </View>
        <View
          testID="mode-meter"
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t("mode.custom")}
          accessibilityValue={{ min: 5, max: 100, now: share, text: `${share}%` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) => onCustom(snap(share + (e.nativeEvent.actionName === "increment" ? 5 : -5)))}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          // Keep the finger on the meter while it moves sideways, not on the page's scroll.
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => move(e.nativeEvent.locationX)}
          onResponderMove={(e) => move(e.nativeEvent.locationX)}
          onResponderRelease={(e) => release(e.nativeEvent.locationX)}
          onResponderTerminate={() => setDrag(null)}
          style={{ height: 56, flexDirection: "row", alignItems: "flex-end", gap: 3 }}>
          {Array.from({ length: BARS }, (_, i) => (
            <View
              key={i}
              pointerEvents="none"
              style={{ flex: 1, borderRadius: 3, height: `${26 + (74 * i) / (BARS - 1)}%`, backgroundColor: (i + 1) * 5 <= share ? color : c.surface3 }}
            />
          ))}
        </View>
      </View>

      <View accessibilityRole="radiogroup" onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)} style={{ flexDirection: "row", marginTop: 4 }}>
        {seg > 0 && idx >= 0 ? (
          <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: seg, borderRadius: 16, backgroundColor: c.surface3, borderWidth: 1, borderColor: c.border }, thumb]} />
        ) : null}
        {LIST.map((id) => {
          const on = value === id;
          const tint = on ? colorOf(id, share, c) : c.muted;
          return (
            <Pressable
              key={id}
              testID={`mode-${id}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityHint={t(`mode.${id}.desc`, { p: customPercent })}
              onPress={() => {
                if (on) return;
                tick();
                onChange(id);
              }}
              style={{ flex: 1, alignItems: "center", gap: 4, paddingVertical: 10 }}>
              <Icon icon={ICONS[id]} size={18} color={tint} />
              <Txt size={12} weight="500" numberOfLines={1} style={{ color: tint }}>{t(`mode.${id}`)}</Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
