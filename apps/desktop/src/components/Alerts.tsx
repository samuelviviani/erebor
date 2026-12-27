import { useMemo } from "react";
import { alertText } from "../lib/alerts";
import { type DeviceIssue, type FleetEvent } from "../lib/api";
import { translateError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useIssue } from "./fleet";
import { gpuNotes } from "./GpuCheck";

/** Done from here by the person, or a device coming back: nothing to tell. */
const QUIET_EVENTS = new Set([
  "device_added",
  "device_repaired",
  "device_removed",
  "device_reconnected",
  "config_changed",
  "command_start",
  "command_stop",
  "command_restart",
  "miner_crashed",
]);

/**
 * Text of a device event in the user's language, or `null` for what needs no note. Device
 * events (`fleet.ev.*`) first; otherwise it is an alert of that device's engine, read like
 * this computer's own (`alertText`): never a raw code.
 */
export function eventText(t: ReturnType<typeof useT>, e: FleetEvent): string | null {
  if (QUIET_EVENTS.has(e.code)) return null;
  const key = `fleet.ev.${e.code}`;
  if (t(key) === key) return alertText(e);
  // A measured value ("92 °C") or a translated error is worth adding; a raw one isn't.
  const d = e.detail ? translateError(e.detail) : "";
  const measured = /\d\s*(°C|%|k?W\b)/.test(d);
  return d && (d !== e.detail || measured) ? `${t(key)} · ${d}` : t(key);
}

export interface Note {
  key: string;
  /** Unique across computers (ids are per engine): what deleting it remembers. */
  id: string;
  ts: number;
  /** "good": news worth the same place as the problems. */
  level: "info" | "good" | "warning" | "error";
  /** What happened, whatever the language and the figures in `text`. */
  code: string;
  text: string;
  /** This computer, or the device's name. */
  source: string;
  device?: string | null;
  /** What can be done about it right there: see the charts, look for the best power limit. */
  action?: "charts" | "tune";
}

/** Good news among what is only information. */
const GOOD = new Set(["tune_done", "payout_reached", "payout_reached_estimate", "payout_sent"]);
const levelOf = (a: Pick<FleetEvent, "level" | "code">) =>
  a.level === "info" && GOOD.has(a.code) ? "good" : a.level;

/** The same problem again within this is the same note (its newest). */
const AGAIN = 86_400;

/**
 * Every notification of the app, newest first, of every computer whichever is shown: each
 * engine's alerts (those the screen doesn't already show), how its graphics cards do, and the other devices' events. The
 * local device's own events are left out: its engine already reported them.
 */
export function useNotes(): Note[] {
  const t = useT();
  const told = useApp((s) => s.engines);
  const devices = useApp((s) => s.fleet?.devices);
  const events = useApp((s) => s.events);
  const hidden = useApp((s) => s.hiddenNotes);
  return useMemo(() => {
    const names = new Map((devices ?? []).map((d) => [d.id, d.name]));
    const online = new Map((devices ?? []).map((d) => [d.id, d.conn === "online"]));
    const engines = Object.entries(told).flatMap(([id, { status, config }]) => {
      const source = names.get(id) ?? (id === "local" ? t("switcher.thisComputer") : null);
      // Taken off the list since.
      if (source == null) return [];
      const of = id === "local" ? "" : `${id}:`;
      const down = id !== "local" && online.get(id) === false;
      const gpus = down ? [] : gpuNotes(t, id, source, status, config, Date.now() / 1000);
      const said = status.alerts.flatMap((a): Note[] => {
        const text = alertText(a);
        if (!text) return [];
        const { ts, code } = a;
        const level = levelOf(a);
        return [{ key: `${of}a${a.id}`, id: `${of}a${a.id}@${ts}`, ts, level, code, text, source }];
      });
      return [...gpus, ...said];
    });
    const recorded = events.flatMap((e): Note[] => {
      if (e.deviceId === "local") return [];
      // Solved: it came back since.
      const back = (x: FleetEvent) =>
        x.code === "device_reconnected" && x.deviceId === e.deviceId && x.ts >= e.ts;
      if (e.code === "device_offline" && events.some(back)) return [];
      const text = eventText(t, e);
      if (!text) return [];
      const { ts, code } = e;
      const level = levelOf(e);
      const source = e.deviceName ?? t("fleet.alerts.general");
      return [{ key: `e${e.id}`, id: `e${e.id}@${ts}`, ts, level, code, text, source }];
    });
    const gone = new Set(hidden.ids);
    return newestOfEach([...engines, ...recorded].sort((a, b) => b.ts - a.ts)).filter(
      (n) => n.ts > hidden.before && !gone.has(n.id),
    );
  }, [told, devices, events, t, hidden]);
}

/** One note per problem and computer however often it repeats; every payout is its own. */
export const newestOfEach = (notes: Note[]) =>
  notes.filter(
    (n, i) =>
      n.level === "good" ||
      !notes.slice(0, i).some((x) => sameProblem(x, n) && x.ts - n.ts < AGAIN),
  );

/** What is wrong right now on a computer, by the name its event has. */
const LIVE: Partial<Record<DeviceIssue["code"], string>> = {
  offline: "device_offline",
  mining_error: "miner_crashed",
};

/**
 * What to tell the user now, on every computer together: errors first, good news last. A computer found
 * offline or stopped by an error counts even when nobody saw it happen. `dismiss` takes a
 * problem away with its repeats, or the next one would take its place.
 */
export function useUrgent() {
  const notes = useNotes();
  const issueOf = useIssue();
  const devices = useApp((s) => s.fleet?.devices);
  const hidden = useApp((s) => s.hiddenNotes);
  const hideNote = useApp((s) => s.hideNote);
  const now = Date.now() / 1000;
  const live = (devices ?? []).flatMap((d): Note[] => {
    const code = d.issue && LIVE[d.issue.code];
    const id = `i${d.id}:${code}@${d.lastSeen ?? 0}`;
    if (!code || hidden.ids.includes(id)) return [];
    // Cleared with all the others, and nothing new since.
    if (hidden.before && (d.lastSeen ?? 0) <= hidden.before) return [];
    const text = issueOf(d)?.text ?? "";
    return [{ key: id, id, ts: d.lastSeen ?? now, level: "error", code, text, source: d.name }];
  });
  const told = needsAttention(notes, now);
  const rank = (n: Note) => ["error", "warning", "good"].indexOf(n.level);
  const urgent = [...told, ...live.filter((n) => !told.some((x) => sameProblem(x, n)))].sort(
    (a, b) => rank(a) - rank(b) || b.ts - a.ts,
  );
  const dismiss = (n: Note) =>
    [...notes, ...live].filter((x) => sameProblem(x, n)).forEach((x) => hideNote(x.id));
  return { urgent, dismiss };
}

const sameProblem = (a: Note, b: Note) => a.source === b.source && a.code === b.code;

/**
 * The notes that matter now: problems and good news of the last day, one per kind and computer
 * (the newest). `notes`: newest first.
 */
export function needsAttention(notes: Note[], now: number): Note[] {
  return notes.filter(
    (n, i) =>
      n.level !== "info" &&
      now - n.ts < 86_400 &&
      !notes.slice(0, i).some((x) => sameProblem(x, n)),
  );
}
