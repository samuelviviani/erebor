import { ChevronDown } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { api, type Assumptions, type CoinMonth, type Discovery } from "../lib/api";
import { useMoney } from "../lib/currency";
import { dateTime, decimals, hashrate, money, signed, about } from "../lib/format";
import { LOCALE, toastError, useT } from "../lib/i18n";
import { useApp, useAppPick } from "../lib/store";
import { CoinIcon } from "./CoinIcon";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./shadcn/collapsible";
import { Spinner } from "./shadcn/spinner";
import { JobProgress } from "./shared";
import { Button, cx } from "./ui";

/*
 * What a computer can earn in a month: the engine's own answer (engine/discover.rs), so the
 * terminal says the same. Nothing is worked out here, and what nobody knows is said.
 */

/** The answer to these figures, asked again as they change and as the market moves. */
/** `stamp`: anything else the answer depends on (the settings' prices). */
export function useEstimate(a: Assumptions, stamp = ""): Discovery | null {
  const [d, setD] = useState<Discovery | null>(null);
  const { target, status } = useAppPick("target", "status");
  const waiting = !d || d.missing === "loading" || d.missing === "offline";
  const busy = !!status?.job && !status.job.done;
  const key = JSON.stringify(a);
  useEffect(() => {
    let alive = true;
    const ask = () =>
      api.discover(JSON.parse(key) as Assumptions).then(
        (v) => alive && setD(v),
        () => {}, // an agent from before: no estimate to show
      );
    void ask();
    const id = setInterval(ask, waiting ? 2000 : 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // `busy`: a test that just ended has something new to say.
  }, [key, stamp, target, waiting, busy]);
  return d;
}

/** Money in the estimate's own currency: what was typed beside is in it too. */
const cash = (d: Discovery, v: number) =>
  Math.abs(v) < 1 / 10 ** decimals(d.currency)
    ? price(d, v) // less than a cent: said, not rounded away
    : signed(v, d.currency, LOCALE);
/** A price per kWh, with the digits that matter. */
const price = (d: Discovery, v: number) => money(v, d.currency, LOCALE);

const sats = (btc: number) => `${Math.round(btc * 1e8).toLocaleString(LOCALE)} sats`;

/** The month in one figure, and one sentence about it. */
export function EstimateFigure({ d }: { d: Discovery }) {
  const t = useT();
  const best = d.coins[0];
  // A speed without a draw, on a computer that can say it: the test is worth another go.
  const reads = useApp((s) => s.status?.hardware.powerW != null);
  if (!best) return <Missing d={d} />;
  const testable = reads && d.device === "cpu" && best.watts == null && !d.demo;
  const { net, value } = best;
  const shown = net ?? value;
  const small = shown != null && shown !== 0 && Math.abs(shown) < 0.5 / 10 ** decimals(d.currency);
  const text =
    net == null
      ? d.pricePerKwh == null
        ? t("est.needPrice")
        : value == null
          ? t("est.noRate", { c: d.currency })
          : t(testable ? "est.needWatts.test" : "est.needWatts")
      : net < 0
        ? t("est.loss", { p: price(d, d.pricePerKwh!) })
        : t("est.perDay", { v: about(cash(d, net / d.monthDays)) });
  return (
    <div>
      <p className="flex items-center gap-2.5 text-[15px] text-muted">
        {t(net == null ? "est.beforePower" : "est.net")}
        {d.demo && <Tag>{t("est.simulated")}</Tag>}
      </p>
      <p
        aria-live="polite"
        className={cx(
          "num mt-1 text-[84px] leading-none font-bold tracking-[-0.04em]",
          net != null && net < 0 && "text-danger",
        )}
      >
        {shown == null
          ? "—"
          : about(net == null || small ? cash(d, shown) : signed(shown, d.currency, LOCALE))}
      </p>
      <p className="mt-4 max-w-[46ch] text-[17px] leading-relaxed text-muted">{text}</p>
      {testable && <MeasureCpu />}
    </div>
  );
}

const Tag = ({ children }: { children: ReactNode }) => (
  <span className="rounded-full bg-fill px-2.5 py-0.5 text-xs text-muted">{children}</span>
);

/** No figure: why, and what can be done about it. */
function Missing({ d }: { d: Discovery }) {
  const t = useT();
  return (
    <div className="max-w-[46ch]">
      {d.missing === "loading" && <Spinner className="mb-5 size-7 text-muted" aria-hidden />}
      <p className="text-[34px] leading-tight font-bold tracking-tight">
        {t(`est.missing.${d.missing}`)}
      </p>
      <p className="mt-3 text-[17px] leading-relaxed text-muted">
        {t(`est.missing.${d.missing}.body`)}
      </p>
      {d.missing === "not_measured" && <MeasureCpu />}
    </div>
  );
}

/** The processor's 90-second test, when asked for: it says what no table can. */
function MeasureCpu() {
  const t = useT();
  const { config, info, status, refreshStatus } = useAppPick(
    "config",
    "info",
    "status",
    "refreshStatus",
  );
  const [wanted, setWanted] = useState(false);
  const job = status?.job;
  const busy = !!job && !job.done;
  const ready = !!config?.miner.path;
  useEffect(() => {
    if (!wanted || busy) return;
    if (!ready && !job?.error) return;
    setWanted(false);
    if (ready) api.runBenchmark().then(refreshStatus).catch(toastError);
  }, [wanted, busy, ready, job?.error, refreshStatus]);
  // Windows: Defender would take the program away before the setup has asked about it.
  if (!ready && info?.platform.startsWith("windows") && !config?.defenderAllowed)
    return <p className="mt-3 text-sm text-muted">{t("est.test.afterSetup")}</p>;
  const start = () => {
    if (!ready)
      api
        .installMiner("xmrig")
        .then(refreshStatus)
        .then(() => setWanted(true))
        .catch(toastError);
    else setWanted(true);
  };
  return (
    <div className="mt-6 space-y-3">
      {busy || wanted ? (
        <JobProgress />
      ) : (
        <>
          <Button onClick={start}>{t("est.test")}</Button>
          <p className="text-sm text-muted">{t(ready ? "est.test.note" : "est.test.note.get")}</p>
        </>
      )}
      {!busy && job?.error && <JobProgress />}
    </div>
  );
}

function Line({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[60px] items-center justify-between gap-5 py-2.5">
      <dt className="min-w-0">
        <span className="block text-[15px]">{name}</span>
        {note && <span className="block text-sm text-muted">{note}</span>}
      </dt>
      <dd className="num shrink-0 text-right text-[15px] font-semibold">{children}</dd>
    </div>
  );
}

/** What the figure is made of; how each part is known opens under it. */
export function EstimateLines({ d }: { d: Discovery }) {
  const t = useT();
  const best = d.coins[0];
  if (!best) return null;
  const cards = d.cards.filter((c) => c.counted).length;
  const part = t(`est.part.${d.device}${d.device === "gpu" && cards > 1 ? "s" : ""}`);
  const draw =
    best.watts == null
      ? t("est.draw.unknown")
      : t(
          best.draw == null
            ? "est.draw.given"
            : d.wholeComputer
              ? "est.draw.whole"
              : d.otherWatts > 0
                ? "est.draw.plus"
                : "est.draw.only",
          { w: Math.round(best.watts), d: part, o: Math.round(d.otherWatts) },
        );
  return (
    <dl className="divide-y divide-line">
      <Line name={t("est.mined")} note={sats(best.btc)}>
        {best.value == null ? "—" : cash(d, best.value)}
      </Line>
      <Line name={t("section.energy")} note={draw}>
        {best.energyCost == null ? "—" : cash(d, -best.energyCost).replace("-", "−")}
      </Line>
      {best.breakEven != null && (
        <Line name={t("est.breakEven")}>{t("est.perKwh", { v: price(d, best.breakEven) })}</Line>
      )}
      <Line
        name={t("est.best")}
        note={`${hashrate(best.hashrate)} · ${t(`est.known.${best.speed}`)}`}
      >
        <span className="flex items-center gap-2.5">
          <CoinIcon id={best.coin.id} size={26} />
          {best.coin.name}
        </span>
      </Line>
    </dl>
  );
}

/** Every figure behind the estimate, for who wants to check it. */
export function EstimateDetails({ d }: { d: Discovery }) {
  const t = useT();
  const best = d.coins[0];
  if (!best) return null;
  const { value } = best;
  const gross = value != null && best.btc > 0 ? (value / best.btc) * best.grossBtc : null;
  const left = (c: CoinMonth) =>
    about(
      c.net != null
        ? signed(c.net, d.currency, LOCALE)
        : c.value != null
          ? cash(d, c.value)
          : sats(c.btc),
    );
  return (
    <Collapsible className="text-sm">
      <CollapsibleTrigger className="group flex min-h-11 cursor-pointer items-center gap-1.5 text-muted hover:text-fg">
        {t("est.how")}
        <ChevronDown
          className="size-4 transition-transform duration-200 group-data-[state=open]:rotate-180"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="page-in">
        <dl className="space-y-2 pt-1 pb-3">
          <Fact name={t("est.gross")}>{gross == null ? "—" : cash(d, gross)}</Fact>
          <Fact name={t("est.fees")}>
            {t("est.fees.each", {
              p: best.poolFeePercent,
              m: best.minerFeePercent,
              e: best.ereborFeePercent,
            })}
          </Fact>
          {best.draw && <Fact name={t("est.draw")}>{t(`est.known.${best.draw}`)}</Fact>}
          {d.coins.slice(1).map((c) => (
            <Fact key={c.coin.id} name={t("est.instead", { c: c.coin.name })}>
              {left(c)}
            </Fact>
          ))}
          {d.marketUpdated != null && (
            <Fact name={t("est.market")}>{dateTime(d.marketUpdated, LOCALE)}</Fact>
          )}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex justify-between gap-5">
    <dt className="text-muted">{name}</dt>
    <dd className="num text-right">{children}</dd>
  </div>
);

/** What a month here means, and that it won't stay so. */
export function EstimateNote({ d }: { d: Discovery }) {
  const t = useT();
  return (
    <p className={cx("text-sm leading-relaxed", d.marketStale ? "text-warn" : "text-muted")}>
      {d.marketStale && d.marketUpdated != null
        ? t("est.note.stale", { t: dateTime(d.marketUpdated, LOCALE) })
        : t("est.note", { d: d.monthDays })}
      {d.coins[0]?.draw === "estimated" && ` ${t("est.note.tuned")}`}
    </p>
  );
}

/** Hours a day it would mine, one at a time. */
export function HoursSlider({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  const t = useT();
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span id="est-hours" className="text-[15px]">
          {t("est.hours")}
        </span>
        <span className="num text-[15px] font-semibold">{t("est.hours.n", { n: value })}</span>
      </div>
      <input
        type="range"
        min={1}
        max={24}
        step={1}
        value={value}
        aria-labelledby="est-hours"
        aria-valuetext={t("est.hours.n", { n: value })}
        onChange={(e) => onChange(Number(e.target.value))}
        className="range mt-2"
        style={{ "--v": (value - 1) / 23 } as CSSProperties}
      />
    </div>
  );
}

/** The estimate for a computer already set up, folded under its electricity price. */
export function EstimateRow() {
  const t = useT();
  const [hours, setHours] = useState(24);
  const { config } = useAppPick("config");
  const { money: shown, signed: sign } = useMoney();
  // The price is the settings': asked again when they change.
  const { pricePerKwh, currency, bands, otherWatts = 0 } = config!.energy;
  const stamp = JSON.stringify([pricePerKwh, bands]);
  const d = useEstimate({ hoursPerDay: hours, currency, otherWatts }, stamp);
  if (!d) return null;
  const best = d.coins[0];
  const figure = !best
    ? "—"
    : best.net != null
      ? sign(best.net, d.currency)
      : shown(best.value, d.currency);
  return (
    <Collapsible className="group/est">
      <CollapsibleTrigger className="flex min-h-[60px] w-full items-center justify-between gap-5 py-3 text-left">
        <span>
          <span className="block text-[15px]">
            {t(best && best.net == null ? "est.beforePower" : "est.net")}
          </span>
          <span className="block text-sm text-muted">
            {t(!best ? `est.missing.${d.missing}` : d.demo ? "est.simulated" : "est.row.hint")}
          </span>
        </span>
        <span
          className={cx(
            "num ml-auto text-lg font-semibold",
            best?.net != null && best.net < 0 && "text-danger",
          )}
        >
          {figure}
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-muted transition-transform duration-200 group-data-[state=open]/est:rotate-180"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="page-in space-y-3 pb-4">
        {best ? (
          <>
            <HoursSlider value={hours} onChange={setHours} />
            <EstimateLines d={d} />
            <EstimateDetails d={d} />
            <EstimateNote d={d} />
          </>
        ) : (
          <Missing d={d} />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
