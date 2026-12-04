import { type ReactNode } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./shadcn/input-group";
import { ToggleGroup, ToggleGroupItem } from "./shadcn/toggle-group";
import type { AppConfig } from "../lib/api";
import { useApp } from "../lib/store";
import { Field, FieldContent, FieldDescription, FieldTitle } from "./shadcn/field";
import {
  Item as ShItem,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "./shadcn/item";
import { Button, cx, Explain, type HelpTerm, Input } from "./ui";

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
        <div className="mb-2.5 flex min-h-7 items-center justify-between gap-3 px-1">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            {title}
            {help && <Explain term={help} align="left" />}
          </h2>
          {aside && <div className="text-xs text-faint">{aside}</div>}
        </div>
      )}
      <ItemGroup className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--highlight)]">
        {children}
      </ItemGroup>
    </section>
  );
}

/** One colour per meaning, for the bare glyph at the start of a row (no tile behind it). */
export const TONES = {
  blue: "text-accent",
  green: "text-go",
  orange: "text-perf",
  red: "text-stop",
  yellow: "text-hold",
  indigo: "text-[#5e5ce6]",
  violet: "text-[#a855f7]",
  teal: "text-[#14b8a6]",
  pink: "text-[#ec4899]",
  gray: "text-faint",
} as const;
export type Tone = keyof typeof TONES;

/** One row: icon, what it is (and at most one short line of help), the control on the right. */
export function Item({
  icon,
  tone = "gray",
  label,
  hint,
  children,
}: {
  icon?: ReactNode;
  tone?: Tone;
  label: string;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ShItem className="min-h-13 flex-nowrap gap-3.5 rounded-none px-4 py-2.5">
      {icon && (
        <ItemMedia
          aria-hidden
          className={cx("w-5 [&_svg]:size-[18px] [&_svg]:stroke-[2]", TONES[tone])}
        >
          {icon}
        </ItemMedia>
      )}
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="font-normal text-fg">{label}</ItemTitle>
        {hint && (
          <ItemDescription className="line-clamp-none text-xs leading-relaxed text-faint">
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
 * lined up with that row's text (past the icon), so they read as part of it.
 */
export function Sub({ children }: { children: ReactNode }) {
  return <div className="space-y-4 bg-bg/40 py-4 pr-4 pl-[50px] text-sm">{children}</div>;
}

/** One field inside a `Sub`: its name on the left, the control and a plain hint on the right. */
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
    <Field className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
      <FieldTitle className="font-normal text-muted sm:pt-2">{label}</FieldTitle>
      <FieldContent className="min-w-0">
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

export function StepButton({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant="outline"
      size="icon-sm"
      onClick={onClick}
      disabled={disabled}
      aria-label={label === "+" ? "+5 °C" : "−5 °C"}
      className="press rounded-full text-base text-muted"
    >
      {label}
    </Button>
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
    <InputGroup className="w-auto">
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
        <InputGroupAddon align="inline-end" className="text-xs font-normal text-faint">
          {suffix}
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

export const MONTHS = {
  it: ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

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
          className="press min-w-11 rounded-full! border-line px-2.5 text-xs text-faint shadow-none hover:border-line-strong hover:bg-transparent hover:text-fg data-[state=on]:border-accent/30 data-[state=on]:bg-accent-soft data-[state=on]:text-accent"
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
