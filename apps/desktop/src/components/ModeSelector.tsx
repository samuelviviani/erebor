import { Leaf, Scale, SlidersHorizontal, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Preset } from "../lib/api";
import { useT } from "../lib/i18n";
import { shareOf } from "../lib/store";
import { cx } from "./ui";

/** Each mode has its own colour: Eco green, Balanced blue, Performance orange. */
export const MODES: Record<Preset, { icon: LucideIcon; color: string; text: string }> = {
  eco: { icon: Leaf, color: "var(--go)", text: "text-go" },
  balanced: { icon: Scale, color: "var(--accent)", text: "text-accent" },
  performance: { icon: Zap, color: "var(--perf)", text: "text-perf" },
  custom: { icon: SlidersHorizontal, color: "var(--accent)", text: "" },
};

/** Custom share coloured like the mode it is closest to: green (eco) → blue → orange (performance). */
function shareColor(p: number) {
  const mix = (a: string, b: string, t: number) =>
    `color-mix(in oklch, ${b} ${Math.round(Math.min(1, Math.max(0, t)) * 100)}%, ${a})`;
  return p <= 50
    ? mix("var(--go)", "var(--accent)", (p - 25) / 25)
    : mix("var(--accent)", "var(--perf)", (p - 50) / 50);
}
/** One bar per 5% of the processor: the meter is also the custom slider's scale. */
const BARS = 20;
const snap = (v: number) => Math.min(100, Math.max(5, Math.round(v / 5) * 5));

/**
 * Performance mode as a power meter: twenty bars rising like a volume ramp light up to the
 * share of the processor the mode uses, in the mode's colour. Below, the modes as a radio group (arrow keys move the choice). With `onCustom`,
 * the meter itself is a slider: drag or click it, or use the arrow keys, to set a custom share.
 * `compact` (Home): one row of modes with the share beside them, no meter; Custom opens a
 * plain slider under the row, applied when released.
 */
export function ModeSelector({
  value,
  customPercent,
  withCustom,
  onChange,
  onCustom,
  labelledBy,
  unit = "CPU",
  compact,
}: {
  value: Preset;
  customPercent: number;
  /** Offer "Custom"; otherwise it appears only while selected. */
  withCustom?: boolean;
  onChange: (p: Preset) => void;
  /** Custom share chosen on the meter (sets the preset to "custom" too). */
  onCustom?: (percent: number) => void;
  labelledBy: string;
  /** What the share is of, next to the percentage. */
  unit?: string;
  compact?: boolean;
}) {
  const t = useT();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const meter = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setPending(null), [customPercent, value]);

  const list: Preset[] = [
    "eco",
    "balanced",
    "performance",
    ...(withCustom || value === "custom" ? (["custom"] as const) : []),
  ];
  const idx = list.indexOf(value);
  const n = list.length;
  const shown: Preset = drag != null ? "custom" : value;
  const share = drag ?? pending ?? shareOf(value, customPercent);
  const mode = MODES[shown];
  // The colour follows the share: a custom 90% looks like Performance, 30% like Eco.
  const color = shown === "custom" ? shareColor(share) : mode.color;

  const move = (i: number) => {
    const next = (i + n) % n;
    refs.current[next]?.focus();
    onChange(list[next]);
  };
  const commit = (v: number) => {
    setDrag(null);
    if (!onCustom) return;
    if (value === "custom" && v === customPercent) return;
    setPending(v);
    onCustom(v);
  };
  const at = (e: PointerEvent) => {
    const r = meter.current!.getBoundingClientRect();
    return snap(((e.clientX - r.left) / r.width) * 100 + 2.5);
  };

  const meterShown = !compact;
  const slider = compact && value === "custom" && onCustom;
  const release = () => {
    if (draft != null && draft !== customPercent) onCustom?.(draft);
    setDraft(null);
  };
  return (
    <div className="panel overflow-hidden p-1.5">
      {/* The meter */}
      {meterShown && (
        <div className="px-3 pt-3 pb-2">
          <div className="mb-2 flex items-baseline justify-between">
            <span
              className="text-sm font-semibold transition-colors duration-300"
              style={{ color }}
            >
              {t(`hw.mode.${shown}`)}
            </span>
            <span className="num text-xs text-muted">
              <span
                className="text-base font-semibold transition-colors duration-300"
                style={{ color }}
              >
                {share}%
              </span>{" "}
              {unit}
            </span>
          </div>
          <div
            ref={meter}
            {...(onCustom
              ? {
                  role: "slider",
                  tabIndex: 0,
                  "aria-label": t("hw.mode.custom"),
                  "aria-valuemin": 5,
                  "aria-valuemax": 100,
                  "aria-valuenow": share,
                  "aria-valuetext": `${share}%`,
                  onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDrag(at(e));
                  },
                  onPointerMove: (e: PointerEvent<HTMLDivElement>) =>
                    drag != null && setDrag(at(e)),
                  onPointerUp: (e: PointerEvent<HTMLDivElement>) => drag != null && commit(at(e)),
                  onPointerCancel: () => setDrag(null),
                  onKeyDown: (e: KeyboardEvent) => {
                    const d =
                      e.key === "ArrowRight" || e.key === "ArrowUp"
                        ? 5
                        : e.key === "ArrowLeft" || e.key === "ArrowDown"
                          ? -5
                          : 0;
                    if (!d) return;
                    e.preventDefault();
                    commit(snap(share + d));
                  },
                }
              : { "aria-hidden": true })}
            className={cx(
              "flex h-14 touch-none items-end gap-[3px] rounded-lg select-none focus-visible:outline-offset-4",
              onCustom && "cursor-ew-resize",
            )}
          >
            {Array.from({ length: BARS }, (_, i) => {
              const lit = (i + 1) * 5 <= share;
              return (
                <span
                  key={i}
                  className="flex-1 rounded-[3px] transition-colors duration-200"
                  style={{
                    height: `${26 + (74 * i) / (BARS - 1)}%`,
                    backgroundColor: lit ? color : "var(--surface-3)",
                  }}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* The modes */}
      <div className={cx(compact && "flex items-center gap-3")}>
        <div
          role="radiogroup"
          aria-labelledby={labelledBy}
          className={cx("relative grid gap-1", compact ? "min-w-0 flex-1" : "mt-1")}
          style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
        >
          {idx >= 0 && (
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 rounded-2xl border border-line-strong bg-surface-3 shadow-[var(--highlight)] transition-transform duration-300 ease-[var(--ease)]"
              style={{
                width: `calc((100% - ${(n - 1) * 4}px) / ${n})`,
                transform: `translateX(calc(${idx} * (100% + 4px)))`,
              }}
            />
          )}
          {list.map((id, i) => {
            const on = value === id;
            const Icon = MODES[id].icon;
            return (
              <button
                key={id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on || (idx < 0 && i === 0) ? 0 : -1}
                onClick={() => onChange(id)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowDown")
                    (e.preventDefault(), move(i + 1));
                  if (e.key === "ArrowLeft" || e.key === "ArrowUp")
                    (e.preventDefault(), move(i - 1));
                }}
                title={t(`hw.mode.${id}.desc`)}
                className={cx(
                  "relative z-10 flex min-w-0 items-center justify-center rounded-2xl px-1 text-xs font-medium transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none",
                  compact ? "gap-1.5 py-2" : "flex-col gap-1 py-2.5",
                  on ? MODES[id].text : "text-muted hover:text-fg",
                )}
                style={on && id === "custom" ? { color } : undefined}
              >
                <Icon className="size-4" aria-hidden />
                <span className={cx("max-w-full truncate", !compact && "text-2xs")}>
                  {t(`hw.mode.${id}`)}
                </span>
              </button>
            );
          })}
        </div>
        {compact && !slider && (
          <span className="num shrink-0 pr-3 text-xs text-muted">
            <span
              className="text-sm font-semibold transition-colors duration-300"
              style={{ color }}
            >
              {share}%
            </span>{" "}
            {unit}
          </span>
        )}
      </div>
      {slider && (
        <label className="mt-1.5 flex items-center gap-3 border-t border-line px-3 pt-3 pb-2">
          <span className="shrink-0 text-xs text-muted">
            {t("hw.mode.custom.share", { u: unit })}
          </span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={draft ?? share}
            onChange={(e) => setDraft(Number(e.target.value))}
            onPointerUp={release}
            onKeyUp={release}
            className="min-w-0 flex-1"
            style={{ accentColor: shareColor(draft ?? share) }}
          />
          <span
            className="num w-10 shrink-0 text-right text-sm font-semibold"
            style={{ color: shareColor(draft ?? share) }}
          >
            {draft ?? share}%
          </span>
        </label>
      )}
    </div>
  );
}
