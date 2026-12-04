import {
  Bell,
  CalendarDays,
  Upload,
  Download,
  Languages,
  LogIn,
  Monitor,
  Moon,
  Network,
  Play,
  Send,
  Webhook,
  Sun,
  SunMoon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { PageTitle, useShown } from "../components/Layout";
import ComputerSettings from "./ComputerSettings";
import Energy from "./Energy";
import { Group, Item, NumberField, TextField, type Props } from "../components/rows";
import { Button, Flag, Input, Segmented, Select, Switch as Sw } from "../components/ui";
import {
  api,
  controllerId,
  errorText,
  fleet,
  ownFleet,
  setController,
  type DeviceRow,
  inApp,
  local,
  own as ownApi,
  systemNotify,
  type AppConfig,
  type FleetSettings,
} from "../lib/api";
import { translateError, useT } from "../lib/i18n";
import {
  changed,
  minesHere,
  useApp,
  useEdited,
  useHeld,
  useLocalMining,
  useRemote,
} from "../lib/store";

/**
 * The app on this computer: language, devices, its notifications. The same whichever
 * computer is picked in the sidebar; each computer's own settings are in its sections.
 */
function AppSettings() {
  const t = useT();
  const { config, ownConfig } = useApp();
  const c = config!;
  // Another computer shown: its mining settings here, the app's own stay this computer's.
  const remote = useRemote();
  // Opened on a part of the page (e.g. "notifications"): show it first.
  const anchor = useApp((s) => s.anchor);
  useEffect(() => {
    if (!anchor) return;
    document.getElementById(anchor)?.scrollIntoView({ block: "start" });
    useApp.setState({ anchor: null });
  }, [anchor]);

  // The app's part always edits this computer's config, whichever computer is shown.
  const edited = useEdited(true);
  const ownC = edited ?? (remote ? (ownConfig ?? c) : c);
  // Edits wait in the draft until the unsaved bar applies them.
  const editOwn = useApp((s) => s.edit);
  const saveOwnAll = async (next: AppConfig) => editOwn(next, true);
  // Language and theme are the app's state: applied at once, never held in the draft.
  const saveNow = useApp((s) => s.saveNow);
  const toast = useApp((s) => s.toast);
  const saveOwn = (patch: Pick<AppConfig, "language"> | Pick<AppConfig, "theme">) =>
    saveNow((o) => ({ ...o, ...patch }), true).catch((e) =>
      toast("error", translateError(c.language, errorText(e))),
    );

  return (
    <div>
      <div className="space-y-9">
        <Group title={t("settings.group.general")}>
          <Item icon={<Languages />} tone="blue" label={t("settings.language")}>
            <Segmented
              label={t("settings.language")}
              value={c.language}
              onChange={(language) => saveOwn({ language })}
              options={[
                { value: "en", label: "English", icon: <Flag lang="en" /> },
                { value: "it", label: "Italiano", icon: <Flag lang="it" /> },
              ]}
            />
          </Item>
          <Item icon={<SunMoon />} tone="indigo" label={t("settings.theme")}>
            <Segmented
              label={t("settings.theme")}
              value={c.theme}
              onChange={(theme) => saveOwn({ theme })}
              options={[
                { value: "dark", label: t("settings.theme.dark"), icon: <Moon /> },
                { value: "light", label: t("settings.theme.light"), icon: <Sun /> },
                { value: "system", label: t("settings.theme.system"), icon: <Monitor /> },
              ]}
            />
          </Item>
          <LoginItem />
        </Group>

        <DevicesGroup c={ownC} save={saveOwnAll} />

        {/* Opened from the notifications page, Settings starts here. */}
        <div id="notifications" className="scroll-mt-20 space-y-9">
          <NotifyGroup c={ownC} save={saveOwnAll} own />
        </div>

        <p className="px-1 text-xs leading-relaxed text-faint">
          {t("settings.privacy.desc")} {t("settings.licenses.desc")}
        </p>
      </div>
    </div>
  );
}

/** Open the app at login: about this computer only. */
function LoginItem() {
  const t = useT();
  const [login, setLoginState] = useState<boolean | null>(null);
  useEffect(() => {
    if (inApp())
      local
        .loginItem()
        .then(setLoginState)
        .catch(() => {});
  }, []);
  // Held for the unsaved bar like the other settings.
  const [shown, setLogin] = useHeld("loginItem", login, async (on: boolean) => {
    await local.setLoginItem(on);
    setLoginState(await local.loginItem());
  });
  if (login == null || shown == null) return null;
  return (
    <Item icon={<LogIn />} tone="gray" label={t("startup.login")} hint={t("startup.login.desc")}>
      <Sw aria-label={t("startup.login")} checked={shown} onCheckedChange={setLogin} />
    </Item>
  );
}

/**
 * Device management: whether this computer mines, prices and retention for the device
 * statistics, LAN discovery, export and import of the device list.
 */
function DevicesGroup({ c, save }: Props) {
  const t = useT();
  const { toast, fleet: data, setSetupLocal } = useApp();
  const mines = minesHere(c);
  const [saved, setS] = useState<FleetSettings | null>(null);
  useEffect(() => {
    fleet
      .settings()
      .then(setS)
      .catch(() => {});
  }, []);
  // Held for the unsaved bar; only the fields changed here are sent.
  const [s, set] = useHeld(
    "fleetSettings",
    saved,
    async (next: FleetSettings, was: FleetSettings) =>
      setS(await fleet.setSettings({ ...(await fleet.settings()), ...changed(next, was) })),
  );
  // The currency is the app's state, like this computer's: applied at once.
  const setCurrency = async (currency: FleetSettings["currency"]) => {
    try {
      setS(await fleet.setSettings({ ...(await fleet.settings()), currency }));
      set((v) => v && { ...v, currency });
    } catch (e) {
      toast("error", translateError(c.language, errorText(e)));
    }
  };
  const exportAll = async () => {
    try {
      const v = await fleet.exportAll(false);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(v, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "erebor-devices.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast("error", translateError(c.language, errorText(e)));
    }
  };
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const r = await fleet.importAll(JSON.parse(await f.text()));
      toast("info", t("fleet.import.done", { n: r.added }));
    } catch (e) {
      toast("error", translateError(c.language, errorText(e)));
    }
  };
  return (
    <Group title={t("settings.group.devices")}>
      <ControllerPicker />
      <AsicLogins />
      {/* A laptop that only manages the others: off, nothing starts mining on it. On
          again before mining was ever set up here: the three setup steps follow. */}
      <Item
        icon={<Play />}
        tone="green"
        label={t("fleet.local.title")}
        hint={t(
          mines ? "fleet.local.on" : c.onboardingCompleted ? "fleet.local.off" : "fleet.local.body",
        )}
      >
        <Sw
          aria-label={t("fleet.local.title")}
          checked={mines}
          onCheckedChange={async (on) => {
            await save({ ...c, mineHere: on });
            if (on && !c.onboardingCompleted) setSetupLocal(true);
          }}
        />
      </Item>
      {s && (
        <>
          <Item label={t("fleet.settings.currency")} hint={t("fleet.settings.currency.hint")}>
            <Segmented
              label={t("fleet.settings.currency")}
              value={s.currency}
              onChange={setCurrency}
              options={[
                { value: "EUR", label: "€ EUR" },
                { value: "USD", label: "$ USD" },
              ]}
            />
          </Item>
          <Item label={t("fleet.settings.price")} hint={t("fleet.settings.price.hint")}>
            <NumberField
              label={t("fleet.settings.price")}
              value={s.energyPrice}
              suffix={`${s.currency}/kWh`}
              placeholder="—"
              onCommit={(v) => set({ ...s, energyPrice: v == null ? null : Math.max(0, v) })}
            />
          </Item>
          <Item label={t("fleet.curtail")} hint={t("fleet.curtail.hint")}>
            <Sw
              aria-label={t("fleet.curtail")}
              checked={s.curtail.enabled}
              onCheckedChange={(enabled) => set({ ...s, curtail: { ...s.curtail, enabled } })}
            />
          </Item>
          {s.curtail.enabled && (
            <Item label={t("fleet.curtail.above")}>
              <div className="flex items-center gap-2">
                <NumberField
                  label={t("fleet.curtail.above")}
                  value={s.curtail.above}
                  suffix={`${s.currency}/kWh`}
                  onCommit={(v) =>
                    v != null && set({ ...s, curtail: { ...s.curtail, above: Math.max(0, v) } })
                  }
                />
                <Segmented
                  label={t("fleet.curtail.mode")}
                  value={s.curtail.lowPower ? "low" : "sleep"}
                  onChange={(m) => set({ ...s, curtail: { ...s.curtail, lowPower: m === "low" } })}
                  options={[
                    { value: "sleep", label: t("fleet.sleep") },
                    { value: "low", label: t("fleet.asic.lowPower") },
                  ]}
                />
              </div>
            </Item>
          )}
          <Item label={t("fleet.settings.retention")} hint={t("fleet.settings.retention.hint")}>
            <NumberField
              label={t("fleet.settings.retention")}
              value={s.retentionDays}
              suffix={t("fleet.settings.days")}
              onCommit={(v) =>
                v != null &&
                set({ ...s, retentionDays: Math.min(3650, Math.max(1, Math.round(v))) })
              }
            />
          </Item>
          <Item label={t("fleet.settings.discovery")} hint={t("fleet.settings.discovery.hint")}>
            <Sw
              aria-label={t("fleet.settings.discovery")}
              checked={s.discovery}
              onCheckedChange={(discovery) => set({ ...s, discovery })}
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
 * The farm's ASIC logins (one per maker): what Erebor uses for the writes the CGMiner API
 * can't do. Factory logins until set; passwords are never read back.
 */
function AsicLogins() {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const lang = useApp((s) => s.config?.language ?? "en");
  const [set, setSet] = useState<{ antminer: string | null; whatsminer: string | null } | null>(
    null,
  );
  const [am, setAm] = useState({ user: "root", password: "" });
  const [wm, setWm] = useState("");
  useEffect(() => {
    fleet
      .asicLogin()
      .then((v) => {
        setSet(v);
        if (v.antminer) setAm((x) => ({ ...x, user: v.antminer! }));
      })
      .catch(() => {});
  }, []);
  if (!set) return null;
  const save = async (which: "antminer" | "whatsminer") => {
    try {
      setSet(
        await fleet.asicLogin(
          which === "antminer" ? { antminer: am } : { whatsminer: { user: "admin", password: wm } },
        ),
      );
      toast("info", t("fleet.asicLogin.saved"));
    } catch (e) {
      toast("error", translateError(lang, errorText(e)));
    }
  };
  return (
    <>
      <Item
        label={t("fleet.asicLogin.antminer")}
        hint={
          set.antminer
            ? t("fleet.asicLogin.set")
            : t("fleet.asicLogin.factory", { l: "root / root" })
        }
      >
        <div className="flex gap-2">
          <Input
            className="w-24"
            aria-label={t("fleet.asicLogin.user")}
            value={am.user}
            onChange={(e) => setAm({ ...am, user: e.target.value })}
          />
          <Input
            className="w-32"
            type="password"
            autoComplete="off"
            aria-label={t("fleet.asicLogin.password")}
            placeholder={t("fleet.asicLogin.password")}
            value={am.password}
            onChange={(e) => setAm({ ...am, password: e.target.value })}
          />
          <Button size="sm" disabled={!am.user || !am.password} onClick={() => save("antminer")}>
            {t("fleet.asicLogin.save")}
          </Button>
        </div>
      </Item>
      <Item
        label={t("fleet.asicLogin.whatsminer")}
        hint={
          set.whatsminer ? t("fleet.asicLogin.set") : t("fleet.asicLogin.factory", { l: "admin" })
        }
      >
        <div className="flex gap-2">
          <Input
            className="w-32"
            type="password"
            autoComplete="off"
            aria-label={t("fleet.asicLogin.password")}
            placeholder={t("fleet.asicLogin.password")}
            value={wm}
            onChange={(e) => setWm(e.target.value)}
          />
          <Button size="sm" disabled={!wm} onClick={() => save("whatsminer")}>
            {t("fleet.asicLogin.save")}
          </Button>
        </div>
      </Item>
    </>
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
      .then((l) =>
        setComputers(l.devices.filter((d) => d.kind !== "asic" && d.kind !== "local_pc")),
      )
      .catch(() => setComputers([]));
  }, []);
  const current = controllerId() ?? "";
  if (!computers || (computers.length === 0 && !current)) return null;
  return (
    <Item
      icon={<Network />}
      tone="blue"
      label={t("fleet.controller")}
      hint={t("fleet.controller.hint")}
    >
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

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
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
      toast("error", translateError(c.language, errorText(e)));
    }
  };
  const time = (label: string, value: number, key: "quietStart" | "quietEnd") => (
    <Input
      type="time"
      aria-label={label}
      className="num w-28"
      value={hhmm(value)}
      onChange={(e) => {
        const m = minutes(e.target.value);
        if (m != null) set({ [key]: m });
      }}
    />
  );
  return (
    <Group
      title={t("notify.group")}
      aside={
        <Button size="sm" variant="ghost" onClick={test}>
          {t("notify.test")}
        </Button>
      }
    >
      {!remote && (
        <Item
          icon={<Bell />}
          tone="red"
          label={t("notify.desktop")}
          hint={t("notify.desktop.hint")}
        >
          <Sw
            aria-label={t("notify.desktop")}
            checked={n.desktop}
            onCheckedChange={(desktop) => set({ desktop })}
          />
        </Item>
      )}
      <Item icon={<Moon />} tone="indigo" label={t("notify.quiet")} hint={t("notify.quiet.hint")}>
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
        <Item
          icon={<CalendarDays />}
          tone="green"
          label={t("notify.monthly")}
          hint={t("notify.monthly.hint")}
        >
          <Sw
            aria-label={t("notify.monthly")}
            checked={n.monthlySummary}
            onCheckedChange={(monthlySummary) => set({ monthlySummary })}
          />
        </Item>
      )}
      <Item icon={<Send />} tone="blue" label="Telegram" hint={t("notify.telegram.hint")}>
        <div className="flex gap-2">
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
        </div>
      </Item>
      <Item icon={<Webhook />} tone="indigo" label="Webhook" hint={t("notify.webhook.hint")}>
        <TextField
          secret
          label="Webhook"
          value={n.webhook}
          placeholder="https://…"
          onCommit={(webhook) => set({ webhook })}
        />
      </Item>
    </Group>
  );
}

/**
 * One settings page: the computer picked in the sidebar (its own settings, then its
 * energy), then the app's, which are this computer's whichever one is picked.
 */
export default function Settings() {
  const t = useT();
  const localOn = useLocalMining();
  const name = useShown()?.name ?? t("switcher.thisComputer");
  const head = "mb-5 border-b border-line pb-2 text-lg font-semibold";
  return (
    <div className="max-w-2xl">
      <PageTitle>{t("nav.settings")}</PageTitle>
      <div className="space-y-12">
        {localOn && (
          <section className="space-y-9">
            <h2 className={head}>{name}</h2>
            <ComputerSettings />
            <Energy />
          </section>
        )}
        <section>
          <h2 className={head}>{t("settings.appPart")}</h2>
          <AppSettings />
        </section>
      </div>
    </div>
  );
}
