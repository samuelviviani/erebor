import type { AppConfig, Status } from "../lib/api";
import { inWindow, minuteOf, priceAt } from "../lib/day";
import { useT } from "../lib/i18n";
import { DAYS } from "./rows";
import { cx } from "./ui";

/** Today's price hour by hour: cheap in blue, dear in amber, the hour of now outlined. */
export function PriceHours({
  c,
  status,
  className,
}: {
  c: AppConfig;
  status: Status | null;
  className?: string;
}) {
  const now = new Date();
  const hour = Math.floor(minuteOf(now) / 60);
  const prices = Array.from({ length: 24 }, (_, h) => priceAt(c, status, now, h * 60) ?? 0);
  const [min, max] = [Math.min(...prices), Math.max(...prices)];
  return (
    <span className={cx("flex min-h-0 flex-col", className)} aria-hidden>
      <span className="flex min-h-0 flex-1 items-end gap-0.5">
        {prices.map((p, h) => (
          <span
            key={h}
            className={cx(
              "min-w-0 flex-1 rounded-[3px] transition-[height,background-color] duration-300",
              max > min && p === max
                ? "bg-warn/70"
                : max > min && p === min
                  ? "bg-accent-solid/80"
                  : "bg-bar",
              h === hour && "outline-2 outline-offset-1 outline-fg",
            )}
            style={{ height: `${max > 0 ? Math.max(6, (p / max) * 100) : 6}%` }}
          />
        ))}
      </span>
      <span className="num mt-2 flex justify-between text-xs text-muted">
        {["00", "06", "12", "18", "24"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </span>
    </span>
  );
}

/** The week, a line per day: lit in the hours its schedule lets it mine. */
export function WeekHours({ c, className }: { c: AppConfig; className?: string }) {
  const { enabled, days, startMinute, endMinute } = c.schedule;
  const on = (d: number, h: number) =>
    !enabled || inWindow(days, startMinute, endMinute, d, h * 60 + 30);
  return (
    <span className={cx("flex min-h-0 flex-col", className)} aria-hidden>
      <span className="grid min-h-0 flex-1 grid-rows-7 gap-[3px]">
        {DAYS[c.language].map((name, d) => (
          <span key={name} className="flex min-h-0 items-center gap-[3px]">
            <span className="w-4 shrink-0 text-2xs leading-none text-muted">{name[0]}</span>
            {Array.from({ length: 24 }, (_, h) => (
              <span
                key={h}
                className={cx(
                  "h-full min-w-0 flex-1 rounded-[2px] transition-colors duration-200",
                  on(d, h) ? "bg-accent-solid/80" : "bg-surface-3",
                )}
              />
            ))}
          </span>
        ))}
      </span>
      <span className="num mt-1.5 flex justify-between pl-5 text-xs text-muted">
        {["00", "06", "12", "18", "24"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </span>
    </span>
  );
}

/** Degrees the dial spans. */
const SPAN = 110;
const at = (deg: number, r: number) => {
  const a = (Math.min(SPAN, Math.max(0, deg)) / SPAN - 1) * Math.PI;
  return `${(100 + r * Math.cos(a)).toFixed(2)} ${(96 + r * Math.sin(a)).toFixed(2)}`;
};
const arc = (to: number) => `M${at(0, 80)}A80 80 0 0 1 ${at(to, 80)}`;

/** The hottest chip on a dial, with a notch at the limit. */
export function TempDial({
  temp,
  max,
  className,
}: {
  temp: number | null;
  max: number;
  className?: string;
}) {
  const t = useT();
  const tone =
    temp == null || temp < max - 10
      ? "stroke-accent-solid"
      : temp < max
        ? "stroke-warn"
        : "stroke-danger";
  const line = { fill: "none", strokeWidth: 11, strokeLinecap: "round" } as const;
  return (
    <svg
      viewBox="0 0 200 108"
      role="img"
      aria-label={t("computer.dial", { t: temp == null ? "—" : Math.round(temp), max })}
      className={className}
    >
      <path d={arc(SPAN)} className="stroke-surface-3" {...line} />
      {temp != null && temp > 0 && <path d={arc(temp)} className={tone} {...line} />}
      <path
        d={`M${at(max, 67)}L${at(max, 93)}`}
        className="stroke-warn"
        strokeWidth={4}
        strokeLinecap="round"
      />
      <text x="100" y="92" textAnchor="middle" className="num fill-fg text-[36px] font-bold">
        {temp == null ? "—" : `${Math.round(temp)}°`}
      </text>
    </svg>
  );
}

/** Coins on the left, running into where they are paid. */
export function PayoutFlow({ coins, dest }: { coins: React.ReactNode; dest: React.ReactNode }) {
  return (
    <span className="flex items-center" aria-hidden>
      <span className="flex pl-3 [&>*]:-ml-3 [&>*]:box-content [&>*]:border-[3px] [&>*]:border-surface">
        {coins}
      </span>
      <span className="payout-wire" />
      {dest}
    </span>
  );
}
