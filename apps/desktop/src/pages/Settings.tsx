import { useEffect, useState, type ReactNode } from "react";
import { LiveConfig, useLiveConfig } from "../components/LiveConfig";
import { blurField, CloseButton, OverlayWindow } from "../components/OverlayWindow";
import { Group, Item, TextField, type Props } from "../components/rows";
import { DialogTitle } from "../components/shadcn/dialog";
import { Button, ConfirmDialog, cx, Select, Switch as Sw } from "../components/ui";
import {
  errorText,
  fleet,
  inApp,
  local,
  own as ownApi,
  systemNotify,
  type FleetSettings,
} from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useApp, useAppPick } from "../lib/store";
import { IS_MAC } from "../lib/utils";

/**
 * The app's settings, all in one window: how it looks and when it opens, where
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
              <Devices />
              <Demo />
              <Reset />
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

/** The app itself: its theme (drawn, not described), and where and when it opens. */
function Look() {
  const t = useT();
  const { c, save } = useLiveConfig();
  return (
    <Group title={t("settings.app")}>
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
      <LoginItem />
      {IS_MAC && (
        <Item label={t("startup.dock")} hint={t("startup.dock.hint")}>
          <Sw
            aria-label={t("startup.dock")}
            checked={!!c.hideFromDock}
            onCheckedChange={(hideFromDock) => save({ ...c, hideFromDock })}
          />
        </Item>
      )}
    </Group>
  );
}

/** Home in miniature, in that theme's own colours whatever the current one is. */
function Preview({ light }: { light: boolean }) {
  const [bg, line, fill, ink] = light
    ? ["#f6f6f7", "#dcdce1", "#dcdce1", "#1c1c1f"]
    : ["#0d1015", "#2c3541", "#2c3541", "#eef2f7"];
  return (
    <svg viewBox="0 0 80 50" aria-hidden className="block size-full">
      <rect width="80" height="50" fill={bg} />
      <rect x="57" width="0.7" height="50" fill={line} />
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
  return <NotifyGroup c={c} save={save} />;
}

/** How long the history can be kept, in days; the ones with a name of their own. */
const KEEP: Record<number, string> = { 365: "fleet.keep.year", 730: "fleet.keep.years" };
const keeps = (now: number) => {
  // One set by an older version may not be among them. 0 is for good: last.
  const days = [...new Set([7, 30, 90, 180, 365, 730, now])].filter(Boolean);
  return [...days.sort((a, b) => a - b), 0];
};

/** The computers this app manages: how long their figures stay, whether to look for more. */
function Devices() {
  const t = useT();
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
  return (
    <Group title={t("section.devices")}>
      {s && (
        <>
          <Item label={t("fleet.settings.retention")} hint={t("fleet.settings.retention.hint")}>
            <Select
              label={t("fleet.settings.retention")}
              className="w-auto"
              value={String(s.retentionDays)}
              onChange={(v) => void set({ retentionDays: Number(v) })}
              items={keeps(s.retentionDays).map((n) => ({
                value: String(n),
                label: n ? t(KEEP[n] ?? "fleet.keep.days", { n }) : t("fleet.keep.forever"),
              }))}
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
    </Group>
  );
}

/** The whole app on made-up data: every computer in it, not only this one. */
function Demo() {
  const t = useT();
  const { c, save } = useLiveConfig();
  return (
    <Group>
      <Item label={t("settings.demo")} hint={t("settings.demo.desc")}>
        <Sw
          aria-label={t("settings.demo")}
          checked={c.demoMode}
          onCheckedChange={(demoMode) => save({ ...c, demoMode })}
        />
      </Item>
    </Group>
  );
}

/** Back to the first screen: what Erebor keeps on this computer goes, whichever is picked. */
function Reset() {
  const t = useT();
  const { setConfig, setPage, selectDevice, refreshFleet } = useAppPick(
    "setConfig",
    "setPage",
    "selectDevice",
    "refreshFleet",
  );
  const [confirm, setConfirm] = useState(false);
  const reset = async () => {
    setConfirm(false);
    try {
      const fresh = await ownApi.deleteAllData();
      await selectDevice(null);
      setConfig(fresh);
      await refreshFleet();
      setPage("dashboard");
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <Group>
      <Item label={t("settings.reset")} hint={t("settings.reset.hint")}>
        <Button size="sm" variant="destructive" onClick={() => setConfirm(true)}>
          {t("settings.reset.short")}
        </Button>
      </Item>
      <ConfirmDialog
        open={confirm}
        danger
        title={t("settings.reset.title")}
        text={t("settings.reset.confirm")}
        confirmLabel={t("settings.reset.ok")}
        cancelLabel={t("cancel")}
        onConfirm={reset}
        onCancel={() => setConfirm(false)}
      />
    </Group>
  );
}

/**
 * Where problems are pushed: system notifications (sent by this app's notifier, also from
 * the tray), a Telegram bot and a webhook (the engine
 * and the device controller send those, also with no window open). "Test" sends on every
 * channel that is on.
 */
function NotifyGroup({ c, save }: Props) {
  const t = useT();
  const toast = useApp((s) => s.toast);
  const n = c.notify;
  const set = (p: Partial<typeof n>) => save({ ...c, notify: { ...n, ...p } });
  const test = async () => {
    try {
      const desktop = n.desktop;
      if (desktop) await systemNotify(t("notify.test.title"), t("notify.test.body"));
      // No Telegram or webhook is only an error when nothing else was sent.
      await ownApi.testNotify().catch((e) => {
        if (!desktop || errorText(e) !== "notify_not_configured") throw e;
      });
      toast("info", t("notify.sent"));
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <Group
      title={t("section.notifications")}
      aside={
        <Button size="sm" variant="ghost" onClick={test}>
          {t("notify.test")}
        </Button>
      }
    >
      <Item label={t("notify.desktop")} hint={t("notify.desktop.hint")}>
        <Sw
          aria-label={t("notify.desktop")}
          checked={n.desktop}
          onCheckedChange={(desktop) => set({ desktop })}
        />
      </Item>
      <Item label={t("notify.monthly")} hint={t("notify.monthly.hint")}>
        <Sw
          aria-label={t("notify.monthly")}
          checked={n.monthlySummary}
          onCheckedChange={(monthlySummary) => set({ monthlySummary })}
        />
      </Item>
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
