import { Clock, MousePointer2Off, TrendingUp, type LucideIcon } from "lucide-react";
import { useId } from "react";
import type { AppConfig } from "../lib/api";
import { minutesToTime, money } from "../lib/format";
import { useLocale, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { useLiveConfig } from "./LiveConfig";
import { Switch } from "./shadcn/switch";
import { cx, Select } from "./ui";

/** The values offered: near ones where they matter, then further apart. */
const IDLE = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240];
const PROFIT = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10];

/**
 * The two rules changed by the day: mine only while nobody uses the computer, only when it
 * pays. Off, a row says what happens instead; on, its value is a menu in that same place.
 */
export function Rules({ c, save }: { c: AppConfig; save: (next: AppConfig) => void }) {
  const t = useT();
  const locale = useLocale();
  const { energy: e, performance: p } = c;
  const setIdle = (idleMinutes: number | null) =>
    save({ ...c, performance: { ...p, idleMinutes } });
  const setPays = (patch: Partial<typeof e>) => save({ ...c, energy: { ...e, ...patch } });
  const time = (m: number) =>
    [m >= 60 && `${Math.floor(m / 60)} h`, m % 60 > 0 && `${m % 60} min`].filter(Boolean).join(" ");
  return (
    <div className="divide-y divide-line rounded-2xl bg-fill">
      <Rule
        icon={MousePointer2Off}
        text={t("day.when.idle")}
        name={t("settings.idle")}
        otherwise={t("day.when.idle.off")}
        on={p.idleMinutes != null}
        onToggle={(on) => setIdle(on ? 5 : null)}
        values={IDLE}
        value={p.idleMinutes ?? 5}
        onPick={setIdle}
        show={(m) => t("day.when.idle.after", { t: time(m) })}
      />
      <Rule
        icon={TrendingUp}
        text={t("day.when.pays")}
        name={t("settings.stopUnprofitable.short")}
        otherwise={t("day.when.pays.off")}
        on={e.stopIfUnprofitable}
        onToggle={(stopIfUnprofitable) => setPays({ stopIfUnprofitable })}
        values={PROFIT}
        value={e.minProfitPerDay}
        onPick={(minProfitPerDay) => setPays({ minProfitPerDay })}
        show={(v) =>
          v === 0
            ? t("day.when.pays.any")
            : t("day.when.pays.from", { v: money(v, e.currency ?? "EUR", locale) })
        }
      />
    </div>
  );
}

/** Those rules in Home's panel, and the hours when they are set. */
export function RuleTiles() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const { status, setPage } = useAppPick("status", "setPage");
  const title = useId();
  const { performance: p, schedule: s } = c;
  return (
    <section aria-labelledby={title}>
      <h3 id={title} className="mb-2 text-sm text-muted">
        {t("day.when")}
      </h3>
      <Rules c={c} save={save} />
      {p.idleMinutes != null && status?.idleSecs === null && (
        <p className="mt-2 text-sm leading-relaxed text-warn">{t("settings.idle.unsupported")}</p>
      )}
      {s.enabled && (
        <button
          type="button"
          onClick={() => setPage("schedule")}
          className="press mt-2 flex h-10 w-full items-center gap-2 rounded-xl px-3 text-sm text-muted transition-colors hover:bg-fill hover:text-fg"
        >
          <Clock className="size-4 shrink-0 text-accent" aria-hidden />
          <span className="num">
            {t("day.when.hours", {
              h: `${minutesToTime(s.startMinute)}–${minutesToTime(s.endMinute)}`,
            })}
          </span>
        </button>
      )}
    </section>
  );
}

function Rule({
  icon: Icon,
  text,
  name,
  otherwise,
  on,
  onToggle,
  values,
  value,
  onPick,
  show,
}: {
  icon: LucideIcon;
  text: string;
  name: string;
  otherwise: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  values: number[];
  value: number;
  onPick: (value: number) => void;
  show: (value: number) => string;
}) {
  const id = useId();
  // One set elsewhere (the terminal, another computer) may not be among them.
  const all = values.includes(value) ? values : [...values, value].sort((a, b) => a - b);
  return (
    <div className="flex h-[62px] items-center gap-3 pr-3 pl-3.5">
      <Icon
        className={cx("size-5 shrink-0 transition-colors", on ? "text-accent" : "text-muted")}
        strokeWidth={1.8}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block truncate text-[15px] leading-5 font-semibold">
          {text}
        </label>
        {/* As tall on as off: nothing under it moves. */}
        <div key={String(on)} className="page-in flex h-6 items-center">
          {on ? (
            <Select
              label={name}
              size="sm"
              className="num -ml-1.5 h-6! w-auto max-w-full gap-1 rounded-md bg-transparent px-1.5 py-0 text-sm text-accent [&_svg]:size-3.5! [&_svg]:text-accent!"
              value={String(value)}
              onChange={(v) => onPick(Number(v))}
              items={all.map((v) => ({
                value: String(v),
                label: <span className="num">{show(v)}</span>,
              }))}
            />
          ) : (
            <span className="truncate text-sm text-muted">{otherwise}</span>
          )}
        </div>
      </div>
      <Switch id={id} aria-label={name} checked={on} onCheckedChange={onToggle} />
    </div>
  );
}
