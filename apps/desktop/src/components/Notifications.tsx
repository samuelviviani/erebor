import { Bell, BellOff, Settings as SettingsIcon, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../lib/i18n";
import { useApp, useAppPick } from "../lib/store";
import { IS_MAC } from "../lib/utils";
import { useNotes } from "./Alerts";
import { useAgo } from "./fleet";
import { Popover, PopoverContent, PopoverTrigger } from "./shadcn/popover";
import { ScrollArea } from "./shadcn/scroll-area";
import { Button, ConfirmDialog, cx, PANEL, Tip } from "./ui";

/** The level as a coloured mark at the start of the line. */
const LEVEL_DOT = {
  info: "bg-faint",
  good: "bg-go",
  warning: "bg-warn",
  error: "bg-danger",
} as const;

/**
 * The notifications, in a panel that opens from the bell in the bar on top: a side thing,
 * not a page. An inbox: one line each, newest first, the new ones in full colour; each can be
 * deleted, or all at once (from this list only, per viewer). Opening it marks them seen
 * (the badge clears). ⌘. toggles it.
 */
export function NotificationsMenu() {
  const t = useT();
  const ago = useAgo();
  const { markSeen, setPage, hideNote, clearNotes } = useAppPick(
    "markSeen",
    "setPage",
    "hideNote",
    "clearNotes",
  );
  const notes = useNotes();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  // What was new when the panel opened stays marked while it is open.
  const [since, setSince] = useState(0);
  const toggle = (o: boolean) => {
    if (o) setSince(useApp.getState().seenTs);
    setOpen(o);
  };
  useEffect(() => {
    if (open) markSeen();
  }, [open, notes.length, markSeen]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "." || !(IS_MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      setOpen((o) => {
        if (!o) setSince(useApp.getState().seenTs);
        return !o;
      });
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const seen = useApp((s) => s.seenTs);
  const unseen = notes.filter((n) => n.ts > seen).length;
  const fresh = notes.filter((n) => n.ts > since).length;

  return (
    <>
      <Popover open={open} onOpenChange={toggle}>
        <PopoverTrigger
          aria-label={unseen ? `${t("nav.notifications")}, ${unseen}` : t("nav.notifications")}
          className="press relative grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg aria-expanded:bg-fill aria-expanded:text-fg"
        >
          <Bell className="size-5" strokeWidth={1.7} aria-hidden />
          {unseen > 0 && (
            <span
              aria-hidden
              className="num pop-in absolute top-1 right-0.5 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-accent-solid px-1 text-2xs leading-none font-bold text-accent-fg"
            >
              {unseen > 9 ? "9+" : unseen}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="end"
          sideOffset={6}
          aria-label={t("nav.notifications")}
          // Focus the panel, not its first button (that would pop its tooltip open).
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          tabIndex={-1}
          className={cx(PANEL, "max-h-[min(520px,calc(100vh-120px))] w-[380px]")}
        >
          <header className="flex h-12 shrink-0 items-center gap-2 pr-2 pl-4">
            <h2 className="text-sm font-semibold">{t("nav.notifications")}</h2>
            {fresh > 0 && (
              <span className="num rounded-full bg-accent/15 px-1.5 text-2xs leading-[18px] font-semibold text-accent">
                {fresh}
              </span>
            )}
            <span className="flex-1" />
            {notes.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted"
                onClick={() => (setOpen(false), setConfirm(true))}
              >
                {t("notifications.clear")}
              </Button>
            )}
            <Tip content={t("notifications.settings")}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("notifications.settings")}
                className="text-muted"
                onClick={() => (setOpen(false), setPage("settings"))}
              >
                <SettingsIcon />
              </Button>
            </Tip>
          </header>
          {notes.length === 0 ? (
            <div className="flex flex-col items-center gap-2 border-t border-line/60 px-8 pt-8 pb-9 text-center">
              <BellOff className="size-5 text-faint" aria-hidden />
              <p className="text-sm text-faint">{t("notifications.empty.hint")}</p>
            </div>
          ) : (
            <ScrollArea className="min-h-0 flex-1 border-t border-line/60 [&>[data-slot=scroll-area-viewport]]:max-h-[min(468px,calc(100vh-172px))]">
              <ul className="py-1">
                {notes.map((n) => {
                  const isNew = n.ts > since;
                  return (
                    <li
                      key={n.id}
                      className="group/note relative mx-1 flex items-start gap-3 rounded-xl py-2.5 pr-10 pl-3 transition-colors hover:bg-fg/[0.045]"
                    >
                      <span
                        aria-hidden
                        className={cx(
                          "mt-[7px] size-2 shrink-0 rounded-full",
                          LEVEL_DOT[n.level] ?? LEVEL_DOT.info,
                          !isNew && "opacity-40",
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span
                          className={cx(
                            "block text-sm leading-snug",
                            isNew ? "font-medium text-fg" : "text-muted",
                          )}
                        >
                          {n.text}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-faint">
                          {n.source} · {ago(n.ts)}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={`${t("notifications.delete")}: ${n.text}`}
                        onClick={() => hideNote(n.id)}
                        className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-lg text-faint opacity-0 transition-opacity group-hover/note:opacity-100 hover:bg-fg/[0.06] hover:text-fg focus-visible:opacity-100"
                      >
                        <X className="size-4" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </ScrollArea>
          )}
        </PopoverContent>
      </Popover>
      <ConfirmDialog
        open={confirm}
        danger
        title={t("notifications.clear.title")}
        text={t("notifications.clear.text")}
        confirmLabel={t("notifications.clear")}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          clearNotes();
        }}
      />
    </>
  );
}
