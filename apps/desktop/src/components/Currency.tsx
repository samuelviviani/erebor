import { CURRENCIES, type Currency, currencyName, symbolOf, useMoney } from "../lib/currency";
import { DASH, about } from "../lib/format";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./shadcn/select";
import { cx } from "./ui";

/** A currency's symbol, or the amount it is in (`children`), that opens the choice of another. */
export function CurrencyPicker({
  value,
  onChange,
  disabled,
  className,
  children = symbolOf(value),
}: {
  value: Currency;
  onChange: (c: Currency) => void;
  disabled?: boolean;
  className?: string;
  children?: string;
}) {
  const t = useT();
  return (
    <Select value={value} onValueChange={(v) => onChange(v)} disabled={disabled}>
      <SelectTrigger
        aria-label={`${children}, ${t("settings.currency")}: ${value}`}
        className={cx("h-auto! gap-1 bg-transparent disabled:opacity-100", className)}
      >
        {children}
      </SelectTrigger>
      <SelectContent position="popper" align="start" className="max-h-80 rounded-xl">
        {CURRENCIES.map((c) => (
          <SelectItem key={c} value={c} className="rounded-lg py-2">
            <span className="num w-9 text-muted">{c}</span>
            {currencyName(c)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The page's big figure, "≈" unless it is `exact`: a click changes the currency of every amount in the app. */
export function HeroMoney({ value, exact }: { value: number | null; exact: boolean }) {
  const { cur, signed, canPick } = useMoney();
  const setCurrency = useApp((s) => s.setCurrency);
  return (
    <CurrencyPicker
      value={cur}
      onChange={setCurrency}
      disabled={!canPick}
      className="num -mx-2 gap-2 rounded-2xl px-2 py-0 text-hero! font-bold! hover:bg-fill focus-visible:border-transparent focus-visible:bg-fill focus-visible:ring-0 [&_svg]:size-5!"
    >
      {value == null ? `${DASH} ${symbolOf(cur)}` : about(signed(value), !exact)}
    </CurrencyPicker>
  );
}
