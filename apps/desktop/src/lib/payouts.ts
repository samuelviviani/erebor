import { on, type Payout } from "./api";

/**
 * One payout per destination, whichever computers are paid there. A pool's balance already
 * holds everybody's work, so it counts once; estimates are each computer's own part, so
 * they add up, on top of the one balance the person typed.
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
      const first = newest(all) ?? all[0];
      // One that hasn't heard of the newest balance yet counts from before it: left out.
      const same = all.filter((p) => p.synced?.at === first.synced?.at);
      const mined = same.reduce((s, p) => s + (p.mined ?? 0), 0);
      const since = same.flatMap((p) => p.minedSince ?? []);
      const estimate = since.length || first.synced ? mined + (first.synced?.amount ?? 0) : null;
      return {
        ...first,
        current,
        mined,
        minedSince: since.length ? Math.min(...since) : null,
        estimate,
        perDay: sum,
        perDayFromPool: false,
        progress: progress(estimate, first, sum),
      };
    })
    .sort((a, b) => Number(b.current) - Number(a.current));
}

const newest = (all: Payout[]) =>
  all.filter((p) => p.synced).sort((a, b) => b.synced!.at - a.synced!.at)[0];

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

/** Every computer's payouts. A balance typed on one is told to the others paid there. */
export async function readPayouts(
  ids: string[],
  from: Pick<typeof on, "payouts" | "syncPayout"> = on,
): Promise<Payout[]> {
  // Off, or an Erebor from before this: it has nothing to say.
  const lists = await Promise.all(ids.map((id) => from.payouts(id).catch((): Payout[] => [])));
  for (const p of lists.flat()) {
    const last = newest(lists.flat().filter((x) => x.key === p.key))?.synced;
    const i = lists.findIndex((l) => l.includes(p));
    if (last && (p.synced?.at ?? 0) < last.at)
      lists[i] = await from.syncPayout(ids[i], p.key, last.amount, last.at).catch(() => lists[i]);
  }
  return mergePayouts(lists);
}
