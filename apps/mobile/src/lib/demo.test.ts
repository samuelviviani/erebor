import type { AppConfig, FleetList, HardwareInfo, OpResult } from "./api";
import { demoCall, resetDemo } from "./demo";

beforeEach(resetDemo);
const list = () => demoCall("fleet_list", {}) as Promise<FleetList>;

test("the overview adds up the devices and never sums different algorithms", async () => {
  const l = await list();
  expect(l.overview.total).toBe(l.devices.length);
  expect(l.overview.online + l.overview.offline).toBe(l.overview.total);
  expect(new Set(l.overview.hashrate.map((h) => h.algo)).size).toBe(l.overview.hashrate.length);
  const m = l.overview.money[0];
  expect(m.netDay).toBeCloseTo(m.revenueDay! - m.costDay!);
});

test("stop and start change the mining state; offline devices fail", async () => {
  const [r] = (await demoCall("fleet_mining", { ids: ["agent:rig"], action: "stop" })) as OpResult[];
  expect(r.state).toBe("completed");
  expect((await list()).devices.find((d) => d.id === "agent:rig")!.hashrate).toBeNull();
  const [off] = (await demoCall("fleet_mining", { ids: ["agent:garage"], action: "start" })) as OpResult[];
  expect(off).toMatchObject({ state: "failed", error: "device_offline" });
});

test("power limit outside the engine's range is refused, inside lowers the power", async () => {
  const cfg = (await demoCall("fleet_config", { id: "agent:rig" })) as AppConfig;
  const limited = (w: number) => ({ id: "agent:rig", config: { ...cfg, performance: { ...cfg.performance, gpuPowerLimitW: w } } });
  await expect(demoCall("fleet_set_config", limited(20))).rejects.toMatch("gpuPowerLimitW");
  const before = (await list()).devices.find((d) => d.id === "agent:rig")!.powerW!;
  await demoCall("fleet_set_config", limited(90));
  const after = (await list()).devices.find((d) => d.id === "agent:rig")!.powerW!;
  expect(after).toBeLessThan(before * 0.8);
});

test("pairing needs a valid code", async () => {
  await expect(demoCall("fleet_add_agent", { code: "nope" })).rejects.toBe("pairing_code_invalid");
  const n = (await list()).devices.length;
  await demoCall("fleet_add_agent", { code: "ABCD-EFGH-JKMN" });
  expect((await list()).devices.length).toBe(n + 1);
});

test("a simulated computer tells what it is made of", async () => {
  resetDemo();
  const hw = (await demoCall("fleet_engine", { id: "agent:rig", cmd: "detect_hardware", args: null })) as HardwareInfo;
  expect(hw.cpuBrand).toBe("AMD Ryzen 5 5600");
  expect(hw.gpus).toHaveLength(4);
});
