import { ActivityIndicator, View } from "react-native";
import { Button, Card, Icon, Meter, Page, Row, Section, Stepper, SwitchRow, tempTone, Txt, type Tone } from "@/components/ui";
import { pc, type DeviceRow, type HardwareInfo, type Status } from "@/lib/api";
import { useCommand } from "@/lib/command";
import { efficiency, hashrate, percent, temp, watts } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useConfig, useDevice, usePoll, useStatus } from "@/lib/live";
import { space } from "@/lib/theme";
import { AppWindow, Cpu, Gauge, Globe, LayoutGrid, type LucideIcon, MemoryStick, MonitorCog, Mountain, Play, RotateCcw, Server, ShieldAlert, Sparkles, Thermometer, Timer } from "lucide-react-native";

/** The machine: every chip live, the safety limits, the graphics cards' power. */
export default function Hardware() {
  const t = useT();
  const run = useCommand();
  const { id, d } = useDevice();
  const st = useStatus(id);
  const info = usePoll(() => pc.hardware(id), 0, id).data;
  const { cfg, save } = useConfig(id);
  const s = st.data;
  if (!s || !cfg || !d) return <Page title={t("nav.hardware")}><ActivityIndicator /></Page>;

  const max = cfg.safety.maxTempC;
  const gpus = s.hardware.gpus;
  const cpuMining = s.state === "running" && s.coin.device === "cpu";
  const gpuMining = s.state === "running" && s.coin.device === "gpu";
  const limit = cfg.performance.gpuPowerLimitW;
  const stock = gpus.find((g) => g.powerStockW)?.powerStockW ?? 200;
  const job = s.job && !s.job.done ? s.job : null;
  const setLimit = (w: number | null) => save((c) => ({ ...c, performance: { ...c.performance, gpuPowerLimitW: w } }));

  return (
    <Page title={t("nav.hardware")}>
      {info ? <Specs info={info} d={d} /> : null}

      <Txt tone="muted" size={13} style={{ marginHorizontal: space.lg, marginBottom: -space.sm, textTransform: "uppercase" }}>{t("hw.live")}</Txt>
      <Chip
        title={d.hardware.split(" · ")[0] || t("detail.cpu")}
        icon={Cpu}
        readings={[
          { label: t("hw.load"), value: percent(s.hardware.cpuUsage), meter: s.hardware.cpuUsage / 100 },
          { label: t("detail.temp"), value: temp(s.hardware.cpuTempC), tone: tempTone(s.hardware.cpuTempC, max), meter: s.hardware.cpuTempC != null ? s.hardware.cpuTempC / max : null },
          { label: t("detail.power"), value: watts(s.hardware.powerW) },
          { label: t("detail.hashrate"), value: cpuMining ? hashrate(s.stats?.hashrate10s) : "—" },
        ]}
      />
      {gpus.map((g, i) => (
        <Gpu key={i} s={s} i={i} max={max} />
      ))}

      <Section title={t("hw.safety")} footer={t("hw.max_temp_hint")}>
        <Row
          icon={{ icon: Thermometer, color: "red" }}
          label={t("hw.max_temp")}
          right={<Stepper label={t("hw.max_temp")} value={max} min={60} max={95} step={5} format={(v) => `${v} °C`} onChange={(v) => save((c) => ({ ...c, safety: { ...c.safety, maxTempC: v } }))} />}
        />
        <SwitchRow
          icon={{ icon: ShieldAlert, color: "orange" }}
          label={t("hw.stop_hot")}
          value={cfg.safety.stopOnOverheat}
          onChange={(v) => save((c) => ({ ...c, safety: { ...c.safety, stopOnOverheat: v } }))}
        />
        <SwitchRow
          icon={{ icon: RotateCcw, color: "teal" }}
          label={t("hw.auto_restart")}
          sub={t("hw.auto_restart_hint")}
          value={cfg.safety.autoRestart}
          last
          onChange={(v) => save((c) => ({ ...c, safety: { ...c.safety, autoRestart: v } }))}
        />
      </Section>

      {gpus.length ? (
        <Section title={t("hw.gpu_power")} footer={t("detail.power_limit_hint")}>
          <SwitchRow
            icon={{ icon: Gauge, color: "orange" }}
            label={t("detail.power_limit")}
            testID="limit-on"
            value={limit != null}
            last={limit == null}
            onChange={(on) => setLimit(on ? Math.round((stock * 0.75) / 5) * 5 : null)}
          />
          {limit != null ? (
            <Row
              label={t("hw.per_gpu")}
              last
              right={<Stepper testID="limit-value" label={t("hw.per_gpu")} value={limit} min={30} max={1000} step={5} format={(v) => `${v} W`} onChange={setLimit} />}
            />
          ) : null}
        </Section>
      ) : null}

      <Section title={t("hw.tools")} footer={gpus.length ? t("hw.tune_hint") : t("hw.bench_hint")}>
        {gpus.length ? (
          <Row
            icon={{ icon: Sparkles, color: "purple" }}
            label={t("hw.tune")}
            sub={gpuMining ? undefined : t("hw.tune_needs")}
            right={<Button small kind="tinted" icon={Play} title={t("hw.run")} disabled={!gpuMining || !!job} onPress={() => run({ title: t("confirm.tune", { name: d.name }), body: t("confirm.tune_body"), run: () => pc.tune(id) }).then(st.reload)} />}
          />
        ) : null}
        <Row
          icon={{ icon: Timer, color: "blue" }}
          label={t("hw.bench")}
          last
          right={<Button small kind="tinted" icon={Play} title={t("hw.run")} disabled={!!job} onPress={() => run({ title: t("confirm.bench", { name: d.name }), body: t("confirm.bench_body"), run: () => pc.benchmark(id) }).then(st.reload)} />}
        />
      </Section>
      {job ? (
        <Card>
          <Txt weight="600">{t(`job.${job.kind}`)}</Txt>
          <Meter value={job.progress} />
        </Card>
      ) : null}
    </Page>
  );
}

interface Reading {
  label: string;
  value: string;
  tone?: Tone;
  /** 0–1, drawn as a bar under the figure. */
  meter?: number | null;
  sub?: string;
}

/** One chip: its name, then its readings two by two. */
function Chip({ title, sub, icon, readings }: { title: string; sub?: string; icon: LucideIcon; readings: Reading[] }) {
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Icon icon={icon} size={18} />
        <View style={{ flex: 1 }}>
          <Txt weight="600" numberOfLines={1}>{title}</Txt>
          {sub ? <Txt tone="muted" size={13} numberOfLines={1}>{sub}</Txt> : null}
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: space.md }}>
        {readings.map((r) => (
          <View key={r.label} style={{ width: "50%", paddingRight: space.md, gap: 3 }}>
            <Txt tone="muted" size={13}>{r.label}</Txt>
            <Txt size={20} weight="600" rounded tone={r.tone ?? "fg"}>{r.value}</Txt>
            {r.meter != null ? <Meter value={r.meter} tone={r.tone && r.tone !== "fg" ? r.tone : "accent"} height={4} /> : null}
            {r.sub ? <Txt tone={r.tone ?? "faint"} size={12}>{r.sub}</Txt> : null}
          </View>
        ))}
      </View>
    </Card>
  );
}

function Gpu({ s, i, max }: { s: Status; i: number; max: number }) {
  const t = useT();
  const g = s.hardware.gpus[i];
  const row = s.gpus[i];
  const h = row?.hashrate ?? null;
  const share = h != null && row?.expected ? h / row.expected : null;
  const low = share != null && share < 0.8;
  return (
    <Chip
      title={g.name}
      sub={[g.fanPercent != null ? `${t("detail.fan")} ${percent(g.fanPercent)}` : null, g.powerLimitW ? t("hw.limit_at", { w: Math.round(g.powerLimitW) }) : null].filter(Boolean).join(" · ")}
      icon={LayoutGrid}
      readings={[
        { label: t("hw.load"), value: percent(g.utilPercent), meter: g.utilPercent != null ? g.utilPercent / 100 : null },
        { label: t("detail.temp"), value: temp(g.tempC), tone: tempTone(g.tempC, max), meter: g.tempC != null ? g.tempC / max : null },
        { label: t("detail.power"), value: watts(g.powerW), sub: h != null ? efficiency(h, g.powerW) : undefined },
        { label: t("detail.hashrate"), value: hashrate(h), tone: low ? "warn" : "fg", sub: low ? t("hw.below", { p: Math.round(share! * 100) }) : undefined },
      ]}
    />
  );
}

/** What the machine is made of, then what it runs: grouped like the desktop's Computer page. */
function Specs({ info, d }: { info: HardwareInfo; d: DeviceRow }) {
  const t = useT();
  // Identical cards in one row: "4× NVIDIA GeForce RTX 3070".
  const cards = Object.values(
    info.gpus.reduce<Record<string, { g: HardwareInfo["gpus"][number]; n: number }>>((m, g) => {
      const k = `${g.name}|${g.vramMb}|${g.driver}`;
      m[k] = { g, n: (m[k]?.n ?? 0) + 1 };
      return m;
    }, {}),
  );
  const gb = (bytes: number) => `${Math.round(bytes / 1024 ** 3)} GB`;
  const system: { k: string; icon: LucideIcon; label: string; value: string | null }[] = [
    { k: "os", icon: AppWindow, label: t("hw.os"), value: `${info.osName} ${info.osVersion}`.trim() || d.os },
    { k: "erebor", icon: Mountain, label: t("hw.erebor"), value: d.version },
    { k: "pool", icon: Server, label: t("detail.pool"), value: d.pool },
    { k: "address", icon: Globe, label: t("detail.address"), value: d.address || null },
  ];
  const shown = system.filter((x) => x.value);
  return (
    <>
      <Section title={t("hw.components")}>
        <Row icon={{ icon: Cpu, color: "blue" }} label={t("hw.cpu")} sub={`${info.cpuBrand} · ${info.arch}`} value={info.physicalCores != null ? t("hw.cores", { c: info.physicalCores, t: info.logicalThreads }) : t("hw.threads", { t: info.logicalThreads })} />
        {cards.length ? (
          cards.map(({ g, n }, i) => (
            <Row
              key={i}
              icon={{ icon: MonitorCog, color: "green" }}
              label={t("hw.gpu")}
              sub={`${n > 1 ? `${n}× ` : ""}${g.name}`}
              value={[g.vramMb ? gb(g.vramMb * 1024 ** 2) : null, g.driver ? t("hw.driver", { v: g.driver }) : null].filter(Boolean).join(" · ") || undefined}
            />
          ))
        ) : (
          <Row icon={{ icon: MonitorCog, color: "gray" }} label={t("hw.gpu")} value={t("hw.no_gpu")} />
        )}
        <Row icon={{ icon: MemoryStick, color: "purple" }} label={t("hw.memory")} value={gb(info.ramTotalBytes)} last />
      </Section>
      {shown.length ? (
        <Section title={t("hw.system")}>
          {shown.map((x, i) => (
            <Row key={x.k} icon={{ icon: x.icon, color: "gray" }} label={x.label} value={x.value!} last={i === shown.length - 1} />
          ))}
        </Section>
      ) : null}
    </>
  );
}
