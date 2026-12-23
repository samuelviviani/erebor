import { useEffect, useState } from "react";
import { useLiveConfig } from "../components/LiveConfig";
import { useShown } from "../components/Layout";
import { MinerTools } from "../components/MinerTools";
import { Group, Item, type Props } from "../components/rows";
import { Button, ConfirmDialog, Input, Segmented, Switch as Sw } from "../components/ui";
import { api, fleet } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useApp, useRemote, useAppPick } from "../lib/store";

/** The picked computer: its name, currency, start, support, removal. */
export default function ComputerSettings() {
  const t = useT();
  const { info } = useAppPick("info");
  const { c, save } = useLiveConfig();
  const shown = useShown();
  const many = useApp((s) => s.target != null || (s.fleet?.devices.length ?? 0) > 1);
  return (
    <div className="space-y-7">
      <Group title={t("section.computerSettings")}>
        {shown && <NameRow />}
        <Item label={t("settings.currency")}>
          <Segmented
            label={t("settings.currency")}
            value={c.energy.currency}
            onChange={(currency) => save({ ...c, energy: { ...c.energy, currency } })}
            options={[
              { value: "EUR", label: "€ EUR" },
              { value: "USD", label: "$ USD" },
            ]}
          />
        </Item>
        <StartupRows c={c} save={save} />
      </Group>

      {/* Opt-in only: off until the user picks a share. Builds without a project
            wallet take no fee, so there is nothing to give to either. */}
      {info?.devFeeWalletConfigured && (
        <Group title={t("settings.group.support")}>
          <Item label={t("settings.donation")} hint={t("settings.donation.hint")}>
            <Segmented
              label={t("settings.donation")}
              value={String(c.donationPercent ?? 0)}
              onChange={(v) => save({ ...c, donationPercent: Number(v) })}
              options={Array.from({ length: info.maxDonationPercent + 1 }, (_, i) => ({
                value: String(i),
                label: i === 0 ? t("settings.donation.off") : `+${i}%`,
              }))}
            />
          </Item>
        </Group>
      )}

      {shown && many && shown.actions.remove.supported && <RemoveRow />}
    </div>
  );
}

/** For people who already mine: miners, pool, benchmark, log; its data too. */
export function Advanced() {
  const t = useT();
  const { c, save } = useLiveConfig();
  return (
    <div className="space-y-7">
      <Group>
        <Item label={t("settings.autoUpdateMiners")} hint={t("settings.autoUpdateMiners.desc")}>
          <Sw
            aria-label={t("settings.autoUpdateMiners")}
            checked={c.autoUpdateMiners}
            onCheckedChange={(autoUpdateMiners) => save({ ...c, autoUpdateMiners })}
          />
        </Item>
        <Item label={t("settings.demo")} hint={t("settings.demo.desc")}>
          <Sw
            aria-label={t("settings.demo")}
            checked={c.demoMode}
            onCheckedChange={(demoMode) => save({ ...c, demoMode })}
          />
        </Item>
      </Group>
      <MinerTools />
      <DataGroup />
    </div>
  );
}

function StartupRows({ c, save }: Props) {
  const t = useT();
  return (
    <>
      <Item label={t("startup.mine")} hint={t("startup.mine.desc")}>
        <Sw
          aria-label={t("startup.mine")}
          checked={c.startOnLaunch}
          onCheckedChange={(startOnLaunch) => save({ ...c, startOnLaunch })}
        />
      </Item>
    </>
  );
}

function DataGroup() {
  const t = useT();
  const { setConfig, toast } = useAppPick("setConfig", "toast");
  // Files and deletion act on that computer's disk: only there.
  const remote = useRemote();
  const [confirm, setConfirm] = useState(false);
  const [dataDir, setDataDir] = useState("");
  useEffect(() => {
    if (remote) return;
    api
      .dataDir()
      .then(setDataDir)
      .catch(() => {});
  }, [remote]);
  const exportConfig = async () => {
    const json = await api.exportConfig();
    try {
      await navigator.clipboard.writeText(json);
      toast("info", t("settings.exported"));
    } catch {
      toast("error", json);
    }
  };
  const saveCsv = async () => {
    try {
      const path = await api.saveCsv(366 * 86_400);
      toast("info", t("settings.csv.saved", { path }));
    } catch (e) {
      toastError(e);
    }
  };
  const doDelete = async () => {
    setConfirm(false);
    try {
      setConfig(await api.deleteAllData());
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <>
      <Group title={t("settings.group.data")}>
        <Item label={t("settings.export")} hint={t("settings.export.hint")}>
          <Button onClick={exportConfig}>{t("settings.export.short")}</Button>
        </Item>
        {!remote && (
          <>
            <Item label={t("settings.csv")} hint={t("settings.csv.hint")}>
              <Button onClick={saveCsv}>{t("settings.csv.short")}</Button>
            </Item>
            <Item label={t("settings.delete")} hint={dataDir || undefined}>
              <Button variant="destructive" onClick={() => setConfirm(true)}>
                {t("settings.delete.short")}
              </Button>
            </Item>
          </>
        )}
      </Group>
      <ConfirmDialog
        open={confirm}
        danger
        text={t("settings.delete.confirm")}
        confirmLabel={t("confirm.ok")}
        cancelLabel={t("confirm.cancel")}
        onConfirm={doDelete}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}

/** Its name: in the list and on the pool, where only letters and digits stay. */
function NameRow() {
  const t = useT();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const shown = useShown()!;
  const [name, setName] = useState(shown.name);
  useEffect(() => setName(shown.name), [shown.name]);
  return (
    <Item label={t("day.name")} hint={t("day.name.hint")}>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          fleet
            .rename(shown.id, name.trim())
            .then(refreshFleet)
            .then(() => toast("info", t("fleet.renamed")), toastError);
        }}
      >
        <Input
          className="w-44"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t("fleet.rename")}
        />
        <Button
          size="sm"
          type="submit"
          className={name.trim() === shown.name ? "hidden" : undefined}
          disabled={!name.trim()}
        >
          {t("save")}
        </Button>
      </form>
    </Item>
  );
}

/** Takes the shown computer off the list. */
function RemoveRow() {
  const t = useT();
  const { refreshFleet, toast, selectDevice, setPage } = useAppPick(
    "refreshFleet",
    "toast",
    "selectDevice",
    "setPage",
  );
  const shown = useShown()!;
  const [confirm, setConfirm] = useState(false);
  return (
    <Group>
      <Item label={t("fleet.remove")}>
        <Button size="sm" variant="destructive" onClick={() => setConfirm(true)}>
          {t("fleet.remove")}
        </Button>
      </Item>
      <ConfirmDialog
        open={confirm}
        danger
        title={t("fleet.remove.title", { name: shown.name })}
        text={t("fleet.remove.agent")}
        confirmLabel={t("fleet.remove")}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          try {
            const id = shown.id;
            await selectDevice(null);
            await fleet.remove(id);
            await refreshFleet();
            setPage("dashboard");
            toast("info", t("fleet.removed"));
          } catch (e) {
            toastError(e);
          }
        }}
      />
    </Group>
  );
}
