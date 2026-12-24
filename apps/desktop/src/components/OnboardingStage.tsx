import { Check, Cpu, Gpu, Wallet, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { AppConfig, HardwareInfo, JobStatus, MinerKind } from "../lib/api";
import { useMoney } from "../lib/currency";
import { COIN_NAME } from "../lib/day";
import { useT } from "../lib/i18n";
import { CoinIcon } from "./CoinIcon";
import { LEVEL_TONE, LEVELS, ModeIcon, type Level } from "./MiningControls";
import { payoutCoin } from "./PayoutCard";
import { payoutMode, type Destination } from "./PayoutChoice";
import { MINER_LABEL } from "./shared";
import { Spinner } from "./shadcn/spinner";
import { cx } from "./ui";

/*
 * The left side of the setup: each step drawn with the pieces of the app itself, following
 * what is chosen beside. Figures and days are examples, and say so.
 */

const coinColor = (id: string) => `var(--coin-${id.toLowerCase()}, var(--bar))`;
const pct = (h: number) => `${(h / 24) * 100}%`;

/** Electricity through the example day, 0 to 10; above `DEAR` it is not worth mining. */
const PRICE = [4, 4, 3, 3, 3, 4, 5, 6, 9, 10, 9, 8, 7, 7, 7, 8, 9, 10, 10, 9, 7, 6, 5, 4];
const DEAR = 8;

function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        "rounded-3xl border border-line bg-surface shadow-[var(--shadow-lg)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

const Example = () => {
  const t = useT();
  return (
    <span className="rounded-full bg-fill px-2.5 py-0.5 text-xs text-muted">
      {t("onb.example")}
    </span>
  );
};

function PriceBars({ className }: { className?: string }) {
  return (
    <span className={cx("flex items-end gap-[3px]", className)}>
      {PRICE.map((p, h) => (
        <span
          key={h}
          className={cx("grow-y flex-1 rounded-[3px]", p > DEAR ? "bg-warn/65" : "bg-bar/70")}
          style={{ height: `${p * 10}%`, animationDelay: `${h * 18}ms` }}
        />
      ))}
    </span>
  );
}

const Hours = () => (
  <span className="num flex justify-between text-xs text-muted">
    {["00", "06", "12", "18", "24"].map((h) => (
      <span key={h}>{h}</span>
    ))}
  </span>
);

/** Now, in the example: what comes after is dimmed, as on Home. */
const NOW = 13.2;
/** A line per computer: its name, what it says, what it mines and when, its net. */
const ROWS: {
  name: string;
  says: "mines" | "whenFree" | "unprofitable";
  runs: [coin: string, from: number, to: number][];
  net: number;
}[] = [
  {
    name: "Desktop",
    says: "mines",
    runs: [
      ["PRL", 0, 9],
      ["CFX", 9, 24],
    ],
    net: 1.32,
  },
  {
    name: "Gaming PC",
    says: "whenFree",
    runs: [
      ["PRL", 0, 8.5],
      ["PRL", 18.5, 24],
    ],
    net: 0.46,
  },
  {
    name: "Mini PC",
    says: "unprofitable",
    runs: [
      ["XMR", 0, 8],
      ["XMR", 20, 24],
    ],
    net: 0.36,
  },
];

/** What Erebor does: Home, on an example day. */
export function DayStage() {
  const t = useT();
  const { signed } = useMoney();
  const says = {
    mines: t("day.mines", { c: COIN_NAME.CFX }),
    whenFree: t("day.whenFree"),
    unprofitable: t("day.held.unprofitable"),
  };
  return (
    <Card className="w-full max-w-[640px] p-7">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-muted">{t("day.net")}</p>
          <p className="num mt-0.5 text-[44px] leading-none font-bold tracking-tight">
            {signed(ROWS.reduce((sum, r) => sum + r.net, 0))}
          </p>
        </div>
        <Example />
      </div>
      <div className="mt-6 grid grid-cols-[132px_minmax(0,1fr)_64px] items-center gap-x-3.5 gap-y-4">
        <span className="self-end pb-0.5 text-sm font-semibold">{t("day.power")}</span>
        <PriceBars className="h-14" />
        <span />
        {ROWS.map((r, row) => (
          <Fragmented key={r.name}>
            <span className="min-w-0">
              <span className="block text-[15px] leading-5 font-semibold">{r.name}</span>
              <span className="block truncate text-xs text-muted">{says[r.says]}</span>
            </span>
            <span className="relative block h-10 overflow-hidden rounded-[10px] bg-fill">
              {r.runs.map(([coin, from, to], i) => (
                <span
                  key={from}
                  className="grow-x absolute inset-y-0 flex items-center gap-2 overflow-hidden rounded-[10px] pl-2 text-sm font-semibold text-ink"
                  style={{
                    left: pct(from),
                    width: pct(to - from),
                    background: coinColor(coin),
                    animationDelay: `${250 + row * 130 + i * 160}ms`,
                  }}
                >
                  <CoinIcon id={coin} size={22} />
                  {i === 0 && from === 0 && COIN_NAME[coin]}
                </span>
              ))}
              <span
                className="absolute inset-y-0 right-0 bg-surface/60"
                style={{ left: pct(NOW) }}
              />
              <span
                className="absolute inset-y-0 -ml-px w-0.5 bg-accent-solid"
                style={{ left: pct(NOW) }}
              />
            </span>
            <span className="num text-right text-[15px] font-semibold">{signed(r.net)}</span>
          </Fragmented>
        ))}
        <span />
        <Hours />
        <span />
      </div>
    </Card>
  );
}
/** Three cells of the grid above, as one row. */
const Fragmented = ({ children }: { children: ReactNode }) => (
  <div className="contents">{children}</div>
);

/** Each coin, and what mines it. */
const COINS = [
  ["PRL", "gpu"],
  ["QUANTUS", "gpu"],
  ["CFX", "gpu"],
  ["XMR", "cpu"],
] as const;
const ROW = 72;

/** Every coin running into where it is paid: follows what is typed. */
export function PayoutStage({ dest }: { dest: Destination | null }) {
  const t = useT();
  const mode = dest && payoutMode(dest.wallet);
  const to = dest && mode && (payoutCoin(mode, dest.wallet, dest.coin) ?? "BTC");
  const lit = (id: string) => !dest?.coin || dest.coin === id;
  const mid = (COINS.length * ROW) / 2;
  return (
    <div className="flex items-center">
      <ul>
        {COINS.map(([id, device]) => (
          <li
            key={id}
            className={cx(
              "flex items-center gap-3.5 transition-opacity duration-500",
              !lit(id) && "opacity-25",
            )}
            style={{ height: ROW }}
          >
            <CoinIcon id={id} size={46} />
            <span className="w-[136px]">
              <span className="block text-[15px] leading-5 font-semibold">{COIN_NAME[id]}</span>
              <span className="block truncate text-xs text-muted">{t(`coins.${device}`)}</span>
            </span>
          </li>
        ))}
      </ul>
      <svg width={150} height={COINS.length * ROW} fill="none" aria-hidden className="shrink-0">
        {COINS.map(([id], i) => {
          const y = ROW * (i + 0.5);
          const d = `M4 ${y}C80 ${y} 70 ${mid} 146 ${mid}`;
          return (
            <g
              key={id}
              stroke={coinColor(id)}
              strokeLinecap="round"
              className={cx("transition-opacity duration-500", !lit(id) && "opacity-0")}
            >
              <path d={d} strokeWidth="2" opacity="0.35" />
              <path
                d={d}
                pathLength={100}
                strokeWidth="5"
                className="coin-flow"
                style={{ animationDelay: `${i * -0.75}s` }}
              />
            </g>
          );
        })}
      </svg>
      <div className="flex w-[150px] flex-col items-center text-center">
        {to ? (
          <CoinIcon key={to} id={to} size={104} className="pop-in shadow-[var(--shadow-lg)]" />
        ) : (
          <span className="grid size-[104px] place-items-center rounded-full border-2 border-dashed border-line-strong text-muted">
            <Wallet className="size-10" strokeWidth={1.5} aria-hidden />
          </span>
        )}
        {/* Out of the flow, so the circle stays on the wires. */}
        <span className="relative block h-0 w-full">
          <span className="absolute inset-x-0 top-3.5">
            <span className="block text-lg font-bold">
              {to
                ? (COIN_NAME[to] ?? { BTC: "Bitcoin", LTC: "Litecoin", DOGE: "Dogecoin" }[to] ?? to)
                : t("wallet.none")}
            </span>
            {dest && mode && (
              <span className="block text-sm text-muted">
                {dest.coin ? t("sheet.own", { c: dest.coin }) : t(`payout.${mode}.short`)}
              </span>
            )}
          </span>
        </span>
      </div>
    </div>
  );
}

/** A ring filled to `share` (0..1) around a picture. */
function Ring({ share, tone, children }: { share: number; tone: string; children: ReactNode }) {
  return (
    <div className={cx("relative size-40 shrink-0 transition-colors duration-500", tone)}>
      <svg viewBox="0 0 100 100" fill="none" className="size-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r="45" stroke="var(--fill)" strokeWidth="6" />
        <circle
          cx="50"
          cy="50"
          r="45"
          pathLength={100}
          stroke="currentColor"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${Math.max(0.01, share * 100)} 101`}
          className="transition-[stroke-dasharray] duration-700 ease-[var(--ease)]"
        />
      </svg>
      <span className="absolute inset-0 grid place-items-center">{children}</span>
    </div>
  );
}

function Headline({ ring, title, text }: { ring: ReactNode; title: string; text?: string }) {
  return (
    <div className="flex items-center gap-8">
      {ring}
      <div className="min-w-0">
        <p className="text-[26px] leading-tight font-bold tracking-tight">{title}</p>
        {text && <p className="mt-2 text-[15px] leading-relaxed text-muted">{text}</p>}
      </div>
    </div>
  );
}

const MINES: Record<MinerKind, string[]> = {
  srbminer: ["PRL", "QUANTUS"],
  lolminer: ["CFX"],
  xmrig: ["XMR"],
};

/** This computer: what it has, and the programs as they arrive with what each one mines. */
export function ComputerStage({
  hw,
  gpu,
  advice,
  miners,
  installed,
  ready,
  job,
}: {
  hw: HardwareInfo | null;
  gpu?: string;
  advice?: string;
  miners: MinerKind[];
  installed: (k: MinerKind) => boolean;
  ready: boolean;
  job?: JobStatus | null;
}) {
  const t = useT();
  const done = miners.filter(installed).length;
  const share = ready ? 1 : (done + (job && !job.done ? job.progress : 0)) / miners.length;
  const cpu = hw?.cpuBrand || t("hw.cpu");
  const Icon = gpu ? Gpu : Cpu;
  return (
    <div className="w-full max-w-[560px] space-y-8">
      <Headline
        ring={
          <Ring share={Math.max(0.03, share)} tone="text-accent-solid">
            <Icon className="size-16 text-fg" strokeWidth={1.2} aria-hidden />
          </Ring>
        }
        title={hw ? (gpu ?? cpu) : t("onb.pc.detect")}
        text={advice}
      />
      <Card className="divide-y divide-line px-5">
        <Part icon={Cpu} name={cpu}>
          {hw && t("onb.pc.threads", { n: hw.logicalThreads })}
        </Part>
        {gpu && <Part icon={Gpu} name={gpu} />}
        {miners.map((k) => (
          <div key={k} className="flex h-14 items-center gap-3.5">
            <span className="grid size-5 place-items-center text-accent">
              {installed(k) ? (
                <Check className="pop-in size-5" strokeWidth={2.4} aria-hidden />
              ) : (
                <Spinner aria-hidden className="size-[18px]" />
              )}
            </span>
            <span className="flex-1 text-[15px] font-semibold">{MINER_LABEL[k]}</span>
            {MINES[k].map((id) => (
              <span key={id} className="flex items-center gap-2 text-sm text-muted">
                <CoinIcon id={id} size={22} />
                {COIN_NAME[id]}
              </span>
            ))}
          </div>
        ))}
      </Card>
    </div>
  );
}

function Part({
  icon: Icon,
  name,
  children,
}: {
  icon: LucideIcon;
  name: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-14 items-center gap-3.5">
      <Icon className="size-5 shrink-0 text-muted" strokeWidth={1.8} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{name}</span>
      <span className="text-sm text-muted">{children}</span>
    </div>
  );
}

/** Hours of the example day in which somebody uses the computer. */
const inUse = (h: number) => (h >= 9 && h < 12) || (h >= 14 && h < 17) || (h >= 21 && h < 23);

/** How hard it will work, and what the rules leave of an example day. */
export function PlanStage({
  c,
  level,
  coin,
  text,
}: {
  c: AppConfig;
  level: Level;
  coin: string;
  text: string;
}) {
  const t = useT();
  const idle = c.performance.idleMinutes != null;
  const pays = c.energy.stopIfUnprofitable;
  const on = PRICE.map((p, h) => !(idle && inUse(h)) && !(pays && p > DEAR));
  return (
    <div className="w-full max-w-[560px] space-y-8">
      <Headline
        ring={
          <Ring share={[0.25, 0.5, 1][LEVELS.indexOf(level)]} tone={LEVEL_TONE[level]}>
            <span key={level} className="mode" aria-checked="true" role="presentation">
              <ModeIcon level={level} className="size-16" />
            </span>
          </Ring>
        }
        title={t(`day.mode.${level}`)}
        text={text}
      />
      <Card className="p-6">
        <div className="mb-5 flex items-center justify-between">
          <p className="text-[15px] font-semibold">
            {t("onb.day.title", { n: on.filter(Boolean).length })}
          </p>
          <Example />
        </div>
        <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-sm text-muted">
          <span className={cx("self-end transition-colors", pays && "text-fg")}>
            {t("day.power")}
          </span>
          <PriceBars className="h-11" />
          <span className={cx("transition-colors", idle && "text-fg")}>{t("onb.day.inUse")}</span>
          <Lane on={PRICE.map((_, h) => inUse(h))} className="h-2" color="var(--bar)" />
          <span className="text-fg">Mining</span>
          <span className="relative">
            <Lane on={on} className="h-10 rounded-[10px] bg-fill" color={coinColor(coin)} />
            <CoinIcon id={coin} size={22} className="absolute top-[9px] left-2" />
          </span>
          <span />
          <Hours />
        </div>
      </Card>
    </div>
  );
}

/** The day by the hour, coloured where it is `on`; hours fade in and out in place. */
function Lane({ on, className, color }: { on: boolean[]; className?: string; color: string }) {
  return (
    <span className={cx("flex overflow-hidden", className)}>
      {on.map((lit, h) => (
        <span
          key={h}
          className="flex-1 transition-[opacity,border-radius] duration-500 ease-[var(--ease)]"
          style={
            {
              background: color,
              opacity: lit ? 1 : 0,
              // Rounded where a run starts and ends; a hair wider, so hours leave no seam.
              marginRight: lit && on[h + 1] ? -0.5 : 0,
              borderRadius: `${on[h - 1] ? "0" : "8px"} ${on[h + 1] ? "0 0" : "8px 8px"} ${on[h - 1] ? "0" : "8px"}`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
