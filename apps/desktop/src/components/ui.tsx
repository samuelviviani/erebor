import { CircleHelp, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useT } from "../lib/i18n";
import { cn } from "../lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./shadcn/alert-dialog";
import { Alert } from "./shadcn/alert";
import { Button } from "./shadcn/button";
import { Card as ShCard } from "./shadcn/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./shadcn/dialog";
import { Field as ShField, FieldDescription, FieldLabel } from "./shadcn/field";
import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";
import {
  Select as ShSelect,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./shadcn/select";
import { ToggleGroup, ToggleGroupItem } from "./shadcn/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./shadcn/tooltip";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ShCard
      className={cn(
        "block rounded-3xl border-line p-5 shadow-[var(--highlight),var(--shadow)]",
        className,
      )}
    >
      {children}
    </ShCard>
  );
}

/** Glossary terms explained in plain language (texts in i18n: `help.<term>.title/.body`). */
export type HelpTerm = "pool" | "wallet" | "kryptex" | "btc" | "auto" | "temp" | "power" | "miner";

/**
 * "?" button that opens a short, plain-language explanation (shadcn Popover: click, Enter
 * or Space opens it; Escape or a click outside closes it).
 */
export function Explain({
  term,
  align = "center",
}: {
  term: HelpTerm;
  align?: "center" | "left" | "right";
}) {
  const t = useT();
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${t("help.what")} ${t(`help.${term}.title`)}`}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex rounded-full align-middle font-sans text-faint transition-colors duration-200 hover:text-accent data-[state=open]:text-accent"
      >
        <CircleHelp className="size-[15px]" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        role="dialog"
        aria-label={t(`help.${term}.title`)}
        align={({ center: "center", left: "start", right: "end" } as const)[align]}
        className="w-76 text-left text-sm leading-relaxed font-normal tracking-normal text-muted normal-case"
      >
        <span className="mb-1.5 block text-base font-semibold text-fg">
          {t(`help.${term}.title`)}
        </span>
        {t(`help.${term}.body`)}
      </PopoverContent>
    </Popover>
  );
}

export { Button } from "./shadcn/button";
export { Badge } from "./shadcn/badge";
export { Input } from "./shadcn/input";
export { Progress } from "./shadcn/progress";
export { Switch } from "./shadcn/switch";

/** A shadcn Tooltip on any element (hover or keyboard focus); no text, no tooltip. */
export function Tip({
  content,
  children,
  side,
}: {
  content?: ReactNode;
  children: ReactElement;
  side?: "top" | "right" | "bottom" | "left";
}) {
  if (content == null || content === "") return children;
  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} sideOffset={4} className="max-w-72 rounded-lg bg-fg text-bg">
          {content}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Radix reserves "" for "no selection"; here it is an ordinary choice ("none", "keep", "all"). */
const EMPTY = "\u0000";
const enc = (v: string) => (v === "" ? EMPTY : v);

/**
 * A shadcn Select over a flat list of choices. `label` names it for screen readers when no
 * Field is around it.
 */
export function Select({
  value,
  onChange,
  items,
  label,
  className,
  size,
}: {
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: ReactNode }[];
  label?: string;
  className?: string;
  size?: "sm" | "default";
}) {
  return (
    <ShSelect value={enc(value)} onValueChange={(v) => onChange(v === EMPTY ? "" : v)}>
      <SelectTrigger aria-label={label} size={size} className={cn("w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="rounded-xl">
        {items.map((i) => (
          <SelectItem key={i.value} value={enc(i.value)} className="rounded-lg">
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </ShSelect>
  );
}

/** A label above its control (the control sits inside the label, so they are linked). */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <ShField className="gap-1.5">
      <FieldLabel className="block font-normal">
        <span className="mb-1.5 block text-sm font-medium text-muted">{label}</span>
        {children}
      </FieldLabel>
      {hint && (
        <FieldDescription className="text-xs leading-relaxed text-faint">{hint}</FieldDescription>
      )}
    </ShField>
  );
}

/**
 * Segmented control (shadcn ToggleGroup, one choice) with a thumb that slides to the
 * chosen option, measured so labels of any width work.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "md",
}: {
  value: T;
  /** `title`: accessible name when the option shows only an icon. */
  options: { value: T; label: string; icon?: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md" | "lg";
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  const idx = options.findIndex((o) => o.value === value);
  const labels = options.map((o) => o.label).join("|");
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[idx];
      setThumb(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [idx, labels]);
  return (
    <ToggleGroup
      type="single"
      value={value}
      // Clicking the chosen option again would clear it: a segmented control always has one.
      onValueChange={(v) => v && onChange(v as T)}
      aria-label={label}
      className="relative max-w-full rounded-full bg-fill p-[3px]"
    >
      {thumb && thumb.w > 0 && (
        <span
          aria-hidden
          className="absolute top-[3px] bottom-[3px] left-0 rounded-full bg-nav-active shadow-[0_1px_3px_rgb(0_0_0/0.15)] transition-[transform,width] duration-300 ease-[var(--ease)]"
          style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }}
        />
      )}
      {options.map((o, i) => (
        <Tip key={o.value} content={o.title}>
          <ToggleGroupItem
            ref={(el) => {
              refs.current[i] = el;
            }}
            value={o.value}
            aria-label={o.title}
            className={cx(
              "press relative z-10 min-w-0 gap-1.5 rounded-full! font-medium whitespace-nowrap hover:bg-transparent data-[state=on]:bg-transparent [&>svg]:size-3.5",
              size === "sm"
                ? "h-7 px-3 text-xs"
                : size === "lg"
                  ? "h-[34px] px-5 text-base"
                  : "h-8 px-3.5 text-sm",
              value === o.value ? "font-semibold text-fg" : "text-muted hover:text-fg",
            )}
          >
            {o.icon}
            {o.label}
          </ToggleGroupItem>
        </Tip>
      ))}
    </ToggleGroup>
  );
}

const NOTICE: Record<"neutral" | "ok" | "warn" | "err", [string, string]> = {
  neutral: ["border-line bg-surface-2/70 text-muted", "text-faint"],
  ok: ["border-accent/25 bg-accent-soft text-fg", "text-accent"],
  warn: ["border-warn/25 bg-warn/8 text-fg", "text-warn"],
  err: ["border-danger/25 bg-danger/8 text-fg", "text-danger"],
};

/** An inline message (shadcn Alert) tinted by meaning. */
export function Notice({
  tone = "neutral",
  icon,
  children,
}: {
  tone?: "neutral" | "ok" | "warn" | "err";
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Alert
      // Only problems interrupt a screen reader; the rest is plain text on the page.
      role={tone === "err" ? "alert" : "note"}
      className={cx(
        "rounded-2xl leading-relaxed",
        icon != null && "grid-cols-[1rem_1fr] gap-x-3",
        NOTICE[tone][0],
      )}
    >
      {icon && <span className={cx("mt-0.5 [&>svg]:size-4", NOTICE[tone][1])}>{icon}</span>}
      <div className={cx("min-w-0", icon ? "col-start-2" : "col-span-2")}>{children}</div>
    </Alert>
  );
}

/** The floating panels (notifications, "Stop for…"): frosted glass over the page. */
export const PANEL = "glass flex flex-col gap-0 overflow-hidden rounded-2xl p-0 outline-none";

/** Modal window (shadcn Dialog): Escape and a click outside close it, focus stays inside. */
export function Modal({
  open,
  onClose,
  title,
  icon,
  children,
  actions,
  closeLabel,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  closeLabel: string;
  /** `log`: room for long lines. */
  wide?: boolean | "log";
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        // No focus ring on the first control at open; Tab still reaches every one.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        tabIndex={-1}
        className={cx(
          "flex flex-col gap-0 overflow-hidden border-line bg-surface p-0 shadow-[var(--shadow-lg)] outline-none",
          "max-h-[calc(100vh-48px)] rounded-3xl",
          wide === "log" ? "sm:max-w-[820px]" : wide ? "sm:max-w-[600px]" : "sm:max-w-[440px]",
        )}
      >
        <DialogHeader className="flex-row items-start gap-4 px-7 pt-7">
          {icon && <div className="shrink-0">{icon}</div>}
          <DialogTitle className="min-w-0 flex-1 self-center font-display text-xl leading-snug">
            {title}
          </DialogTitle>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={closeLabel}
              className="-mt-0.5 -mr-2 rounded-full text-faint"
            >
              <X />
            </Button>
          </DialogClose>
        </DialogHeader>
        {children && (
          <div className="mt-3 min-h-0 overflow-y-auto px-7 pb-1 text-sm leading-relaxed text-muted">
            {children}
          </div>
        )}
        {actions ? (
          <DialogFooter className="flex-wrap gap-2 px-7 pt-6 pb-7">{actions}</DialogFooter>
        ) : (
          <div className="h-7" />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A question before something that can't be undone (shadcn AlertDialog). */
export function ConfirmDialog({
  open,
  title,
  text,
  icon,
  confirmLabel,
  cancelLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title?: ReactNode;
  text: ReactNode;
  icon?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialogContent className="rounded-3xl border-line bg-surface p-7 shadow-[var(--shadow-lg)] sm:max-w-[440px]">
        <AlertDialogHeader className="flex-row items-start gap-4 text-left">
          {icon && <div className="shrink-0">{icon}</div>}
          <div className="min-w-0 flex-1 self-center">
            <AlertDialogTitle className="font-display text-xl leading-snug">
              {title ?? text}
            </AlertDialogTitle>
            {title ? (
              <AlertDialogDescription className="mt-3 leading-relaxed">
                {text}
              </AlertDialogDescription>
            ) : null}
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter className="pt-2">
          <AlertDialogCancel variant="ghost">{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            variant={danger ? "destructive" : "default"}
            // The caller closes it; letting Radix close too would also report a cancel.
            onClick={(e) => (e.preventDefault(), onConfirm())}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
