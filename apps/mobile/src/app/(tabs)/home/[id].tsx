import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Chart } from "@/components/Chart";
import { Button, Dot, Empty, Row, Section, Segmented, Stat, stateTone, Txt } from "@/components/ui";
import { fleet, type AppConfig, type DeviceRow, type FleetHistory, type Telemetry } from "@/lib/api";
import { useCommand } from "@/lib/command";
import { ago, duration, hashrate, money, percent, temp, watts } from "@/lib/format";
import { LOCALES, useLang, useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { radius, space, useColors } from "@/lib/theme";

type Metric = "hashrate" | "power" | "temp";
const RANGES = { day: 86400, week: 7 * 86400 } as const;

export default function Device() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const d = useApp((s) => s.list?.devices.find((x) => x.id === id));
  const listedAt = useApp((s) => s.list);
  const [tele, setTele] = useState<Telemetry | null>(null);

  // Per-GPU numbers come from the device itself; refreshed with the list.
  const online = d?.conn === "online";
  const pc = d != null && d.kind !== "asic";
  useEffect(() => {
    if (!online || !pc) return setTele(null);
    fleet.telemetry(id).then(setTele, () => setTele(null));
  }, [id, online, pc, listedAt]);

  if (!d) return <Empty title={t("err.device_not_found")} />;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: d.name, headerLargeTitle: false }} />
      <Header d={d} tele={tele} />
      <History d={d} />
      {tele && (tele.gpus.length > 0 || tele.cpuModel) ? <Hardware tele={tele} /> : null}
      <Controls d={d} gpuW={tele?.gpus.length ? Math.max(...tele.gpus.map((g) => g.powerW ?? 0)) : null} />
      <Details d={d} />
    </ScrollView>
  );
}

function Header({ d, tele }: { d: DeviceRow; tele: Telemetry | null }) {
  const t = useT();
  const locale = LOCALES[useLang()];
  const c = useColors();
  const online = d.conn === "online";
  const mining = online && d.mining === "mining";
  const hot = d.tempC != null && d.maxTempC != null && d.tempC >= d.maxTempC;
  const up = tele?.snapshot.uptimeSecs;
  return (
    <View style={{ gap: space.sm }}>
      <View style={[styles.hero, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={styles.status}>
          <Dot tone={stateTone(d)} />
          <Txt tone="muted" size={14} numberOfLines={1} style={{ flex: 1 }}>
            {mining ? [t("fleet.mining.mining"), d.coin, d.algo].filter(Boolean).join(" · ") : d.hardware}
          </Txt>
        </View>
        <Txt testID="detail-hashrate" size={34} weight="700">
          {mining ? hashrate(d.hashrate) : online ? t(`fleet.mining.${d.mining}`) : t(`fleet.conn.${d.conn}`)}
        </Txt>
        {!online && d.lastSeen ? (
          <Txt tone="warn" size={13}>{t("detail.offline", { ago: ago(d.lastSeen) })}</Txt>
        ) : null}
      </View>
      <View style={styles.grid}>
        <Stat label={t("detail.power")} value={watts(d.powerW)} />
        <Stat label={t("detail.temp")} value={temp(d.tempC)} tone={hot ? "warn" : "fg"} />
      </View>
      <View style={styles.grid}>
        <Stat
          label={t("detail.net")}
          value={money(d.netDay, d.currency, locale)}
          tone={d.netDay == null ? "fg" : d.netDay >= 0 ? "go" : "stop"}
          sub={d.revenueDay != null ? `${money(d.revenueDay, d.currency, locale)} − ${money(d.costDay, d.currency, locale)}` : undefined}
        />
        <Stat
          label={up ? t("detail.uptime") : t("detail.shares")}
          value={up ? duration(up) : String(d.accepted)}
          sub={up ? t("detail.shares_sub", { a: d.accepted, r: d.rejected }) : t("detail.rejected", { r: d.rejected })}
        />
      </View>
    </View>
  );
}

function History({ d }: { d: DeviceRow }) {
  const t = useT();
  const c = useColors();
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

  const series = !h
    ? []
    : metric === "hashrate"
      ? (Object.values(h.hashrate)[0] ?? []).map((p) => p.hashrate)
      : h.points.map((p) => (metric === "power" ? p.powerW : p.tempMax));
  const fmt = metric === "hashrate" ? hashrate : metric === "power" ? watts : temp;
  const color = metric === "hashrate" ? c.accent : metric === "power" ? c.warn : c.danger;

  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <Segmented
        value={metric}
        onChange={setMetric}
        options={[
          { value: "hashrate", label: t("detail.chart.hashrate") },
          { value: "power", label: t("detail.chart.power") },
          { value: "temp", label: t("detail.chart.temp") },
        ]}
      />
      {series.filter((v) => v != null).length >= 2 ? (
        <Chart points={series} format={fmt} color={color} />
      ) : (
        <View style={{ height: 144, alignItems: "center", justifyContent: "center" }}>
          <Txt tone="faint">{t("detail.no_history")}</Txt>
        </View>
      )}
      <Segmented
        value={range}
        onChange={setRange}
        options={[
          { value: "day", label: t("detail.range.day") },
          { value: "week", label: t("detail.range.week") },
        ]}
      />
    </View>
  );
}

function Hardware({ tele }: { tele: Telemetry }) {
  const t = useT();
  if (!tele.gpus.length)
    return (
      <Section title={t("detail.cpu")}>
        <Row
          label={tele.cpuModel}
          value={[percent(tele.cpuUsage), temp(tele.snapshot.cpuTempC)].join(" · ")}
          last
        />
      </Section>
    );
  return (
    <Section title={t("detail.gpus")}>
      {tele.gpus.map((g, i, a) => (
        <Row
          key={i}
          last={i === a.length - 1}
          label={
            <>
              <Txt weight="500" numberOfLines={1}>{g.name}</Txt>
              <Txt tone="muted" size={13}>
                {[temp(g.tempC), watts(g.powerW), `${t("detail.fan")} ${percent(g.fanPercent)}`].join(" · ")}
              </Txt>
            </>
          }
          value={hashrate(g.hashrate)}
        />
      ))}
    </Section>
  );
}

/** `gpuW`: the hungriest GPU right now, where the power limit stepper starts; null without GPUs. */
function Controls({ d, gpuW }: { d: DeviceRow; gpuW: number | null }) {
  const t = useT();
  const run = useCommand();
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const online = d.conn === "online";
  const configurable = online && d.actions.configure.supported;

  useEffect(() => {
    if (!configurable) return setCfg(null);
    fleet.config(d.id).then(setCfg, () => setCfg(null));
  }, [d.id, configurable]);

  if (!online) return null;
  const mining = d.mining === "mining" || d.mining === "starting";
  const action = mining ? "stop" : "start";
  const act = async (a: "start" | "stop" | "restart") => {
    setBusy(true);
    await run({
      title: t(`confirm.${a}`, { name: d.name }),
      destructive: a === "stop",
      run: async () => {
        const [r] = await fleet.mining(d.id, a);
        if (r?.error) throw r.error;
      },
    });
    setBusy(false);
  };
  const save = (title: string, change: (c: AppConfig) => AppConfig) =>
    run({
      title,
      run: async () => {
        // Read-modify-write the whole configuration: the computer validates it.
        const fresh = await fleet.config(d.id);
        await fleet.setConfig(d.id, change(fresh));
        setCfg(await fleet.config(d.id));
      },
    });

  return (
    <>
      <Section title={t("detail.controls")} footer={d.actions[action].supported ? undefined : t("detail.no_controls")}>
        <View style={{ padding: space.md, gap: space.sm }}>
          {d.actions[action].supported ? (
            <Button
              testID={`detail-${action}`}
              title={t(mining ? "detail.stop" : "detail.start")}
              kind={mining ? "danger" : "primary"}
              busy={busy}
              onPress={() => act(action)}
            />
          ) : null}
          {d.actions.restart.supported && mining ? (
            <Button testID="detail-restart" kind="secondary" title={t("detail.restart")} disabled={busy} onPress={() => act("restart")} />
          ) : null}
        </View>
      </Section>
      {cfg && gpuW != null ? <PowerLimit d={d} value={cfg.performance.gpuPowerLimitW} start={Math.round(gpuW / 10) * 10 || 150} save={save} /> : null}
      {cfg ? <Price d={d} cfg={cfg} save={save} /> : null}
    </>
  );
}

type Save = (title: string, change: (c: AppConfig) => AppConfig) => Promise<boolean>;

function PowerLimit({ d, value, start, save }: { d: DeviceRow; value: number | null; start: number; save: Save }) {
  const t = useT();
  const [w, setW] = useState(value ?? start);
  // Only when the saved limit changes: the live reading moves every few seconds.
  useEffect(() => setW(value ?? start), [value]);
  const set = (limit: number | null) =>
    save(limit == null ? t("confirm.limit_off", { name: d.name }) : t("confirm.limit", { name: d.name, w: limit }), (cfg) => ({
      ...cfg,
      performance: { ...cfg.performance, gpuPowerLimitW: limit },
    }));
  const step = (k: number) => setW((x) => Math.min(1000, Math.max(30, x + k)));
  return (
    <Section title={t("detail.power_limit")} footer={t("detail.power_limit_hint")}>
      <View style={{ padding: space.md, gap: space.md }}>
        <View style={styles.stepper}>
          <StepButton label="−" onPress={() => step(-10)} />
          <View style={{ alignItems: "center", flex: 1 }}>
            <Txt testID="limit-value" size={28} weight="600">{w} W</Txt>
            <Txt tone="faint" size={13}>{value == null ? t("detail.power_limit_off") : `${value} W`}</Txt>
          </View>
          <StepButton label="+" onPress={() => step(10)} />
        </View>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          {value != null ? (
            <View style={{ flex: 1 }}>
              <Button kind="secondary" title={t("detail.limit_remove")} onPress={() => set(null)} />
            </View>
          ) : null}
          <View style={{ flex: 1 }}>
            <Button testID="limit-apply" title={t("detail.apply")} disabled={w === value} onPress={() => set(w)} />
          </View>
        </View>
      </View>
    </Section>
  );
}

function StepButton({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === "+" ? "+10 W" : "−10 W"}
      onPress={onPress}
      style={({ pressed }) => [styles.step, { backgroundColor: pressed ? c.surface3 : c.surface2 }]}>
      <Txt size={24} tone="accent">{label}</Txt>
    </Pressable>
  );
}

function Price({ d, cfg, save }: { d: DeviceRow; cfg: AppConfig; save: Save }) {
  const t = useT();
  const c = useColors();
  const lang = useLang();
  const locale = LOCALES[lang];
  const current = cfg.energy.pricePerKwh;
  const shown = current == null ? "" : lang === "it" ? String(current).replace(".", ",") : String(current);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const submit = () => {
    const v = text.trim() === "" ? null : Number(text.replace(",", "."));
    if (v === current || (v != null && !Number.isFinite(v))) return setText(shown);
    save(t("confirm.price", { name: d.name, v: v == null ? "—" : money(v, cfg.energy.currency, locale) }), (x) => ({
      ...x,
      energy: { ...x.energy, pricePerKwh: v },
    })).then((ok) => ok || setText(shown));
  };
  return (
    <Section footer={t("detail.price_hint")}>
      <Row
        label={t("detail.price")}
        last
        right={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <TextInput
              value={text}
              onChangeText={setText}
              onEndEditing={submit}
              keyboardType="decimal-pad"
              returnKeyType="done"
              placeholder="0,25"
              placeholderTextColor={c.faint}
              style={{ color: c.fg, fontSize: 17, width: 80, textAlign: "right" }}
            />
            <Txt tone="muted">{cfg.energy.currency}</Txt>
          </View>
        }
      />
    </Section>
  );
}

function Details({ d }: { d: DeviceRow }) {
  const t = useT();
  const run = useCommand();
  const rows: [string, string | null][] = [
    [t("detail.hardware"), d.hardware],
    [t("detail.os"), d.os],
    [t("detail.version"), d.version],
    [t("detail.coin"), d.coin],
    [t("detail.pool"), d.pool],
  ];
  const shown = rows.filter((r): r is [string, string] => !!r[1]);
  return (
    <>
      <Section title={t("detail.info")}>
        {shown.map(([k, v], i) => (
          <Row key={k} label={k} value={v} last={i === shown.length - 1} />
        ))}
      </Section>
      {d.actions.remove.supported ? (
        <Section>
          <Row
            testID="detail-remove"
            label={t("detail.remove")}
            tone="danger"
            last
            onPress={async () => {
              const ok = await run({
                title: t("confirm.remove", { name: d.name }),
                body: t("confirm.remove_body"),
                destructive: true,
                run: () => fleet.remove(d.id),
              });
              if (ok) router.back();
            }}
          />
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.xl, paddingBottom: 48 },
  hero: { borderRadius: radius.lg, padding: space.xl, gap: space.xs, borderWidth: StyleSheet.hairlineWidth },
  status: { flexDirection: "row", alignItems: "center", gap: space.sm },
  grid: { flexDirection: "row", gap: space.sm },
  card: { borderRadius: radius.md, padding: space.md, gap: space.md, borderWidth: StyleSheet.hairlineWidth },
  stepper: { flexDirection: "row", alignItems: "center", gap: space.md },
  step: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
});
