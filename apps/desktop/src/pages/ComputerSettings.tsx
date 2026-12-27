import { useEffect, useState } from "react";
import { useLiveConfig } from "../components/LiveConfig";
import { useShown } from "../components/Layout";
import { MinerTools } from "../components/MinerTools";
import { Group, Item, type Props } from "../components/rows";
import { Button, ConfirmDialog, Input, Segmented, Switch as Sw } from "../components/ui";
import { fleet } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useApp, useAppPick } from "../lib/store";

/** The picked computer: its name, start, support, removal. */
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

      {shown?.id === "local" && <ManageOnlyRow />}
      {shown && many && shown.actions.remove.supported && <RemoveRow />}
    </div>
  );
}

/** For people who already mine: miners and pool. */
export function Advanced() {
  return (
    <div className="space-y-7">
      <MinerTools />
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

/** This computer stops mining and leaves Home: from here on it only manages the others. */
function ManageOnlyRow() {
  const t = useT();
  const { config, fleet, saveOwnConfig, selectDevice, setPage } = useAppPick(
    "config",
    "fleet",
    "saveOwnConfig",
    "selectDevice",
    "setPage",
  );
  const [confirm, setConfirm] = useState(false);
  return (
    <Group>
      <Item label={t("fleet.local.title")} hint={t("fleet.local.on")}>
        <Button size="sm" onClick={() => setConfirm(true)}>
          {t("fleet.local.stop")}
        </Button>
      </Item>
      <ConfirmDialog
        open={confirm}
        title={t("fleet.local.stop.title")}
        text={t("fleet.local.stop.text")}
        confirmLabel={t("fleet.local.stop.ok")}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          try {
            await saveOwnConfig({ ...config!, mineHere: false });
            setPage("dashboard");
            // It has no line on Home any more: another one is shown.
            const next = fleet?.devices.find((d) => d.id !== "local" && d.conn === "online");
            if (next) await selectDevice(next.id);
          } catch (e) {
            toastError(e);
          }
        }}
      />
    </Group>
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
