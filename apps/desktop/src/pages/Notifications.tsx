import { Settings as SettingsIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { LEVEL_ICON, useNotes, type Note } from "../components/Alerts";
import { PageTitle } from "../components/Layout";
import { Button, cx, Empty, Segmented } from "../components/ui";
import { useLocale, useT } from "../lib/i18n";
import { useApp } from "../lib/store";

/**
 * What the app had to tell, newest first and by day: this computer's problems and the
 * other devices' alerts. Where they are sent and when lives in Settings. Opening the page
 * marks them seen (the sidebar badge clears).
 */
export default function Notifications() {
  const t = useT();
  const locale = useLocale();
  const { markSeen, setPage } = useApp();
  const notes = useNotes();
  const [only, setOnly] = useState<"all" | "problems">("all");
  useEffect(markSeen, [notes.length, markSeen]);
  const problems = notes.filter((n) => n.level !== "info").length;
  const shown = only === "problems" ? notes.filter((n) => n.level !== "info") : notes;
  const days = useMemo(
    () => byDay(shown, locale, t("notifications.today"), t("notifications.yesterday")),
    [shown, locale, t],
  );
  const time = (ts: number) =>
    new Date(ts * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="max-w-2xl">
      <PageTitle
        sub={t("notifications.sub")}
        action={
          <Button size="sm" variant="ghost" onClick={() => setPage("settings", "notifications")}>
            <SettingsIcon /> {t("notifications.settings")}
          </Button>
        }
      >
        {t("nav.notifications")}
      </PageTitle>
      {/* The filter only when there is something to filter. */}
      {problems > 0 && problems < notes.length && (
        <div className="mb-4">
          <Segmented
            size="sm"
            label={t("fleet.filter")}
            value={only}
            onChange={setOnly}
            options={[
              { value: "all", label: t("fleet.alerts.all") },
              { value: "problems", label: `${t("fleet.alerts.problems")} ${problems}` },
            ]}
          />
        </div>
      )}
      {shown.length === 0 ? (
        <Empty>{t("fleet.alerts.empty")}</Empty>
      ) : (
        <div className="space-y-6">
          {days.map(([day, list]) => (
            <section key={day}>
              <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-faint uppercase">
                {day}
              </h2>
              <ul className="divide-y divide-line rounded-2xl border border-line bg-surface shadow-[var(--highlight)]">
                {list.map((n) => (
                  <li key={n.key} className="flex items-start gap-3 px-4 py-3 text-sm">
                    <span className="mt-0.5 shrink-0">
                      {LEVEL_ICON[n.level] ?? LEVEL_ICON.info}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cx("block leading-snug", n.level === "error" && "text-danger")}
                      >
                        {n.text}
                      </span>
                      <span className="mt-0.5 block text-xs text-faint">{n.source}</span>
                    </span>
                    <span className="num shrink-0 text-xs text-faint">{time(n.ts)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** Notes (newest first) under "Today", "Yesterday" or their date. */
function byDay(
  notes: Note[],
  locale: string,
  today: string,
  yesterday: string,
): [string, Note[]][] {
  const key = (d: Date) => d.toDateString();
  const now = new Date();
  const before = new Date(now.getTime() - 86_400_000);
  const out = new Map<string, Note[]>();
  for (const n of notes) {
    const d = new Date(n.ts * 1000);
    const label =
      key(d) === key(now)
        ? today
        : key(d) === key(before)
          ? yesterday
          : d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
    out.set(label, [...(out.get(label) ?? []), n]);
  }
  return [...out.entries()];
}
