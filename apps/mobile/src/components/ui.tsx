// Building blocks shared by the screens, after Apple's Human Interface Guidelines: inset
// grouped lists with settings-style icon tiles, cards, filled/tinted buttons that give
// under the finger, a segmented control with a sliding thumb, figures that roll to their
// new value. Motion follows the system's Reduce Motion setting (Reanimated's default).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Stack } from "expo-router";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View, type PressableProps, type TextStyle, type ViewStyle } from "react-native";
import Animated, { Easing, FadeInDown, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming } from "react-native-reanimated";
import type { DeviceRow } from "@/lib/api";
import { tick } from "@/lib/command";
import { radius, rounded as roundedFont, space, tile, useColors, useScheme, type Colors, type TileColor } from "@/lib/theme";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { ChevronRight, type LucideIcon } from "lucide-react-native";

export type Tone = "fg" | "muted" | "faint" | "accent" | "go" | "hold" | "stop" | "warn" | "danger" | "onAccent";

const SPRING = { damping: 18, stiffness: 260, mass: 0.6 };

export function Txt({ children, tone = "fg", size = 17, weight = "400", style, numberOfLines, testID, rounded, center }: {
  children: ReactNode;
  tone?: Tone;
  size?: number;
  weight?: TextStyle["fontWeight"];
  style?: TextStyle;
  numberOfLines?: number;
  testID?: string;
  /** SF Pro Rounded (iOS), for big figures. */
  rounded?: boolean;
  center?: boolean;
}) {
  const c = useColors();
  return (
    <Text
      testID={testID}
      numberOfLines={numberOfLines}
      style={[
        { color: c[tone], fontSize: size, fontWeight: weight, fontVariant: ["tabular-nums"], letterSpacing: size >= 28 ? 0.2 : size <= 13 ? 0 : -0.2 },
        rounded && roundedFont ? { fontFamily: roundedFont } : null,
        center ? { textAlign: "center" } : null,
        style,
      ]}>
      {children}
    </Text>
  );
}

/** The desktop's icon set (Lucide), same names and stroke on every platform. */
export function Icon({ icon: I, size = 20, tone = "muted", color }: { icon: LucideIcon; size?: number; tone?: Tone; color?: string }) {
  const c = useColors();
  return <I size={size} color={color ?? c[tone]} strokeWidth={2} />;
}

export interface Glyph {
  icon: LucideIcon;
  color: TileColor;
}

/** A row's icon: coloured, with no box around it, like the desktop's settings rows. */
export function Tile({ icon, color, size = 30 }: Glyph & { size?: number }) {
  return (
    <View style={{ width: size, alignItems: "center" }}>
      <Icon icon={icon} size={size * 0.66} color={tile[color]} />
    </View>
  );
}

/** Content that rises into place when the screen opens, a little after the one before. */
export function Appear({ i = 0, children, style }: { i?: number; children: ReactNode; style?: ViewStyle }) {
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(i, 8) * 45).duration(380).easing(Easing.out(Easing.cubic))} style={style}>
      {children}
    </Animated.View>
  );
}

/** Pressable that gives a little under the finger (cards, big buttons). */
export function Press({ children, style, scale = 0.97, ...rest }: Omit<PressableProps, "style"> & { style?: ViewStyle | ViewStyle[]; scale?: number; children: ReactNode }) {
  const s = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Animated.View style={a}>
      <Pressable
        {...rest}
        onPressIn={(e) => {
          s.value = withSpring(scale, SPRING);
          rest.onPressIn?.(e);
        }}
        onPressOut={(e) => {
          s.value = withSpring(1, SPRING);
          rest.onPressOut?.(e);
        }}
        style={style}>
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** A pushed screen: inline title, grouped sections, keyboard-aware. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: space.lg, gap: space.xl, paddingBottom: 48 }}>
      <Stack.Screen options={{ title, headerLargeTitle: false }} />
      {children}
    </ScrollView>
  );
}

export function Section({ title, children, footer, right }: { title?: string; children: ReactNode; footer?: ReactNode; right?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ gap: 7 }}>
      {title || right ? (
        <View style={{ flexDirection: "row", alignItems: "flex-end", marginHorizontal: space.lg }}>
          <Txt tone="muted" size={13} style={{ flex: 1, textTransform: "uppercase", letterSpacing: 0 }}>{title ?? ""}</Txt>
          {right}
        </View>
      ) : null}
      <View style={{ backgroundColor: c.surface, borderRadius: radius.md, overflow: "hidden" }}>{children}</View>
      {footer ? (
        typeof footer === "string" ? (
          <Txt tone="muted" size={13} style={{ marginHorizontal: space.lg, lineHeight: 18 }}>{footer}</Txt>
        ) : (
          <View style={{ marginHorizontal: space.lg }}>{footer}</View>
        )
      ) : null}
    </View>
  );
}

export function Row({ label, sub, value, left, icon, right, onPress, chevron, last, tone, testID, accessibilityLabel }: {
  label: ReactNode;
  /** Second line under the label. */
  sub?: ReactNode;
  value?: ReactNode;
  left?: ReactNode;
  icon?: Glyph;
  right?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  last?: boolean;
  tone?: Tone;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.surface2 : "transparent" }]}>
      {left ?? (icon ? <Tile {...icon} /> : null)}
      <View style={[styles.rowBody, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border }]}>
        <View style={{ flex: 1, gap: 2 }}>
          {typeof label === "string" ? <Txt tone={tone ?? "fg"}>{label}</Txt> : label}
          {typeof sub === "string" ? <Txt tone="muted" size={13} numberOfLines={2}>{sub}</Txt> : sub}
        </View>
        {typeof value === "string" ? <Txt tone="muted" numberOfLines={1} style={{ maxWidth: "55%" }}>{value}</Txt> : value}
        {right}
        {chevron ? <Icon icon={ChevronRight} size={13} tone="faint" /> : null}
      </View>
    </Pressable>
  );
}

/** A row with the platform's switch. */
export function SwitchRow({ value, onChange, disabled, testID, ...row }: Omit<Parameters<typeof Row>[0], "right" | "onPress" | "chevron" | "value"> & {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const c = useColors();
  return (
    <Row
      {...row}
      right={<Switch testID={testID} value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: c.go }} accessibilityLabel={typeof row.label === "string" ? row.label : undefined} />}
    />
  );
}

export function Card({ children, style, onPress, testID }: { children: ReactNode; style?: ViewStyle; onPress?: () => void; testID?: string }) {
  const c = useColors();
  const box: ViewStyle = { backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg, gap: space.md, ...style };
  return onPress ? (
    <Press testID={testID} accessibilityRole="button" onPress={onPress} style={box} scale={0.98}>
      {children}
    </Press>
  ) : (
    <View testID={testID} style={box}>
      {children}
    </View>
  );
}

export function Stat({ label, value, sub, tone = "fg", icon, style, children }: {
  label: string;
  value: ReactNode;
  sub?: string;
  tone?: Tone;
  icon?: { icon: LucideIcon; tone?: Tone };
  style?: ViewStyle;
  children?: ReactNode;
}) {
  const c = useColors();
  return (
    <View style={[{ flex: 1, backgroundColor: c.surface, borderRadius: radius.lg, padding: space.md + 2, gap: 4 }, style]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        {icon ? <Icon icon={icon.icon} size={13} tone={icon.tone ?? "muted"} /> : null}
        <Txt tone="muted" size={13} weight="500" numberOfLines={1}>{label}</Txt>
      </View>
      {typeof value === "string" ? <Txt tone={tone} size={22} weight="600" rounded numberOfLines={1}>{value}</Txt> : value}
      {sub ? <Txt tone="faint" size={12} numberOfLines={1}>{sub}</Txt> : null}
      {children}
    </View>
  );
}

type ButtonKind = "primary" | "tinted" | "secondary" | "danger" | "go";

export function Button({ title, onPress, kind = "primary", icon, busy, disabled, testID, small }: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: LucideIcon;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  small?: boolean;
}) {
  const c = useColors();
  const [bg, fg] = {
    primary: [c.accentSolid, c.onAccent],
    go: [c.goSoft, c.go],
    tinted: [c.accentSoft, c.accent],
    secondary: [c.surface2, c.fg],
    danger: [c.stopSoft, c.danger],
  }[kind];
  return (
    <Press
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      onPress={onPress}
      disabled={disabled || busy}
      style={[styles.button, small ? { height: 36, paddingHorizontal: 14 } : null, { backgroundColor: bg, opacity: disabled ? 0.4 : 1 }] as ViewStyle[]}>
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Icon icon={icon} size={small ? 15 : 17} color={fg} /> : null}
          <Text style={{ color: fg, fontSize: small ? 15 : 17, fontWeight: "600" }}>{title}</Text>
        </>
      )}
    </Press>
  );
}

/** Liquid Glass (iOS 26+) for the segmented control's thumb; a plain fill elsewhere. */
const GLASS = isLiquidGlassAvailable();

/**
 * The desktop's segmented control (a pill, the chosen option's thumb sliding to it), driven
 * like iOS 26's: tap an option, or drag the thumb along and let go on another. The thumb
 * swells a little under the finger and is Liquid Glass where the system has it.
 */
export function Segmented<T extends string>({ value, options, onChange, testID }: { value: T; options: { value: T; label: string; icon?: LucideIcon }[]; onChange: (v: T) => void; testID?: string }) {
  const c = useColors();
  const scheme = useScheme();
  const light = scheme === "light";
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const n = options.length;
  const i = Math.max(0, options.findIndex((o) => o.value === value));
  const seg = w / n;
  const x = useSharedValue(0);
  const grow = useSharedValue(1);
  useEffect(() => {
    x.value = withSpring(i * seg, SPRING);
  }, [i, seg, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { scale: grow.value }] }));

  const at = (px: number) => Math.min(n - 1, Math.max(0, Math.floor(px / Math.max(1, seg))));
  const follow = (px: number) => {
    const k = at(px);
    if (k !== hover) tick();
    setHover(k);
    x.value = withSpring(Math.min(w - seg, Math.max(0, px - seg / 2)), { damping: 26, stiffness: 420 });
  };
  const pick = (k: number) => {
    if (k !== i) {
      if (hover == null) tick();
      onChange(options[k].value);
    } else x.value = withSpring(i * seg, SPRING);
  };
  const shown = hover ?? i;

  return (
    <View
      testID={testID}
      accessibilityRole="radiogroup"
      onLayout={(e) => setW(e.nativeEvent.layout.width - 6)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      // Sideways drags stay with the control, not the page's scroll.
      onResponderTerminationRequest={() => false}
      onResponderGrant={() => {
        grow.value = withSpring(1.06, SPRING);
      }}
      onResponderMove={(e) => follow(e.nativeEvent.locationX)}
      onResponderRelease={(e) => {
        grow.value = withSpring(1, SPRING);
        pick(at(e.nativeEvent.locationX));
        setHover(null);
      }}
      onResponderTerminate={() => {
        grow.value = withSpring(1, SPRING);
        x.value = withSpring(i * seg, SPRING);
        setHover(null);
      }}
      style={{ flexDirection: "row", backgroundColor: c.surface2, borderRadius: 999, padding: 3 }}>
      {seg > 0 ? (
        <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 3, bottom: 3, left: 3, width: seg }, thumb]}>
          {GLASS ? (
            <GlassView glassEffectStyle="regular" colorScheme={scheme} isInteractive style={{ flex: 1, borderRadius: 999 }} />
          ) : (
            <View
              style={[
                { flex: 1, borderRadius: 999, backgroundColor: light ? "#ffffff" : c.surface3 },
                light ? { shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 } : null,
              ]}
            />
          )}
        </Animated.View>
      ) : null}
      {/* The options only draw (and serve VoiceOver): touches go to the control above. */}
      <View pointerEvents="box-only" style={{ flex: 1, flexDirection: "row" }}>
        {options.map((o, k) => {
          const on = k === shown;
          return (
            <Pressable
              key={o.value}
              testID={testID ? `${testID}-${o.value}` : undefined}
              accessibilityRole="radio"
              accessibilityLabel={o.label}
              accessibilityState={{ checked: o.value === value }}
              onPress={() => pick(k)}
              style={{ flex: 1, height: 34, flexDirection: "row", gap: n > 3 ? 4 : 6, alignItems: "center", justifyContent: "center", paddingHorizontal: n > 3 ? 2 : 6 }}>
              {o.icon ? <Icon icon={o.icon} size={n > 3 ? 14 : 15} tone={on ? "fg" : "muted"} /> : null}
              <Txt size={n > 3 ? 12.5 : 14} weight={on ? "600" : "500"} tone={on ? "fg" : "muted"} numberOfLines={1}>{o.label}</Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** − value + , like UIStepper with its value beside it. */
export function Stepper({ value, onChange, step = 1, min, max, format = String, testID, label }: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min: number;
  max: number;
  format?: (v: number) => string;
  testID?: string;
  label?: string;
}) {
  const c = useColors();
  const go = (d: number) => {
    const v = Math.min(max, Math.max(min, value + d));
    if (v === value) return;
    tick();
    onChange(v);
  };
  const btn = (d: number, glyph: string, disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label ?? ""} ${d > 0 ? "+" : "−"}${step}`}
      disabled={disabled}
      onPress={() => go(d)}
      hitSlop={6}
      style={({ pressed }) => ({ width: 44, height: 32, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.surface3 : "transparent", opacity: disabled ? 0.3 : 1 })}>
      <Txt size={20} weight="500">{glyph}</Txt>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
      <Txt testID={testID} tone="muted" style={{ minWidth: 56, textAlign: "right" }}>{format(value)}</Txt>
      <View style={{ flexDirection: "row", backgroundColor: c.surface2, borderRadius: 9, overflow: "hidden" }}>
        {btn(-step, "−", value <= min)}
        <View style={{ width: StyleSheet.hairlineWidth, marginVertical: 7, backgroundColor: c.border }} />
        {btn(step, "+", value >= max)}
      </View>
    </View>
  );
}

export function Pill({ text, tone = "accent", icon }: { text: string; tone?: "accent" | "go" | "warn" | "stop" | "muted"; icon?: LucideIcon }) {
  const c = useColors();
  const bg = { accent: c.accentSoft, go: c.goSoft, warn: c.warnSoft, stop: c.stopSoft, muted: c.surface2 }[tone];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: "flex-start" }}>
      {icon ? <Icon icon={icon} size={11} tone={tone === "muted" ? "muted" : tone} /> : null}
      <Txt size={12} weight="600" tone={tone === "muted" ? "muted" : tone}>{text}</Txt>
    </View>
  );
}

/** Mining state as a traffic light; anything not online is grey. */
export function stateTone(d: Pick<DeviceRow, "conn" | "mining">): Tone {
  if (d.conn !== "online") return d.conn === "unauthorized" ? "danger" : "faint";
  return d.mining === "mining" ? "go" : d.mining === "error" ? "stop" : d.mining === "idle" ? "hold" : "accent";
}

/** A status light; `pulse` adds a slow ring for "working right now". */
export function Dot({ tone, size = 10, pulse }: { tone: Tone; size?: number; pulse?: boolean }) {
  const c = useColors();
  const color = c[tone as keyof Colors];
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = pulse ? withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), -1, false) : 0;
  }, [pulse, p]);
  const ring = useAnimatedStyle(() => ({ opacity: 0.5 * (1 - p.value), transform: [{ scale: 1 + p.value * 1.4 }] }));
  return (
    <View style={{ width: size, height: size }}>
      {pulse ? <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: size / 2, backgroundColor: color }, ring]} /> : null}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/** A figure that rolls to its new value (ease-out, 0.6 s) instead of jumping. */
export function Ticker({ value, format, ...txt }: Omit<Parameters<typeof Txt>[0], "children"> & { value: number | null | undefined; format: (v: number | null) => string }) {
  const [shown, setShown] = useState<number | null>(value ?? null);
  const from = useRef<number | null>(value ?? null);
  useEffect(() => {
    const to = value ?? null;
    const start = from.current;
    if (to == null || start == null || start === to) {
      from.current = to;
      setShown(to);
      return;
    }
    const t0 = Date.now();
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (Date.now() - t0) / 600);
      const v = start + (to - start) * (1 - (1 - k) ** 3);
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <Txt {...txt}>{format(shown)}</Txt>;
}

/** A thin bar for a share of something (temperature against the limit, a job's progress). */
export function Meter({ value, max = 1, tone = "accent", height = 6 }: { value: number | null | undefined; max?: number; tone?: Tone; height?: number }) {
  const c = useColors();
  const share = value == null ? 0 : Math.max(0, Math.min(1, value / max));
  const w = useSharedValue(share);
  useEffect(() => {
    w.value = withTiming(share, { duration: 500, easing: Easing.out(Easing.cubic) });
  }, [share, w]);
  const fill = useAnimatedStyle(() => ({ width: `${w.value * 100}%` }));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: c.surface2, overflow: "hidden" }}>
      <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: c[tone as keyof Colors] }, fill]} />
    </View>
  );
}

export function Empty({ title, body, icon, children }: { title: string; body?: string; icon?: LucideIcon; children?: ReactNode }) {
  return (
    <View style={{ alignItems: "center", gap: space.sm, paddingVertical: 56, paddingHorizontal: space.xl }}>
      {icon ? <Icon icon={icon} size={44} tone="faint" /> : null}
      <Txt size={20} weight="600" center>{title}</Txt>
      {body ? <Txt tone="muted" size={15} center style={{ lineHeight: 20 }}>{body}</Txt> : null}
      {children}
    </View>
  );
}

/** Temperature colour against the computer's own limit: amber in the last 10 °C, red past it. */
export function tempTone(t: number | null | undefined, max: number | null | undefined): Tone {
  if (t == null || max == null) return "fg";
  return t >= max ? "stop" : t >= max - 10 ? "warn" : "fg";
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingLeft: space.lg, gap: space.md, minHeight: 48 },
  rowBody: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 11, paddingRight: space.lg, minHeight: 48 },
  button: { height: 50, borderRadius: radius.md + 2, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg, flexDirection: "row", gap: space.sm },
});
