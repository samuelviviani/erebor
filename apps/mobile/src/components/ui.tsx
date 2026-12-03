// Building blocks shared by the screens: grouped sections like iOS Settings / Material
// lists, stat tiles, buttons and a segmented control that look right on both platforms.
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type TextStyle, type ViewStyle } from "react-native";
import type { DeviceRow } from "@/lib/api";
import { radius, space, useColors, type Colors } from "@/lib/theme";

type Tone = "fg" | "muted" | "faint" | "accent" | "go" | "hold" | "stop" | "warn" | "danger";

export function Txt({ children, tone = "fg", size = 15, weight = "400", style, numberOfLines, testID }: {
  children: ReactNode;
  tone?: Tone;
  size?: number;
  weight?: TextStyle["fontWeight"];
  style?: TextStyle;
  numberOfLines?: number;
  testID?: string;
}) {
  const c = useColors();
  return (
    <Text testID={testID} numberOfLines={numberOfLines} style={[{ color: c[tone], fontSize: size, fontWeight: weight, fontVariant: ["tabular-nums"] }, style]}>
      {children}
    </Text>
  );
}

/** Symbol names per platform: SF Symbols on iOS, Material Symbols on Android and web. */
export function Icon({ ios, md, size = 20, tone = "muted" }: { ios: string; md: string; size?: number; tone?: Tone }) {
  const c = useColors();
  return <SymbolView name={{ ios, android: md, web: md } as SymbolViewProps["name"]} size={size} tintColor={c[tone]} />;
}

export function Section({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  const c = useColors();
  return (
    <View style={{ gap: space.sm }}>
      {title ? (
        <Txt tone="muted" size={13} weight="600" style={{ marginLeft: space.lg, textTransform: "uppercase", letterSpacing: 0.4 }}>
          {title}
        </Txt>
      ) : null}
      <View style={{ backgroundColor: c.surface, borderRadius: radius.md, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: c.border }}>
        {children}
      </View>
      {footer ? (
        <Txt tone="faint" size={13} style={{ marginHorizontal: space.lg }}>
          {footer}
        </Txt>
      ) : null}
    </View>
  );
}

export function Row({ label, value, left, right, onPress, chevron, last, tone, testID }: {
  label: ReactNode;
  value?: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  last?: boolean;
  tone?: Tone;
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.surface2 : "transparent" }]}>
      {left}
      <View style={[styles.rowBody, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border }]}>
        <View style={{ flex: 1, gap: 2 }}>
          {typeof label === "string" ? <Txt tone={tone ?? "fg"}>{label}</Txt> : label}
        </View>
        {typeof value === "string" ? <Txt tone="muted" numberOfLines={1} style={{ maxWidth: "60%" }}>{value}</Txt> : value}
        {right}
        {chevron ? <Icon ios="chevron.right" md="chevron_right" size={14} tone="faint" /> : null}
      </View>
    </Pressable>
  );
}

export function Stat({ label, value, sub, tone = "fg", style }: { label: string; value: string; sub?: string; tone?: Tone; style?: ViewStyle }) {
  const c = useColors();
  return (
    <View style={[{ flex: 1, backgroundColor: c.surface, borderRadius: radius.md, padding: space.md, gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border }, style]}>
      <Txt tone="muted" size={13}>{label}</Txt>
      <Txt tone={tone} size={20} weight="600" numberOfLines={1}>{value}</Txt>
      {sub ? <Txt tone="faint" size={12} numberOfLines={1}>{sub}</Txt> : null}
    </View>
  );
}

export function Button({ title, onPress, kind = "primary", busy, disabled, testID }: {
  title: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "danger";
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const c = useColors();
  const bg = kind === "primary" ? c.accentSolid : c.surface2;
  const fg = kind === "primary" ? c.onAccent : kind === "danger" ? c.danger : c.accent;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: 17, fontWeight: "600" }}>{title}</Text>}
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", backgroundColor: c.surface2, borderRadius: 9, padding: 2 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, paddingVertical: 6, borderRadius: 7, alignItems: "center", backgroundColor: on ? c.surface3 : "transparent" }}>
            <Txt size={13} weight={on ? "600" : "400"} tone={on ? "fg" : "muted"}>{o.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Mining state as a traffic light; anything not online is grey. */
export function stateTone(d: Pick<DeviceRow, "conn" | "mining">): Tone {
  if (d.conn !== "online") return d.conn === "unauthorized" ? "danger" : "faint";
  return d.mining === "mining" ? "go" : d.mining === "error" ? "stop" : d.mining === "idle" ? "hold" : "accent";
}

export function Dot({ tone, size = 10 }: { tone: Tone; size?: number }) {
  const c = useColors();
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c[tone as keyof Colors] }} />;
}

export function Empty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <View style={{ alignItems: "center", gap: space.sm, paddingVertical: 48, paddingHorizontal: space.xl }}>
      <Txt size={17} weight="600">{title}</Txt>
      {body ? <Txt tone="muted" style={{ textAlign: "center" }}>{body}</Txt> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingLeft: space.lg, gap: space.md, minHeight: 48 },
  rowBody: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.md, paddingRight: space.lg },
  button: { height: 50, borderRadius: radius.sm + 2, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
});
