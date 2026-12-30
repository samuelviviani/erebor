import { Moon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, fleet, type DeviceRow, type HibernateInfo } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useAppPick, useRemote } from "../lib/store";
import { Item } from "./rows";
import { useLiveConfig } from "./LiveConfig";
import { ConfirmDialog, Switch } from "./ui";

/**
 * Whether the shown computer can hibernate. Null while it is asked, on a system that
 * can't at all, and on an older Erebor: there it isn't offered.
 */
function useHibernate() {
  const [info, setInfo] = useState<HibernateInfo | null>(null);
  const load = useCallback(
    () =>
      api.hibernateInfo().then(
        (i) => setInfo(i.blocker === "hibernate_unsupported" ? null : i),
        () => setInfo(null),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  return { info, load };
}

/** Hibernate the picked computer now. Only where it can (or once allowed, right here). */
export function HibernateButton({
  name,
  disabled,
  run,
}: {
  name: string;
  disabled: boolean;
  run: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const t = useT();
  const remote = useRemote();
  const { info, load } = useHibernate();
  const [ask, setAsk] = useState(false);
  const allow = info?.blocker === "hibernate_needs_allow" && !remote;
  if (!info || (info.blocker && !allow)) return null;
  const verb = info.suspends ? "hibernate.suspend" : "hibernate.now";
  return (
    <>
      <button
        type="button"
        aria-label={t(verb)}
        title={t(verb)}
        disabled={disabled}
        onClick={() => setAsk(true)}
        className="press grid size-[52px] shrink-0 place-items-center rounded-2xl bg-fill transition-colors hover:bg-surface-3 disabled:opacity-40"
      >
        <Moon className="size-5" fill="currentColor" strokeWidth={0} aria-hidden />
      </button>
      <ConfirmDialog
        open={ask}
        title={t(info.suspends ? "hibernate.ask.suspend" : "hibernate.ask", { d: name })}
        text={`${t(info.suspends ? "hibernate.what.suspend" : "hibernate.what")} ${t(info.wired ? "hibernate.wake.wired" : "hibernate.wake.wifi")}`}
        confirmLabel={t(verb)}
        cancelLabel={t("confirm.cancel")}
        onCancel={() => setAsk(false)}
        onConfirm={() => {
          setAsk(false);
          void run(async () => {
            if (allow) await api.allowHibernate();
            await api.hibernateNow();
          }).then(load);
        }}
      />
    </>
  );
}

/** The seconds left before it goes off, and the way to keep it on. */
export function HibernateCountdown({ secs, onCancel }: { secs: number; onCancel: () => void }) {
  const t = useT();
  return (
    <div className="mt-2.5 flex min-h-9 items-center gap-2 text-sm">
      <Moon
        className="size-4 shrink-0 text-accent"
        fill="currentColor"
        strokeWidth={0}
        aria-hidden
      />
      <span role="status" className="num min-w-0 flex-1">
        {secs > 0 ? t("hibernate.in", { n: secs }) : t("hibernate.going")}
      </span>
      {secs > 0 && (
        <button
          type="button"
          onClick={onCancel}
          className="press h-9 rounded-full bg-fill px-4 font-semibold hover:bg-surface-3"
        >
          {t("hibernate.cancel")}
        </button>
      )}
    </div>
  );
}

/** Wake a computer that is off. Nothing answers the signal: it is back when it is back. */
export function WakeButton({ row }: { row: DeviceRow }) {
  const t = useT();
  const { toast } = useAppPick("toast");
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await fleet.wake(row.id);
          toast("info", t("hibernate.woken"));
        } catch (e) {
          toastError(e);
        } finally {
          setBusy(false);
        }
      }}
      className="press h-12 w-full rounded-[14px] bg-accent-solid font-semibold text-accent-fg disabled:opacity-50"
    >
      {t("hibernate.wake")}
    </button>
  );
}

/** Among the hours: outside them the computer hibernates, and wakes when they start. */
export function HibernateItem() {
  const t = useT();
  const remote = useRemote();
  const { c, save } = useLiveConfig();
  const { info, load } = useHibernate();
  const [busy, setBusy] = useState(false);
  if (!info) return null;
  const label = t(info.suspends ? "hibernate.hours.suspend" : "hibernate.hours");
  const on = !!c.schedule.hibernate;
  const { blocker } = info;
  const allow = blocker === "hibernate_needs_allow" && !remote;
  const hint = blocker
    ? t(allow ? "hibernate.hours.allow" : `err.${blocker}`)
    : t(info.seesUse ? "hibernate.hours.desc" : "hibernate.hours.blind");
  return (
    <Item label={label} hint={hint}>
      <Switch
        aria-label={label}
        checked={on}
        // What can't work can still be turned off.
        disabled={busy || (!on && ((!!blocker && !allow) || !info.seesUse))}
        onCheckedChange={async (hibernate) => {
          setBusy(true);
          try {
            if (hibernate && allow) await api.allowHibernate();
            await save({ ...c, schedule: { ...c.schedule, hibernate } });
          } catch (e) {
            toastError(e);
          } finally {
            await load();
            setBusy(false);
          }
        }}
      />
    </Item>
  );
}
