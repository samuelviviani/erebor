import type { AppConfig, Status } from "../lib/api";
import { gpuNotes } from "./GpuCheck";

const NOW = 1_800_000_000;
const notes = (o: { secs: number; hash: number; limit?: number | null }) =>
  gpuNotes(
    ((key: string, v?: { p?: number }) => `${key} ${v?.p ?? ""}`.trim()) as never,
    "agent:pc",
    "gaming-pc",
    {
      state: "running",
      coin: { id: "PRL", device: "gpu", name: "Pearl" },
      sessionSecs: o.secs,
      job: null,
      energyPrice: 0.3,
      powerW: 180,
      hardware: { gpus: [{ name: "RTX 4070" }] },
      gpus: [{ hashrate: o.hash, expected: 40e6 }],
    } as unknown as Status,
    { performance: { gpuPowerLimitW: o.limit ?? null } } as AppConfig,
    NOW,
  );

test("gpu share: quiet while warming up, a warning when low, good news when it is as usual", () => {
  expect(notes({ secs: 60, hash: 20e6 })).toEqual([]);
  const [low] = notes({ secs: 600, hash: 24.8e6 });
  expect(low).toMatchObject({ level: "warning", text: "gpuCheck.low 62", action: "charts" });
  const [ok] = notes({ secs: 600, hash: 39e6 });
  expect(ok).toMatchObject({ level: "good", text: "gpuCheck.ok 98", source: "gaming-pc" });
  // Dismissed, it stays away in the next session: a low one is said again another day.
  expect(notes({ secs: 90_000, hash: 39e6 })[0].id).toBe(ok.id);
  expect(notes({ secs: 200_000, hash: 24.8e6 })[0].id).not.toBe(low.id);
});

test("best power limit: offered after an hour without one, never once it is set", () => {
  const offers = (o: Parameters<typeof notes>[0]) =>
    notes(o).filter((n) => n.code === "tune_offer").length;
  expect(offers({ secs: 1800, hash: 40e6 })).toBe(0);
  expect(offers({ secs: 4000, hash: 40e6 })).toBe(1);
  expect(offers({ secs: 4000, hash: 40e6, limit: 150 })).toBe(0);
});
