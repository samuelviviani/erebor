import { money, signed } from "./format";
import { useLocale } from "./i18n";
import { useApp } from "./store";

export type Currency = "EUR" | "USD";
export const SYMBOL: Record<Currency, string> = { EUR: "€", USD: "$" };
export const symbolOf = (currency?: string) => SYMBOL[currency === "USD" ? "USD" : "EUR"];

/** An amount in the other currency; null without an exchange rate, never a wrong figure. */
export function convert(v: number, from: string, to: string, usdPerEur: number | null) {
  if (from === to) return v;
  if (!usdPerEur) return null;
  return to === "USD" ? v * usdPerEur : v / usdPerEur;
}

/**
 * Amounts in the currency picked on Home or Earnings, whatever each computer counts in
 * (its electricity bill's). `from` is that one. Until a rate is known they stay in theirs.
 */
export function useMoney() {
  const locale = useLocale();
  const picked = useApp((s) => s.currency);
  const own = useApp(
    (s) => ((s.target != null && s.ownConfig) || s.config)?.energy.currency ?? "EUR",
  );
  const rate = useApp((s) => s.usdPerEur);
  const cur: Currency = rate ? (picked ?? own) : own;
  const to = (v: number, from: string) => convert(v, from, cur, rate);
  const show =
    (format: typeof money) =>
    (v: number | null | undefined, from: string = cur) => {
      const n = v == null ? null : to(v, from);
      return n == null ? format(v, from, locale) : format(n, cur, locale);
    };
  return { cur, to, money: show(money), signed: show(signed), canPick: !!rate };
}
