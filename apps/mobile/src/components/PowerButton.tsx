// The desktop's PowerKnob: while mining, a green arc runs round a faint green ring and a
// pulse ripples out; still, a plain outline with the power glyph. Held down it turns the
// colour of what it will do (green to start, red to stop), as the desktop does on hover.
import { Power } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useColors } from "@/lib/theme";
import { Icon } from "./ui";

const SIZE = 84;
const LOOP_MS = 2400;

export function PowerButton({ on, paused, busy, disabled, onPress, label, testID }: {
  on: boolean;
  paused?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
  label: string;
  testID?: string;
}) {
  const c = useColors();
  const [down, setDown] = useState(false);
  const running = on && !paused;
  const turn = useSharedValue(0);
  const fade = useSharedValue(0);
  useEffect(() => {
    turn.value = running ? withRepeat(withTiming(1, { duration: LOOP_MS, easing: Easing.linear }), -1, false) : 0;
    fade.value = running ? withRepeat(withTiming(1, { duration: LOOP_MS, easing: Easing.out(Easing.cubic) }), -1, false) : 0;
  }, [running, turn, fade]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 360}deg` }] }));
  const ripple = useAnimatedStyle(() => ({ opacity: 0.45 * (1 - fade.value), transform: [{ scale: 1 + 0.3 * fade.value }] }));
  const press = useAnimatedStyle(() => ({ transform: [{ scale: withTiming(down ? 0.94 : 1, { duration: 120 }) }] }));

  // What a press would do shows while the finger is on it.
  const tint = running ? (down ? c.stop : c.go) : paused ? c.warn : down ? c.go : disabled ? c.faint : c.muted;
  const ring = busy ? c.fg : paused ? c.warn : down ? c.go : c.surface3;
  const inset = running ? 5 : 3;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      onPressIn={() => setDown(true)}
      onPressOut={() => setDown(false)}
      style={{ opacity: disabled ? 0.5 : 1 }}>
      <Animated.View style={[{ width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" }, press]}>
        {running ? (
          <>
            <Animated.View style={[{ position: "absolute", inset: 0, borderRadius: SIZE / 2, borderWidth: 2, borderColor: tint }, ripple]} />
            <Animated.View style={[{ position: "absolute", inset: 0 }, spin]}>
              <Svg width={SIZE} height={SIZE} viewBox="0 0 100 100">
                <Circle cx={50} cy={50} r={47} fill="none" stroke={tint} strokeOpacity={0.22} strokeWidth={4.5} />
                <Circle cx={50} cy={50} r={47} fill="none" stroke={tint} strokeWidth={4.5} strokeLinecap="round" strokeDasharray="74 222" />
              </Svg>
            </Animated.View>
          </>
        ) : (
          <View style={{ position: "absolute", inset: 0, borderRadius: SIZE / 2, backgroundColor: ring, opacity: busy ? 0.3 : paused ? 0.7 : 1 }} />
        )}
        <View style={{ position: "absolute", inset, borderRadius: SIZE / 2, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
          <Icon icon={Power} size={32} color={tint} />
        </View>
      </Animated.View>
    </Pressable>
  );
}
