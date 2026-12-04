import {
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  FileSpreadsheet,
  HardDrive,
  Monitor,
  QrCode,
  RefreshCw,
} from "lucide-react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "./shadcn/input-otp";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./shadcn/collapsible";
import { Fragment, useEffect, useState } from "react";
import { errorText, fleet, type AsicStatus } from "../lib/api";
import { hashrate } from "../lib/format";
import { translateError, useLang, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { Button, Field, Input, Modal, Notice, Segmented, Select } from "./ui";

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
  const { fleet: list, refreshFleet, toast } = useAppPick("fleet", "refreshFleet", "toast");
  const [mode, setMode] = useState<"computer" | "asic" | "own">("computer");
  const [code, setCode] = useState("");
  const [own, setOwn] = useState<{ code: string; expiresAt: number; qrSvg?: string | null } | null>(
    null,
  );
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [copied, setCopied] = useState(false);
  const [address, setAddress] = useState("");
  const gateways = (list?.devices ?? []).filter((d) => d.kind !== "asic" && d.kind !== "local_pc");
  // The computer that reads the ASICs: one that stays on their network (a paired one if any).
  const [via, setVia] = useState(gateways[0]?.id ?? "");
  const [found, setFound] = useState<AsicStatus[] | null>(null);
  // Networks to search (a farm's VLANs); empty: the reader's own.
  const [cidr, setCidr] = useState("");
  const [skipped, setSkipped] = useState<{ line: number; address: string; error: string }[]>([]);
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
  const rescan = () =>
    run("scan", async () => setFound(await fleet.scan(via || null, cidr.trim() || null)));
  /** Machines in a table (CSV), or every machine the search found, in one go. */
  const importCsv = (key: string, csv: string) =>
    run(key, async () => {
      const r = await fleet.importCsv(csv);
      setSkipped(r.skipped);
      toast("info", t("fleet.add.imported", { n: r.added }));
      await refreshFleet();
    });
  const fresh = (found ?? []).filter((a) => !added.has(a.id));
  const addAll = () =>
    importCsv(
      "all",
      [
        via ? "address,via" : "address",
        ...fresh.map((a) => (via ? `${a.host}:${a.port},${via}` : `${a.host}:${a.port}`)),
      ].join("\n"),
    );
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
            <Button variant="default" onClick={onClose}>
              {t("fleet.add.done")}
            </Button>
          </>
        ) : mode === "asic" ? (
          <Button variant="default" onClick={onClose}>
            {t("fleet.add.done")}
          </Button>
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
            {/* Three groups of four, like the code on the other screen. */}
            <InputOTP
              maxLength={12}
              value={code.replace(/-/g, "")}
              onChange={(v) => {
                setCode(formatCode(v));
                setError("");
              }}
              pattern="^[0-9A-Za-z]*$"
              pasteTransformer={(text) => text.replace(/[^0-9A-Za-z]/g, "")}
              onKeyDown={(e) => e.key === "Enter" && add()}
              aria-label={t("fleet.add.code")}
              aria-invalid={error !== ""}
              disabled={busy === "add"}
              autoFocus
              containerClassName="justify-center gap-2 py-2"
            >
              {[0, 4, 8].map((g) => (
                <Fragment key={g}>
                  {g > 0 && (
                    <span aria-hidden className="text-lg text-faint">
                      –
                    </span>
                  )}
                  <InputOTPGroup className="rounded-xl border border-line-strong bg-surface-2/60 px-1.5 has-[[data-active=true]]:border-accent has-[[data-active=true]]:ring-3 has-[[data-active=true]]:ring-accent/20">
                    {[0, 1, 2, 3].map((k) => (
                      <InputOTPSlot
                        key={k}
                        index={g + k}
                        className="num h-12 w-7 border-0 bg-transparent! text-xl font-semibold uppercase shadow-none first:rounded-none first:border-l-0 last:rounded-none data-[active=true]:ring-0"
                      />
                    ))}
                  </InputOTPGroup>
                </Fragment>
              ))}
            </InputOTP>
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
              <Select
                value={via}
                onChange={setVia}
                items={[
                  ...gateways.map((g) => ({ value: g.id, label: g.name })),
                  { value: "", label: t("fleet.add.reader.this") },
                ]}
              />
            </Field>
            <Field label={t("fleet.add.networks")} hint={t("fleet.add.networks.hint")}>
              <Input
                value={cidr}
                onChange={(e) => setCidr(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && rescan()}
                placeholder="10.10.1.0/24, 10.10.2.10-200"
                spellCheck={false}
              />
            </Field>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-muted">{t("fleet.add.found")}</span>
                <span className="flex gap-1">
                  {fresh.length > 1 && (
                    <Button
                      size="sm"
                      onClick={addAll}
                      loading={busy === "all"}
                      disabled={busy !== "" && busy !== "all"}
                    >
                      {t("fleet.add.addAll", { n: fresh.length })}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={rescan} loading={busy === "scan"}>
                    {busy !== "scan" && <RefreshCw />} {t("fleet.add.searchAgain")}
                  </Button>
                </span>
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
            <Collapsible className="group rounded-xl border border-line px-4 py-3">
              <CollapsibleTrigger className="w-full text-left flex cursor-pointer items-center justify-between gap-2 text-sm text-muted">
                {t("fleet.add.notListed")}
                <ChevronDown
                  className="size-4 text-faint transition-transform group-data-[state=open]:rotate-180"
                  aria-hidden
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-3 flex items-end gap-2">
                  <div className="flex-1">
                    <Field label={t("fleet.add.ip")} hint={t("fleet.add.ip.hint")}>
                      <Input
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
              </CollapsibleContent>
            </Collapsible>
            <Collapsible className="group rounded-xl border border-line px-4 py-3">
              <CollapsibleTrigger className="w-full text-left flex cursor-pointer items-center justify-between gap-2 text-sm text-muted">
                <span className="flex items-center gap-2">
                  <FileSpreadsheet className="size-4" aria-hidden /> {t("fleet.add.csv")}
                </span>
                <ChevronDown
                  className="size-4 text-faint transition-transform group-data-[state=open]:rotate-180"
                  aria-hidden
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <p className="mt-3 text-xs leading-relaxed text-muted">{t("fleet.add.csv.hint")}</p>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
                  {"address,name,group,tags,price\n10.10.1.11,A-R01-01,Hall A,rack A-R01;S21,0.035"}
                </pre>
                <label className="mt-3 inline-flex">
                  <input
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="sr-only"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) await importCsv("csv", await f.text());
                    }}
                  />
                  <span className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-line-strong bg-surface-2 px-3 text-xs font-medium hover:bg-surface-3">
                    <FileSpreadsheet className="size-3.5" /> {t("fleet.add.csv.pick")}
                  </span>
                </label>
                {skipped.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-muted">
                    {skipped.slice(0, 20).map((x) => (
                      <li key={x.line} className="num">
                        {t("fleet.add.csv.skipped", {
                          line: x.line,
                          address: x.address,
                          why: translateError(lang, x.error),
                        })}
                      </li>
                    ))}
                  </ul>
                )}
              </CollapsibleContent>
            </Collapsible>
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
