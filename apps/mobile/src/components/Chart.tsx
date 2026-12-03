// A line chart drawn with react-native-svg: no chart library needed for one series. Touch
// and drag across it to read any point (like Stocks and Health), with a tick per step.
import { useId, useRef, useState } from "react";
import { PanResponder, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";
import { tick } from "@/lib/command";
import { useColors } from "@/lib/theme";
import { Txt } from "./ui";

/**
 * `points` in time order (nulls are gaps), `ts` their unix times. Without a touch the
 * labels show the range's max and min; while touching, the value and time under the finger.
 */
export function Chart({ points, ts, format, color, height = 150, locale, zero }: {
  points: (number | null)[];
  ts?: number[];
  format: (v: number) => string;
  color?: string;
  height?: number;
  locale?: string;
  /** Draw a baseline at 0 (money that can go negative). */
  zero?: boolean;
}) {
  const c = useColors();
  const id = useId().replace(/:/g, "");
  const [w, setW] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const vals = points.filter((v): v is number => v != null && Number.isFinite(v));
  const stroke = color ?? c.accent;
  const n = points.length;

  const index = (x: number) => {
    if (!w || n < 2) return null;
    let i = Math.round((Math.max(0, Math.min(w, x)) / w) * (n - 1));
    // Land on the nearest point with a value.
    for (let d = 0; d < n; d++) {
      if (points[i - d] != null) return i - d;
      if (points[i + d] != null) return i + d;
    }
    return null;
  };
  const move = (x: number) => {
    const i = index(x);
    if (i !== last.current && i != null) tick();
    last.current = i;
    setAt(i);
  };
  const end = () => {
    last.current = null;
    setAt(null);
  };
  // The responder is created once: it calls the latest render's handlers.
  const h = useRef({ move, end });
  h.current = { move, end };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (e) => h.current.move(e.nativeEvent.locationX),
      onPanResponderMove: (e) => h.current.move(e.nativeEvent.locationX),
      onPanResponderRelease: () => h.current.end(),
      onPanResponderTerminate: () => h.current.end(),
      // A vertical swipe scrolls the page instead.
      onPanResponderTerminationRequest: () => true,
    }),
  );

  if (vals.length < 2) return null;
  let max = Math.max(...vals);
  let min = Math.min(...vals);
  if (zero) {
    max = Math.max(max, 0);
    min = Math.min(min, 0);
  }
  // Some headroom so a flat line isn't glued to an edge.
  const pad = (max - min || Math.abs(max) || 1) * 0.12;
  const lo = min - pad;
  const hi = max + pad;
  const top = 22;
  const H = height - top;
  const x = (i: number) => (i / (n - 1)) * w;
  const y = (v: number) => top + H - ((v - lo) / (hi - lo)) * H;

  let line = "";
  let pen = false;
  points.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) return void (pen = false);
    line += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  const first = points.findIndex((v) => v != null);
  const lastI = n - 1 - [...points].reverse().findIndex((v) => v != null);
  const area = `${line}L${x(lastI)},${top + H}L${x(first)},${top + H}Z`;
  const v = at != null ? points[at] : null;
  const when = at != null && ts?.[at] != null ? new Date(ts[at] * 1000).toLocaleString(locale, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <Animated.View entering={FadeIn.duration(350)} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height }} {...pan.current.panHandlers} accessibilityLabel={`${format(min)} – ${format(max)}`}>
      {w > 0 ? (
        <Svg width={w} height={height}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={stroke} stopOpacity={0.3} />
              <Stop offset="1" stopColor={stroke} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {zero && min < 0 ? <Line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke={c.border} strokeDasharray="3 4" /> : null}
          <Path d={area} fill={`url(#${id})`} opacity={at != null ? 0.6 : 1} />
          <Path d={line} stroke={stroke} strokeWidth={2.2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          {at != null && v != null ? (
            <>
              <Line x1={x(at)} x2={x(at)} y1={top - 4} y2={top + H} stroke={c.muted} strokeWidth={1} />
              <Circle cx={x(at)} cy={y(v)} r={5} fill={stroke} stroke={c.surface} strokeWidth={2} />
            </>
          ) : null}
        </Svg>
      ) : null}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", justifyContent: "space-between" }}>
        {at != null && v != null ? (
          <>
            <Txt size={13} weight="600">{format(v)}</Txt>
            {when ? <Txt tone="muted" size={13}>{when}</Txt> : null}
          </>
        ) : (
          <>
            <View />
            <Txt tone="faint" size={11}>{format(max)}</Txt>
          </>
        )}
      </View>
      {at == null ? (
        <Txt tone="faint" size={11} style={{ position: "absolute", bottom: 2, right: 0 }}>{format(min)}</Txt>
      ) : null}
    </Animated.View>
  );
}
