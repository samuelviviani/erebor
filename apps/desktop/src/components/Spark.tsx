import { type ReactNode } from "react";
import { HISTORY, useApp, type Sample } from "../lib/store";
import { Area, AreaChart, YAxis } from "recharts";
import { ChartContainer } from "./shadcn/chart";
import { cx } from "./ui";

/**
 * Live chart of the last few minutes (shadcn Chart, no axes). `max` fixes the scale (100 for
 * percentages); otherwise it follows the data. A missing reading breaks the line.
 */
export function Spark({
  values,
  max,
  tone = "text-accent",
  label,
}: {
  values: (number | null)[];
  max?: number;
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
        <YAxis hide domain={[0, max ?? "auto"]} allowDataOverflow />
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
  icon,
  label,
  value,
  sub,
  values,
  max,
  tone,
  valueTone,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  values: (number | null)[];
  max?: number;
  /** Colour of the chart (and of the icon). */
  tone: string;
  /** Colour of the figure, when it says something (hot, below expected). */
  valueTone?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-xs text-faint">
        <span className={cx("[&>svg]:size-3.5", tone)}>{icon}</span>
        {label}
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className={cx("num text-xl font-semibold tracking-tight", valueTone)}>{value}</span>
        {sub && <span className="num truncate text-xs text-faint">{sub}</span>}
      </div>
      <div className="mt-2">
        <Spark values={values} max={max} tone={tone} label={label} />
      </div>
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
