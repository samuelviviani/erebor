import { router, Stack, useLocalSearchParams, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Chart } from "@/components/Chart";
import { ModeSelector, SHARES } from "@/components/ModeSelector";
import { CoinIcon } from "@/components/CoinIcon";
import { PowerButton } from "@/components/PowerButton";
import { NumberRow } from "@/components/rows";
import { choose, type Choice } from "@/components/Sheet";
import { Appear, Button, Card, Dot, Empty, Icon, Meter, Pill, Press, Row, Section, Segmented, Stat, stateTone, tempTone, Ticker, Txt, type Glyph } from "@/components/ui";
import { fleet, pc, type AppConfig, type DeviceRow, type FleetHistory, type Preset, type Status } from "@/lib/api";
import { useCommand } from "@/lib/command";
import { ago, duration, efficiency, hashrate, money, percent, temp, watts } from "@/lib/format";
import { errorText, LOCALES, useLang, useT, type Key } from "@/lib/i18n";
import { useConfig, usePoll, useStatus } from "@/lib/live";
import { useApp } from "@/lib/store";
import { space, useColors } from "@/lib/theme";
import { AppWindow, BadgeCheck, Bitcoin, CalendarDays, ChartColumn, ChevronRight, CircleHelp, Clock, Cpu, Ellipsis, Euro, FileText, Gauge, Globe, Lightbulb, type LucideIcon, Mountain, Pause, Play, PowerOff, RotateCcw, Server, Settings, Sparkles, Thermometer, Timer, Trash2, TrendingUp, X, Zap } from "lucide-react-native";

const MONTH_DAYS = 30;
/** Breaks offered by "Stop for…", in minutes (the desktop's). */
const STOP_FOR = [15, 30, 60, 180, 24 * 60];

export default function Device() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const d = useApp((s) => s.list?.devices.find((x) => x.id === id));
  if (!d) return <Empty icon={CircleHelp} title={t("err.device_not_found")} />;
  const online = d.conn === "online";
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: d.name, headerLargeTitle: false }} />
      {!online ? <Offline d={d} /> : d.kind === "asic" ? <Asic d={d} /> : <Computer d={d} />}
      <Details d={d} info={!online || d.kind === "asic"} />
    </ScrollView>
  );
}

// ---------- a computer running Erebor ----------

function Computer({ d }: { d: DeviceRow }) {
  const st = useStatus(d.id);
  const { cfg, save } = useConfig(d.id);
  const s = st.data;
  return (
    <>
      <Appear i={0}>
        <Hero d={d} s={s} reload={st.reload} />
      </Appear>
      <Appear i={1}>
        <Money d={d} s={s} />
      </Appear>
      <Appear i={2}>
        <Live d={d} s={s} />
      </Appear>
      {s ? <Notices d={d} s={s} reload={st.reload} /> : null}
      <Appear i={3}>
        <History d={d} />
      </Appear>
      {cfg && s ? (
        <Appear i={4}>
          <Mode d={d} s={s} cfg={cfg} save={save} />
        </Appear>
      ) : null}
      <Appear i={5}>
        <Sections d={d} s={s} cfg={cfg} />
      </Appear>
    </>
  );
}

function Hero({ d, s, reload }: { d: DeviceRow; s: Status | null; reload: () => Promise<void> }) {
  const t = useT();
  const lang = useLang();
  const run = useCommand();
  const [busy, setBusy] = useState(false);
  const state = s?.state ?? (d.mining === "mining" ? "running" : "stopped");
  const held = s?.held ?? null;
  const running = state === "running" && !held;
  const active = state === "running" || state === "paused" || !!held;
  const h = s?.stats?.hashrate10s ?? d.hashrate;
  const coin = s?.coin;

  const act = async (title: string, f: () => Promise<unknown>, destructive = false) => {
    setBusy(true);
    await run({ title, destructive, ok: t("confirm.ok"), run: f });
    await reload();
    setBusy(false);
  };
  const toggle = () =>
    state === "paused"
      ? act(t("confirm.resume", { name: d.name }), () => pc.resume(d.id))
      : active
        ? act(t("confirm.stop", { name: d.name }), () => pc.stop(d.id), true)
        : act(t("confirm.start", { name: d.name }), () => pc.start(d.id));

  const more = async () => {
    const items: (Choice & { go: () => unknown })[] = [];
    if (state === "running") items.push({ label: t("detail.pause"), icon: Pause, go: () => act(t("confirm.pause", { name: d.name }), () => pc.pause(d.id)) });
    if (state === "paused") items.push({ label: t("detail.resume"), icon: Play, go: () => act(t("confirm.resume", { name: d.name }), () => pc.resume(d.id)) });
    if (active) items.push({ label: t("detail.stop_for"), icon: Timer, go: stopFor });
    if (active && d.actions.restart.supported)
      items.push({ label: t("detail.restart"), icon: RotateCcw, go: () => act(t("confirm.restart", { name: d.name }), async () => fail(await fleet.mining(d.id, "restart"))) });
    const i = await choose(d.name, items, t("confirm.cancel"));
    if (i != null) await items[i].go();
  };
  const stopFor = async () => {
    const labels = STOP_FOR.map((m) => (m < 60 ? t("detail.minutes", { n: m }) : m === 60 ? t("detail.hour") : t("detail.hours", { n: m / 60 })));
    const i = await choose(t("detail.stop_for_title"), labels.map((label) => ({ label, icon: Clock })), t("confirm.cancel"));
    if (i != null) await act(t("confirm.stop_for", { name: d.name, d: labels[i] }), () => pc.stopFor(d.id, STOP_FOR[i]));
  };

  const title = held ? t(`held.${held}` as Key) : running ? t("fleet.mining.mining") : state === "paused" ? t("detail.paused") : state === "error" ? t("fleet.mining.error") : t("fleet.mining.idle");
  const sub = held
    ? t(`held.${held}.sub` as Key)
    : running
      ? [coin?.name, s?.sessionSecs ? t("detail.for", { d: duration(s.sessionSecs) }) : null].filter(Boolean).join(" · ")
      : s?.resumeInSecs != null
        ? t("detail.resume_in", { d: duration(s.resumeInSecs) })
        : s?.startBlocker
          ? errorText(lang, s.startBlocker)
          : s?.error ?? t("detail.idle_sub");

  return (
    <Card style={{ gap: space.lg }}>
      <View style={{ gap: 2 }}>
        <View style={styles.status}>
          <Dot tone={held ? "hold" : running ? "go" : state === "error" ? "stop" : "hold"} pulse={running} />
          <Txt tone="muted" size={15} weight="500" style={{ flex: 1 }} numberOfLines={1}>{title}</Txt>
          {coin ? <CoinIcon id={coin.id} size={22} /> : null}
          {s?.autoCoin ? <Pill text={t("detail.auto")} icon={Sparkles} /> : null}
        </View>
        {running && h != null ? (
          <Ticker testID="detail-hashrate" value={h} format={hashrate} size={40} weight="700" rounded />
        ) : (
          <Txt testID="detail-hashrate" size={34} weight="700" rounded>{coin?.name ?? d.coin ?? "—"}</Txt>
        )}
        <Txt tone={s?.startBlocker && !active ? "warn" : "muted"} size={15} numberOfLines={2}>{sub}</Txt>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <PowerButton testID={`detail-${active ? "stop" : "start"}`} on={active} paused={state === "paused"} busy={busy} disabled={!active && !!s?.startBlocker} onPress={toggle} label={active ? t("detail.stop") : t("detail.start")} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt weight="600" size={17}>{state === "paused" ? t("detail.resume") : active ? t("detail.stop") : t("detail.start")}</Txt>
          <Txt tone="muted" size={13}>{active ? t("detail.stop_hint") : t("detail.start_hint")}</Txt>
        </View>
        {active ? (
          <Press testID="detail-more" accessibilityRole="button" accessibilityLabel={t("detail.more")} onPress={more} hitSlop={10} style={{ padding: 6 }}>
            <Icon icon={Ellipsis} size={30} tone="accent" />
          </Press>
        ) : null}
      </View>
    </Card>
  );
}

/** OpResult[] from a fleet command: throw the first failure. */
function fail(r: { state: string; error: string | null }[]) {
  const bad = r.find((x) => x.state === "failed");
  if (bad) throw bad.error;
}

function Money({ d, s }: { d: DeviceRow; s: Status | null }) {
  const t = useT();
  const locale = LOCALES[useLang()];
  const p = s?.projection;
  const net = p?.netPerDay ?? d.netDay;
  const revenue = p?.valuePerDay ?? d.revenueDay;
  const cost = p?.energyCostPerDay ?? d.costDay;
  const eur = (v: number | null | undefined) => money(v, d.currency, locale);
  const btcPrice = s?.market.btc?.[d.currency === "USD" ? "usd" : "eur"] ?? null;
  return (
    <View style={styles.grid}>
      <Stat
        label={t(cost != null ? "detail.net" : "detail.revenue")}
        value={<Ticker value={cost != null ? net : revenue} format={eur} size={22} weight="700" rounded tone={net == null || cost == null ? "fg" : net >= 0 ? "go" : "stop"} />}
        sub={cost != null && revenue != null ? `${eur(revenue)} − ${eur(cost)}` : t("detail.no_price")}
      />
      <Stat
        label={t("detail.month")}
        value={`≈ ${eur((cost != null ? net : revenue) == null ? null : (cost != null ? net! : revenue!) * MONTH_DAYS)}`}
        sub={s?.minedBtc != null ? t("detail.mined", { v: btcPrice ? eur(s.minedBtc * btcPrice) : `${s.minedBtc.toFixed(6)} BTC` }) : undefined}
      />
    </View>
  );
}

function Live({ d, s }: { d: DeviceRow; s: Status | null }) {
  const t = useT();
  const locale = LOCALES[useLang()];
  const max = d.maxTempC;
  const tC = d.tempC;
  const h = s?.stats?.hashrate10s ?? d.hashrate;
  const shares = d.accepted + d.rejected;
  const tone = tempTone(tC, max);
  return (
    <View style={{ gap: space.md }}>
      <View style={styles.grid}>
        <Stat icon={{ icon: Zap, tone: "warn" }} label={t("detail.power")} value={watts(s?.powerW ?? d.powerW)} sub={h ? efficiency(h, s?.powerW ?? d.powerW) : undefined} />
        <Stat icon={{ icon: Thermometer, tone: tone === "fg" ? "muted" : tone }} label={t("detail.temp")} value={temp(tC)} tone={tone} sub={max ? t("detail.limit", { v: max }) : undefined}>
          {max && tC != null ? <View style={{ marginTop: 4 }}><Meter value={tC} max={max} tone={tone === "fg" ? "go" : tone} height={4} /></View> : null}
        </Stat>
      </View>
      <View style={styles.grid}>
        <Stat
          icon={{ icon: BadgeCheck, tone: "go" }}
          label={t("detail.shares")}
          value={shares ? `${((d.accepted / shares) * 100).toFixed(1)}%` : "—"}
          sub={t("detail.shares_sub", { a: d.accepted, r: d.rejected })}
        />
        <Stat icon={{ icon: Euro, tone: "accent" }} label={t("detail.price_now")} value={s?.energyPrice != null ? money(s.energyPrice, d.currency, locale) : "—"} sub={t("detail.per_kwh")} />
      </View>
    </View>
  );
}

/** Only when there is something to say: a better coin, a job running. */
function Notices({ d, s, reload }: { d: DeviceRow; s: Status; reload: () => Promise<void> }) {
  const t = useT();
  const lang = useLang();
  const c = useColors();
  const run = useCommand();
  const a = s.advice;
  const gain = a.coin && a.coin.id !== s.coin.id && a.btcPerDay && a.currentBtcPerDay ? a.btcPerDay / a.currentBtcPerDay - 1 : 0;
  const job = s.job;
  return (
    <>
      {gain > 0.05 && !s.autoCoin ? (
        <Card onPress={() => router.push(`/home/${d.id}/coin` as Href)} style={{ flexDirection: "row", alignItems: "center", backgroundColor: c.accentSoft }}>
          <Icon icon={Lightbulb} tone="accent" size={22} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight="600" tone="accent">{t("detail.advice", { c: a.coin!.name, p: Math.round(gain * 100) })}</Txt>
            <Txt size={13} tone="muted">{t("detail.advice_sub")}</Txt>
          </View>
          <Icon icon={ChevronRight} size={13} tone="accent" />
        </Card>
      ) : null}
      {job && !job.done ? (
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <Txt weight="600" style={{ flex: 1 }}>{t(`job.${job.kind}`)}</Txt>
            <Txt tone="muted" size={15}>{percent(job.progress * 100)}</Txt>
          </View>
          <Meter value={job.progress} tone="accent" />
          <Button kind="secondary" small icon={X} title={t("job.cancel")} onPress={() => run({ run: () => pc.cancelJob(d.id) }).then(reload)} />
        </Card>
      ) : job?.done && job.error && job.error !== "cancelled" ? (
        <Card style={{ backgroundColor: c.warnSoft }}>
          <Txt tone="warn">{errorText(lang, job.error)}</Txt>
        </Card>
      ) : null}
    </>
  );
}

type Metric = "hashrate" | "net" | "power" | "temp";
const RANGES = { day: 86400, week: 7 * 86400 } as const;

function History({ d }: { d: DeviceRow }) {
  const t = useT();
  const c = useColors();
  const locale = LOCALES[useLang()];
  const [range, setRange] = useState<keyof typeof RANGES>("day");
  const [metric, setMetric] = useState<Metric>("hashrate");
  const [h, setH] = useState<FleetHistory | null>(null);

  useEffect(() => {
    let live = true;
    fleet.history(d.id, RANGES[range]).then((x) => live && setH(x), () => live && setH(null));
    return () => {
      live = false;
    };
  }, [d.id, range]);

  const hash = h ? (Object.values(h.hashrate)[0] ?? []) : [];
  const pts = h?.points ?? [];
  const series =
    metric === "hashrate"
      ? hash.map((p) => p.hashrate)
      : pts.map((p) => (metric === "power" ? p.powerW : metric === "temp" ? p.tempMax : p.revenueDay != null && p.costDay != null ? p.revenueDay - p.costDay : null));
  const ts = metric === "hashrate" ? hash.map((p) => p.ts) : pts.map((p) => p.ts);
  const fmt = metric === "hashrate" ? hashrate : metric === "power" ? watts : metric === "temp" ? temp : (v: number) => money(v, d.currency, locale);
  const color = { hashrate: c.accent, power: c.warn, temp: c.danger, net: c.go }[metric];

  return (
    <Card>
      <Segmented
        value={metric}
        onChange={setMetric}
        options={[
          { value: "hashrate", label: t("detail.chart.hashrate"), icon: Gauge },
          { value: "net", label: t("detail.chart.net"), icon: TrendingUp },
          { value: "power", label: t("detail.chart.power"), icon: Zap },
          { value: "temp", label: t("detail.chart.temp"), icon: Thermometer },
        ]}
      />
      {series.filter((v) => v != null).length >= 2 ? (
        <Chart key={`${metric}${range}`} points={series} ts={ts} locale={locale} format={fmt} color={color} zero={metric === "net"} />
      ) : (
        <View style={{ height: 150, alignItems: "center", justifyContent: "center" }}>
          <Txt tone="faint">{t("detail.no_history")}</Txt>
        </View>
      )}
      <Segmented
        value={range}
        onChange={setRange}
        options={[
          { value: "day", label: t("detail.range.day"), icon: Clock },
          { value: "week", label: t("detail.range.week"), icon: CalendarDays },
        ]}
      />
    </Card>
  );
}

type Save = ReturnType<typeof useConfig>["save"];

/** How hard it works: the processor's mode, or the graphics card's while it mines on a GPU. */
function Mode({ d, s, cfg, save }: { d: DeviceRow; s: Status; cfg: AppConfig; save: Save }) {
  const t = useT();
  const gpu = s.coin.device === "gpu";
  const p = cfg.performance;
  const preset = gpu ? p.gpuPreset : p.preset;
  const custom = gpu ? p.customGpuPercent : p.customThreadsPercent;
  const share = preset === "custom" ? custom : SHARES[preset];
  const active = s.state === "running" || s.state === "paused";
  const set = (next: Preset, pct = custom) =>
    save(
      (c) => ({
        ...c,
        performance: gpu ? { ...c.performance, gpuPreset: next, customGpuPercent: pct } : { ...c.performance, preset: next, customThreadsPercent: pct },
      }),
      // The miner restarts with the new share: asked while it mines.
      active && (next === "custom" ? pct : SHARES[next]) !== share ? { title: t("confirm.mode", { m: t(`mode.${next}`) }), body: t("confirm.mode_body") } : undefined,
    );
  return (
    <Section title={t(gpu ? "mode.title_gpu" : "mode.title_cpu")} footer={t(`mode.${preset}.desc`, { p: custom })}>
      <ModeSelector value={preset} customPercent={custom} unit={gpu ? "GPU" : "CPU"} onChange={(v) => set(v, v === "custom" ? share : custom)} onCustom={(v) => set("custom", v)} />
    </Section>
  );
}

function Sections({ d, s, cfg }: { d: DeviceRow; s: Status | null; cfg: AppConfig | null }) {
  const t = useT();
  const locale = LOCALES[useLang()];
  const go = (p: string) => router.push(`/home/${encodeURIComponent(d.id)}/${p}` as Href);
  const gpus = s?.hardware.gpus.length ?? 0;
  const items: { key: string; icon: Glyph; label: string; value?: string }[] = [
    { key: "coin", icon: { icon: Bitcoin, color: "orange" }, label: t("nav.coin"), value: s ? (s.autoCoin ? t("detail.auto") : s.coin.name) : undefined },
    { key: "hardware", icon: { icon: Cpu, color: "red" }, label: t("nav.hardware"), value: gpus ? t("detail.n_gpus", { n: gpus }) : t("detail.cpu") },
    { key: "energy", icon: { icon: Zap, color: "green" }, label: t("nav.energy"), value: cfg?.energy.pricePerKwh != null ? `${money(cfg.energy.pricePerKwh, cfg.energy.currency, locale)}/kWh` : undefined },
    { key: "earnings", icon: { icon: ChartColumn, color: "blue" }, label: t("nav.earnings") },
    { key: "logs", icon: { icon: FileText, color: "gray" }, label: t("nav.logs") },
    { key: "settings", icon: { icon: Settings, color: "gray" }, label: t("nav.settings") },
  ];
  return (
    <Section>
      {items.map((x, i) => (
        <Row key={x.key} testID={`nav-${x.key}`} icon={x.icon} left={x.key === "coin" && s ? <View style={{ width: 30, alignItems: "center" }}><CoinIcon id={s.coin.id} size={22} /></View> : undefined} label={x.label} value={x.value} chevron last={i === items.length - 1} onPress={() => go(x.key)} />
      ))}
    </Section>
  );
}

// ---------- an ASIC (read through its CGMiner API) ----------

function Asic({ d }: { d: DeviceRow }) {
  const t = useT();
  const locale = LOCALES[useLang()];
  const run = useCommand();
  const a = usePoll(() => fleet.asic(d.id), 5000, d.id).data;
  const eur = (v: number | null | undefined) => money(v, d.currency, locale);
  return (
    <>
      <Appear i={0}>
        <Card style={{ gap: space.sm }}>
          <View style={styles.status}>
            <Dot tone={stateTone(d)} pulse={d.mining === "mining"} />
            <Txt tone="muted" size={15} weight="500" style={{ flex: 1 }}>{[t("fleet.mining.mining"), d.coin, d.algo].filter(Boolean).join(" · ")}</Txt>
          </View>
          <Ticker testID="detail-hashrate" value={d.hashrate} format={hashrate} size={40} weight="700" rounded />
          <Txt tone="muted" size={15}>{a?.uptimeSecs ? t("detail.for", { d: duration(a.uptimeSecs) }) : d.hardware}</Txt>
          {d.actions.restart.supported ? (
            <Button
              testID="detail-restart"
              kind="tinted"
              icon={RotateCcw}
              title={t("detail.restart")}
              onPress={() => run({ title: t("confirm.restart", { name: d.name }), run: async () => fail(await fleet.mining(d.id, "restart")) })}
            />
          ) : null}
        </Card>
      </Appear>
      <Appear i={1} style={styles.grid}>
        <Stat label={t("detail.net")} value={eur(d.netDay)} tone={d.netDay == null ? "fg" : d.netDay >= 0 ? "go" : "stop"} sub={d.revenueDay != null ? `${eur(d.revenueDay)} − ${eur(d.costDay)}` : undefined} />
        <Stat label={t("detail.power")} value={watts(d.powerW)} sub={efficiency(d.hashrate, d.powerW)} />
      </Appear>
      <Appear i={2} style={styles.grid}>
        <Stat label={t("detail.temp")} value={temp(d.tempC)} tone={tempTone(d.tempC, d.maxTempC)} sub={d.maxTempC ? t("detail.limit", { v: d.maxTempC }) : undefined} />
        <Stat label={t("asic.errors")} value={a ? String(a.hardwareErrors) : "—"} sub={t("detail.shares_sub", { a: d.accepted, r: d.rejected })} />
      </Appear>
      <Appear i={3}>
        <History d={d} />
      </Appear>
      {a?.boards.length ? (
        <Section title={t("asic.boards")}>
          {a.boards.map((b, i, all) => (
            <Row key={b.index} label={t("asic.board", { n: b.index + 1 })} sub={[b.chips ? t("asic.chips", { n: b.chips }) : null, b.chipTempC != null ? t("asic.chip_temp", { v: temp(b.chipTempC) }) : null].filter(Boolean).join(" · ")} value={`${hashrate(b.hashrate)} · ${temp(b.tempC)}`} last={i === all.length - 1} />
          ))}
        </Section>
      ) : null}
      {a?.fansRpm.length ? (
        <Section title={t("asic.fans")}>
          <Row label={a.fansRpm.map((r) => `${r}`).join(" · ")} value="rpm" last />
        </Section>
      ) : null}
      {a?.pools.length ? (
        <Section title={t("asic.pools")} footer={t("asic.pools_hint")}>
          {a.pools.map((p, i, all) => (
            <Row
              key={p.index}
              left={<Dot tone={p.active ? "go" : p.status === "Alive" ? "faint" : "stop"} />}
              label={<Txt numberOfLines={1} size={15}>{p.url.replace(/^stratum\+tcp:\/\//, "")}</Txt>}
              sub={`${p.user} · ${t("detail.shares_sub", { a: p.accepted, r: p.rejected })}`}
              last={i === all.length - 1}
            />
          ))}
        </Section>
      ) : null}
      <Section footer={t("asic.price_hint")}>
        <NumberRow
          label={t("detail.price")}
          icon={{ icon: Zap, color: "green" }}
          locale={locale}
          value={d.energyPrice}
          unit={`${d.currency}/kWh`}
          last
          onCommit={(v) => run({ run: () => fleet.setPrice(d.id, v) })}
        />
      </Section>
    </>
  );
}

// ---------- not answering ----------

function Offline({ d }: { d: DeviceRow }) {
  const t = useT();
  const lang = useLang();
  return (
    <Card style={{ alignItems: "center", paddingVertical: space.xl }}>
      <Icon icon={PowerOff} size={40} tone="faint" />
      <Txt size={22} weight="700" center>{t(`fleet.conn.${d.conn}`)}</Txt>
      <Txt tone="muted" center>{d.lastSeen ? t("detail.offline", { ago: ago(d.lastSeen).replace("now", t("now")) }) : errorText(lang, d.error ?? "unreachable")}</Txt>
    </Card>
  );
}

/** What the device is (ASICs and computers not answering: a computer's is in Hardware),
 * and forgetting it. */
function Details({ d, info }: { d: DeviceRow; info: boolean }) {
  const t = useT();
  const rows: [string, LucideIcon, string | null][] = [
    [t("detail.hardware"), Cpu, d.hardware],
    [t("detail.os"), AppWindow, d.os],
    [t("detail.version"), Mountain, d.version],
    [t("detail.pool"), Server, d.pool],
    [t("detail.address"), Globe, d.address || null],
  ];
  const shown = info ? rows.filter((r) => r[2]) : [];
  return (
    <>
      {shown.length ? (
        <Section title={t("detail.info")}>
          {shown.map(([k, icon, v], i) => (
            <Row key={k} icon={{ icon, color: "gray" }} label={k} value={v!} last={i === shown.length - 1} />
          ))}
        </Section>
      ) : null}
      {d.actions.remove.supported ? <Remove d={d} /> : null}
    </>
  );
}

function Remove({ d }: { d: DeviceRow }) {
  const t = useT();
  const run = useCommand();
  return (
    <Section>
      <Row
        testID="detail-remove"
        icon={{ icon: Trash2, color: "red" }}
        label={t("detail.remove")}
        tone="danger"
        last
        onPress={async () => {
          const ok = await run({
            title: t("confirm.remove", { name: d.name }),
            body: t("confirm.remove_body"),
            ok: t("detail.remove_short"),
            destructive: true,
            run: () => fleet.remove(d.id),
          });
          if (ok) router.back();
        }}
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: 48 },
  status: { flexDirection: "row", alignItems: "center", gap: space.sm },
  grid: { flexDirection: "row", gap: space.md },
});
