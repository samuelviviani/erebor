import { ActivityIndicator, Alert, Share } from "react-native";
import { TextRow } from "@/components/rows";
import { Page, Row, Section, Stepper, SwitchRow } from "@/components/ui";
import { fleet, type Alerts } from "@/lib/api";
import { useCommand } from "@/lib/command";
import { hhmm } from "@/lib/format";
import { errorText, useLang, useT } from "@/lib/i18n";
import { useConfig, useDevice } from "@/lib/live";
import { BellRing, CircleArrowDown, IdCard, Moon, Pencil, Play, Share as ShareIcon } from "lucide-react-native";

const wrap = (m: number) => (m + 1440) % 1440;

/** That computer's own settings: its name, start, notifications and alert limits. */
export default function DeviceSettings() {
  const t = useT();
  const lang = useLang();
  const run = useCommand();
  const { id, d } = useDevice();
  const { cfg, save } = useConfig(id);
  if (!cfg || !d) return <Page title={t("nav.settings")}><ActivityIndicator /></Page>;

  const n = cfg.notify;
  const setN = (p: Partial<typeof n>) => save((c) => ({ ...c, notify: { ...c.notify, ...p } }));
  const setA = (p: Partial<Alerts>) => save((c) => ({ ...c, alerts: { ...c.alerts, ...p } }));
  const a = cfg.alerts;
  const exportConfig = async () => {
    try {
      const json = (await fleet.engine(id, "export_config")) as string;
      await Share.share({ message: json, title: `${d.name}.json` });
    } catch (e) {
      Alert.alert(errorText(lang, e));
    }
  };

  return (
    <Page title={t("nav.settings")}>
      <Section footer={t("dset.worker_hint")}>
        {d.actions.rename.supported ? (
          <TextRow testID="rename" label={t("dset.name")} icon={{ icon: Pencil, color: "gray" }} value={d.name} maxLength={64} onCommit={(v) => v && run({ run: () => fleet.rename(id, v) })} />
        ) : null}
        <TextRow
          label={t("dset.worker")}
          icon={{ icon: IdCard, color: "blue" }}
          value={cfg.pool.worker}
          placeholder={d.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 32) || "PC"}
          maxLength={32}
          filter={(v) => v.replace(/[^A-Za-z0-9]/g, "")}
          last
          onCommit={(worker) => save((c) => ({ ...c, pool: { ...c.pool, worker } }))}
        />
      </Section>

      <Section title={t("dset.start")}>
        <SwitchRow icon={{ icon: Play, color: "green" }} label={t("dset.start_on_launch")} sub={t("dset.start_on_launch_hint")} value={cfg.startOnLaunch} onChange={(v) => save((c) => ({ ...c, startOnLaunch: v }))} />
        <SwitchRow icon={{ icon: CircleArrowDown, color: "blue" }} label={t("dset.auto_update")} sub={t("dset.auto_update_hint")} value={cfg.autoUpdateMiners} last onChange={(v) => save((c) => ({ ...c, autoUpdateMiners: v }))} />
      </Section>

      <Section title={t("dset.notify")} footer={t("dset.notify_hint")}>
        <SwitchRow icon={{ icon: Moon, color: "indigo" }} label={t("dset.quiet")} value={n.quiet} onChange={(quiet) => setN({ quiet })} />
        {n.quiet ? (
          <>
            <Row label={t("energy.from")} right={<Stepper value={n.quietStart} min={-1440} max={2880} step={30} format={(m) => hhmm(wrap(m))} onChange={(m) => setN({ quietStart: wrap(m) })} />} />
            <Row label={t("energy.to")} right={<Stepper value={n.quietEnd} min={-1440} max={2880} step={30} format={(m) => hhmm(wrap(m))} onChange={(m) => setN({ quietEnd: wrap(m) })} />} />
          </>
        ) : null}
        <Row icon={{ icon: BellRing, color: "blue" }} label={t("dset.test")} tone="accent" last onPress={() => run({ run: () => fleet.engine(id, "test_notify") })} />
      </Section>

      <Section title={t("dset.alerts")} footer={t("dset.alerts_hint")}>
        <Row label={t("dset.hashrate_drop")} right={<Stepper value={a.hashrateDropPercent} min={5} max={95} step={5} format={(v) => `${v}%`} onChange={(v) => setA({ hashrateDropPercent: v })} />} />
        <Row label={t("dset.power_rise")} right={<Stepper value={a.powerRisePercent} min={5} max={500} step={5} format={(v) => `${v}%`} onChange={(v) => setA({ powerRisePercent: v })} />} />
        <Row label={t("dset.rejected")} right={<Stepper value={a.rejectedPercent} min={1} max={50} step={1} format={(v) => `${v}%`} onChange={(v) => setA({ rejectedPercent: v })} />} />
        <Row label={t("dset.cooldown")} last right={<Stepper value={a.cooldownMinutes} min={0} max={1440} step={5} format={(v) => `${v} min`} onChange={(v) => setA({ cooldownMinutes: v })} />} />
      </Section>

      <Section footer={t("dset.export_hint")}>
        <Row icon={{ icon: ShareIcon, color: "gray" }} label={t("dset.export")} tone="accent" last onPress={exportConfig} />
      </Section>
    </Page>
  );
}
