// Display formatting, same rules as apps/desktop/src/lib/format.ts: missing data is "—",
// never zero.
export const DASH = "—";

const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

export function hashrate(h: number | null | undefined): string {
  if (!ok(h)) return DASH;
  const units: [number, string][] = [[1e12, "TH/s"], [1e9, "GH/s"], [1e6, "MH/s"], [1e3, "kH/s"]];
  for (const [d, u] of units) if (h >= d) return `${(h / d).toFixed(2)} ${u}`;
  return `${h.toFixed(0)} H/s`;
}

export function money(v: number | null | undefined, currency: string, locale: string): string {
  if (!ok(v)) return DASH;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2,
  }).format(v);
}

export const watts = (w: number | null | undefined) =>
  !ok(w) ? DASH : w >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`;

export const temp = (c: number | null | undefined) => (ok(c) ? `${Math.round(c)} °C` : DASH);

export const percent = (v: number | null | undefined) => (ok(v) ? `${Math.round(v)}%` : DASH);

export function duration(secs: number | null | undefined): string {
  if (!ok(secs) || secs < 0) return DASH;
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** How long ago, short: "now", "5 min", "3 h", "2 d" (Hermes has no Intl.RelativeTimeFormat). */
export function ago(unix: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - unix));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

/** A pairing code from what was typed or scanned (`erebor://pair?code=ABCD-…`, the desktop's QR, or the bare code),
 * normalised like the agent does (Crockford base32: O→0, I/L→1). `null` if it isn't 12 symbols. */
export function pairingCode(input: string): string | null {
  const raw = input.trim().replace(/^erebor:\/\/pair(\/|\?code=)/i, "");
  const c = raw.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(c) ? c : null;
}

export const groupCode = (c: string) => c.match(/.{1,4}/g)?.join("-") ?? c;

/** Hashrate per watt: what a machine gets out of each watt ("kH/W"). */
export const efficiency = (h: number | null | undefined, w: number | null | undefined) =>
  !ok(h) || !ok(w) || w <= 0 ? DASH : hashrate(h / w).replace("/s", "/W");

export const kwh = (v: number | null | undefined) => (ok(v) ? `${v < 10 ? v.toFixed(2) : Math.round(v)} kWh` : DASH);

export const btc = (v: number | null | undefined) => (ok(v) ? `${v.toFixed(8)} BTC` : DASH);

/** Minutes from midnight as "HH:MM". */
export const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** A decimal typed with a comma or a point; null when empty, NaN when it isn't a number. */
export function parseDecimal(s: string): number | null {
  const t = s.trim().replace(",", ".");
  return t === "" ? null : Number(t);
}

/** A long address shortened in the middle. */
export const short = (a: string) => (a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a);
