import { alertText } from "./alerts";

test("changes of state and what Erebor fixes by itself are not told", () => {
  for (const code of [
    "mining_resumed",
    "held_app",
    "coin_switched",
    "miner_restarted",
    "miner_crashed",
  ])
    expect(alertText({ code, detail: null })).toBeNull();
  expect(alertText({ code: "mining_stopped", detail: "schedule" })).toBeNull();
  expect(alertText({ code: "mining_started", detail: "Monero" })).toBeNull();
  expect(alertText({ code: "mining_stopped", detail: "config_changed" })).toBeNull();
  expect(alertText({ code: "mining_stopped", detail: "user" })).toBeNull();
});

test("engine codes and English details never reach the person", () => {
  expect(alertText({ code: "hashrate_low", detail: "40% of normal" })).toContain("40%");
  expect(alertText({ code: "stopped_overheat", detail: "91 °C" })).toContain("91 °C");
  expect(alertText({ code: "restart_failed", detail: "spawn failed: x" })).toBe(
    "The miner couldn't restart",
  );
  // A newer device's code: a sentence, never the code itself.
  expect(alertText({ code: "brand_new_code", detail: null })).not.toContain("brand_new_code");
  // Older versions report the fee's planned restart of SRBMiner as a problem: no note.
  expect(
    alertText({ code: "switch_failed_restarting", detail: "hot_switch_unsupported" }),
  ).toBeNull();
});
