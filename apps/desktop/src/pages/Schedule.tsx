import { WeekHours } from "../components/ComputerFigures";
import { HibernateItem } from "../components/Hibernate";
import { useLiveConfig } from "../components/LiveConfig";
import { DAYS, Group, Item, TimeRange, Toggles } from "../components/rows";
import { Switch } from "../components/ui";
import { minutesToTime } from "../lib/format";
import { useT } from "../lib/i18n";

/** The hours it mines in. The other rules are among Home's controls (RuleTiles). */
export default function Schedule() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const s = c.schedule;
  const setHours = (patch: Partial<typeof s>) => save({ ...c, schedule: { ...s, ...patch } });
  return (
    <Group title={t("section.schedule")}>
      <Item label={t("settings.schedule")} hint={t("settings.schedule.desc")}>
        <Switch
          aria-label={t("settings.schedule")}
          checked={s.enabled}
          onCheckedChange={(enabled) => setHours({ enabled })}
        />
      </Item>
      {s.enabled && (
        <div className="space-y-3.5 py-4">
          <TimeRange
            start={s.startMinute}
            end={s.endMinute}
            onStart={(startMinute) => setHours({ startMinute })}
            onEnd={(endMinute) => setHours({ endMinute })}
          />
          {/* A window like 22:00–07:00 ends the next morning: easy to misread. */}
          {s.endMinute < s.startMinute && (
            <p className="text-sm text-muted">
              {t("energy.overnight", { t: minutesToTime(s.endMinute) })}
            </p>
          )}
          <Toggles labels={DAYS} value={s.days} onChange={(days) => setHours({ days })} />
          <WeekHours c={c} className="h-32 w-full pt-2" />
        </div>
      )}
      {s.enabled && <HibernateItem />}
    </Group>
  );
}
