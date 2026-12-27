import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { openExternal, type Payout } from "../lib/api";
import { useMoney } from "../lib/currency";
import { dateTime, about } from "../lib/format";
import { LOCALE, useT } from "../lib/i18n";
import { readPayouts } from "../lib/payouts";
import { everyVisible } from "../lib/visible";
import { CoinIcon } from "./CoinIcon";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./shadcn/collapsible";
import { Progress } from "./shadcn/progress";
import { cx } from "./ui";

/** Small Bitcoin amounts in sats, everything else in its coin. */
function amounts(p: Pick<Payout, "currency" | "threshold">) {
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
  }, [key, waiting]);
  if (!list.length) return null;
  return (
    <section aria-labelledby="payout" className="px-3">
      <h2 id="payout" className="mb-3.5 text-lg font-semibold">
        {t("payout.next")}
      </h2>
      <ul className="space-y-6">
        {list.map((p) => (
          <Due key={p.key} p={p} />
        ))}
      </ul>
    </section>
  );
}

function Due({ p }: { p: Payout }) {
  const t = useT();
  const { money } = useMoney();
  const { num, unit, full } = amounts(p);
  const amount = p.balance ?? p.estimate;
  const g = p.progress;
  const reached = !!g && g.percent >= 100;
  // A private balance: past the minimum it may have been withdrawn already, so no bar.
  const open = reached && p.balance == null;
  const worth = (v: number) => (p.price == null ? null : money(v * p.price, p.priceCurrency));
  const guess = p.balance == null;
  const toGo = g && about(full(g.remaining), guess);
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
            ? t("payout.idle", { v: toGo! })
            : eta < 1
              ? t("payout.eta.today", { v: toGo! })
              : eta > 3650
                ? t("payout.eta.never", { v: toGo! })
                : t(Math.round(eta) === 1 ? "payout.eta.one" : "payout.eta", {
                    v: toGo!,
                    n: Math.round(eta).toLocaleString(LOCALE),
                    d: day(eta),
                  });
  const source =
    p.balance != null
      ? p.error
        ? t("payout.source.old", { p: p.name, t: dateTime(p.asOf, LOCALE) })
        : t("payout.source.pool", { p: p.name })
      : p.estimate != null
        ? t(
            p.provider === "kryptex" && !p.coin
              ? "payout.source.measured"
              : "payout.source.estimate",
            { p: p.name },
          )
        : p.name;
  return (
    <li>
      <Collapsible className="group/due">
        <div className="flex items-start gap-4">
          <CoinIcon id={p.currency} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-4">
              <p className="num text-xl leading-7 font-semibold">
                {amount == null ? "—" : about(num(amount), guess)}
                {p.threshold != null && !open && (
                  <span className="font-normal text-muted"> / {num(p.threshold)}</span>
                )}{" "}
                <span className="text-base font-normal text-muted">{unit}</span>
              </p>
              {g && !open && (
                <span className="num text-[15px] font-semibold">
                  {(Math.floor(g.percent * 100) / 100).toLocaleString(LOCALE, {
                    maximumFractionDigits: 2,
                  })}
                  %
                </span>
              )}
            </div>
            {p.threshold != null && !open && (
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
                    {about(
                      [p.currency === "BTC" && `${amount.toFixed(8)} BTC`, worth(amount)]
                        .filter(Boolean)
                        .join(" · ") || full(amount),
                      guess,
                    )}
                  </Fact>
                )}
                {p.unconfirmed != null && (
                  <Fact name={t("payout.unconfirmed")}>{full(p.unconfirmed)}</Fact>
                )}
                {p.perDay != null && (
                  <Fact name={t(p.perDayFromPool ? "payout.perDay.pool" : "payout.perDay")}>
                    {about(
                      [full(p.perDay), worth(p.perDay)].filter(Boolean).join(" · "),
                      !p.perDayFromPool,
                    )}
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
                  <Fact name={t("payout.since")}>{dateTime(p.minedSince, LOCALE)}</Fact>
                )}
              </dl>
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
