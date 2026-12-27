import { type ReactNode } from "react";
import { HISTORY, useApp, type Sample } from "../lib/store";
import { Area, AreaChart, YAxis } from "recharts";
import { ChartContainer } from "./shadcn/chart";
import { cx } from "./ui";

/**
 * Live chart of the last few minutes (shadcn Chart, no axes). `max` fixes the scale (100 for
 * percentages); otherwise it follows the data. `close`: from just under the lowest reading
 * instead of zero, so small changes show. A missing reading breaks the line.
 */
export function Spark({
  values,
  max,
  close,
  tone = "text-accent",
  label,
}: {
  values: (number | null)[];
  max?: number;
  close?: boolean;
  tone?: string;
  label: string;
}) {
  if (values.filter((v) => v != null).length < 2)
    return <div className="h-9 border-b border-dashed border-line" aria-hidden />;
  const data = values.map((v, i) => ({ i, v }));
  return (
    <ChartContainer
      config={{ v: { label, color: "currentColor" } }}
      className={cx("aspect-auto h-9 w-full", tone)}
      role="img"
      aria-label={label}
    >
      <AreaChart
        data={data}
        margin={{ top: 2, right: 0, bottom: 0, left: 0 }}
        accessibilityLayer={false}
      >
        <YAxis
          hide
          domain={[close ? (low: number) => low * 0.9 : 0, max ?? (close ? "dataMax" : "auto")]}
          allowDataOverflow
        />
        <Area
          dataKey="v"
          type="monotone"
          stroke="var(--color-v)"
          strokeWidth={1.75}
          fill="var(--color-v)"
          fillOpacity={0.12}
          connectNulls={false}
          isAnimationActive={false}
          dot={false}
          activeDot={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/** One reading with its live chart, open on the page (no box): icon and label, value, chart. */
export function Meter({
  label,
  value,
  sub,
  values,
  max,
  tone,
  valueTone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  values: (number | null)[];
  max?: number;
  /** Colour of the chart. */
  tone: string;
  /** Colour of the figure, when it says something (hot, below expected). */
  valueTone?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-muted">{label}</p>
      <p className={cx("num mt-0.5 text-xl font-semibold whitespace-nowrap", valueTone)}>{value}</p>
      <div className="mt-2">
        <Spark values={values} max={max} tone={tone} label={label} />
      </div>
      {sub && <p className="num mt-1.5 text-xs text-faint">{sub}</p>}
    </div>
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
