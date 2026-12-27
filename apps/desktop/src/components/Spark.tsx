import { useId } from "react";
import { HISTORY, useApp, type Sample } from "../lib/store";
import { Area, AreaChart, ReferenceLine, YAxis } from "recharts";
import { ChartContainer } from "./shadcn/chart";
import { cx } from "./ui";

/** Where a chart starts and ends: around its readings, so a steady value is a calm line halfway. */
export function around(values: (number | null)[], limit?: number): [number, number] {
  const known = values.filter((v) => v != null);
  const low = Math.min(...known);
  const high = Math.max(...known);
  const room = Math.max((high - low) * 0.3, high * 0.06);
  return [Math.max(0, low - room), Math.max(high + room, limit != null ? limit * 1.03 : 0)];
}

/**
 * Live chart of the last few minutes (shadcn Chart, no axes), scaled around its readings
 * unless `domain` says otherwise. `limit`: a dashed line. A missing reading breaks the line.
 */
export function Spark({
  values,
  domain,
  limit,
  tone = "text-accent",
  className = "h-9",
  label,
}: {
  values: (number | null)[];
  domain?: [number, number];
  limit?: number;
  tone?: string;
  /** Its height. */
  className?: string;
  label: string;
}) {
  const fade = useId();
  if (values.filter((v) => v != null).length < 2)
    return <div className={cx("border-b border-dashed border-line", className)} aria-hidden />;
  const data = values.map((v, i) => ({ i, v }));
  return (
    <ChartContainer
      config={{ v: { label, color: "currentColor" } }}
      className={cx("aspect-auto w-full", className, tone)}
      role="img"
      aria-label={label}
    >
      <AreaChart
        data={data}
        margin={{ top: 2, right: 0, bottom: 0, left: 0 }}
        accessibilityLayer={false}
      >
        <defs>
          <linearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity={0.28} />
            <stop offset="1" stopColor="currentColor" stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis hide domain={domain ?? around(values, limit)} allowDataOverflow />
        {limit != null && (
          <ReferenceLine y={limit} stroke="var(--border-strong)" strokeDasharray="3 4" />
        )}
        <Area
          dataKey="v"
          type="monotone"
          stroke="var(--color-v)"
          strokeWidth={2}
          strokeLinecap="round"
          fill={`url(#${fade})`}
          fillOpacity={1}
          connectNulls={false}
          isAnimationActive={false}
          dot={false}
          activeDot={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/**
 * The live history as chart series: at least one minute on screen, growing to 5 minutes
 * as readings arrive (empty slots on the left).
 */
export function useSeries() {
  const history = useApp((s) => s.history);
  const span = Math.min(HISTORY, Math.max(30, history.length));
  return <T,>(f: (s: Sample) => T | null): (T | null)[] => [
    ...Array<null>(Math.max(0, span - history.length)).fill(null),
    ...history.map((s) => (s.gap ? null : f(s))),
  ];
}
