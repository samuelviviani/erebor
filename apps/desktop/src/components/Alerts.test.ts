import { needsAttention, type Note } from "./Alerts";

const note = (ts: number, code: string, level: Note["level"], source = "PC1"): Note => ({
  key: `${ts}`,
  id: `${source}${ts}`,
  ts,
  level,
  code,
  text: code,
  source,
});

test("attention: problems only, once each, not the solved or the old ones", () => {
  const now = 1_000_000;
  const list = [
    note(now - 10, "device_reconnected", "info", "PC3"),
    note(now - 20, "gpu_capped", "warning"),
    note(now - 30, "gpu_capped", "warning"),
    note(now - 40, "device_offline", "error", "PC3"),
    note(now - 50, "device_offline", "error", "PC2"),
    note(now - 60, "command_start", "info"),
    note(now - 90_000, "miner_crashed", "error"),
  ];
  expect(needsAttention(list, now).map((n) => `${n.source} ${n.code}`)).toEqual([
    "PC1 gpu_capped",
    "PC2 device_offline",
  ]);
});
