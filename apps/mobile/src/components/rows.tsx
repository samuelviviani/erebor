// Settings rows that take input: text and numbers typed in place (saved when the keyboard
// closes), the days of the week as toggles like the iOS alarm's "Repeat".
import { useEffect, useState } from "react";
import { Pressable, TextInput, View, type KeyboardTypeOptions } from "react-native";
import { tick } from "@/lib/command";
import { parseDecimal } from "@/lib/format";
import { space, useColors } from "@/lib/theme";
import { Row, Txt, type Glyph } from "./ui";

/** Text typed in the row; `onCommit` gets it trimmed when editing ends and it changed. */
export function TextRow({ label, icon, value, onCommit, placeholder, last, secure, keyboard, maxLength, filter, testID, wide }: {
  label: string;
  icon?: Glyph;
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  last?: boolean;
  secure?: boolean;
  keyboard?: KeyboardTypeOptions;
  maxLength?: number;
  /** Drops characters that aren't allowed while typing. */
  filter?: (v: string) => string;
  testID?: string;
  /** The field takes the whole row under the label (long values: tokens, addresses). */
  wide?: boolean;
}) {
  const c = useColors();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const input = (
    <TextInput
      testID={testID}
      accessibilityLabel={label}
      value={text}
      onChangeText={(v) => setText(filter ? filter(v) : v)}
      onEndEditing={() => (text.trim() !== value ? onCommit(text.trim()) : setText(value))}
      placeholder={placeholder}
      placeholderTextColor={c.faint}
      secureTextEntry={secure}
      keyboardType={keyboard}
      maxLength={maxLength}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="done"
      style={{ color: c.fg, fontSize: 17, textAlign: wide ? "left" : "right", flex: wide ? undefined : 1, minWidth: 100, paddingVertical: 2 }}
    />
  );
  return wide ? <Row icon={icon} label={label} sub={input} last={last} /> : <Row icon={icon} label={label} right={input} last={last} />;
}

/** A decimal with its unit; empty means "not set" (null). Out-of-range values come back
 * from the computer as an error, so nothing is clamped here. */
export function NumberRow({ label, icon, value, onCommit, unit, placeholder, last, locale, testID }: {
  label: string;
  icon?: Glyph;
  value: number | null;
  onCommit: (v: number | null) => void;
  unit: string;
  placeholder?: string;
  last?: boolean;
  locale: string;
  testID?: string;
}) {
  const c = useColors();
  const shown = value == null ? "" : value.toLocaleString(locale, { maximumFractionDigits: 4, useGrouping: false });
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const submit = () => {
    const v = parseDecimal(text);
    if (v === value || (v != null && !Number.isFinite(v))) return setText(shown);
    onCommit(v);
  };
  return (
    <Row
      icon={icon}
      label={label}
      last={last}
      right={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <TextInput
            testID={testID}
            accessibilityLabel={label}
            value={text}
            onChangeText={setText}
            onEndEditing={submit}
            keyboardType="decimal-pad"
            returnKeyType="done"
            placeholder={placeholder ?? "—"}
            placeholderTextColor={c.faint}
            style={{ color: c.fg, fontSize: 17, minWidth: 64, textAlign: "right", paddingVertical: 2 }}
          />
          <Txt tone="muted">{unit}</Txt>
        </View>
      }
    />
  );
}

/** Round toggles, one per label: the days of the week (Monday first, the engine's order)
 * or the twelve months (two rows of six). */
export function Days({ value, onChange, labels, short = 1 }: { value: boolean[]; onChange: (v: boolean[]) => void; labels: string[]; short?: number }) {
  const c = useColors();
  const perRow = labels.length > 7 ? 6 : 7;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: space.sm, paddingHorizontal: space.sm, paddingVertical: space.md }}>
      {labels.map((l, i) => {
        const on = value[i];
        return (
          <View key={i} style={{ width: `${100 / perRow}%`, alignItems: "center" }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={l}
            onPress={() => {
              tick();
              onChange(value.map((v, j) => (j === i ? !v : v)));
            }}
            style={{ width: short > 1 ? 42 : 38, height: short > 1 ? 42 : 38, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.accentSolid : c.surface2 }}>
            <Txt size={short > 1 ? 12 : 14} weight="600" tone={on ? "onAccent" : "muted"}>{l.slice(0, short)}</Txt>
          </Pressable>
          </View>
        );
      })}
    </View>
  );
}
