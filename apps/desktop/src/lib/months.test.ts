import { expect, it, vi } from "vitest";
import { on, type StatsReport } from "./api";
import { at, readMonth } from "./months";

it("shares a month out to its days, leaving out the ones before it", async () => {
  const [first, end] = [at(2026, 10, 1), at(2026, 11, 1)];
  const point = (ts: number, userBtc: number) => ({ ts, userBtc, energyWh: userBtc * 100 });
  const report = {
    earnings: {
      netBtc: 4,
      netValue: 40,
      energyCost: 8,
      confirmedBtc: 1,
      measuredBtc: 2,
      miningSecs: 60,
    },
    series: [point(at(2026, 9, 31), 1), point(first, 1), point(at(2026, 10, 2), 2)],
  } as unknown as StatsReport;
  vi.spyOn(on, "stats").mockResolvedValue(report);

  const m = await readMonth("local", first, end);

  expect(m.total).toEqual({ revenue: 40, cost: 8, confirmed: 10, measured: 20 });
  expect([...m.days].map(([d, x]) => [d, x.revenue, x.cost])).toEqual([
    [1, 10, 2],
    [2, 20, 4],
  ]);
});
