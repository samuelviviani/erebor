// Display formatting. `null`/`undefined` always renders as "—" so missing data is
// never confused with zero.
export const DASH = "—";

export function hashrate(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(h)) return DASH;
  if (h >= 1e18) return `${(h / 1e18).toFixed(2)} EH/s`;
  if (h >= 1e15) return `${(h / 1e15).toFixed(2)} PH/s`;
  if (h >= 1e12) return `${(h / 1e12).toFixed(2)} TH/s`;
  if (h >= 1e9) return `${(h / 1e9).toFixed(2)} GH/s`;
  if (h >= 1e6) return `${(h / 1e6).toFixed(2)} MH/s`;
  if (h >= 1e3) return `${(h / 1e3).toFixed(2)} kH/s`;
  return `${h.toFixed(0)} H/s`;
}

export function duration(secs: number | null | undefined): string {
  if (secs == null || !Number.isFinite(secs) || secs < 0) return DASH;
  const s = Math.floor(secs);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s % 60}s`;
}

/** Bitcoin amount; tiny amounts in satoshi (1 BTC = 100,000,000 sat) so they stay readable. */
export function btc(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  if (v === 0) return "0 BTC";
  const sats = v * 1e8;
  if (Math.abs(v) < 0.001)
    return `${sats < 10 ? sats.toFixed(1) : Math.round(sats).toLocaleString()} sat`;
  return `${v.toFixed(6)} BTC`;
}

/** Decimals a currency is written with: 2, none for yen, 3 for dinars. */
export const decimals = (currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;

export function money(v: number | null | undefined, currency: string, locale = "en-US"): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const abs = Math.abs(v);
  const d = decimals(currency);
  // Small amounts keep the digits that say something, never a flat zero.
  const small = abs > 0 && abs < 1 ? Math.max(d + 2, Math.ceil(-Math.log10(abs)) + 1) : d;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: d,
    maximumFractionDigits: Math.min(small, 12),
  }).format(v);
}

/** A result with its sign ("+€1.28"), always the currency's decimals: the figures people compare. */
export function signed(v: number | null | undefined, currency: string, locale = "en-US"): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const d = decimals(currency);
  // Below half a cent it reads zero: no sign on it.
  const n = Math.abs(v) < 0.5 / 10 ** d ? 0 : v;
  const s = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  }).format(n);
  return n > 0 ? `+${s}` : s.replace("-", "−");
}

export function bytes(b: number | null | undefined): string {
  if (b == null || !Number.isFinite(b)) return DASH;
  const gb = b / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`;
}

export function dateTime(unix: number | null | undefined, locale = "en-US"): string {
  if (unix == null) return DASH;
  return new Date(unix * 1000).toLocaleString(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function minutesToTime(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function shortAddress(a: string): string {
  return a.length > 20 ? `${a.slice(0, 10)}…${a.slice(-8)}` : a;
}

/** "Intel(R) Core(TM) i5-14400F · NVIDIA GeForce RTX 4070" → ["Core i5-14400F", "RTX 4070"]. */
export function chips(hardware: string): string[] {
  return hardware
    .split(" · ")
    .map((h) =>
      h
        .replace(/\((R|TM|C)\)/gi, "")
        .replace(/^\s*(NVIDIA|AMD|Intel)\s+/i, "")
        .replace(/^(GeForce|Radeon)\s+(?=\S)/i, "")
        .replace(/\s+(\d+-Core\s+)?Processor.*$|\s+CPU\s*@.*$/i, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

/** The chip a computer is known by: its graphics card, else its first one. */
export function mainChip(hardware: string): string {
  const all = chips(hardware);
  return all.find((c) => /^(RTX|GTX|RX|Arc)\b/i.test(c)) ?? all[0] ?? "";
}
