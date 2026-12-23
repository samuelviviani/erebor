import { Pause, Zap } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import type { Preset } from "../lib/api";
import { useLocale, useT } from "../lib/i18n";
import { SnowCap } from "./Snow";
import { cx, PANEL } from "./ui";
import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";

/** Play that turns into stop; a ring runs around it while the miner is changing state. */
export function RunIcon({
  active,
  busy,
  className = "size-[22px]",
}: {
  active: boolean;
  busy?: boolean;
  className?: string;
}) {
  const layer =
    "absolute inset-0 size-full transition-[opacity,transform] duration-300 ease-[var(--ease)]";
  return (
    <span className={cx("relative inline-block shrink-0", className)} aria-hidden>
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={cx(layer, active ? "scale-50 rotate-90 opacity-0" : busy && "scale-[0.62]")}
      >
        <path d="M8 5.6c0-1.2 1.3-1.9 2.3-1.3l9.2 6.1c.9.6.9 2 0 2.6l-9.2 6.1c-1 .7-2.3 0-2.3-1.2z" />
      </svg>
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={cx(layer, !active ? "scale-50 -rotate-90 opacity-0" : busy && "scale-[0.62]")}
      >
        <rect x="5" y="5" width="14" height="14" rx="3.6" />
      </svg>
      {busy && (
        <svg viewBox="0 0 24 24" fill="none" className="absolute inset-0 size-full animate-spin">
          <circle cx="12" cy="12" r="10.8" stroke="currentColor" strokeWidth="2" opacity="0.2" />
          <path
            d="M12 1.2a10.8 10.8 0 0 1 10.8 10.8"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
    </span>
  );
}

/** Start (blue, the main action) or stop. */
export function RunButton({
  active,
  busy,
  disabled,
  label,
  onClick,
}: {
  active: boolean;
  busy: boolean;
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "run-button press relative flex h-[52px] min-w-0 flex-1 items-center justify-center gap-2.5 rounded-2xl px-3 text-[15px] font-semibold disabled:opacity-40",
        active
          ? "bg-fill hover:bg-danger/12 hover:text-danger"
          : "run-start bg-accent-solid text-accent-fg",
      )}
    >
      <SnowCap />
      <RunIcon active={active} busy={busy} />
      <span key={label} className="pop-in truncate">
        {label}
      </span>
    </button>
  );
}

/** The breaks offered, in minutes. */
const BREAKS = [30, 60, 240, 24 * 60];
const NOW = [60, 180, 480, 24 * 60];

/** A small clock: the slice is the break, from now to when mining starts again. */
function Dial({ minutes, delay }: { minutes: number; delay: number }) {
  const now = new Date();
  const from = ((now.getHours() % 12) * 60 + now.getMinutes()) / 2; // 12 h = 360°
  const sweep = Math.min(360, minutes / 2);
  return (
    <svg viewBox="0 0 40 40" fill="none" className="size-10" aria-hidden>
      <circle cx="20" cy="20" r="16" stroke="var(--surface-3)" strokeWidth="4" />
      <circle
        cx="20"
        cy="20"
        r="16"
        pathLength={360}
        stroke="var(--accent-solid)"
        strokeWidth="4"
        strokeLinecap={sweep < 360 ? "round" : "butt"}
        strokeDasharray={sweep < 360 ? `${sweep} 360` : "361 0"}
        transform={`rotate(${from - 90} 20 20)`}
        className="dial-sweep"
        style={{ animationDelay: `${delay}ms` }}
      />
      <path
        d="M20 20V11.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        transform={`rotate(${from} 20 20)`}
      />
      <circle cx="20" cy="20" r="1.8" fill="currentColor" />
    </svg>
  );
}

/**
 * "Pause for…": a break, then mining starts again by itself. `now`, "Mine now": the rules
 * that make it wait are ignored for a while, then count again.
 */
export function PauseFor({
  now = false,
  disabled,
  onPick,
}: {
  now?: boolean;
  disabled: boolean;
  onPick: (minutes: number) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const back = (m: number) => {
    const d = new Date(Date.now() + m * 60_000);
    const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    return d.toDateString() === new Date().toDateString()
      ? t("dash.stopFor.back", { t: time })
      : t("dash.stopFor.tomorrow", { t: time });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t(now ? "day.now" : "dash.stopFor")}
        disabled={disabled}
        className="pause-button press pop-in flex h-[52px] min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-fill px-3 text-[15px] font-semibold hover:bg-surface-3 disabled:opacity-40 aria-expanded:bg-surface-3"
      >
        {now ? (
          <Zap className="size-5 shrink-0" fill="currentColor" strokeWidth={0} aria-hidden />
        ) : (
          <Pause className="size-5 shrink-0" fill="currentColor" strokeWidth={0} aria-hidden />
        )}
        <span className="truncate">{t(now ? "day.now" : "dash.stopFor.short")}</span>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className={cx(PANEL, "w-[268px] p-2!")}>
        <p className="px-2 pt-1.5 pb-2 text-sm text-muted">
          {t(now ? "day.now.sub" : "dash.stopFor.sub")}
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          {(now ? NOW : BREAKS).map((m, i) => (
            <button
              key={m}
              type="button"
              onClick={() => (setOpen(false), onPick(m))}
              className="press flex flex-col items-center rounded-xl bg-fill px-2 pt-3.5 pb-3 hover:bg-surface-3"
            >
              <Dial minutes={m} delay={60 + i * 50} />
              <span className="mt-2.5 text-base font-semibold">
                {m < 60
                  ? t("dash.stopFor.min", { n: m })
                  : m === 60
                    ? t("dash.stopFor.hour")
                    : t("dash.stopFor.hours", { n: m / 60 })}
              </span>
              <span className="num text-xs text-muted">{back(m)}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export type Level = Exclude<Preset, "custom">;
export const LEVELS: Level[] = ["eco", "balanced", "performance"];

/** One picture per level, each with its own gesture (`.mode-*` in index.css). */
export function ModeIcon({ level, className }: { level: Level; className?: string }) {
  const parts: Record<Level, ReactNode> = {
    eco: (
      <g className="mode-leaf">
        <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
        <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
      </g>
    ),
    balanced: (
      <>
        <path d="M4.6 19A9.5 9.5 0 1 1 19.4 19" />
        <path className="mode-needle" d="M12 13V7.5" />
        <circle cx="12" cy="13" r="1.4" fill="currentColor" />
      </>
    ),
    performance: (
      <path
        className="mode-flame"
        d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
      />
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cx("shrink-0 overflow-visible", className)}
    >
      {parts[level]}
    </svg>
  );
}

export const LEVEL_TONE: Record<Level, string> = {
  eco: "text-go",
  balanced: "text-accent",
  performance: "text-perf",
};

/** The three levels under one sliding thumb; none is lit while the share is set by hand. */
export function LevelPicker({
  value,
  labelledBy,
  describe,
  onPick,
}: {
  value: Preset;
  labelledBy: string;
  describe: (l: Level) => string;
  onPick: (l: Level) => void;
}) {
  const t = useT();
  const i = LEVELS.indexOf(value as Level);
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="relative grid grid-cols-3 rounded-2xl bg-fill p-[3px]"
    >
      <span
        aria-hidden
        className={cx(
          "absolute top-[3px] bottom-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-[13px] bg-nav-active shadow-[0_1px_4px_rgb(0_0_0/0.18)] transition-[transform,opacity] duration-[380ms] ease-[var(--ease)]",
          i < 0 && "opacity-0",
        )}
        style={{ transform: `translateX(${Math.max(0, i) * 100}%)` }}
      />
      {LEVELS.map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={value === l}
          title={describe(l)}
          onClick={() => value !== l && onPick(l)}
          className={cx(
            "mode press relative flex h-[66px] flex-col items-center justify-center gap-1.5 rounded-[13px] text-sm",
            value === l ? "font-semibold" : "text-muted hover:text-fg",
          )}
        >
          <ModeIcon
            level={l}
            className={cx(
              "size-[22px] transition-colors duration-300",
              value === l && LEVEL_TONE[l],
            )}
          />
          {t(`day.mode.${l}`)}
        </button>
      ))}
    </div>
  );
}

/** The share by hand, 5% at a time; `onCommit` when the thumb is let go. */
export function ShareSlider({
  value,
  label,
  onChange,
  onCommit,
}: {
  value: number;
  label: string;
  onChange: (v: number) => void;
  onCommit: () => void;
}) {
  return (
    <input
      type="range"
      min={5}
      max={100}
      step={5}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={onCommit}
      onKeyUp={onCommit}
      className="range pop-in mt-4"
      style={{ "--v": (value - 5) / 95 } as CSSProperties}
    />
  );
}
