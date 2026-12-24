import { type CSSProperties, type ReactNode, useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./shadcn/input-group";
import { ToggleGroup, ToggleGroupItem } from "./shadcn/toggle-group";
import type { AppConfig } from "../lib/api";
import { minutesToTime, timeToMinutes } from "../lib/format";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import {
  Item as ShItem,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "./shadcn/item";
import { Explain, type HelpTerm, Input } from "./ui";

/**
 * Settings-style rows shared by Settings, Energy and Computer: a titled group, one row per
 * option (label, one short line of help, the control on the right) and small inputs.
 */
export const DAYS = {
  it: ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
};

export type Props = { c: AppConfig; save: (next: AppConfig) => Promise<void> };

/** A titled block of rows. `aside`: a live reading or an action on the heading's right. */
export function Group({
  title,
  help,
  aside,
  children,
}: {
  title?: string;
  help?: HelpTerm;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      {title && (
        <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
          <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-fg">
            {title}
            {help && <Explain term={help} align="left" />}
          </h2>
          {aside && <div className="text-xs text-faint">{aside}</div>}
        </div>
      )}
      <ItemGroup className="divide-y divide-line rounded-2xl border border-line bg-surface px-4 shadow-soft empty:hidden">
        {children}
      </ItemGroup>
    </section>
  );
}

/** One row: what it is (and at most one short line of help), the control on the right. */
export function Item({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ShItem className="min-h-[60px] flex-nowrap gap-5 rounded-none px-0 py-3">
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="text-[15px] font-normal text-fg">{label}</ItemTitle>
        {hint && (
          <ItemDescription className="line-clamp-none text-sm leading-normal text-muted">
            {hint}
          </ItemDescription>
        )}
      </ItemContent>
      {children && <ItemActions className="shrink-0">{children}</ItemActions>}
    </ShItem>
  );
}

/**
 * What an option opens up once it is on: its fields, under the row that turned it on and
 * set in behind a line, so they read as part of it.
 */
export function Sub({ children }: { children: ReactNode }) {
  return <div className="space-y-3 py-3 pl-5 text-base">{children}</div>;
}

/** A short number with its unit around it, e.g. "€ [0,25] /kWh". Saved when leaving the field. */
export function NumberField({
  label,
  value,
  onCommit,
  prefix,
  suffix,
  placeholder,
}: {
  label: string;
  value: number | null;
  onCommit: (v: number | null) => void;
  prefix?: ReactNode;
  suffix?: string;
  placeholder?: string;
}) {
  const locale = useApp((s) => (s.config?.language === "en" ? "en-US" : "it-IT"));
  const parse = (v: string) => {
    const n = Number(v.trim().replace(",", "."));
    return v.trim() === "" || !Number.isFinite(n) ? null : n;
  };
  return (
    <InputGroup className="w-fit">
      {prefix && <InputGroupAddon className="font-normal text-faint">{prefix}</InputGroupAddon>}
      <InputGroupInput
        className="num w-14 flex-none text-right"
        inputMode="decimal"
        aria-label={label}
        placeholder={placeholder}
        defaultValue={
          value == null
            ? ""
            : value.toLocaleString(locale, {
                useGrouping: false,
                maximumFractionDigits: 4,
              })
        }
        onBlur={(e) => {
          const v = parse(e.target.value);
          if (v !== value) onCommit(v);
        }}
      />
      {suffix && (
        <InputGroupAddon align="inline-end" className="text-sm font-normal text-muted">
          {suffix}
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

/** The days it counts on: a circle each, tinted when on. */
export function Toggles({
  labels,
  value,
  onChange,
}: {
  labels: string[];
  value: boolean[];
  onChange: (v: boolean[]) => void;
}) {
  return (
    <ToggleGroup
      type="multiple"
      spacing={1.5}
      value={labels.map((_, i) => String(i)).filter((i) => value[+i])}
      onValueChange={(on) => onChange(labels.map((_, i) => on.includes(String(i))))}
    >
      {labels.map((d, i) => (
        <ToggleGroupItem
          key={i}
          value={String(i)}
          aria-label={d}
          title={d}
          className="press size-8! min-w-0! rounded-full! bg-fill p-0! text-sm font-semibold text-muted hover:bg-surface-3 hover:text-fg data-[state=on]:bg-accent-soft data-[state=on]:text-accent"
        >
          {d[0]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** A short text saved when leaving the field. */
export function TextField({
  label,
  value,
  onCommit,
  placeholder,
  secret,
  wide,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  secret?: boolean;
  wide?: boolean;
}) {
  return (
    <Input
      key={value}
      aria-label={label}
      type={secret ? "password" : "text"}
      className={wide ? "w-full" : "w-40"}
      spellCheck={false}
      autoComplete="off"
      placeholder={placeholder}
      defaultValue={value}
      onBlur={(e) => {
        if (e.target.value.trim() !== value) onCommit(e.target.value.trim());
      }}
    />
  );
}

const DAY = 1440;
/** The bar's steps; the exact minute can be typed. */
const STEP = 15;

/**
 * Hours of the day: "[19:00] – [08:00]" to type, and the day as a bar whose two ends are
 * dragged. Past midnight the bar is lit at both sides. `aside`: what goes with the hours.
 */
export function TimeRange({
  start,
  end,
  onStart,
  onEnd,
  aside,
}: {
  start: number;
  end: number;
  onStart: (m: number) => void;
  onEnd: (m: number) => void;
  aside?: ReactNode;
}) {
  const t = useT();
  // Followed while an end is dragged, saved when it is let go.
  const [drag, setDrag] = useState<{ which: "start" | "end"; m: number } | null>(null);
  const from = drag?.which === "start" ? drag.m : start;
  const to = drag?.which === "end" ? drag.m : end;
  const commit = () => {
    if (!drag) return;
    if (drag.which === "start" && drag.m !== start) onStart(drag.m);
    if (drag.which === "end" && drag.m !== end) onEnd(drag.m);
    setDrag(null);
  };
  const time = (label: string, value: number, save: (m: number) => void) => (
    <Input
      key={value}
      type="time"
      aria-label={label}
      className="num w-auto"
      defaultValue={minutesToTime(value)}
      onBlur={(e) => {
        const m = timeToMinutes(e.target.value);
        if (e.target.value && m !== value) save(m);
      }}
    />
  );
  // Midnight as an end is the right edge of the day (saved as 0).
  const until = to === 0 ? DAY : to;
  const thumb = (which: "start" | "end", label: string, value: number) => (
    <input
      type="range"
      min={which === "end" ? STEP : 0}
      max={which === "end" ? DAY : DAY - STEP}
      step={STEP}
      value={value}
      aria-label={label}
      aria-valuetext={minutesToTime(value % DAY)}
      onChange={(e) => setDrag({ which, m: Number(e.target.value) % DAY })}
      onPointerUp={commit}
      onKeyUp={commit}
      onBlur={commit}
      className={`range hours-${which}`}
    />
  );
  const lit =
    from < until
      ? [[from, until]]
      : [
          [0, until],
          [from, DAY],
        ];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-muted">
        {time(t("settings.schedule.from"), from, onStart)}
        <span aria-hidden>–</span>
        {time(t("settings.schedule.to"), to, onEnd)}
        {aside && <span className="ml-auto">{aside}</span>}
      </div>
      <div className="hours mt-3.5">
        {lit.map(([a, b], i) => (
          <span
            key={i}
            className="hours-lit"
            style={{ "--a": a / DAY, "--b": b / DAY } as CSSProperties}
          />
        ))}
        {thumb("start", t("settings.schedule.start"), from)}
        {thumb("end", t("settings.schedule.end"), until)}
      </div>
      <div className="num mt-1 flex justify-between px-[5px] text-xs text-muted" aria-hidden>
        {["00", "06", "12", "18", "24"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
    </div>
  );
}
