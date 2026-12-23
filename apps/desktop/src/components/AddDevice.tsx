import { ArrowLeft, Check, Copy, QrCode } from "lucide-react";
import { useEffect, useState } from "react";
import { errorText, fleet } from "../lib/api";
import { translateError, useLang, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { Button, Input, Modal, Notice } from "./ui";

/** The code as one word, however it was typed or pasted (the agent ignores case and dashes). */
const cleanCode = (v: string) =>
  v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);

/**
 * Add a computer by the one-time code it shows (found by the code alone, from any network).
 * Also shows this computer's own code, for adding it elsewhere.
 */
export function AddDevice({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const [mode, setMode] = useState<"computer" | "own">("computer");
  const [code, setCode] = useState("");
  const [own, setOwn] = useState<{ code: string; expiresAt: number; qrSvg?: string | null } | null>(
    null,
  );
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setMode("computer");
    setCode("");
    setError("");
  }, [open]);
  // The countdown under this computer's code.
  useEffect(() => {
    if (mode !== "own") return;
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, [mode]);

  const run = async (what: typeof busy, f: () => Promise<unknown>) => {
    setBusy(what);
    setError("");
    try {
      await f();
    } catch (e) {
      setError(translateError(lang, errorText(e)));
    } finally {
      setBusy("");
    }
  };
  const done = async (msg: string) => {
    toast("info", msg);
    await refreshFleet();
    setCode("");
    onClose();
  };
  const showOwn = () => {
    setMode("own");
    setCopied(false);
    setNow(Date.now() / 1000);
    return run("own", async () => setOwn(await fleet.pairThisComputer()));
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

  const canAdd = code.length === 12;
  const add = () =>
    canAdd &&
    run("add", async () => {
      await fleet.addAgent("", code);
      await done(t("fleet.add.paired"));
    });
  const left = own ? Math.max(0, Math.round(own.expiresAt - now)) : 0;
  const expired = own !== null && left === 0;
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeLabel={t("close")}
      wide
      title={mode === "own" ? t("fleet.add.own.title") : t("fleet.add.title")}
      actions={
        mode === "own" ? (
          <>
            <Button variant="ghost" onClick={() => (setMode("computer"), setError(""))}>
              <ArrowLeft /> {t("fleet.add.back")}
            </Button>
            <Button variant="default" onClick={onClose}>
              {t("fleet.add.done")}
            </Button>
          </>
        ) : (
          <>
            {/* The other way round: this computer's code, to type on the other one. */}
            <Button variant="ghost" className="mr-auto text-muted" onClick={showOwn}>
              <QrCode /> {t("fleet.add.own.action")}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button variant="default" onClick={add} loading={busy === "add"} disabled={!canAdd}>
              {t("fleet.add.pair")}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {mode === "computer" && (
          <>
            <p className="text-sm leading-relaxed text-muted">{t("fleet.add.computer.lead")}</p>
            <Input
              value={code}
              onChange={(e) => {
                setCode(cleanCode(e.target.value));
                setError("");
              }}
              onKeyDown={(e) => e.key === "Enter" && add()}
              aria-label={t("fleet.add.code")}
              aria-invalid={error !== ""}
              // What a code looks like, as big as the real one.
              placeholder="7K3M9QX2TD4H"
              disabled={busy === "add"}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="characters"
              className="h-16! rounded-2xl! text-center font-mono text-2xl! font-semibold tracking-[0.18em] placeholder:text-faint placeholder:opacity-50 placeholder-shown:caret-transparent"
            />
            <p className="text-center text-xs text-faint" aria-live="polite">
              {busy === "add" ? (
                t("fleet.add.searching")
              ) : (
                <>
                  {t("fleet.add.headless")}{" "}
                  <code className="num rounded bg-surface-2 px-1.5 py-0.5 text-muted">
                    erebor agent setup
                  </code>
                </>
              )}
            </p>
          </>
        )}
        {mode === "own" && (
          <>
            <div className="rounded-2xl bg-surface-2 px-6 py-7 text-center">
              {own?.qrSvg && !expired ? (
                <figure className="mb-5 flex flex-col items-center gap-2">
                  <img
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(own.qrSvg)}`}
                    alt=""
                    className="size-40 rounded-xl bg-white p-2"
                  />
                  <figcaption className="text-xs text-muted">{t("fleet.add.own.qr")}</figcaption>
                </figure>
              ) : null}
              <p className="text-xs font-medium text-faint">{t("fleet.add.own.label")}</p>
              <p
                className={`num mt-2 text-3xl font-semibold tracking-[0.15em] select-all ${expired ? "text-faint line-through" : "text-fg"}`}
                aria-live="polite"
              >
                {own ? cleanCode(own.code) : "············"}
              </p>
              <div className="mt-4 flex items-center justify-center gap-3 text-xs text-muted">
                {busy === "own" ? null : expired ? (
                  <>
                    <span>{t("fleet.add.own.expired")}</span>
                    <Button size="sm" onClick={showOwn}>
                      {t("fleet.add.own.renew")}
                    </Button>
                  </>
                ) : (
                  own && (
                    <>
                      <span className="num">{t("fleet.add.own.expires", { t: clock })}</span>
                      <Button size="sm" variant="ghost" onClick={copy}>
                        {copied ? <Check /> : <Copy />}{" "}
                        {copied ? t("fleet.add.own.copied") : t("fleet.add.own.copy")}
                      </Button>
                    </>
                  )
                )}
              </div>
            </div>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted marker:text-faint">
              <li>{t("fleet.add.own.step1")}</li>
              <li>{t("fleet.add.own.step2")}</li>
            </ol>
            <p className="text-xs text-faint">{t("fleet.add.own.note")}</p>
          </>
        )}
        {error && (
          <Notice tone="err">
            <span role="alert">{error}</span>
          </Notice>
        )}
      </div>
    </Modal>
  );
}
