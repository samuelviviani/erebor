import {
  Banknote,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FlaskConical,
  HeartHandshake,
  Monitor,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/shadcn/collapsible";
import { useEffect, useState } from "react";
import { PageTitle, useShown } from "../components/Layout";
import Energy from "./Energy";
import { MinerTools } from "../components/MinerTools";
import { Group, Item, type Props } from "../components/rows";
import { Button, ConfirmDialog, Input, Segmented, Switch as Sw } from "../components/ui";
import { api, errorText, fleet, type AppConfig } from "../lib/api";
import { translateError, useLang, useT } from "../lib/i18n";
import { useApp, useEdited, useRemote, useAppPick } from "../lib/store";
import { AlertRows } from "../components/Alerts";
import { Organize } from "./DeviceDetail";
import { NotifyGroup } from "./Settings";

/**
 * The picked computer's own settings: currency, name on the pool, start, notifications
 * (another computer's), support, data and advanced tools. They change with the computer
 * picked in the sidebar; the app's own settings are under App settings. Its energy
 * (prices, bands, solar) closes the page.
 */
export default function ComputerSettings() {
  const t = useT();
  const { config, info } = useAppPick("config", "info");
  const edit = useApp((s) => s.edit);
  const saveNow = useApp((s) => s.saveNow);
  const toast = useApp((s) => s.toast);
  const c = useEdited() ?? config!;
  const remote = useRemote();
  const shown = useShown();
  const many = useApp((s) => s.target != null || (s.fleet?.devices.length ?? 0) > 1);
  // Edits wait in the draft until the unsaved bar applies them.
  const save = async (next: AppConfig) => edit(next);
  return (
    <div className="max-w-2xl">
      <PageTitle
        sub={t(remote ? "settings.section.remote.hint" : "settings.section.computer.hint")}
      >
        {t("nav.computerSettings")}
      </PageTitle>
      <div className="space-y-9">
        <Group title={t("nav.computer")}>
          <Item icon={<Banknote />} tone="green" label={t("settings.currency")}>
            <Segmented
              label={t("settings.currency")}
              value={c.energy.currency}
              // The currency every figure is shown in: applied at once, not held in the draft.
              onChange={(currency) =>
                saveNow((x) => ({ ...x, energy: { ...x.energy, currency } })).catch((e) =>
                  toast("error", translateError(c.language, errorText(e))),
                )
              }
              options={[
                { value: "EUR", label: "€ EUR" },
                { value: "USD", label: "$ USD" },
              ]}
            />
          </Item>
          <WorkerName c={c} save={save} />
          <StartupRows c={c} save={save} />
        </Group>

        {/* Another computer's own notifications (quiet hours for its phone pushes). */}
        {remote && <NotifyGroup c={c} save={save} own={false} />}

        {/* When the computer managing it warns about it, and its place among the devices. */}
        {many && (
          <Group title={t("fleet.alerts.thresholds")} aside={t("fleet.alerts.thresholds.aside")}>
            <AlertRows value={c.alerts} onChange={(alerts) => save({ ...c, alerts })} />
          </Group>
        )}
        {shown && many && <Organize row={shown} title={t("fleet.organize.computer")} />}
        {shown && many && <NameAndRemove />}

        {/* Opt-in only: off until the user picks a share. Builds without a project
            wallet take no fee, so there is nothing to give to either. */}
        {info?.devFeeWalletConfigured && (
          <Group title={t("settings.group.support")}>
            <Item
              icon={<HeartHandshake />}
              tone="pink"
              label={t("settings.donation")}
              hint={t("settings.donation.hint")}
            >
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

        <DataGroup c={c} />

        {/* Closed by default: someone new never has to look at miners and pools.
            One tinted panel: while scrolling, everything inside it is advanced. */}
        <Energy />

        <Collapsible className="group/adv rounded-3xl border border-line bg-surface-2/60 data-[state=open]:pb-5">
          <CollapsibleTrigger className="w-full text-left flex cursor-default items-center gap-2 rounded-3xl px-5 py-4 transition-colors hover:bg-surface-2 group-data-[state=open]/adv:mb-2 group-data-[state=open]/adv:rounded-b-none group-data-[state=open]/adv:border-b group-data-[state=open]/adv:border-line">
            <ChevronRight
              className="size-4 text-faint transition-transform duration-200 group-data-[state=open]/adv:rotate-90"
              aria-hidden
            />
            <span className="text-sm font-semibold">{t("settings.advanced")}</span>
            <span className="text-xs text-faint">{t("settings.advanced.hint")}</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="space-y-9 px-4 pt-3">
              <Group>
                <Item
                  icon={<RefreshCw />}
                  tone="blue"
                  label={t("settings.autoUpdateMiners")}
                  hint={t("settings.autoUpdateMiners.desc")}
                >
                  <Sw
                    aria-label={t("settings.autoUpdateMiners")}
                    checked={c.autoUpdateMiners}
                    onCheckedChange={(autoUpdateMiners) => save({ ...c, autoUpdateMiners })}
                  />
                </Item>
                <Item
                  icon={<FlaskConical />}
                  tone="violet"
                  label={t("settings.demo")}
                  hint={t("settings.demo.desc")}
                >
                  <Sw
                    aria-label={t("settings.demo")}
                    checked={c.demoMode}
                    onCheckedChange={(demoMode) => save({ ...c, demoMode })}
                  />
                </Item>
              </Group>

              <MinerTools />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </div>
  );
}

/** Name of this PC on the pool (Kryptex shows it per worker): tells the account owner which
 *  PCs mine, apart from the project's worker ("EREBOR"). Empty = the computer's name. */
function WorkerName({ c, save }: Props) {
  const t = useT();
  const { info } = useAppPick("info");
  const fallback = (info?.hostname ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 32) || "PC";
  return (
    <Item
      icon={<Monitor />}
      tone="gray"
      label={t("settings.worker")}
      hint={t("settings.worker.desc")}
    >
      <Input
        key={c.pool.worker}
        aria-label={t("settings.worker")}
        className="w-40"
        maxLength={32}
        spellCheck={false}
        defaultValue={c.pool.worker}
        placeholder={fallback}
        onChange={(e) => (e.target.value = e.target.value.replace(/[^A-Za-z0-9]/g, ""))}
        onBlur={(e) => {
          if (e.target.value !== c.pool.worker)
            save({ ...c, pool: { ...c.pool, worker: e.target.value } });
        }}
      />
    </Item>
  );
}

function StartupRows({ c, save }: Props) {
  const t = useT();
  return (
    <>
      <Item icon={<Play />} tone="green" label={t("startup.mine")} hint={t("startup.mine.desc")}>
        <Sw
          aria-label={t("startup.mine")}
          checked={c.startOnLaunch}
          onCheckedChange={(startOnLaunch) => save({ ...c, startOnLaunch })}
        />
      </Item>
    </>
  );
}

function DataGroup({ c }: { c: AppConfig }) {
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
      toast("error", translateError(c.language, errorText(e)));
    }
  };
  const doDelete = async () => {
    setConfirm(false);
    try {
      setConfig(await api.deleteAllData());
    } catch (e) {
      toast("error", translateError(c.language, errorText(e)));
    }
  };
  return (
    <>
      <Group title={t("settings.group.data")}>
        <Item
          icon={<Download />}
          tone="blue"
          label={t("settings.export")}
          hint={t("settings.export.hint")}
        >
          <Button onClick={exportConfig}>{t("settings.export.short")}</Button>
        </Item>
        {!remote && (
          <>
            <Item
              icon={<FileSpreadsheet />}
              tone="green"
              label={t("settings.csv")}
              hint={t("settings.csv.hint")}
            >
              <Button onClick={saveCsv}>{t("settings.csv.short")}</Button>
            </Item>
            <Item
              icon={<Trash2 />}
              tone="red"
              label={t("settings.delete")}
              hint={dataDir || undefined}
            >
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

/** The shown computer's overview among the devices (figures, history, events), one click away. */
/** Its name among the devices, and taking it off the list (not this computer). */
function NameAndRemove() {
  const t = useT();
  const { refreshFleet, toast, selectDevice, setPage } = useAppPick(
    "refreshFleet",
    "toast",
    "selectDevice",
    "setPage",
  );
  const lang = useLang();
  const shown = useShown()!;
  const [name, setName] = useState(shown.name);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setName(shown.name), [shown.name]);
  const fail = (e: unknown) => toast("error", translateError(lang, errorText(e)));
  return (
    <Group>
      <Item icon={<Pencil />} tone="blue" label={t("fleet.rename")}>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            fleet
              .rename(shown.id, name.trim())
              .then(refreshFleet)
              .then(() => toast("info", t("fleet.renamed")), fail);
          }}
        >
          <Input
            className="w-44"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label={t("fleet.rename")}
          />
          <Button size="sm" type="submit" disabled={!name.trim() || name.trim() === shown.name}>
            {t("save")}
          </Button>
        </form>
      </Item>
      {shown.actions.remove.supported && (
        <Item icon={<Trash2 />} tone="red" label={t("fleet.remove")}>
          <Button size="sm" variant="destructive" onClick={() => setConfirm(true)}>
            {t("fleet.remove")}
          </Button>
        </Item>
      )}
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
            setPage("devices");
            toast("info", t("fleet.removed"));
          } catch (e) {
            fail(e);
          }
        }}
      />
    </Group>
  );
}
