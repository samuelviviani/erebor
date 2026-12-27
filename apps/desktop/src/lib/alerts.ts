import type { Alert } from "./api";
import { translate, translateError } from "./i18n";

/** Stops the screen already explains (the person pressed Stop, a setting restarted the miner…). */
const QUIET_STOPS = new Set([
  "user",
  "schedule",
  "config_changed",
  "mode_changed",
  "app_exit",
  "agent_exit",
  "data_deleted",
  "overheat", // followed by its own "stopped_overheat"
]);

/**
 * Changes of state, and problems Erebor solves by itself: the page shows how things are now,
 * and when it can't solve one, "restart_failed" says so. Same rule as `notify::message`.
 */
const QUIET = new Set([
  "mining_started",
  "mining_resumed",
  "held_in_use",
  "held_app",
  "held_unprofitable",
  "coin_switched",
  "miner_crashed",
  "miner_restarted",
  "hashrate_dropped",
  "pool_failover",
  "pool_primary_retry",
  "switch_failed_restarting",
  "miner_installed",
  "miner_updated",
  "miner_update_failed",
  // Older Erebor versions (and older agents) still report these.
  "devfee_started",
  "devfee_ended",
]);

/** Alerts whose detail is a raw error from the miner or the system: shown only if translated. */
const ERROR_DETAIL = new Set([
  "restart_failed",
  "schedule_start_failed",
  "miner_api_unreachable",
  "storage_error",
  "miner_install_failed",
]);

/**
 * What an engine alert says to a person, in one plain sentence, or `null` when the
 * screen already shows it (mining started, stopped by hand, restarted for a new setting).
 * Codes and English details from the engine never reach the toast as they are.
 */
export function alertText(a: Pick<Alert, "code" | "detail">): string | null {
  const d = a.detail ?? "";
  if (QUIET.has(a.code)) return null;
  if (a.code === "mining_stopped") {
    if (QUIET_STOPS.has(d)) return null;
    return translate("alert.mining_stopped");
  }
  const key = `alert.${a.code}`;
  const base = translate(key);
  // Unknown to this version of the app (a newer device): a sentence, not the code.
  if (base === key) return translate("alert.unknown");
  if (ERROR_DETAIL.has(a.code)) {
    const e = translateError(d);
    return d && e !== d ? `${base}: ${e}` : base;
  }
  return translate(key, {
    d: a.code === "tune_done" && d === "stock" ? translate("alert.tune_done.stock") : d,
    // "40% of normal" → 40
    p: /(\d+)\s*%/.exec(d)?.[1] ?? "",
  });
}
