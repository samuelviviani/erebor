import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { errorText, own } from "../lib/api";
import { translateError, useLang, useT } from "../lib/i18n";
import { useApp, useRemote } from "../lib/store";
import { useShown } from "./Layout";
import { Button, Notice } from "./ui";

/**
 * What outside Erebor slows this computer's mining down (another miner, a card held
 * below its stock power), said in place while it lasts, with what to do about it.
 */
export function Outside() {
  const t = useT();
  const o = useApp((s) => s.status?.outside);
  const remote = useRemote();
  const device = useShown()?.name;
  const lang = useLang();
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  if (!o || (!o.otherMiners.length && !o.gpuPowerCapped && !o.gpuLimitIgnored)) return null;
  const [l, st] = o.gpuPowerCapped ?? [0, 0];
  const [w, en] = o.gpuLimitIgnored ?? [0, 0];
  const cmd = (n: number) => (
    <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">
      nvidia-smi -pl {Math.round(n)}
    </code>
  );
  return (
    <Notice tone="warn" icon={<CircleAlert />}>
      <div className="space-y-2">
        {o.otherMiners.length > 0 && (
          <p>{t("home.outside.miners", { d: o.otherMiners.join(", ") })}</p>
        )}
        {o.gpuPowerCapped && (
          <p>
            {t("home.outside.capped", { l: Math.round(l), s: Math.round(st) })} {cmd(st)}
          </p>
        )}
        {o.gpuLimitIgnored && (
          <div className="space-y-2">
            <p>
              {t("home.outside.ignored", { w: Math.round(w), l: Math.round(en) })} {cmd(w)}
            </p>
            {/* Better than typing it after every restart: Erebor sets it itself. */}
            {o.gpuLimitFix && remote && o.gpuLimitFix === "allow" && (
              <p>
                {t("home.outside.allowRemote", { d: device ?? "" })}{" "}
                <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">
                  erebor gpu allow
                </code>
              </p>
            )}
            {o.gpuLimitFix && !remote && (
              <Button
                variant="default"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await own.allowGpuPower();
                    toast("info", t("home.outside.allowed"));
                  } catch (e) {
                    const code = errorText(e);
                    if (code !== "cancelled") toast("error", translateError(lang, code));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t(o.gpuLimitFix === "allow" ? "home.outside.allow" : "home.outside.admin")}
              </Button>
            )}
          </div>
        )}
      </div>
    </Notice>
  );
}
