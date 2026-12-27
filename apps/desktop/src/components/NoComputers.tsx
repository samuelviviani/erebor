import { Laptop, Monitor, PcCase, Server } from "lucide-react";
import { type ReactNode } from "react";
import { openExternal } from "../lib/api";
import { useT } from "../lib/i18n";
import { CodeInput, useMineHere, usePairing } from "./AddDevice";
import { Attention } from "./Attention";
import { Snowfall } from "./Snow";
import { Button } from "./ui";

const DOWNLOAD = "samuelviviani.com/erebor/download";

/** This app only manages other computers and has none yet: how to add the first, right here. */
export function NoComputers() {
  const t = useT();
  const pairing = usePairing();
  const mineHere = useMineHere();
  return (
    <div className="flex h-full flex-col">
      <main className="canvas relative min-h-0 flex-1 overflow-y-auto">
        <Snowfall className="inset-0" />
        <div className="relative mx-auto grid min-h-full max-w-[1080px] items-center gap-x-16 gap-y-10 px-8 py-10 md:grid-cols-2">
          <div>
            <Wires />
            <h1 className="mt-9 font-display text-[34px] leading-[1.1] text-balance">
              {t("none.title")}
            </h1>
            <p className="mt-3 max-w-[42ch] text-[15px] leading-relaxed text-muted">
              {t("none.lead")}
            </p>
          </div>
          <div>
            <section
              aria-label={t("day.add")}
              className="rounded-3xl border border-line bg-surface p-7 shadow-[var(--shadow-lg)]"
            >
              <ol className="space-y-5">
                <Step n={1} title={t("none.step1")}>
                  <button
                    type="button"
                    className="font-medium text-accent hover:underline"
                    onClick={() => openExternal(`https://${DOWNLOAD}/`)}
                  >
                    {DOWNLOAD}
                  </button>
                </Step>
                <Step n={2} title={t("none.step2")}>
                  {t("none.step2.hint")}
                </Step>
                <Step n={3} title={t("none.step3")}>
                  {t("none.step3.hint")}
                </Step>
              </ol>
              <div className="mt-5 space-y-3">
                <CodeInput pairing={pairing} />
                {pairing.error && (
                  <p role="alert" className="text-sm text-danger">
                    {pairing.error}
                  </p>
                )}
                <Button
                  variant="default"
                  className="h-12 w-full rounded-[14px] text-[15px]"
                  onClick={pairing.add}
                  loading={pairing.busy}
                  disabled={!pairing.canAdd}
                >
                  {t("day.add")}
                </Button>
              </div>
            </section>
            <div className="mt-4 text-center">
              <Button variant="ghost" className="text-muted" onClick={mineHere}>
                {t("none.mineHere")}
              </Button>
              <p className="mx-auto mt-1 max-w-[44ch] text-sm text-faint">
                {t("none.mineHere.hint")}
              </p>
            </div>
          </div>
        </div>
      </main>
      <Attention />
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span aria-hidden className="num w-4 shrink-0 text-[15px] font-semibold text-accent">
        {n}
      </span>
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="mt-0.5 text-sm leading-normal text-muted">{children}</p>
      </div>
    </li>
  );
}

const ROW = 64;
const FAR = [
  [PcCase, "prl"],
  [Monitor, "cfx"],
  [Server, "xmr"],
] as const;

/** Computers to come, all running into this one. */
function Wires() {
  const mid = (FAR.length * ROW) / 2;
  return (
    <div aria-hidden className="flex items-center">
      <div>
        {FAR.map(([Icon, coin]) => (
          <div key={coin} className="grid w-12 place-items-center" style={{ height: ROW }}>
            <Icon className="size-9 text-muted" strokeWidth={1.4} />
          </div>
        ))}
      </div>
      <svg width={150} height={FAR.length * ROW} fill="none" className="shrink-0">
        {FAR.map(([, coin], i) => {
          const y = ROW * (i + 0.5);
          const d = `M8 ${y}C80 ${y} 70 ${mid} 142 ${mid}`;
          return (
            <g key={coin} stroke={`var(--coin-${coin})`} strokeLinecap="round">
              <path d={d} strokeWidth="2" opacity="0.35" />
              <path
                d={d}
                pathLength={100}
                strokeWidth="5"
                className="coin-flow"
                style={{ animationDelay: `${i * -1}s` }}
              />
            </g>
          );
        })}
      </svg>
      <Laptop className="size-24 text-fg" strokeWidth={1} />
    </div>
  );
}
