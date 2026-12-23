import { useMemo } from "react";
import { alertText } from "../lib/alerts";
import { type Alerts, type FleetEvent } from "../lib/api";
import { translateError, useLang, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { Item, NumberField } from "./rows";

/**
 * Text of a device event in the user's language, or `null` for what needs no note. Device
 * events (`fleet.ev.*`) first; otherwise it is an alert of that device's engine, read like
 * this computer's own (`alertText`): never a raw code.
 */
export function eventText(
  t: ReturnType<typeof useT>,
  lang: "en" | "it",
  e: FleetEvent,
): string | null {
  const key = `fleet.ev.${e.code}`;
  if (t(key) === key) return alertText(lang, e);
  // A measured value ("92 °C") or a translated error is worth adding; a raw one isn't.
  const d = e.detail ? translateError(lang, e.detail) : "";
  const measured = /\d\s*(°C|%|k?W\b)/.test(d);
  return d && (d !== e.detail || measured) ? `${t(key)} · ${d}` : t(key);
}

export interface Note {
  key: string;
  /** Unique across computers (ids are per engine): what deleting it remembers. */
  id: string;
  ts: number;
  level: "info" | "warning" | "error";
  /** What happened, whatever the language and the figures in `text`. */
  code: string;
  text: string;
  /** This computer, or the device's name. */
  source: string;
}

/**
 * Every notification of the app, newest first: this computer's engine alerts (those the
 * screen doesn't already show) and the other devices' events. The local device's own
 * events are left out: its engine already reported them.
 */
export function useNotes(): Note[] {
  const t = useT();
  const lang = useLang();
  const alerts = useApp((s) => s.status?.alerts);
  // The status (and its alerts) is the shown computer's.
  const shownName = useApp(
    (s) => s.fleet?.devices.find((d) => d.id === (s.target ?? "local"))?.name,
  );
  const events = useApp((s) => s.events);
  const hidden = useApp((s) => s.hiddenNotes);
  return useMemo(() => {
    const here = shownName ?? t("switcher.thisComputer");
    const local = (alerts ?? []).flatMap((a) => {
      const text = alertText(lang, a);
      return text
        ? [
            {
              key: `a${a.id}`,
              id: `a${a.id}@${a.ts}`,
              ts: a.ts,
              level: a.level,
              code: a.code,
              text,
              source: here,
            },
          ]
        : [];
    });
    const devices = events
      .filter((e) => e.deviceId !== "local")
      .flatMap((e) => {
        const text = eventText(t, lang, e);
        return text
          ? [
              {
                key: `e${e.id}`,
                id: `e${e.id}@${e.ts}`,
                ts: e.ts,
                level: e.level,
                code: e.code,
                text,
                source: e.deviceName ?? t("fleet.alerts.general"),
              },
            ]
          : [];
      });
    const gone = new Set(hidden.ids);
    return [...local, ...devices]
      .filter((n) => n.ts > hidden.before && !gone.has(n.id))
      .sort((a, b) => b.ts - a.ts);
  }, [alerts, events, lang, t, shownName, hidden]);
}

export const sameProblem = (a: Note, b: Note) => a.source === b.source && a.code === b.code;

/**
 * The notes that ask for the user now: problems of the last day, one per kind and computer
 * (the newest), without a computer that has come back online since. `notes`: newest first.
 */
export function needsAttention(notes: Note[], now: number): Note[] {
  return notes.filter(
    (n, i) =>
      n.level !== "info" &&
      now - n.ts < 86_400 &&
      !notes.slice(0, i).some((x) => sameProblem(x, n)) &&
      !(
        n.code === "device_offline" &&
        notes.slice(0, i).some((x) => x.source === n.source && x.code === "device_reconnected")
      ),
  );
}

/**
 * When a device raises an alert: its own thresholds, against its own recent average. They
 * sit in the computer's settings; its temperature limit is on its Computer page.
 */
export function AlertRows({
  value: a,
  onChange,
}: {
  value: Alerts;
  onChange: (a: Alerts) => void;
}) {
  const t = useT();
  const set = (k: keyof Alerts, min: number, max: number) => (v: number | null) =>
    v != null && onChange({ ...a, [k]: Math.min(max, Math.max(min, v)) });
  return (
    <>
      <Item label={t("fleet.alerts.hashDrop")} hint={t("fleet.alerts.hashDrop.hint")}>
        <NumberField
          label={t("fleet.alerts.hashDrop")}
          value={a.hashrateDropPercent}
          suffix="%"
          onCommit={set("hashrateDropPercent", 5, 95)}
        />
      </Item>
      <Item label={t("fleet.alerts.powerRise")}>
        <NumberField
          label={t("fleet.alerts.powerRise")}
          value={a.powerRisePercent}
          suffix="%"
          onCommit={set("powerRisePercent", 5, 500)}
        />
      </Item>
      <Item label={t("fleet.alerts.rejected")}>
        <NumberField
          label={t("fleet.alerts.rejected")}
          value={a.rejectedPercent}
          suffix="%"
          onCommit={set("rejectedPercent", 1, 50)}
        />
      </Item>
      <Item label={t("fleet.alerts.cooldown")} hint={t("fleet.alerts.cooldown.hint")}>
        <NumberField
          label={t("fleet.alerts.cooldown")}
          value={a.cooldownMinutes}
          suffix="min"
          onCommit={set("cooldownMinutes", 0, 1440)}
        />
      </Item>
    </>
  );
}
