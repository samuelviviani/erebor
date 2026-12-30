// Simulated backend for tests and browser-only UI development. Mirrors the
// Tauri command contract in src-tauri/src/main.rs. Every value here is fake and
// the status is always flagged `demo: true`.
import { mockIPC } from "@tauri-apps/api/mocks";
import pkg from "../../package.json";
import { MockEngine } from "./mockEngines";
import { mockFleet } from "./mockFleet";
import { mockDiscover, mockPayouts, mockRates } from "./mockMoney";
import type {
  AppConfig,
  AppInfo,
  Coin,
  CoinOption,
  Earnings,
  JobStatus,
  MinerKind,
  Status,
  StatsReport,
} from "../lib/api";

export const VALID_WALLET =
  "48edfHu7V9Z84YzzMa6fUueoELZ9ZRXq9VetWzYGzKt52XU5xvqgzYnDK9URnRoJMk1j8nLwEVsaSWJ4fhdUyZijBGUicoD";

function defaultConfig(): AppConfig {
  return {
    version: 1,
    onboardingCompleted: false,
    demoMode: false,
    language: "en",
    theme: "dark",
    coin: "AUTO",
    wallet: "",
    pool: {
      id: "kryptex",
      host: "xmr.kryptex.network",
      port: 7029,
      tls: false,
      worker: "",
    },
    miner: { path: null, version: null, sha256: null, verified: false },
    srbminer: { path: null, version: null, sha256: null, verified: false },
    lolminer: { path: null, version: null, sha256: null, verified: false },
    coinWallets: {},
    coinPools: {},
    autoExclude: [],
    performance: {
      preset: "balanced",
      customThreadsPercent: 50,
      gpuPreset: "performance",
      customGpuPercent: 100,
      idleMinutes: null,
      gpuPowerLimitW: null,
    },
    safety: { maxTempC: 85, stopOnOverheat: true, autoRestart: false },
    energy: {
      pricePerKwh: null,
      currency: "EUR",
      bands: [],
      dynamic: { enabled: false, zone: "DE-LU", surcharge: 0.15 },
      stopIfUnprofitable: false,
      minProfitPerDay: 0,
    },
    schedule: {
      enabled: false,
      startMinute: 1320,
      endMinute: 420,
      days: [true, true, true, true, true, true, true],
      hibernate: false,
    },
    benchmark: null,
    autoUpdateMiners: true,
    startOnLaunch: false,
    defenderAllowed: false,
    notify: {
      telegramToken: "",
      telegramChat: "",
      webhook: "",
      desktop: true,
      monthlySummary: true,
    },
    alerts: {
      hashrateDropPercent: 30,
      powerRisePercent: 50,
      rejectedPercent: 5,
      cooldownMinutes: 360,
    },
    donationPercent: 0,
    defaultView: "",
    mineHere: null,
    hideFromDock: false,
  };
}

const info: AppInfo = {
  version: pkg.version,
  platform: "mock",
  devFeePercent: 1,
  devFeeWalletConfigured: true,
  maxDonationPercent: 3,
  unmineableReferral: "v3ni-3jdo",
  kryptexSignupUrl: "https://pool.kryptex.com/?ref=e17d6146",
  xmrigPinnedVersion: "6.27.0",
  xmrigPinnedAvailable: true,
  xmrigDonatePercent: 1,
  srbminerPinnedVersion: "3.9.9",
  srbminerPinnedAvailable: true,
  lolminerPinnedVersion: "1.98a",
  lolminerPinnedAvailable: true,
  repoUrl: null,
  hostname: "Demo-PC",
};

const emptyEarnings: Earnings = {
  grossXmr: 0,
  xmrigDonationXmr: 0,
  poolFeeXmr: 0,
  netXmr: 0,
  netBtc: 0,
  ereborFeeSecs: 0,
  ereborFeeXmr: 0,
  miningSecs: 0,
  price: null,
  netValue: null,
  energyKwh: null,
  energySource: "unavailable",
  energyCost: null,
  netProfit: null,
  complete: true,
};

const COINS: Coin[] = [
  {
    id: "PRL",
    name: "Pearl",
    algo: "pearlhash",
    device: "gpu",
    miner: "srbminer",
    host: "prl.kryptex.network",
    port: 7048,
    minerFeePercent: 2,
    unmineableHost: "pearlpow.unmineable.com",
  },
  {
    id: "QUANTUS",
    name: "Quantus",
    algo: "quantus",
    device: "gpu",
    miner: "srbminer",
    host: "qtc.kryptex.network",
    port: 7049,
    minerFeePercent: 2,
    unmineableHost: "quantus.unmineable.com",
  },
  {
    id: "XMR",
    name: "Monero",
    algo: "rx/0",
    device: "cpu",
    miner: "xmrig",
    host: "xmr.kryptex.network",
    port: 7029,
    minerFeePercent: 1,
    unmineableHost: "rx.unmineable.com",
  },
  {
    id: "CFX",
    name: "Conflux",
    algo: "OCTOPUS",
    device: "gpu",
    miner: "lolminer",
    host: "cfx.kryptex.network",
    port: 7027,
    minerFeePercent: 2,
    unmineableHost: "octopus.unmineable.com",
  },
  {
    id: "DCR",
    name: "Decred",
    algo: "blake3_decred",
    device: "gpu",
    miner: "srbminer",
    host: "",
    port: 0,
    minerFeePercent: 1,
    unmineableHost: "",
  },
  {
    id: "QUBITCOIN",
    name: "Qubitcoin",
    algo: "qhash",
    device: "gpu",
    miner: "srbminer",
    host: "",
    port: 0,
    minerFeePercent: 1.5,
    unmineableHost: "",
  },
];

export interface MockState {
  config: AppConfig;
  running: boolean;
  paused: boolean;
  startedAt: number;
  calls: string[];
  job: JobStatus | null;
  installing: "xmrig" | "srbminer";
  /** ?blocked: an antivirus took XMRig away (`&av=Avast` names a third-party one). */
  blocked: MinerKind[];
}

const devfeeSession = new URLSearchParams(location.search).has("devfee");

export function installMockBackend(
  initial?: Partial<AppConfig>,
  opts: { devices?: boolean | "site" | "fleet" } = {},
): MockState {
  const fleetCall = mockFleet(opts.devices ?? false);
  const st: MockState = {
    config: { ...defaultConfig(), ...initial },
    // ?running: already mining for an hour, for screenshots (a headless browser can't press Start).
    running: new URLSearchParams(location.search).has("running"),
    paused: false,
    startedAt: Math.floor(Date.now() / 1000) - 3600,
    calls: [],
    job: null,
    installing: "xmrig",
    blocked: new URLSearchParams(location.search).has("blocked") ? ["xmrig"] : [],
  };
  const now = () => Math.floor(Date.now() / 1000);

  const blocker = (): string | null => {
    const c = st.config;
    if (!c.demoMode && !c.wallet) return "wallet_missing";
    if (!c.demoMode && !c.miner.path) return "miner_not_configured";
    return null;
  };

  const status = (): Status => {
    const secs = st.running ? now() - st.startedAt : 0;
    const h = st.running && !st.paused ? 4200 + 120 * Math.sin(Date.now() / 7000) : null;
    // Gentle noise so live charts move like real sensors.
    const n = (amp: number) =>
      amp * Math.sin(Date.now() / 3100) + (amp / 2) * Math.sin(Date.now() / 1300);
    return {
      // The site's screenshots (devices: "site") show the app as a miner sees it, without the demo
      // banner: the site's captions say where the figures come from.
      demo: typeof opts.devices !== "string",
      state: st.running ? (st.paused ? "paused" : "running") : "stopped",
      error: null,
      target: "user",
      miner: st.running
        ? {
            id: "demo",
            name: "Demo (simulated)",
            version: "demo",
            algorithms: ["rx/0"],
            supportsPause: true,
            builtinDonationPercent: 0,
          }
        : null,
      // The first seconds after a (re)start: miner launched, no stats yet.
      stats:
        st.running && secs >= 3
          ? {
              hashrate10s: h,
              hashrate60s: 4200,
              hashrate15m: 4180,
              hashrateMax: 4390,
              accepted: Math.floor(secs / 15),
              rejected: 0,
              pool: `${st.config.pool.host}:${st.config.pool.port}`,
              connected: true,
              tls: true,
              pingMs: 42,
              algo: "rx/0",
              version: "demo",
              paused: st.paused,
              threads: 4,
            }
          : null,
      sessionStarted: st.running ? st.startedAt : null,
      sessionSecs: secs,
      // ?devfee: a dev fee session is running (countdown from 15 minutes).
      devfee: {
        enabled: true,
        percent: 1,
        walletConfigured: true,
        active: st.running && devfeeSession ? "project" : "user",
        userSecs: secs,
        projectSecs: 0,
        effectivePercent: 0,
        remainingSecs: st.running && devfeeSession ? Math.max(0, 900 - (secs % 900)) : null,
      },
      xmrigDonatePercent: 0,
      poolFeePercent: 0.6,
      hardware: {
        cpuUsage: st.running ? 52 + n(6) : 6 + n(2),
        memUsedBytes: 9.2e9,
        memTotalBytes: 16e9,
        cpuTempC: st.running ? 68 + n(2) : 44 + n(1),
        powerW: null,
        gpus: [
          {
            name: "Demo GPU",
            vendor: "NVIDIA",
            tempC: st.running ? 63 + n(1.5) : 38,
            utilPercent: st.running ? 96 + n(2) : 2,
            powerW: st.running ? 178 + n(8) : 14,
            fanPercent: st.running ? 55 : 30,
            memUsedMb: 6900,
            memTotalMb: 12282,
          },
        ],
      },
      powerSource: st.running ? "measured" : "unavailable",
      powerW: st.running ? 178 : null,
      earnings24h:
        secs > 0
          ? {
              ...emptyEarnings,
              miningSecs: secs,
              grossXmr: 0.000012,
              netXmr: 0.0000119,
              price: 150,
              netValue: 0.0018,
            }
          : emptyEarnings,
      market: {
        network: { difficulty: 300e9, blockReward: 0.6, height: null },
        price: { eur: 150, usd: 160, source: "demo" },
        btc: { eur: mockRates.EUR, usd: mockRates.USD, rates: mockRates },
        updated: now(),
        error: null,
      },
      job: st.job,
      alerts: [],
      restartInSecs: null,
      startBlocker: st.running ? null : blocker(),
      coin: COINS.find((c) => c.id === st.config.coin) ?? COINS[2],
      autoCoin: st.config.coin === "AUTO",
      minedBtc: 0.0000423 * 0.0026 + secs * 1e-11,
      mined:
        secs > 0 || st.running
          ? [{ coin: "XMR", amount: 0.0000423, secs: 600 + secs }]
          : [{ coin: "XMR", amount: 0.0000423, secs: 600 }],
      projection: {
        hashrate: 4200,
        live: st.running,
        btcPerDay: 2.1e-6,
        valuePerDay: 0.12,
        energyCostPerDay: null,
        netPerDay: null,
      },
      advice: {
        device: "cpu",
        coin: COINS.find((c) => c.id === "XMR")!,
        payout: "kryptex",
        btcPerDay: 2.1e-6,
        currentBtcPerDay: st.config.coin === "AUTO" || st.config.coin === "XMR" ? 2.1e-6 : null,
        gainPercent: st.config.coin === "AUTO" || st.config.coin === "XMR" ? 0 : null,
      },
      held: null,
      // ?outside: another miner and a capped card, as on a computer set up by hand before.
      outside:
        st.running && new URLSearchParams(location.search).has("outside")
          ? {
              otherMiners: ["SRBMiner-MULTI (25826)"],
              gpuPowerCapped: [160, 200],
              gpuLimitIgnored: [180, 200],
              gpuLimitFix: "allow",
            }
          : { otherMiners: [], gpuPowerCapped: null, gpuLimitIgnored: null, gpuLimitFix: null },
      energyPrice: st.config.energy.pricePerKwh,
      gpus: [{ hashrate: st.running ? 2.9e9 : null, expected: 3.1e9 }],
      idleSecs: 0,
      resumeInSecs: null,
      hibernateInSecs: hibernateAt && Math.max(0, Math.ceil((hibernateAt - Date.now()) / 1000)),
      rulesOffSecs: null,
      blocked: st.blocked,
    };
  };

  let hibernateAt: number | null = null;
  const stats = (range: number, end?: number): StatsReport => {
    const to = end ?? now();
    const series = Array.from({ length: 60 }, (_, i) => ({
      ts: to - range + (i * range) / 60,
      hashrate: 4100 + 150 * Math.sin(i / 5),
      userXmr: 2e-7 * (1 + Math.sin(i / 7) * 0.1),
      userBtc: 3e-8 * (1 + Math.sin(i / 7) * 0.1),
      energyWh: null,
      tempC: 66,
    }));
    return {
      from: to - range,
      to,
      hash: { avg: 4150, max: 4390, accepted: 312, rejected: 1 },
      earnings: (() => {
        // Demo GPU draw (178 W) × range; cost only with an electricity price.
        const kwhPrice = st.config.energy.pricePerKwh;
        const energyKwh = (178 * range) / 3_600_000;
        const energyCost = energyKwh != null && kwhPrice != null ? energyKwh * kwhPrice : null;
        return {
          ...emptyEarnings,
          miningSecs: range,
          grossXmr: 1.2e-5,
          xmrigDonationXmr: 0,
          poolFeeXmr: 7.2e-8,
          netXmr: 1.19e-5,
          price: 150,
          netValue: 0.0018,
          energyKwh,
          energySource: "measured",
          energyCost,
          netProfit: energyCost != null ? 0.0018 - energyCost : null,
        };
      })(),
      series,
      sessions: [
        {
          id: 1,
          started: to - range,
          ended: to - 60,
          endReason: "user",
          miner: "Demo",
          pool: "pool.supportxmr.com:443",
        },
      ],
    };
  };

  // Demo computers with their own engine; the others share this one.
  const engines = new Map<string, MockEngine>();
  const engineFor = (id: string) => {
    if (typeof opts.devices !== "string" || !MockEngine.has(id)) return null;
    if (id === "local" && opts.devices === "site") return null;
    if (!engines.has(id)) engines.set(id, new MockEngine(id, COINS, handle));
    return engines.get(id)!;
  };

  const handle = (ipc: string, ipcArgs?: unknown): unknown => {
    // Every engine command goes through `call`.
    let cmd = ipc;
    let args = ipcArgs as Record<string, unknown> | undefined;
    if (ipc === "call") {
      cmd = String(args?.cmd);
      args = args?.args as Record<string, unknown> | undefined;
    }
    // Another computer's pages. ponytail: one mock engine answers for every device.
    if (cmd === "fleet_engine") {
      const id = String(args?.id);
      st.calls.push(`fleet_engine:${id}`);
      cmd = String(args?.cmd);
      args = args?.args as Record<string, unknown> | undefined;
      const e = engineFor(id);
      if (e) return e.call(cmd, args ?? {});
    } else if (ipc === "call") {
      const e = engineFor("local");
      if (e && !cmd.startsWith("fleet_")) return e.call(cmd, args ?? {});
      // Started or stopped among the others: the same engines hear it.
      if (cmd === "fleet_mining")
        for (const id of args?.ids as string[])
          if (id === "local" || engineFor(id))
            handle("call", {
              cmd: "fleet_engine",
              args: { id, cmd: `${args?.action === "stop" ? "stop" : "start"}_mining` },
            });
    }
    // Self-update (?update): a release found, downloaded in ~4 s. Like the app, a restart
    // from the top-bar icon opens the launch window (?splash), which installs it and
    // restarts into a launch without it, then "opens" the app.
    const q = new URLSearchParams(location.search);
    if (ipc === "plugin:updater|check")
      return q.has("update")
        ? {
            rid: 1,
            currentVersion: "0.2.0",
            version: "0.2.1",
            date: null,
            body: "",
            rawJson: {},
          }
        : null;
    if (ipc === "plugin:updater|download") {
      const send = (ipcArgs as { onEvent: { onmessage: (e: unknown) => void } }).onEvent.onmessage;
      const total = 40;
      send({ event: "Started", data: { contentLength: total } });
      return (async () => {
        for (let i = 0; i < total; i++) {
          await new Promise((r) => setTimeout(r, 100));
          send({ event: "Progress", data: { chunkLength: 1 } });
        }
        return 2;
      })();
    }
    if (ipc === "plugin:updater|install" || ipc === "plugin:resources|close")
      return new Promise((r) => setTimeout(() => r(null), 1200));
    // The launch window's hand-off "opens" the app; the app's own is a no-op here.
    if (ipc === "launch_ready" && !q.has("splash")) return null;
    if (
      ipc === "plugin:process|restart" ||
      ipc === "plugin:window|close" ||
      ipc === "launch_ready"
    ) {
      if (ipc !== "plugin:process|restart") q.delete("splash");
      else if (q.has("splash")) q.delete("update");
      else q.set("splash", "");
      location.search = q.toString();
      return null;
    }
    if (ipc === "login_item") return false;
    if (ipc === "set_login_item") return null;
    st.calls.push(cmd);
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd.startsWith("fleet_")) return fleetCall(cmd, a);
    switch (cmd) {
      case "desktop_pair":
        return { code: "ABCD-EFGH-JKMN", expiresAt: Math.floor(Date.now() / 1000) + 600 };
      case "app_info":
        return info;
      case "get_config":
        return st.config;
      case "update_config":
        st.config = {
          ...(a.config as AppConfig),
          miner: st.config.miner,
          srbminer: st.config.srbminer,
        };
        return st.config;
      case "recognise_wallet": {
        // Rough mirror of `wallet::recognise`: payout shapes first, then a few coins.
        const w = String(a.address).trim();
        if (!w) throw { code: "empty" };
        if (/^krx[a-z0-9]{3,29}$/i.test(w)) return { wallet: w, payout: "kryptex", coins: [] };
        if (/^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(w))
          return { wallet: w, payout: "bitcoin", coins: [] };
        const conv = [
          ["LTC", /^([LM][A-Za-z0-9]{33}|ltc1[0-9A-Za-z]{39})$/],
          ["DOGE", /^D[1-9A-HJ-NP-Za-km-z]{33,34}$/],
          ["USDT", /^T[1-9A-HJ-NP-Za-km-z]{33}$/],
        ] as const;
        const c = conv.find(([, re]) => re.test(w));
        if (c) return { wallet: `${c[0]}:${w}`, payout: "converted", coins: [] };
        if (/^[48]\w{94}$/.test(w)) return { wallet: w, payout: null, coins: ["XMR"] };
        if (/^cfx:[a-z0-9]{42}$/.test(w)) return { wallet: w, payout: null, coins: ["CFX"] };
        throw { code: "unknown_prefix" };
      }
      case "validate_coin_wallet": {
        const ok: Record<string, RegExp> = {
          PRL: /^prl1p[02-9ac-hj-np-z]{58}$/,
          XMR: /^[48]\w{94}$/,
        };
        const generic = /^[A-Za-z0-9:_]{20,128}$/;
        if ((ok[String(a.coin)] ?? generic).test(String(a.address))) return null;
        throw { code: "unknown_prefix" };
      }
      case "pool_catalog":
        return [
          {
            id: "kryptex",
            name: "Kryptex",
            host: "xmr.kryptex.network",
            port: 7029,
            tls: false,
            feePercent: 1,
            website: "https://pool.kryptex.com/xmr",
            apiBase: "",
          },
          {
            id: "supportxmr",
            name: "SupportXMR",
            host: "pool.supportxmr.com",
            port: 443,
            tls: true,
            feePercent: 0.6,
            website: "https://supportxmr.com",
            apiBase: "https://www.supportxmr.com/api",
          },
        ];
      case "check_pool":
        return 38;
      case "detect_hardware":
        return {
          cpuBrand: "Demo CPU 8-Core",
          physicalCores: 8,
          logicalThreads: 16,
          arch: "x86_64",
          ramTotalBytes: 16e9,
          osName: "Demo OS",
          osVersion: "1.0",
          gpus: [],
          temperatureSupported: true,
          powerSupported: false,
          gpuMiningSupported: false,
        };
      case "start_mining": {
        const b = blocker();
        if (b) throw b;
        st.running = true;
        st.paused = false;
        st.startedAt = now();
        return null;
      }
      case "stop_mining":
        st.running = false;
        return null;
      case "pause_mining":
        st.paused = true;
        return null;
      case "get_status": {
        const s = status();
        if (st.job && !st.job.done) {
          st.job = { ...st.job, progress: 1, done: true };
          const installed = {
            path: `/demo/${st.installing}`,
            version: st.installing === "xmrig" ? "6.27.0" : "3.9.9",
            sha256: "0".repeat(64),
            verified: true,
          };
          st.config =
            st.installing === "xmrig"
              ? { ...st.config, miner: installed }
              : { ...st.config, srbminer: installed };
        }
        return s;
      }
      case "session_log":
        return [
          "[2026-12-26 21:58:02.104]  net      use pool xmr.kryptex.network:7029 TLSv1.3",
          "[2026-12-26 21:58:02.311]  net      new job from xmr.kryptex.network:7029 diff 240009 algo rx/0 height 3581204",
          "[2026-12-26 21:58:09.870]  randomx  dataset ready (6240 ms)",
          "[2026-12-26 21:58:09.902]  cpu      READY threads 8/8 (8) huge pages 100% 8/8 memory 16384 KB (7 ms)",
          "[2026-12-26 21:59:09.918]  miner    speed 10s/60s/15m 6512.4 6498.1 n/a H/s max 6540.7 H/s",
          "[2026-12-26 21:59:31.440]  cpu      accepted (1/0) diff 240009 (41 ms)",
          '[2026-12-26 22:01:12.027]  net      xmr.kryptex.network:7029 read error: "connection reset by peer"',
          "[2026-12-26 22:01:17.388]  net      use pool xmr.kryptex.network:7029 TLSv1.3",
          "[2026-12-26 22:02:44.206]  cpu      accepted (2/0) diff 240009 (39 ms)",
          "[2026-12-26 22:03:10.551]  miner    speed 10s/60s/15m 6520.0 6507.3 n/a H/s max 6540.7 H/s",
        ];
      case "readings": {
        // Like the engine: the last 5 minutes, every 2 s (here the current readings).
        const s = status();
        const h = s.hardware;
        const now = Date.now();
        return {
          now,
          readings: Array.from({ length: 150 }, (_, i) => ({
            ts: now - (149 - i) * 2000,
            cpu: h.cpuUsage,
            cpuTemp: h.cpuTempC,
            cpuPower: h.powerW,
            power: s.powerW ?? h.powerW,
            hash: s.state === "running" ? (s.stats?.hashrate10s ?? null) : null,
            gpus: h.gpus.map((g, i) => ({
              util: g.utilPercent,
              temp: g.tempC,
              power: g.powerW,
              hash: s.gpus[i]?.hashrate ?? null,
            })),
          })),
        };
      }
      case "get_stats":
        return stats(Number(a.rangeSecs), a.to == null ? undefined : Number(a.to));
      case "discover":
        return mockDiscover(a, st.config, COINS);
      case "payouts":
        return mockPayouts(st.config);
      case "coin_pools":
        return Object.fromEntries(
          COINS.map((c) => [
            c.id,
            [
              ...(c.host
                ? [
                    {
                      pool: "kryptex",
                      name: "Kryptex",
                      hosts: [["eu", c.host]],
                      port: 7000,
                      feePercent: null,
                      scheme: "PPS+",
                      minPayout: null,
                      login: "slash",
                      balanceUrl: null,
                      needsAddress: true,
                    },
                  ]
                : []),
              {
                pool: "2miners",
                name: "2Miners",
                hosts: [
                  ["eu", "demo.2miners.com"],
                  ["us", "us-demo.2miners.com"],
                  ["asia", "asia-demo.2miners.com"],
                ],
                port: 2020,
                feePercent: 1,
                scheme: "PPLNS",
                minPayout: 1,
                login: "dot",
                balanceUrl: null,
                needsAddress: true,
              },
            ],
          ]),
        );
      case "gpu_power_needs_allow":
        return false;
      // ?hibernate=<blocker>: why it can't.
      case "hibernate_info":
        return {
          blocker: q.get("hibernate") || null,
          suspends: q.has("suspends"),
          wired: true,
          seesUse: true,
        };
      case "hibernate_now":
        hibernateAt = Date.now() + 10_000;
        return null;
      case "cancel_hibernate":
        hibernateAt = null;
        return null;
      case "allow_hibernate":
      case "remeasure_coin":
      case "allow_gpu_power":
      case "prepare_update":
      case "test_notify":
        return null;
      case "mine_now":
        st.running = true;
        return null;
      case "stop_for":
        st.running = false;
        return null;
      case "save_csv":
        return "/demo/Downloads/erebor.csv";
      case "delete_all_data":
        st.running = false;
        st.config = defaultConfig();
        return st.config;
      case "cancel_job":
      case "run_benchmark":
        return null;
      case "antivirus_info":
        return {
          products: [q.get("av") ?? "Microsoft Defender Antivirus"],
          minersDir: "C:\\Users\\demo\\AppData\\Roaming\\erebor\\miners",
          excluded: st.config.defenderAllowed,
        };
      case "repair_miners":
        if (a.allowDefender) st.config.defenderAllowed = true;
        st.blocked = [];
        st.running = true;
        return null;
      case "install_miner":
        st.job = {
          kind: "install",
          progress: 0.5,
          done: false,
          error: null,
          value: null,
        };
        st.installing = (a.kind as "xmrig" | "srbminer") ?? "xmrig";
        return null;
      case "update_miners":
        for (const k of ["miner", "srbminer", "lolminer"] as const)
          if (st.config[k].path)
            st.config[k].version = {
              miner: info.xmrigPinnedVersion,
              srbminer: info.srbminerPinnedVersion,
              lolminer: info.lolminerPinnedVersion,
            }[k];
        return null;
      case "coin_options":
        return COINS.map((coin): CoinOption => {
          const hw = coin.device === "gpu" ? (st.config.demoMode ? "not_in_demo" : "no_gpu") : null;
          const own = !!st.config.coinWallets?.[coin.id];
          // A Monero main payout reaches Monero only.
          const main = !coin.host
            ? "own_wallet_required"
            : coin.id !== "XMR" && /^[48]\w{94}$/.test(st.config.wallet)
              ? "kryptex_or_btc_required"
              : null;
          const pay = own ? null : main;
          const installed = st.config.demoMode || !!st.config.miner.path;
          return {
            coin,
            blocker: pay ?? hw,
            mainPayoutBlocker: main,
            autoRank: coin.id === "XMR" && !pay && !hw ? 0 : null,
            requirements: [
              {
                kind: "hardware",
                status: hw ? "missing" : "ok",
                code: hw ?? coin.device,
              },
              { kind: "system", status: "ok", code: "system" },
              {
                kind: "miner",
                status: installed ? "ok" : "warn",
                code: installed ? "miner_installed" : "miner_missing",
              },
              {
                kind: "payout",
                status: pay ? "missing" : "ok",
                code: pay ?? (own ? "own_wallet" : "main_payout"),
              },
            ],
            minerInstalled: installed,
            hashrate: coin.id === "XMR" ? 4200 : null,
            btcPerDay: coin.id === "XMR" ? 2.1e-6 : null,
            valuePerDay: coin.id === "XMR" ? 0.12 : null,
            netPerDay: null,
            // ?doubtful: a speed measured with the clocks locked for another coin.
            doubtfulHashrate: coin.id === "XMR" && q.has("doubtful") ? 900 : null,
          };
        });
      case "select_miner":
        st.config = {
          ...st.config,
          miner: {
            path: String(a.path),
            version: "6.0.0",
            sha256: "0".repeat(64),
            verified: false,
          },
        };
        return st.config;
      default:
        throw `mock: unknown command ${cmd}`;
    }
  };
  mockIPC(handle);
  return st;
}
