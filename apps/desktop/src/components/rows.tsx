import { type ReactNode } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./shadcn/input-group";
import { ToggleGroup, ToggleGroupItem } from "./shadcn/toggle-group";
import type { AppConfig } from "../lib/api";
import { minutesToTime, timeToMinutes } from "../lib/format";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { Field, FieldContent, FieldDescription, FieldTitle } from "./shadcn/field";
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

/** One field inside a `Sub`: its name, the control and a plain hint under it. */
export function SubField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Field className="grid gap-y-1.5">
      <FieldTitle className="font-normal text-muted">{label}</FieldTitle>
      <FieldContent className="min-w-0 items-start">
        {children}
        {hint && (
          <FieldDescription className="mt-1 text-xs leading-relaxed text-faint">
            {hint}
          </FieldDescription>
        )}
      </FieldContent>
    </Field>
  );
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
  prefix?: string;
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

/** On/off chips for days or months: tinted when on, outlined when off. */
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
      className="flex-wrap"
    >
      {labels.map((d, i) => (
        <ToggleGroupItem
          key={i}
          value={String(i)}
          variant="outline"
          size="sm"
          className="press min-w-11 rounded-full! border-transparent px-2.5 text-xs text-muted h-9! min-w-12! shadow-none hover:bg-fill hover:text-fg data-[state=on]:bg-accent-solid data-[state=on]:text-accent-fg"
        >
          {d}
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

/** "from [08:00] to [19:00]", saved when leaving each field. */
export function TimeRange({
  start,
  end,
  onStart,
  onEnd,
}: {
  start: number;
  end: number;
  onStart: (m: number) => void;
  onEnd: (m: number) => void;
}) {
  const t = useT();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-muted">
      {t("settings.schedule.from")}
      <Input
        type="time"
        aria-label={t("settings.schedule.from")}
        className="w-auto"
        defaultValue={minutesToTime(start)}
        onBlur={(e) => onStart(timeToMinutes(e.target.value))}
      />
      {t("settings.schedule.to")}
      <Input
        type="time"
        aria-label={t("settings.schedule.to")}
        className="w-auto"
        defaultValue={minutesToTime(end)}
        onBlur={(e) => onEnd(timeToMinutes(e.target.value))}
      />
    </span>
  );
}
