import { Download, Upload } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { LiveConfig, useLiveConfig } from "../components/LiveConfig";
import { blurField, CloseButton, OverlayWindow } from "../components/OverlayWindow";
import { Group, Item, NumberField, TextField, type Props } from "../components/rows";
import { DialogTitle } from "../components/shadcn/dialog";
import {
  Button,
  ConfirmDialog,
  cx,
  Flag,
  Input,
  Segmented,
  Select,
  Switch as Sw,
} from "../components/ui";
import {
  api,
  controllerId,
  errorText,
  fleet,
  inApp,
  local,
  own as ownApi,
  ownFleet,
  setController,
  systemNotify,
  type DeviceRow,
  type FleetSettings,
} from "../lib/api";
import { minutesToTime } from "../lib/format";
import { toastError, useT } from "../lib/i18n";
import { minesHere, useApp, useAppPick } from "../lib/store";

/**
 * The app's settings, all in one window: how it looks, what this computer does, where
 * warnings arrive, the computers it manages. Each applies as it is changed. What is about
 * one computer is in that computer's window.
 */
export default function Settings() {
  const t = useT();
  const { setPage, place, ownInfo, info } = useAppPick("setPage", "place", "ownInfo", "info");
  return (
    <OverlayWindow>
      <header className="flex shrink-0 items-center gap-3 py-4 pr-4 pl-6">
        <DialogTitle className="min-w-0 flex-1 font-display text-2xl leading-tight">
          {t("nav.settings")}
        </DialogTitle>
        <CloseButton onClose={() => (blurField(), setPage(place))} />
      </header>
      <LiveConfig own>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-7">
          <div className="grid items-start gap-x-6 gap-y-7 md:grid-cols-2">
            <div className="space-y-7">
              <Look />
              <Channels />
            </div>
            <div className="space-y-7">
              <ThisComputer />
              <Devices />
              <p className="px-1 text-xs leading-relaxed text-faint">
                Erebor {(ownInfo ?? info)?.version}. {t("settings.privacy.desc")}{" "}
                {t("settings.licenses.desc")}
              </p>
            </div>
          </div>
        </div>
      </LiveConfig>
    </OverlayWindow>
  );
}

const THEMES = ["dark", "light", "system"] as const;

/** Theme and language: what each theme looks like is drawn, not described. */
function Look() {
  const t = useT();
  const { c, save } = useLiveConfig();
  return (
    <Group title={t("settings.look")}>
      <div
        role="radiogroup"
        aria-label={t("settings.theme")}
        className="grid grid-cols-3 gap-3 py-4"
      >
        {THEMES.map((theme) => {
          const on = c.theme === theme;
          return (
            <button
              key={theme}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => save({ ...c, theme })}
              className="press group/theme text-center"
            >
              <span
                className={cx(
                  "relative block aspect-[8/5] overflow-hidden rounded-xl outline-2 outline-offset-2 transition-[outline-color]",
                  on
                    ? "outline-accent-solid"
                    : "outline-transparent group-hover/theme:outline-line-strong",
                )}
              >
                <Preview light={theme === "light"} />
                {theme === "system" && (
                  <span className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
                    <Preview light />
                  </span>
                )}
              </span>
              <span className={cx("mt-2.5 block text-sm", on ? "font-semibold" : "text-muted")}>
                {t(`settings.theme.${theme}`)}
              </span>
            </button>
          );
        })}
      </div>
      <Item label={t("settings.language")}>
        <Segmented
          label={t("settings.language")}
          value={c.language}
          onChange={(language) => save({ ...c, language })}
          options={[
            { value: "en", label: "English", icon: <Flag lang="en" /> },
            { value: "it", label: "Italiano", icon: <Flag lang="it" /> },
          ]}
        />
      </Item>
    </Group>
  );
}

/** Home in miniature, in that theme's own colours whatever the current one is. */
function Preview({ light }: { light: boolean }) {
  const [bg, side, fill, ink] = light
    ? ["#f6f6f7", "#ffffff", "#dcdce1", "#1c1c1f"]
    : ["#0d1015", "#1a212b", "#2c3541", "#eef2f7"];
  return (
    <svg viewBox="0 0 80 50" aria-hidden className="block size-full">
      <rect width="80" height="50" fill={bg} />
      <rect x="57" width="23" height="50" fill={side} />
      <rect x="7" y="8" width="19" height="6" rx="1.5" fill={ink} />
      <rect x="7" y="21" width="43" height="5" rx="2" fill={fill} />
      <rect x="7" y="21" width="30" height="5" rx="2" fill="#cdc8e4" />
      <rect x="7" y="30" width="43" height="5" rx="2" fill={fill} />
      <rect x="20" y="30" width="17" height="5" rx="2" fill="#ff9452" />
      <rect x="62" y="9" width="13" height="6" rx="2" fill="#3d6df2" />
      <rect x="62" y="20" width="13" height="3" rx="1.5" fill={fill} />
      <rect x="62" y="27" width="13" height="3" rx="1.5" fill={fill} />
    </svg>
  );
}

/** What the computer Erebor is open on does by itself: mine, and open the app at login. */
function ThisComputer() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const setSetupLocal = useApp((s) => s.setSetupLocal);
  const mining = useApp((s) => s.fleet?.devices.find((d) => d.id === "local")?.mining === "mining");
  const [ask, setAsk] = useState(false);
  const mines = minesHere(c);
  const set = async (mineHere: boolean) => {
    await save({ ...c, mineHere });
    // Never set up here: the three setup steps follow.
    if (mineHere && !c.onboardingCompleted) setSetupLocal(true);
  };
  return (
    <Group title={t("switcher.thisComputer")}>
      {/* A laptop that only manages the others: off, nothing starts mining on it. */}
      <Item
        label={t("fleet.local.title")}
        hint={t(
          mines ? "fleet.local.on" : c.onboardingCompleted ? "fleet.local.off" : "fleet.local.body",
        )}
      >
        <Sw
          aria-label={t("fleet.local.title")}
          checked={mines}
          onCheckedChange={(on) => (!on && mining ? setAsk(true) : void set(on))}
        />
      </Item>
      <LoginItem />
      <ConfirmDialog
        open={ask}
        title={t("fleet.local.stop.title")}
        text={t("fleet.local.stop.text")}
        confirmLabel={t("fleet.local.stop.ok")}
        cancelLabel={t("cancel")}
        onCancel={() => setAsk(false)}
        onConfirm={() => (setAsk(false), void set(false))}
      />
    </Group>
  );
}

function LoginItem() {
  const t = useT();
  const [login, setLogin] = useState<boolean | null>(null);
  const read = () => local.loginItem().then(setLogin);
  useEffect(() => {
    if (inApp()) read().catch(() => {});
  }, []);
  if (login == null) return null;
  return (
    <Item label={t("startup.login")}>
      <Sw
        aria-label={t("startup.login")}
        checked={login}
        onCheckedChange={(on) => {
          setLogin(on);
          // What the system says it is, whether it took it or not.
          local
            .setLoginItem(on)
            .catch(toastError)
            .then(read)
            .catch(() => {});
        }}
      />
    </Item>
  );
}

function Channels() {
  const { c, save } = useLiveConfig();
  return <NotifyGroup c={c} save={save} own />;
}

/** The computers this app manages: where their list lives, how long their figures stay. */
function Devices() {
  const t = useT();
  const { toast, fleet: data } = useAppPick("toast", "fleet");
  const [s, setS] = useState<FleetSettings | null>(null);
  const read = () => fleet.settings().then(setS);
  useEffect(() => {
    read().catch(() => {});
  }, []);
  /** Only what changed is sent, over what the controller has now. */
  const set = async (patch: Partial<FleetSettings>) => {
    setS((v) => v && { ...v, ...patch });
    try {
      setS(await fleet.setSettings({ ...(await fleet.settings()), ...patch }));
    } catch (e) {
      toastError(e);
      read().catch(() => {});
    }
  };
  const exportAll = async () => {
    try {
      const v = await fleet.exportAll();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(v, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "erebor-devices.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toastError(e);
    }
  };
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const r = await fleet.importAll(JSON.parse(await f.text()));
      toast("info", t("fleet.import.done", { n: r.added }));
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <Group title={t("section.devices")}>
      <ControllerPicker />
      {s && (
        <>
          <Item label={t("fleet.settings.currency")}>
            <Segmented
              label={t("fleet.settings.currency")}
              value={s.currency}
              onChange={(currency) => void set({ currency })}
              options={[
                { value: "EUR", label: "€ EUR" },
                { value: "USD", label: "$ USD" },
              ]}
            />
          </Item>
          <Item label={t("fleet.settings.retention")} hint={t("fleet.settings.retention.hint")}>
            <NumberField
              label={t("fleet.settings.retention")}
              value={s.retentionDays}
              suffix={t("fleet.settings.days")}
              onCommit={(v) =>
                v != null && void set({ retentionDays: Math.min(3650, Math.max(1, Math.round(v))) })
              }
            />
          </Item>
          <Item label={t("fleet.settings.discovery")} hint={t("fleet.settings.discovery.hint")}>
            <Sw
              aria-label={t("fleet.settings.discovery")}
              checked={s.discovery}
              onCheckedChange={(discovery) => void set({ discovery })}
            />
          </Item>
        </>
      )}
      <Item
        label={t("fleet.settings.backup")}
        hint={t("fleet.settings.backup.hint", { fp: data?.identity ?? "—" })}
      >
        <div className="flex gap-2">
          <Button size="sm" onClick={exportAll}>
            <Download /> {t("fleet.settings.export")}
          </Button>
          <label className="inline-flex">
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => importFile(e.target.files?.[0])}
            />
            <span className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-line-strong bg-surface-2 px-3 text-xs font-medium hover:bg-surface-3">
              <Upload className="size-3.5" /> {t("fleet.settings.import")}
            </span>
          </label>
        </div>
      </Item>
    </Group>
  );
}

/**
 * Whose device controller the Devices pages show: this computer's, or the always-on one of
 * a paired computer (a farm's control box running `erebor agent`). Reloads the app on a
 * change, so nothing on screen mixes the two.
 */
function ControllerPicker() {
  const t = useT();
  const [computers, setComputers] = useState<DeviceRow[] | null>(null);
  useEffect(() => {
    ownFleet
      .list()
      .then((l) => setComputers(l.devices.filter((d) => d.kind !== "local_pc")))
      .catch(() => setComputers([]));
  }, []);
  const current = controllerId() ?? "";
  if (!computers || (computers.length === 0 && !current)) return null;
  return (
    <Item label={t("fleet.controller")} hint={t("fleet.controller.hint")}>
      <Select
        label={t("fleet.controller")}
        className="w-52"
        value={current}
        onChange={(v) => {
          setController(v || null);
          location.reload();
        }}
        items={[
          { value: "", label: t("fleet.controller.here") },
          ...computers.map((d) => ({ value: d.id, label: d.name })),
          ...(current && !computers.some((d) => d.id === current)
            ? [{ value: current, label: current }]
            : []),
        ]}
      />
    </Item>
  );
}

const minutes = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

/**
 * Where problems are pushed: system notifications (sent by this app's notifier, also from
 * the tray), the phones paired with the computer, a Telegram bot and a webhook (the engine
 * and the device controller send those, also with no window open). "Test" sends on every
 * channel that is on. Another computer shown: its own channels and quiet hours.
 */
/** `own`: this app's notifications (system ones too); else another computer's own. */
export function NotifyGroup({ c, save, own }: Props & { own: boolean }) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const remote = !own;
  const n = c.notify;
  const set = (p: Partial<typeof n>) => save({ ...c, notify: { ...n, ...p } });
  const test = async () => {
    try {
      const desktop = n.desktop && !remote;
      if (desktop) await systemNotify(t("notify.test.title"), t("notify.test.body"));
      // Paired phones: no phone is only an error when nothing else was sent.
      await (own ? ownApi : api).testNotify().catch((e) => {
        if (!desktop || errorText(e) !== "notify_not_configured") throw e;
      });
      toast("info", t("notify.sent"));
    } catch (e) {
      toastError(e);
    }
  };
  const time = (label: string, value: number, key: "quietStart" | "quietEnd") => (
    <Input
      type="time"
      aria-label={label}
      className="num w-28"
      value={minutesToTime(value)}
      onChange={(e) => {
        const m = minutes(e.target.value);
        if (m != null) set({ [key]: m });
      }}
    />
  );
  return (
    <Group
      title={t(own ? "section.notifications" : "notify.channels")}
      aside={
        <Button size="sm" variant="ghost" onClick={test}>
          {t("notify.test")}
        </Button>
      }
    >
      {!remote && (
        <Item label={t("notify.desktop")} hint={t("notify.desktop.hint")}>
          <Sw
            aria-label={t("notify.desktop")}
            checked={n.desktop}
            onCheckedChange={(desktop) => set({ desktop })}
          />
        </Item>
      )}
      <Item label={t("notify.quiet")} hint={t("notify.quiet.hint")}>
        <div className="flex items-center gap-2">
          {n.quiet && (
            <>
              {time(t("notify.quiet"), n.quietStart, "quietStart")}
              <span className="text-faint">–</span>
              {time(t("notify.quiet"), n.quietEnd, "quietEnd")}
            </>
          )}
          <Sw
            aria-label={t("notify.quiet")}
            checked={n.quiet}
            onCheckedChange={(quiet) => set({ quiet })}
          />
        </div>
      </Item>
      {!remote && (
        <Item label={t("notify.monthly")} hint={t("notify.monthly.hint")}>
          <Sw
            aria-label={t("notify.monthly")}
            checked={n.monthlySummary}
            onCheckedChange={(monthlySummary) => set({ monthlySummary })}
          />
        </Item>
      )}
      <Fields label="Telegram" hint={t("notify.telegram.hint")}>
        <TextField
          secret
          label={t("notify.telegramToken")}
          value={n.telegramToken}
          placeholder={t("notify.telegramToken")}
          onCommit={(telegramToken) => set({ telegramToken })}
        />
        <TextField
          label={t("notify.telegramChat")}
          value={n.telegramChat}
          placeholder={t("notify.telegramChat")}
          onCommit={(telegramChat) => set({ telegramChat })}
        />
      </Fields>
      <Fields label="Webhook" hint={t("notify.webhook.hint")}>
        <TextField
          secret
          label="Webhook"
          value={n.webhook}
          placeholder="https://…"
          onCommit={(webhook) => set({ webhook })}
        />
      </Fields>
    </Group>
  );
}

/** A row whose fields need its whole width: they go under its name. */
function Fields({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="py-3">
      <p className="text-[15px]">{label}</p>
      <p className="mt-0.5 text-sm leading-normal text-muted">{hint}</p>
      <div className="mt-3 flex gap-2 [&>*]:min-w-0 [&>*]:flex-1">{children}</div>
    </div>
  );
}
