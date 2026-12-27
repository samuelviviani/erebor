import { newestOfEach, needsAttention, type Note } from "./Alerts";

const note = (ts: number, code: string, level: Note["level"], source = "PC1"): Note => ({
  key: `${ts}`,
  id: `${source}${ts}`,
  ts,
  level,
  code,
  text: code,
  source,
});

test("attention: problems only, once each, not the old ones", () => {
  const now = 1_000_000;
  const list = [
    note(now - 20, "gpu_capped", "warning"),
    note(now - 30, "gpu_capped", "warning"),
    note(now - 50, "device_offline", "error", "PC2"),
    note(now - 60, "command_start", "info"),
    note(now - 90_000, "miner_crashed", "error"),
  ];
  expect(needsAttention(list, now).map((n) => `${n.source} ${n.code}`)).toEqual([
    "PC1 gpu_capped",
    "PC2 device_offline",
  ]);
});

test("the list: a problem that repeats is one line, two payments are two", () => {
  const now = 1_000_000;
  const list = [
    note(now, "temperature_high", "warning"),
    note(now - 5, "payout_sent", "good"),
    note(now - 9, "payout_sent", "good"),
    note(now - 1800, "temperature_high", "warning"),
    note(now - 1900, "temperature_high", "warning", "PC2"),
    note(now - 90_000, "temperature_high", "warning"),
  ];
  expect(newestOfEach(list).map((n) => n.ts - now)).toEqual([0, -5, -9, -1900, -90_000]);
});
