import { Clock, Minus, MousePointer2Off, Plus, TrendingUp, type LucideIcon } from "lucide-react";
import { useId } from "react";
import { minutesToTime } from "../lib/format";
import { useLocale, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { useLiveConfig } from "./LiveConfig";
import { cx } from "./ui";

/** The values the − and + go through: near ones where they matter, far ones quickly. */
const IDLE = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240];
const PROFIT = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10];

/**
 * The two rules changed by the day: mine only while nobody uses the computer, only when it
 * pays. Off, a tile says what happens instead; on, its value is set right there.
 */
export function RuleTiles() {
  const t = useT();
  const locale = useLocale();
  const { c, save } = useLiveConfig();
  const { status, setPage } = useAppPick("status", "setPage");
  const title = useId();
  const { energy: e, performance: p, schedule: s } = c;
  const setIdle = (idleMinutes: number | null) =>
    save({ ...c, performance: { ...p, idleMinutes } });
  const setPays = (patch: Partial<typeof e>) => save({ ...c, energy: { ...e, ...patch } });
  return (
    <section aria-labelledby={title}>
      <h3 id={title} className="mb-2 text-sm text-muted">
        {t("day.when")}
      </h3>
      <div className="grid grid-cols-2 gap-2">
        <Tile
          icon={MousePointer2Off}
          text={t("day.when.idle")}
          name={t("settings.idle")}
          otherwise={t("day.when.idle.off")}
          on={p.idleMinutes != null}
          onToggle={(on) => setIdle(on ? 5 : null)}
          steps={IDLE}
          value={p.idleMinutes ?? 5}
          onStep={setIdle}
          show={`${p.idleMinutes ?? 5} min`}
          unit={t("day.when.idle.unit")}
        />
        <Tile
          icon={TrendingUp}
          text={t("day.when.pays")}
          name={t("settings.stopUnprofitable.short")}
          otherwise={t("day.when.pays.off")}
          on={e.stopIfUnprofitable}
          onToggle={(stopIfUnprofitable) => setPays({ stopIfUnprofitable })}
          steps={PROFIT}
          value={e.minProfitPerDay}
          onStep={(minProfitPerDay) => setPays({ minProfitPerDay })}
          show={e.minProfitPerDay.toLocaleString(locale, {
            style: "currency",
            currency: e.currency ?? "EUR",
          })}
          unit={t("day.when.pays.unit")}
        />
      </div>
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

function Tile({
  icon: Icon,
  text,
  name,
  otherwise,
  on,
  onToggle,
  steps,
  value,
  onStep,
  show,
  unit,
}: {
  icon: LucideIcon;
  text: string;
  name: string;
  otherwise: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  steps: number[];
  value: number;
  onStep: (value: number) => void;
  show: string;
  unit: string;
}) {
  const t = useT();
  const less = steps.filter((x) => x < value).at(-1);
  const more = steps.find((x) => x > value);
  const step = (label: string, to: number | undefined, Sign: LucideIcon) => (
    <button
      type="button"
      aria-label={`${label}: ${name}`}
      disabled={to == null}
      onClick={() => to != null && onStep(to)}
      className="press grid size-7 shrink-0 place-items-center rounded-full bg-surface-3 transition-colors hover:bg-line-strong disabled:opacity-35"
    >
      <Sign className="size-3.5" strokeWidth={2.4} aria-hidden />
    </button>
  );
  return (
    <div
      className={cx(
        "rounded-2xl bg-fill outline-2 -outline-offset-2 transition-[outline-color]",
        on ? "outline-accent-solid" : "outline-transparent",
      )}
    >
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={name}
        onClick={() => onToggle(!on)}
        className={cx(
          "press flex w-full flex-col items-start rounded-2xl px-3 pt-3 text-left",
          !on && "h-[112px] hover:bg-surface-3",
        )}
      >
        <Icon
          className={cx("size-5 transition-colors", on ? "text-accent" : "text-muted")}
          strokeWidth={1.8}
          aria-hidden
        />
        <span className="mt-1.5 text-[15px] leading-5 font-semibold">{text}</span>
        {!on && <span className="mt-1 text-sm text-muted">{otherwise}</span>}
      </button>
      {/* As tall as when it is off: nothing under it moves. */}
      {on && (
        <div className="page-in flex h-[54px] items-center justify-between px-2">
          {step(t("less"), less, Minus)}
          <span className="min-w-0 text-center" aria-live="polite">
            <span className="num block text-sm leading-4 font-semibold whitespace-nowrap">
              {show}
            </span>
            <span className="block text-2xs leading-3 whitespace-nowrap text-muted">{unit}</span>
          </span>
          {step(t("more"), more, Plus)}
        </div>
      )}
    </div>
  );
}
