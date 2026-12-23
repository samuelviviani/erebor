import { isSnowSeason } from "./Snow";

test("snow only from December 1st to January 6th", () => {
  const on = (m: number, d: number) => isSnowSeason(new Date(2026, m - 1, d));
  expect([on(11, 30), on(12, 1), on(12, 31), on(1, 6), on(1, 7)]).toEqual([
    false,
    true,
    true,
    true,
    false,
  ]);
});
