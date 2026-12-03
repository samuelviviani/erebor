// A line chart drawn with react-native-svg: no chart library needed for one series.
import { useState } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useColors } from "@/lib/theme";
import { Txt } from "./ui";

const H = 140;

/** `points` in time order; nulls are gaps. Labels show the range's max and min. */
export function Chart({ points, format, color }: { points: (number | null)[]; format: (v: number) => string; color?: string }) {
  const c = useColors();
  const [w, setW] = useState(0);
  const vals = points.filter((v): v is number => v != null && Number.isFinite(v));
  const stroke = color ?? c.accent;
  if (vals.length < 2) return null;
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  // Some headroom so a flat line isn't glued to an edge.
  const pad = (max - min || Math.abs(max) || 1) * 0.15;
  const lo = min - pad;
  const hi = max + pad;
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;

  let line = "";
  let pen = false;
  points.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) return void (pen = false);
    line += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  const first = points.findIndex((v) => v != null);
  const last = points.length - 1 - [...points].reverse().findIndex((v) => v != null);
  const area = `${line}L${x(last)},${H}L${x(first)},${H}Z`;

  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: H + 4 }}>
      {w > 0 ? (
        <Svg width={w} height={H + 4}>
          <Defs>
            <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={stroke} stopOpacity={0.28} />
              <Stop offset="1" stopColor={stroke} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={area} fill="url(#fill)" />
          <Path d={line} stroke={stroke} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
        </Svg>
      ) : null}
      <Txt tone="faint" size={11} style={{ position: "absolute", top: 0, right: 0 }}>{format(max)}</Txt>
      <Txt tone="faint" size={11} style={{ position: "absolute", bottom: 4, right: 0 }}>{format(min)}</Txt>
    </View>
  );
}
