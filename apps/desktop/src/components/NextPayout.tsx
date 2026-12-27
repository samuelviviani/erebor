import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { on, openExternal, type Payout } from "../lib/api";
import { useMoney } from "../lib/currency";
import { dateTime } from "../lib/format";
import { LOCALE, toastError, useT } from "../lib/i18n";
import { readPayouts } from "../lib/payouts";
import { everyVisible } from "../lib/visible";
import { CoinIcon } from "./CoinIcon";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./shadcn/collapsible";
import { Progress } from "./shadcn/progress";
import { Button, cx, Input } from "./ui";

/** Small Bitcoin amounts in sats, everything else in its coin. */
export function amounts(p: Pick<Payout, "currency" | "threshold">) {
  const inSats = p.currency === "BTC" && (p.threshold ?? 0) < 0.01;
  const num = (v: number) =>
    inSats
      ? Math.round(v * 1e8).toLocaleString(LOCALE)
      : v.toLocaleString(LOCALE, { maximumSignificantDigits: v < 1 ? 3 : 5 });
  const unit = inSats ? "sats" : p.currency;
  return { num, unit, full: (v: number) => `${num(v)} ${unit}` };
}

/** How far every payout is from its minimum, on all the computers together. */
export function NextPayouts({ ids }: { ids: string[] }) {
  const t = useT();
  const [list, setList] = useState<Payout[]>([]);
  const [round, setRound] = useState(0);
  const key = ids.join("|");
  // The first answer of a pool takes a few seconds: look again soon.
  const waiting = list.some((p) => p.api !== "none" && p.balance == null && !p.error);
  useEffect(() => {
    let alive = true;
    const load = () => readPayouts(key ? key.split("|") : []).then((l) => alive && setList(l));
    void load();
    const stop = everyVisible(load, waiting ? 5000 : 60_000);
    return () => {
      alive = false;
      stop();
    };
  }, [key, waiting, round]);
  if (!list.length) return null;
  return (
    <section aria-labelledby="payout" className="px-3">
      <h2 id="payout" className="mb-3.5 text-lg font-semibold">
        {t("payout.next")}
      </h2>
      <ul className="space-y-6">
        {list.map((p) => (
          <Due
            key={p.key}
            p={p}
            onBalance={async (v) => {
              // Every computer paid there goes on from it; the others don't know this payout.
              const at = Math.floor(Date.now() / 1000);
              const told = await Promise.allSettled(
                ids.map((id) => on.syncPayout(id, p.key, v, at)),
              );
              const no = told.find((x) => x.status === "rejected");
              if (no && told.every((x) => x.status === "rejected")) throw no.reason;
              setRound((n) => n + 1);
            }}
          />
        ))}
      </ul>
    </section>
  );
}

function Due({ p, onBalance }: { p: Payout; onBalance: (v: number) => Promise<void> }) {
  const t = useT();
  const { money } = useMoney();
  const { num, unit, full } = amounts(p);
  const amount = p.balance ?? p.estimate;
  const g = p.progress;
  const reached = !!g && g.percent >= 100;
  const worth = (v: number) => (p.price == null ? null : money(v * p.price, p.priceCurrency));
  const eta = g?.etaDays;
  const day = (d: number) =>
    new Date(Date.now() + d * 86_400_000).toLocaleDateString(LOCALE, {
      day: "numeric",
      month: "long",
      ...(d > 300 && { year: "numeric" }),
    });
  const next = !p.current
    ? t("payout.before")
    : amount == null
      ? t(p.api === "none" ? "payout.nothing" : p.error ? "payout.noAnswer" : "payout.asking")
      : !g
        ? t("payout.noMinimum")
        : reached
          ? t(
              p.balance == null
                ? "payout.reached.estimate"
                : p.manual
                  ? "payout.reached.manual"
                  : "payout.reached.auto",
              { p: p.name },
            )
          : eta == null
            ? t("payout.idle", { v: full(g.remaining) })
            : eta < 1
              ? t("payout.eta.today", { v: full(g.remaining) })
              : eta > 3650
                ? t("payout.eta.never", { v: full(g.remaining) })
                : t(Math.round(eta) === 1 ? "payout.eta.one" : "payout.eta", {
                    v: full(g.remaining),
                    n: Math.round(eta).toLocaleString(LOCALE),
                    d: day(eta),
                  });
  const source =
    p.balance != null
      ? p.error
        ? t("payout.source.old", { p: p.name, t: dateTime(p.asOf, LOCALE) })
        : t("payout.source.pool", { p: p.name })
      : p.estimate != null
        ? t("payout.source.estimate", { p: p.name })
        : p.name;
  return (
    <li>
      <Collapsible className="group/due">
        <div className="flex items-start gap-4">
          <CoinIcon id={p.currency} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-4">
              <p className="num text-xl leading-7 font-semibold">
                {amount == null ? "—" : num(amount)}
                {p.threshold != null && (
                  <span className="font-normal text-muted"> / {num(p.threshold)}</span>
                )}{" "}
                <span className="text-base font-normal text-muted">{unit}</span>
              </p>
              {g && (
                <span className="num text-[15px] font-semibold">
                  {(Math.floor(g.percent * 100) / 100).toLocaleString(LOCALE, {
                    maximumFractionDigits: 2,
                  })}
                  %
                </span>
              )}
            </div>
            {p.threshold != null && (
              <Progress
                value={Math.min(100, g?.percent ?? 0)}
                aria-label={t("payout.progress", { p: p.name })}
                className={cx(
                  "my-2.5 bg-fill [&>[data-slot=progress-indicator]]:rounded-full [&>[data-slot=progress-indicator]]:duration-700",
                  reached
                    ? "[&>[data-slot=progress-indicator]]:bg-go"
                    : "[&>[data-slot=progress-indicator]]:bg-accent-solid",
                )}
              />
            )}
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[15px]">{next}</p>
                <p
                  className={cx(
                    "text-sm",
                    p.error && p.balance != null ? "text-warn" : "text-muted",
                  )}
                >
                  {source}
                  {p.simulated && ` · ${t("est.simulated")}`}
                </p>
              </div>
              <CollapsibleTrigger className="-mr-2 flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-2 text-sm text-muted hover:text-fg">
                {t("payout.details")}
                <ChevronDown
                  className="size-4 transition-transform duration-200 group-data-[state=open]/due:rotate-180"
                  aria-hidden
                />
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className="page-in">
              <dl className="mt-3 space-y-2 border-t border-line pt-3 text-sm">
                {amount != null && (
                  <Fact name={t(p.balance != null ? "payout.balance" : "payout.estimate")}>
                    {[p.currency === "BTC" && `${amount.toFixed(8)} BTC`, worth(amount)]
                      .filter(Boolean)
                      .join(" ≈ ") || full(amount)}
                  </Fact>
                )}
                {p.unconfirmed != null && (
                  <Fact name={t("payout.unconfirmed")}>{full(p.unconfirmed)}</Fact>
                )}
                {p.perDay != null && (
                  <Fact name={t(p.perDayFromPool ? "payout.perDay.pool" : "payout.perDay")}>
                    {[full(p.perDay), worth(p.perDay)].filter(Boolean).join(" ≈ ")}
                  </Fact>
                )}
                {p.threshold != null && (
                  <Fact name={t(p.manual ? "payout.minimum.manual" : "payout.minimum.auto")}>
                    {full(p.threshold)}
                  </Fact>
                )}
                <Fact name={t("payout.fees")}>
                  {t(
                    p.provider === "kryptex" && !p.coin
                      ? "payout.fees.kryptex"
                      : p.provider === "unmineable" && p.currency === "BTC"
                        ? "payout.fees.none"
                        : "payout.fees.ask",
                  )}
                </Fact>
                {p.payments[0] && (
                  <Fact name={t("payout.last")}>
                    {full(p.payments[0].amount)} · {dateTime(p.payments[0].ts, LOCALE)}
                  </Fact>
                )}
                {p.estimate != null && p.minedSince != null && (
                  <Fact name={t("payout.since")}>
                    {dateTime(p.synced?.at ?? p.minedSince, LOCALE)}
                  </Fact>
                )}
              </dl>
              {p.api === "none" && p.current && <TypeBalance p={p} onSave={onBalance} />}
              {p.url && (
                <button
                  type="button"
                  onClick={() => openExternal(p.url!)}
                  className="mt-3 inline-flex min-h-9 items-center gap-1.5 text-sm text-accent hover:underline"
                >
                  {t("payout.open", { p: p.name })}
                  <ExternalLink className="size-3.5" aria-hidden />
                </button>
              )}
            </CollapsibleContent>
          </div>
        </div>
      </Collapsible>
    </li>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex justify-between gap-5">
    <dt className="text-muted">{name}</dt>
    <dd className="num text-right">{children}</dd>
  </div>
);

/** Where the pool publishes no balance: the one on its site, copied by hand. */
function TypeBalance({ p, onSave }: { p: Payout; onSave: (v: number) => Promise<void> }) {
  const t = useT();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const v = Number(text.trim().replace(",", "."));
  const ok = text.trim() !== "" && Number.isFinite(v) && v >= 0;
  return (
    <form
      className="mt-4 rounded-2xl bg-fill p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        onSave(v)
          .then(() => setText(""), toastError)
          .finally(() => setBusy(false));
      }}
    >
      <label htmlFor={`bal-${p.key}`} className="block text-[15px] font-semibold">
        {t("payout.type", { p: p.name })}
      </label>
      <p className="mt-0.5 mb-3 text-sm text-muted">{t("payout.type.hint")}</p>
      <div className="flex items-center gap-2">
        <Input
          id={`bal-${p.key}`}
          inputMode="decimal"
          value={text}
          placeholder={p.currency === "BTC" ? "0.00012345" : "0.0"}
          onChange={(e) => setText(e.target.value)}
          className="num w-44"
        />
        <span className="text-sm text-muted">{p.currency}</span>
        <Button type="submit" size="sm" disabled={!ok || busy} className="ml-auto">
          {t("payout.type.save")}
        </Button>
      </div>
    </form>
  );
}
