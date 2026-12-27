import { on, type Payout } from "./api";

/**
 * One payout per destination, whichever computers are paid there. A pool's balance already
 * holds everybody's work, so it counts once; estimates are each computer's own part, so
 * they add up.
 */
export function mergePayouts(lists: Payout[][]): Payout[] {
  const byKey = new Map<string, Payout[]>();
  for (const p of lists.flat()) byKey.set(p.key, [...(byKey.get(p.key) ?? []), p]);
  return [...byKey.values()]
    .map((all) => {
      if (all.length === 1) return all[0];
      const current = all.some((p) => p.current);
      const fresh = all
        .filter((p) => p.balance != null)
        .sort((a, b) => (b.asOf ?? 0) - (a.asOf ?? 0))[0];
      const rates = all.flatMap((p) => p.perDay ?? []);
      const sum = rates.length ? rates.reduce((a, b) => a + b, 0) : null;
      if (fresh) {
        const perDay = fresh.perDayFromPool ? fresh.perDay : sum;
        return { ...fresh, current, perDay, progress: progress(fresh.balance, fresh, perDay) };
      }
      const mined = all.reduce((s, p) => s + (p.mined ?? 0), 0);
      const since = all.flatMap((p) => p.minedSince ?? []);
      const estimate = since.length ? mined : null;
      return {
        ...all[0],
        current,
        mined,
        minedSince: since.length ? Math.min(...since) : null,
        estimate,
        perDay: sum,
        perDayFromPool: false,
        progress: progress(estimate, all[0], sum),
      };
    })
    .sort((a, b) => Number(b.current) - Number(a.current));
}

/**
 * How much of what was mined the pools confirmed, "96%"; null when none of it. Rounded
 * down: 100% only when nothing is left to confirm.
 */
export function confirmedShare(confirmed: number, all: number): string | null {
  const p = all > 0 ? Math.floor((Math.min(confirmed, all) / all) * 100 + 1e-9) : 0;
  return p > 0 ? `${p}%` : null;
}

/** All of it credited by the pool, but for the last minutes of work: no "≈" needed. */
export const credited = (confirmed: number, all: number) => confirmed >= all * 0.99;

/** `payouts::progress`, for a sum only this screen can make. */
function progress(amount: number | null, p: Payout, perDay: number | null): Payout["progress"] {
  if (amount == null || !p.threshold) return null;
  const remaining = Math.max(0, p.threshold - amount);
  return {
    percent: (amount / p.threshold) * 100,
    remaining,
    etaDays: remaining === 0 ? 0 : perDay ? remaining / perDay : null,
  };
}

/** Every computer's payouts. One that is off, or too old to know them, has nothing to say. */
export const readPayouts = async (ids: string[]) =>
  mergePayouts(await Promise.all(ids.map((id) => on.payouts(id).catch((): Payout[] => []))));
