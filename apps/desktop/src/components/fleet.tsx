import { CircleCheck, CircleX, Cpu, Gpu, Monitor, Server } from "lucide-react";
import { useEffect } from "react";
import { type DeviceKind, type DeviceRow, type OpResult } from "../lib/api";
import { useMoney } from "../lib/currency";
import { translateError, useLang, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { Button, Modal } from "./ui";
import { everyVisible } from "../lib/visible";

export const KIND_ICON: Record<DeviceKind, typeof Cpu> = {
  local_pc: Monitor,
  remote_pc: Monitor,
  server: Server,
  gpu_rig: Gpu,
  cpu_rig: Cpu,
};

/** Keep the device list fresh while a device page is open (every 3 s). */
export function useFleetPolling() {
  const refresh = useApp((s) => s.refreshFleet);
  useEffect(() => {
    refresh();
    return everyVisible(refresh, 3000);
  }, [refresh]);
}

const RESULT_ICON = {
  completed: <CircleCheck className="size-4 text-go" />,
  failed: <CircleX className="size-4 text-danger" />,
};

/** What a bulk operation did, device by device. */
export function ResultsModal({
  results,
  onClose,
}: {
  results: OpResult[] | null;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  if (!results) return null;
  const ok = results.filter((r) => r.state === "completed").length;
  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t("close")}
      title={t("fleet.results.title", { ok, n: results.length })}
      wide
      actions={<Button onClick={onClose}>{t("close")}</Button>}
    >
      <ul className="divide-y divide-line">
        {results.map((r) => (
          <li key={r.id} className="flex items-start gap-3 py-2.5">
            <span className="mt-0.5">{RESULT_ICON[r.state]}</span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-fg">{r.name}</span>
              <span className="block text-xs text-faint">
                {t(`fleet.result.${r.state}`)}
                {r.error &&
                  ` · ${translateError(lang, r.error.split(":")[0])}${r.error.includes(":") ? ` (${r.error.split(":").slice(1).join(":")})` : ""}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/** "3 min ago" style age of a unix time. */
export function useAgo() {
  const t = useT();
  return (ts: number | null) => {
    if (!ts) return "—";
    const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (s < 60) return t("fleet.ago.s", { n: s });
    if (s < 3600) return t("fleet.ago.m", { n: Math.floor(s / 60) });
    if (s < 86400) return t("fleet.ago.h", { n: Math.floor(s / 3600) });
    return t("fleet.ago.d", { n: Math.floor(s / 86400) });
  };
}

export const watts = (w: number) =>
  Math.abs(w) >= 10_000 ? `${(w / 1000).toFixed(1)} kW` : `${Math.round(w)} W`;

/** 1, 2 or 5 times a power of ten: round axis steps. */
export function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** Colour of a temperature: red at the device's alert limit, amber in the 10 °C before it. */
export function tempTone(r: Pick<DeviceRow, "tempC" | "maxTempC">) {
  const max = r.maxTempC ?? 85;
  if (r.tempC == null) return undefined;
  return r.tempC >= max ? "text-danger" : r.tempC >= max - 10 ? "text-warn" : undefined;
}

export type Issue = { level: "err" | "warn"; text: string };

/**
 * What needs looking at on a device, in words: the engine judges it (`row.issue`, the
 * alerts' own thresholds), the list only says why without opening it.
 */
export function useIssue() {
  const t = useT();
  const lang = useLang();
  const ago = useAgo();
  const { money } = useMoney();
  return (r: DeviceRow): Issue | null => {
    const i = r.issue;
    if (!i) return null;
    const v = i.value ?? 0;
    const text = (() => {
      switch (i.code) {
        case "offline":
          return t("fleet.why.offline", { ago: ago(r.lastSeen) });
        case "conn":
          return t(`fleet.conn.${r.conn}`);
        case "mining_error":
          return r.error ? translateError(lang, r.error) : t("fleet.mining.error");
        case "hot":
          return t("fleet.why.hot", { t: Math.round(v), max: r.maxTempC ?? "" });
        case "error":
          return translateError(lang, r.error ?? "");
        case "rejected":
          return t("fleet.why.rejected", { p: Math.round(v) });
        case "loss":
          return t("fleet.why.loss", { v: money(v, r.currency) });
      }
    })();
    return { level: i.level, text };
  };
}
