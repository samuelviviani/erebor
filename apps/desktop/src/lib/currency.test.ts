import { convert } from "./currency";

test("amounts convert at the rate, and stay unknown without one", () => {
  expect(convert(10, "EUR", "USD", 1.1)).toBeCloseTo(11);
  expect(convert(11, "USD", "EUR", 1.1)).toBeCloseTo(10);
  expect(convert(5, "USD", "USD", null)).toBe(5);
  expect(convert(5, "EUR", "USD", null)).toBeNull();
});
