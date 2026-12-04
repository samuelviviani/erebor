import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  api,
  errorText,
  fleet,
  type MiningProfile,
  type OpResult,
  type PoolInfo,
} from "../lib/api";
import { translateError, useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useLang } from "./fleet";
import { Button, cx, Field, inputClass, Modal, Toggle } from "./ui";

/**
 * "Change settings…" for one device or a selection: the fields of a mining setup, applied
 * now (each device is checked first, an incompatible one is skipped, a failed start goes
 * back). A saved profile can fill the fields in; the setup can be saved as one for later.
 */
export function ChangeSettings({
  ids,
  label,
  onClose,
  onDone,
}: {
  ids: string[];
  label: string;
  onClose: () => void;
  onDone: (r: OpResult[]) => void;
}) {
  const t = useT();
  const lang = useLang();
  const toast = useApp((s) => s.toast);
  const [profiles, setProfiles] = useState<MiningProfile[]>([]);
  const [from, setFrom] = useState<MiningProfile | null>(null);
  // Remounts the fields with the picked profile's values.
  const [seed, setSeed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [save, setSave] = useState(false);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<Omit<MiningProfile, "id" | "name"> | null>(null);
  const load = () =>
    fleet
      .profiles()
      .then(setProfiles)
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  const empty = !draft || (Object.keys(draft.config).length === 0 && !draft.asic && !draft.start);
  const apply = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const n = name.trim() || from?.name || t("fleet.change.op");
      // Saved first: if applying fails, the setup is not lost.
      if (save && name.trim())
        await fleet.saveProfile({
          id: from && from.name === name.trim() ? from.id : 0,
          name: name.trim(),
          ...draft,
        });
      onDone(await fleet.applyPatch(ids, { name: n, ...draft }));
    } catch (e) {
      toast("error", translateError(lang, errorText(e).split(":")[0]));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      wide
      onClose={onClose}
      closeLabel={t("close")}
      title={label}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={empty || (save && !name.trim())}
            onClick={apply}
          >
            {t("fleet.profiles.applyTo", { n: ids.length })}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {profiles.length > 0 && (
          <div className="flex items-end gap-2">
            <Field label={t("fleet.change.from")}>
              <select
                className={inputClass}
                value={from?.id ?? ""}
                onChange={(e) => {
                  const p = profiles.find((x) => String(x.id) === e.target.value) ?? null;
                  setFrom(p);
                  setName(p?.name ?? "");
                  setSeed(seed + 1);
                }}
              >
                <option value="">{t("fleet.change.fromNone")}</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            {from && (
              <Button
                variant="ghost"
                aria-label={t("fleet.profiles.delete")}
                title={t("fleet.profiles.delete")}
                onClick={() =>
                  fleet
                    .deleteProfile(from.id)
                    .then(() => (setFrom(null), setName(""), load()))
                    .catch((e) => toast("error", translateError(lang, errorText(e))))
                }
              >
                <Trash2 />
              </Button>
            )}
          </div>
        )}
        <Fields key={seed} p={from} onChange={setDraft} />
        <div className="space-y-3 border-t border-line pt-4">
          <Toggle
            checked={save}
            onChange={setSave}
            label={t("fleet.change.save")}
            description={t("fleet.change.save.hint")}
          />
          {save && (
            <Field label={t("fleet.profiles.name")}>
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("fleet.profiles.name.ph")}
              />
            </Field>
          )}
          <p className="text-xs text-faint">{t("fleet.profiles.applyNote")}</p>
        </div>
      </div>
    </Modal>
  );
}

/** The setup's fields; empty ones leave each device's own value. */
export function Fields({
  p,
  onChange,
}: {
  p: MiningProfile | null;
  onChange: (d: Omit<MiningProfile, "id" | "name">) => void;
}) {
  const t = useT();
  const c = (p?.config ?? {}) as Record<string, any>;
  const [coin, setCoin] = useState<string>(c.coin ?? "");
  const [wallet, setWallet] = useState<string>(c.wallet ?? "");
  const [worker, setWorker] = useState<string>(c.pool?.worker ?? "");
  const [pool, setPool] = useState<string>(c.pool?.id ?? "");
  const [preset, setPreset] = useState<string>(c.performance?.preset ?? "");
  const [maxTemp, setMaxTemp] = useState<string>(c.safety?.maxTempC?.toString() ?? "");
  const [autoRestart, setAutoRestart] = useState<boolean>(!!c.safety?.autoRestart);
  const [start, setStart] = useState(p?.start ?? false);
  const [asicUrl, setAsicUrl] = useState(p?.asic?.url ?? "");
  const [asicUser, setAsicUser] = useState(p?.asic?.user ?? "");
  const [asicPass, setAsicPass] = useState(p?.asic?.password ?? "");
  const [algo, setAlgo] = useState(p?.algo ?? "");
  const [catalog, setCatalog] = useState<PoolInfo[]>([]);
  useEffect(() => {
    api
      .poolCatalog()
      .then(setCatalog)
      .catch(() => {});
  }, []);
  useEffect(() => {
    const config: Record<string, any> = {};
    const poolInfo = catalog.find((x) => x.id === pool);
    if (coin.trim()) config.coin = coin.trim().toUpperCase();
    if (wallet.trim()) config.wallet = wallet.trim();
    if (poolInfo || worker.trim())
      config.pool = {
        ...(poolInfo
          ? { id: poolInfo.id, host: poolInfo.host, port: poolInfo.port, tls: poolInfo.tls }
          : {}),
        ...(worker.trim() ? { worker: worker.trim() } : {}),
      };
    // One mode for whatever the device mines with: the processor's and the graphics card's
    // (a GPU coin runs with the processor off). Like `erebor power`: the maximum is stock
    // power, so it also drops a limit left by the efficiency search.
    if (preset)
      config.performance = {
        preset,
        gpuPreset: preset,
        ...(preset === "performance" ? { gpuPowerLimitW: null } : {}),
      };
    if (maxTemp.trim() || autoRestart)
      config.safety = {
        ...(maxTemp.trim() ? { maxTempC: Number(maxTemp) } : {}),
        ...(autoRestart ? { autoRestart: true } : {}),
      };
    onChange({
      config,
      asic: asicUrl.trim()
        ? { url: asicUrl.trim(), user: asicUser.trim(), password: asicPass }
        : null,
      algo: algo.trim() || null,
      start,
    });
  }, [
    coin,
    wallet,
    worker,
    pool,
    preset,
    maxTemp,
    autoRestart,
    start,
    asicUrl,
    asicUser,
    asicPass,
    algo,
    catalog,
    onChange,
  ]);
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-fg">{t("fleet.profiles.computers")}</h3>
        <p className="mt-0.5 text-xs text-faint">{t("fleet.profiles.computers.hint")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fleet.coin")} hint={t("fleet.profiles.coin.hint")}>
          <input
            className={inputClass}
            value={coin}
            onChange={(e) => setCoin(e.target.value)}
            placeholder="AUTO, XMR, RVN…"
            spellCheck={false}
          />
        </Field>
        <Field label={t("fleet.pool")}>
          <select className={inputClass} value={pool} onChange={(e) => setPool(e.target.value)}>
            <option value="">{t("fleet.profiles.keep")}</option>
            {catalog.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={t("fleet.wallet")} hint={t("fleet.wallet.hint")}>
        <input
          className={cx(inputClass, "num")}
          value={wallet}
          onChange={(e) => setWallet(e.target.value)}
          spellCheck={false}
          autoComplete="off"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("fleet.worker")} hint={t("fleet.profiles.worker.hint")}>
          <input
            className={inputClass}
            value={worker}
            onChange={(e) => setWorker(e.target.value)}
            placeholder="{device}"
            spellCheck={false}
          />
        </Field>
        <Field label={t("fleet.preset")}>
          <select className={inputClass} value={preset} onChange={(e) => setPreset(e.target.value)}>
            <option value="">{t("fleet.profiles.keep")}</option>
            {(["eco", "balanced", "performance"] as const).map((x) => (
              <option key={x} value={x}>
                {t(`hw.mode.${x}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("hw.maxTemp")}>
          <input
            className={inputClass}
            inputMode="numeric"
            value={maxTemp}
            onChange={(e) => setMaxTemp(e.target.value.replace(/\D/g, ""))}
            placeholder="85"
          />
        </Field>
      </div>
      <Toggle
        checked={autoRestart}
        onChange={setAutoRestart}
        label={t("fleet.profiles.autoRestart")}
      />
      <Toggle
        checked={start}
        onChange={setStart}
        label={t("fleet.profiles.start")}
        description={t("fleet.profiles.start.hint")}
      />
      <h3 className="pt-2 text-sm font-semibold text-fg">{t("fleet.profiles.asics")}</h3>
      <Field label={t("fleet.asic.url")}>
        <input
          className={inputClass}
          value={asicUrl}
          onChange={(e) => setAsicUrl(e.target.value)}
          placeholder="stratum+tcp://pool.example:3333"
          spellCheck={false}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("fleet.asic.user")}>
          <input
            className={inputClass}
            value={asicUser}
            onChange={(e) => setAsicUser(e.target.value)}
            placeholder="bc1q….{device}"
            spellCheck={false}
          />
        </Field>
        <Field label={t("fleet.asic.password")}>
          <input
            className={inputClass}
            value={asicPass}
            onChange={(e) => setAsicPass(e.target.value)}
            placeholder="x"
          />
        </Field>
        <Field label={t("fleet.profiles.algo")}>
          <input
            className={inputClass}
            value={algo}
            onChange={(e) => setAlgo(e.target.value)}
            placeholder="sha256d"
            spellCheck={false}
          />
        </Field>
      </div>
    </div>
  );
}
