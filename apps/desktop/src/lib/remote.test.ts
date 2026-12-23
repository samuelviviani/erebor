import { clearMocks } from "@tauri-apps/api/mocks";
import { installMockBackend } from "../dev/mockBackend";
import { api, own, setTarget } from "./api";
import { useApp } from "./store";

afterEach(() => {
  clearMocks();
  setTarget(null);
});

test("the pages' commands go to the computer shown; this computer's own stay here", async () => {
  const st = installMockBackend();
  await api.getStatus();
  expect(st.calls.at(-1)).toBe("get_status");
  setTarget("agent:rig");
  await api.getStatus();
  expect(st.calls.slice(-2)).toEqual(["fleet_engine:agent:rig", "get_status"]);
  await own.getConfig();
  expect(st.calls.slice(-2)).toEqual(["get_status", "get_config"]);
});

test("another computer is shown in this one's language and keeps its own", async () => {
  const st = installMockBackend({ language: "it" });
  await useApp.getState().init();
  // The mock has one engine: pretend the other computer is set to English.
  st.config = { ...st.config, language: "en" };
  await useApp.getState().selectDevice("agent:rig");
  expect(useApp.getState().config?.language).toBe("it");

  const c = useApp.getState().config!;
  await useApp.getState().saveConfig({ ...c, pool: { ...c.pool, worker: "rig02" } });
  expect(st.config.pool.worker).toBe("rig02");
  expect(st.config.language).toBe("en");
  expect(useApp.getState().config?.language).toBe("it");

  await useApp.getState().selectDevice(null);
  expect(st.calls.at(-1)).not.toMatch(/^fleet_engine/);
});

test("a new power limit asks for the permission first, only on this computer", async () => {
  const st = installMockBackend();
  await useApp.getState().init();
  const set = async (gpuPowerLimitW: number | null) => {
    const c = useApp.getState().config!;
    st.calls.length = 0;
    await useApp.getState().saveConfig({ ...c, performance: { ...c.performance, gpuPowerLimitW } });
    return st.calls.filter((x) => x === "gpu_power_needs_allow" || x === "update_config");
  };
  expect(await set(160)).toEqual(["gpu_power_needs_allow", "update_config"]);
  expect(await set(160)).toEqual(["update_config"]); // unchanged
  expect(await set(null)).toEqual(["update_config"]); // back to stock
  setTarget("agent:rig");
  st.calls.length = 0;
  await api.tunePower().catch(() => {});
  expect(st.calls).not.toContain("gpu_power_needs_allow");
});
