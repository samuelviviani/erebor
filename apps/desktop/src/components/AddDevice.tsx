import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Laptop,
  PcCase,
  Pickaxe,
  RotateCw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText, fleet } from "../lib/api";
import { toastError, translateError, useT } from "../lib/i18n";
import { useApp, useAppPick, useOwnMines } from "../lib/store";
import { Button, cx, Modal } from "./ui";

/** The code as one word, however it was typed or pasted (the agent ignores case and dashes). */
const cleanCode = (v: string) =>
  v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);

/**
 * Pairs the computer that shows `code`, as soon as the code is whole: used by the window below and
 * by Home without computers.
 */
export function usePairing(onPaired?: () => void) {
  const t = useT();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canAdd = code.length === 12;
  const pair = async (code: string) => {
    if (code.length !== 12 || busy) return;
    setBusy(true);
    setError("");
    try {
      await fleet.addAgent("", code);
      toast("info", t("fleet.add.paired"));
      setCode("");
      onPaired?.();
      await refreshFleet();
    } catch (e) {
      setError(translateError(errorText(e)));
    } finally {
      setBusy(false);
    }
  };
  const type = (v: string) => {
    const next = cleanCode(v);
    setCode(next);
    setError("");
    if (next !== code) void pair(next);
  };
  return { code, type, busy, error, canAdd, add: () => pair(code) };
}

/** A code in its three groups of four; `at`: the place being typed. */
function Groups({ code, at, tone }: { code: string; at?: number; tone?: string }) {
  return (
    <span aria-hidden className="grid grid-cols-3 gap-2">
      {[0, 4, 8].map((from) => {
        const here = at != null && at >= from && at < from + 4;
        return (
          <span
            key={from}
            className={cx(
              "flex h-16 items-center justify-center gap-1 rounded-2xl bg-fill outline-2 -outline-offset-2 transition-[outline-color]",
              here
                ? "outline-transparent group-focus-within/code:outline-accent-solid"
                : "outline-transparent",
              tone,
            )}
          >
            {[0, 1, 2, 3].map((i) => {
              const c = code[from + i];
              return (
                <span
                  key={i}
                  className="grid w-[18px] place-items-center font-mono text-2xl font-semibold"
                >
                  {c ? (
                    <span className="pop-in">{c}</span>
                  ) : (
                    <span
                      className={cx(
                        "h-[3px] w-2.5 rounded-full bg-surface-3",
                        at === from + i && "group-focus-within/code:bg-accent-solid",
                      )}
                    />
                  )}
                </span>
              );
            })}
          </span>
        );
      })}
    </span>
  );
}

/** Where the other computer's code is typed or pasted, as it is shown there. */
export function CodeInput({
  pairing: p,
  autoFocus,
}: {
  pairing: ReturnType<typeof usePairing>;
  autoFocus?: boolean;
}) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  // Still there to be corrected after a code that didn't work.
  useEffect(() => {
    if (p.error) field.current?.focus();
  }, [p.error]);
  return (
    <div className="group/code relative">
      <Groups
        code={p.code}
        at={p.busy ? undefined : p.code.length}
        tone={p.error ? "text-danger" : p.busy ? "animate-pulse text-muted" : "text-fg"}
      />
      {/* One real field over the drawn places: paste, keyboard and screen readers as usual. */}
      <input
        ref={field}
        value={p.code}
        onChange={(e) => p.type(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && void p.add()}
        // Typed in order: the caret, which isn't drawn, stays at the end.
        onSelect={(e) => {
          const el = e.currentTarget;
          const end = el.value.length;
          if (el.selectionStart === el.selectionEnd && el.selectionEnd !== end)
            el.setSelectionRange(end, end);
        }}
        aria-label={t("fleet.add.code")}
        aria-invalid={p.error !== ""}
        disabled={p.busy}
        autoFocus={autoFocus}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="characters"
        className="absolute inset-0 size-full cursor-text rounded-2xl bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent"
      />
    </div>
  );
}

/** The two computers being joined; a light runs along the wire while they look for each other. */
function Wire({ busy, own }: { busy: boolean; own?: boolean }) {
  const [From, To] = own ? [Laptop, PcCase] : [PcCase, Laptop];
  return (
    <div aria-hidden className="mx-auto flex w-52 items-center py-2 text-muted">
      <From className="size-9" strokeWidth={1.4} />
      <span className={busy ? "payout-wire" : "mx-3 h-0.5 flex-1 rounded-full bg-surface-3"} />
      <To className="size-9" strokeWidth={1.4} />
    </div>
  );
}

/** Turns mining on for this computer; never set up here, its setup follows. */
export function useMineHere() {
  const { saveOwnConfig, selectDevice, setSetupLocal } = useAppPick(
    "saveOwnConfig",
    "selectDevice",
    "setSetupLocal",
  );
  return async () => {
    const s = useApp.getState();
    const own = s.target == null ? s.config : s.ownConfig;
    if (!own) return;
    try {
      await saveOwnConfig({ ...own, mineHere: true });
      if (own.onboardingCompleted) return;
      await selectDevice(null);
      setSetupLocal(true);
    } catch (e) {
      toastError(e);
    }
  };
}

/**
 * Add a computer by the one-time code it shows (found by the code alone, from any network).
 * Also shows this computer's own code, for adding it elsewhere: only if it mines, or there
 * would be nothing to manage on it. If it doesn't, mining is turned on here, quietly.
 */
export function AddDevice({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const mines = useOwnMines();
  const mineHere = useMineHere();
  const pairing = usePairing(onClose);
  const [mode, setMode] = useState<"computer" | "own">("computer");
  const [own, setOwn] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    pairing.type("");
    setMode("computer");
  }, [open]);
  // The countdown under this computer's code.
  useEffect(() => {
    if (mode !== "own") return;
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, [mode]);

  const showOwn = async () => {
    setMode("own");
    setCopied(false);
    setNow(Date.now() / 1000);
    setBusy(true);
    setError("");
    try {
      setOwn(await fleet.pairThisComputer());
    } catch (e) {
      setError(translateError(errorText(e)));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!own) return;
    try {
      await navigator.clipboard.writeText(cleanCode(own.code));
      setCopied(true);
    } catch {
      /* clipboard unavailable: the code stays selectable */
    }
  };

  const left = own ? Math.max(0, Math.round(own.expiresAt - now)) : 0;
  const expired = own !== null && left === 0;
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeLabel={t("close")}
      title={mode === "own" ? t("fleet.add.own.label") : t("fleet.add.title")}
      icon={
        mode === "own" && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("fleet.add.back")}
            className="-mt-0.5 -mr-2 -ml-2 rounded-full"
            onClick={() => (setMode("computer"), setError(""))}
          >
            <ChevronLeft />
          </Button>
        )
      }
    >
      {mode === "computer" ? (
        <div key="computer" className="page-in space-y-4">
          <Wire busy={pairing.busy} />
          <CodeInput pairing={pairing} autoFocus />
          <div className="min-h-11 text-center text-sm leading-normal" aria-live="polite">
            {pairing.error ? (
              <p role="alert" className="text-danger">
                {pairing.error}
              </p>
            ) : (
              <p>{t(pairing.busy ? "fleet.add.searching" : "fleet.add.computer.lead")}</p>
            )}
          </div>
          {/* The other way round: this computer, managed from another one. */}
          {mines ? (
            <button
              type="button"
              onClick={showOwn}
              className={cx(OTHER, "press hover:bg-surface-3")}
            >
              <KeyRound className="size-5 shrink-0 text-muted" strokeWidth={1.7} aria-hidden />
              <span className="min-w-0 flex-1 font-medium text-fg">
                {t("fleet.add.own.action")}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
            </button>
          ) : (
            <div className={OTHER}>
              <Pickaxe className="size-5 shrink-0 text-muted" strokeWidth={1.7} aria-hidden />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="block font-medium text-fg">{t("none.mineHere")}</span>
                <span className="text-xs">{t("none.mineHere.hint")}</span>
              </span>
              <Button size="sm" variant="ghost" className="text-accent" onClick={mineHere}>
                {t("fleet.local.turnOn")}
              </Button>
            </div>
          )}
          <p className="text-center text-xs text-faint">
            {t("fleet.add.headless")} <code className="num text-muted">erebor agent setup</code>
          </p>
        </div>
      ) : (
        <div key="own" className="page-in space-y-4">
          <Wire own busy={!expired && !error} />
          <p className="select-all" aria-live="polite">
            <span className="sr-only">{own && !busy ? cleanCode(own.code) : ""}</span>
            <Groups
              code={own && !busy ? cleanCode(own.code) : ""}
              tone={expired ? "text-faint opacity-60" : "text-fg"}
            />
          </p>
          <div className="min-h-11 text-center text-sm leading-normal">
            {error ? (
              <p role="alert" className="text-danger">
                {error}
              </p>
            ) : (
              <>
                <p>{t("fleet.add.own.step")}</p>
                <p className="num text-xs text-faint">
                  {expired
                    ? t("fleet.add.own.expired")
                    : own && t("fleet.add.own.expires", { t: clock })}
                </p>
              </>
            )}
          </div>
          {expired || error ? (
            <Button variant="default" className={MAIN} onClick={showOwn} loading={busy}>
              <RotateCw /> {t("fleet.add.own.renew")}
            </Button>
          ) : (
            <Button variant="default" className={MAIN} onClick={copy} disabled={!own || busy}>
              {copied ? <Check /> : <Copy />}{" "}
              {copied ? t("fleet.add.own.copied") : t("fleet.add.own.copy")}
            </Button>
          )}
          <p className="text-center text-xs text-faint">{t("fleet.add.own.note")}</p>
        </div>
      )}
    </Modal>
  );
}

const OTHER =
  "flex min-h-14 w-full items-center gap-3 rounded-2xl bg-fill py-2.5 pr-3 pl-4 text-left text-sm transition-colors";
const MAIN = "h-12 w-full rounded-[14px] text-[15px]";
