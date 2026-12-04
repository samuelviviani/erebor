import { ArrowLeft, Check, ChevronDown, Copy, HardDrive, Monitor, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { errorText, fleet, type AsicStatus } from "../lib/api";
import { hashrate } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useLang } from "./fleet";
import { Button, Field, inputClass, Modal, Notice, Segmented } from "./ui";

/** What people type, shown as XXXX-XXXX-XXXX (the agent ignores case and dashes). */
const formatCode = (v: string) =>
  v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12)
    .replace(/(.{4})(?=.)/g, "$1-");

/**
 * Add a device: a computer by the one-time code it shows (found by the code alone, from any
 * network), or an ASIC. ASICs run their maker's firmware, so they can't show a code: a
 * computer on their network finds them and reads them, and from elsewhere they're seen
 * through that computer. Also shows this computer's own code, for adding it elsewhere.
 */
export function AddDevice({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const { fleet: list, refreshFleet, toast } = useApp();
  const [mode, setMode] = useState<"computer" | "asic" | "own">("computer");
  const [code, setCode] = useState("");
  const [own, setOwn] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [copied, setCopied] = useState(false);
  const [address, setAddress] = useState("");
  const gateways = (list?.devices ?? []).filter((d) => d.kind !== "asic" && d.kind !== "local_pc");
  // The computer that reads the ASICs: one that stays on their network (a paired one if any).
  const [via, setVia] = useState(gateways[0]?.id ?? "");
  const [found, setFound] = useState<AsicStatus[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const added = new Set((list?.devices ?? []).map((d) => d.id));

  useEffect(() => {
    if (!open) return;
    setMode("computer");
    setCode("");
    setError("");
    setVia(gateways[0]?.id ?? "");
    // Only when it opens: a fleet refresh must not change the pick.
  }, [open]);
  // Search as soon as the ASIC tab is open, and again when another computer is picked.
  useEffect(() => {
    if (!open || mode !== "asic") return;
    let active = true;
    setFound(null);
    setError("");
    setBusy("scan");
    fleet
      .scan(via || null)
      .then((r) => active && setFound(r))
      .catch((e) => active && setError(translateError(lang, errorText(e))))
      .finally(() => active && setBusy(""));
    return () => {
      active = false;
    };
  }, [open, mode, via, lang]);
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
  /** Add an ASIC the search found, or one typed as host[:port]; the dialog stays open. */
  const addAsic = (key: string, host: string, port: number | null) =>
    run(key, async () => {
      await fleet.addAsic(host, port, null, via || null);
      toast("info", t("fleet.add.asicAdded"));
      await refreshFleet();
      setAddress("");
    });
  const rescan = () => run("scan", async () => setFound(await fleet.scan(via || null)));
  const showOwn = () => {
    setMode("own");
    setCopied(false);
    setNow(Date.now() / 1000);
    return run("own", async () => setOwn(await fleet.pairThisComputer()));
  };
  const copy = async () => {
    if (!own) return;
    try {
      await navigator.clipboard.writeText(own.code);
      setCopied(true);
    } catch {
      /* clipboard unavailable: the code stays selectable */
    }
  };

  const canAdd = code.replace(/-/g, "").length === 12;
  const add = () =>
    canAdd &&
    run("add", async () => {
      await fleet.addAgent("", code);
      await done(t("fleet.add.paired"));
    });
  const typed = address.trim().match(/^([^:\s]+)(?::(\d+))?$/);
  const readerName = gateways.find((g) => g.id === via)?.name ?? t("fleet.add.reader.this");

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
            <Button variant="primary" onClick={onClose}>
              {t("fleet.add.done")}
            </Button>
          </>
        ) : mode === "asic" ? (
          <Button variant="primary" onClick={onClose}>
            {t("fleet.add.done")}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button variant="primary" onClick={add} loading={busy === "add"} disabled={!canAdd}>
              {t("fleet.add.pair")}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {mode !== "own" && (
          <Segmented
            label={t("fleet.add.title")}
            value={mode}
            onChange={(m) => {
              setMode(m);
              setError("");
            }}
            options={[
              { value: "computer", label: t("fleet.add.computer"), icon: <Monitor /> },
              { value: "asic", label: t("fleet.add.asic"), icon: <HardDrive /> },
            ]}
          />
        )}
        {mode === "computer" && (
          <>
            <p className="text-sm leading-relaxed text-muted">{t("fleet.add.computer.lead")}</p>
            <Field label={t("fleet.add.code")}>
              <input
                className={`${inputClass} num h-14 text-center text-xl font-semibold tracking-[0.2em] placeholder:font-normal placeholder:tracking-[0.2em]`}
                value={code}
                onChange={(e) => {
                  setCode(formatCode(e.target.value));
                  setError("");
                }}
                onKeyDown={(e) => e.key === "Enter" && add()}
                placeholder="XXXX-XXXX-XXXX"
                aria-invalid={error !== ""}
                disabled={busy === "add"}
                spellCheck={false}
                autoComplete="off"
                autoFocus
              />
            </Field>
            <p className="text-xs text-faint" aria-live="polite">
              {busy === "add" ? (
                t("fleet.add.searching")
              ) : (
                <>
                  {t("fleet.add.headless")}{" "}
                  <code className="num text-muted">erebor agent setup</code>
                </>
              )}
            </p>
            <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-fg">{t("fleet.add.own.ask")}</p>
                <p className="mt-0.5 text-xs text-muted">{t("fleet.add.own.askHint")}</p>
              </div>
              <Button size="sm" onClick={showOwn}>
                {t("fleet.add.own.action")}
              </Button>
            </div>
          </>
        )}
        {mode === "own" && (
          <>
            <div className="rounded-2xl bg-surface-2 px-6 py-7 text-center">
              <p className="text-xs font-medium text-faint">{t("fleet.add.own.label")}</p>
              <p
                className={`num mt-2 text-3xl font-semibold tracking-[0.15em] select-all ${expired ? "text-faint line-through" : "text-fg"}`}
                aria-live="polite"
              >
                {own?.code ?? "····-····-····"}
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
        {mode === "asic" && (
          <>
            <p className="text-sm leading-relaxed text-muted">{t("fleet.add.asic.lead")}</p>
            <Field
              label={t("fleet.add.reader")}
              hint={via === "" ? t("fleet.add.reader.thisHint") : undefined}
            >
              <select className={inputClass} value={via} onChange={(e) => setVia(e.target.value)}>
                {gateways.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
                <option value="">{t("fleet.add.reader.this")}</option>
              </select>
            </Field>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-muted">{t("fleet.add.found")}</span>
                <Button size="sm" variant="ghost" onClick={rescan} loading={busy === "scan"}>
                  {busy !== "scan" && <RefreshCw />} {t("fleet.add.searchAgain")}
                </Button>
              </div>
              {found === null ? (
                <p
                  className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted"
                  aria-live="polite"
                >
                  {busy === "scan" ? t("fleet.add.searchingAsics", { c: readerName }) : null}
                </p>
              ) : found.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                  {t("fleet.add.noAsics", { c: readerName })}
                </p>
              ) : (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {found.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-fg">
                          {a.model ?? a.name ?? t("fleet.add.asic")}
                        </span>
                        <span className="num block text-xs text-faint">
                          {hashrate(a.hashrate)} · {a.host}
                        </span>
                      </span>
                      {added.has(a.id) ? (
                        <span className="flex shrink-0 items-center gap-1.5 text-xs text-faint">
                          <Check className="size-3.5" aria-hidden /> {t("fleet.add.already")}
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => addAsic(a.id, a.host, a.port)}
                          loading={busy === a.id}
                          disabled={busy !== "" && busy !== a.id}
                        >
                          {t("fleet.add.addOne")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <details className="group rounded-xl border border-line px-4 py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm text-muted">
                {t("fleet.add.notListed")}
                <ChevronDown
                  className="size-4 text-faint transition-transform group-open:rotate-180"
                  aria-hidden
                />
              </summary>
              <div className="mt-3 flex items-end gap-2">
                <div className="flex-1">
                  <Field label={t("fleet.add.ip")} hint={t("fleet.add.ip.hint")}>
                    <input
                      className={inputClass}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="192.168.1.50"
                      spellCheck={false}
                    />
                  </Field>
                </div>
              </div>
              <div className="mt-2 flex justify-end">
                <Button
                  size="sm"
                  disabled={!typed || (busy !== "" && busy !== "typed")}
                  loading={busy === "typed"}
                  onClick={() =>
                    typed && addAsic("typed", typed[1], typed[2] ? Number(typed[2]) : null)
                  }
                >
                  {t("fleet.add.addOne")}
                </Button>
              </div>
            </details>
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
