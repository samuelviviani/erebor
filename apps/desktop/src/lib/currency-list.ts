import { LOCALE } from "./locale";

/** Same list as `coins::CURRENCIES`: the ones with an exchange rate. */
export const CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "AED",
  "ARS",
  "AUD",
  "BDT",
  "BHD",
  "BRL",
  "CAD",
  "CHF",
  "CLP",
  "CNY",
  "CZK",
  "DKK",
  "GEL",
  "HKD",
  "HUF",
  "IDR",
  "ILS",
  "INR",
  "JPY",
  "KRW",
  "KWD",
  "LKR",
  "MXN",
  "MYR",
  "NGN",
  "NOK",
  "NZD",
  "PHP",
  "PKR",
  "PLN",
  "RUB",
  "SAR",
  "SEK",
  "SGD",
  "THB",
  "TRY",
  "TWD",
  "UAH",
  "VND",
  "ZAR",
];
export type Currency = string;

const names = new Intl.DisplayNames(LOCALE, { type: "currency" });
export const currencyName = (c: Currency) => names.of(c) ?? c;
export const symbolOf = (c = "EUR") =>
  new Intl.NumberFormat(LOCALE, { style: "currency", currency: c, currencyDisplay: "narrowSymbol" })
    .formatToParts(0)
    .find((p) => p.type === "currency")?.value ?? c;

/** Where the region's own money is in the list; everywhere else the euro. */
const REGIONS: Record<string, Currency> = {
  US: "USD",
  EC: "USD",
  SV: "USD",
  PR: "USD",
  LI: "CHF",
  GL: "DKK",
  FO: "DKK",
};
/** The money used where this computer is set to be: a first guess, one click to change. */
export function localCurrency(tag = navigator.language): Currency {
  const region = new Intl.Locale(tag).region;
  if (!region) return "EUR";
  // Country codes begin their currency's code: GB → GBP, JP → JPY, PL → PLN.
  return REGIONS[region] ?? CURRENCIES.find((c) => c.startsWith(region)) ?? "EUR";
}
