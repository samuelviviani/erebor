import { readFileSync } from "node:fs";
import { convert, CURRENCIES, currencyName, localCurrency, symbolOf } from "./currency";
import { money, signed } from "./format";

const rates = { EUR: 50_000, USD: 55_000, JPY: 9_000_000 };

test("amounts convert at the rate, and stay unknown without one", () => {
  expect(convert(10, "EUR", "USD", rates)).toBeCloseTo(11);
  expect(convert(11, "USD", "EUR", rates)).toBeCloseTo(10);
  expect(convert(1, "EUR", "JPY", rates)).toBeCloseTo(180);
  expect(convert(5, "USD", "USD", null)).toBe(5);
  expect(convert(5, "EUR", "USD", null)).toBeNull();
  expect(convert(5, "EUR", "PLN", rates)).toBeNull();
});

test("the list is the engine's, and each has a name and a symbol", () => {
  const rust = readFileSync("../../crates/erebor-core/src/coins.rs", "utf8");
  const list = /pub const CURRENCIES[^=]*=\s*&\[([^\]]+)\]/.exec(rust)![1];
  expect(CURRENCIES).toEqual([...list.matchAll(/"(\w+)"/g)].map((m) => m[1]));
  for (const c of CURRENCIES) expect(currencyName(c)).not.toBe(c);
  expect(symbolOf("JPY")).toBe("¥");
});

test("each currency is written with its own decimals, and nothing small becomes zero", () => {
  expect(signed(-4.1, "EUR")).toBe("−€4.10");
  expect(signed(1240, "JPY")).toBe("+¥1,240");
  expect(money(0.0042, "USD")).toBe("$0.0042");
  expect(money(-0.00031, "USD")).toBe("-$0.00031");
  expect(money(0.12, "JPY")).toBe("¥0.12");
});

test("the first guess is the money used where the computer is", () => {
  const all = ["en-US", "en-GB", "it-IT", "ja-JP", "de-CH", "pt-BR", "en", "fr-FR"];
  expect(all.map(localCurrency)).toEqual(["USD", "GBP", "EUR", "JPY", "CHF", "BRL", "EUR", "EUR"]);
});
