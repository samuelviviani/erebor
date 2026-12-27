import { type Currency } from "./currency-list";
import { money, signed } from "./format";
import { useLocale } from "./i18n";
import { useApp } from "./store";

export { CURRENCIES, currencyName, localCurrency, symbolOf, type Currency } from "./currency-list";

/** An amount in another currency; null without an exchange rate, never a wrong figure. */
export function convert(v: number, from: string, to: string, rates: Record<string, number> | null) {
  if (from === to) return v;
  const [a, b] = [rates?.[from], rates?.[to]];
  return a && b ? (v / a) * b : null;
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
  const rates = useApp((s) => s.rates);
  const cur: Currency = picked && convert(1, own, picked, rates) != null ? picked : own;
  const to = (v: number, from: string) => convert(v, from, cur, rates);
  const show =
    (format: typeof money) =>
    (v: number | null | undefined, from: string = cur) => {
      const n = v == null ? null : to(v, from);
      return n == null ? format(v, from, locale) : format(n, cur, locale);
    };
  return { cur, to, money: show(money), signed: show(signed), canPick: !!rates };
}
