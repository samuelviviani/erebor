import { CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api, openExternal, type AppConfig, type Recognised, type WalletError } from "../lib/api";
import { useT } from "../lib/i18n";
import { useApp } from "../lib/store";
import { useCoinOptions } from "./CoinChange";
import { CoinIcon } from "./CoinIcon";
import { Field, Input, Select } from "./ui";

export type PayoutMode = "kryptex" | "bitcoin" | "convert" | "monero";

/** What a saved main payout is, from its shape (the engine checked it when saved). */
export function payoutMode(wallet: string): PayoutMode {
  const w = wallet.trim();
  if (/^krx/i.test(w)) return "kryptex";
  if (/^(LTC|DOGE|USDT):/i.test(w)) return "convert";
  if (/^[48]/.test(w)) return "monero";
  return "bitcoin";
}

/** Where earnings go: the main payout (`coin` null) or the wallet of the coin to mine. */
export interface Destination {
  wallet: string;
  coin: string | null;
}

/** The current destination of a config, for the field's starting text. */
export function destinationOf(c: AppConfig): string {
  return c.wallet || (c.coin !== "AUTO" && c.coinWallets?.[c.coin]) || "";
}

/**
 * One destination at a time: a main payout lets the automatic choice pick among every
 * coin it reaches; a coin's own wallet mines that coin.
 */
export function applyDestination(c: AppConfig, d: Destination): AppConfig {
  if (!d.coin) return { ...c, wallet: d.wallet, coin: c.wallet ? c.coin : "AUTO" };
  return { ...c, wallet: "", coin: d.coin, coinWallets: { ...c.coinWallets, [d.coin]: d.wallet } };
}

/**
 * "Where do you want your earnings?" as one field: paste a Kryptex ID or any address and
 * the engine (`recognise_wallet`) works out where it goes and what the PC mines.
 */
export function PayoutChoice({
  value,
  onChange,
  onDestination,
}: {
  value: string;
  onChange: (v: string) => void;
  onDestination: (d: Destination | null) => void;
}) {
  const t = useT();
  const info = useApp((s) => s.info);
  const options = useCoinOptions();
  const [r, setR] = useState<Recognised | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [coin, setCoin] = useState<string | null>(null);
  const name = (id: string) => options.find((o) => o.coin.id === id)?.coin.name ?? id;

  useEffect(() => {
    setR(null);
    setError(null);
    onDestination(null);
    if (!value.trim()) return;
    const id = setTimeout(() => {
      api
        .recogniseWallet(value)
        .then((res) => {
          setR(res);
          const only = res.coins.length === 1 ? res.coins[0] : null;
          setCoin(only);
          if (res.payout || only) onDestination({ wallet: res.wallet, coin: only });
        })
        .catch((e: WalletError | string) =>
          setError(t(`wallet.err.${typeof e === "string" ? e : e.code}`)),
        );
    }, 250);
    return () => clearTimeout(id);
  }, [value]);

  const pick = (id: string) => {
    setCoin(id);
    if (r) onDestination(id ? { wallet: r.wallet, coin: id } : null);
  };

  const ok = r?.payout
    ? r.payout === "converted"
      ? t("wallet.ok.converted", { c: r.wallet.split(":")[0] })
      : t(r.payout === "kryptex" ? "wallet.ok.kryptex" : "wallet.ok.bitcoin")
    : coin
      ? t(coin === "XMR" ? "payout.ok.monero" : "payout.ok.coin", { c: name(coin) })
      : null;
  const viaUnmineable = r?.payout === "bitcoin" || r?.payout === "converted";

  return (
    <div className="space-y-3">
      <Field
        label={t("payout.field")}
        hint={
          error ? (
            <span className="text-danger" role="status">
              <XCircle className="mr-1 inline size-3.5" />
              {error}
            </span>
          ) : ok ? (
            <span className="text-accent" role="status">
              <CheckCircle2 className="mr-1 inline size-3.5" />
              {ok}
            </span>
          ) : undefined
        }
      >
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t("payout.field.placeholder")}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
        />
      </Field>
      {!value.trim() && (
        <ul className="divide-y divide-line rounded-2xl bg-fill">
          <Kind
            icons={["BTC"]}
            name={t("payout.kind.kryptex")}
            what={t("payout.kind.kryptex.what")}
          />
          <Kind
            icons={["BTC", "LTC", "DOGE", "USDT"]}
            name={t("payout.kind.address", {
              c: either(["Bitcoin", "Litecoin", "Dogecoin", "USDT (TRON)"]),
            })}
            what={t("payout.kind.address.what")}
          />
          {/* The coins Erebor mines, from its own list: never one it no longer has. */}
          {options.length > 0 && (
            <Kind
              icons={options.map((o) => o.coin.id)}
              name={t("payout.kind.address", { c: either(options.map((o) => o.coin.name)) })}
              what={t("payout.kind.coin.what")}
            />
          )}
        </ul>
      )}
      {r && !r.payout && r.coins.length > 1 && (
        <Field label={t("payout.whichCoin")}>
          <Select
            value={coin ?? ""}
            onChange={pick}
            items={[
              { value: "", label: t("payout.whichCoin.pick") },
              ...r.coins.map((id) => ({
                value: id,
                label: (
                  <span className="flex items-center gap-2">
                    <CoinIcon id={id} size={20} />
                    {name(id)}
                  </span>
                ),
              })),
            ]}
          />
        </Field>
      )}
      {viaUnmineable && info && (
        <p className="text-xs leading-relaxed text-faint">
          {t("payout.referral", { code: info.unmineableReferral })}
        </p>
      )}
      {!value.trim() && (
        <button
          type="button"
          onClick={() => openExternal(info?.kryptexSignupUrl ?? "https://www.kryptex.com/")}
          className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline"
        >
          {t("payout.kryptex.signup")} <ExternalLink className="size-3.5" />
        </button>
      )}
    </div>
  );
}

const either = (names: string[]) =>
  new Intl.ListFormat("en", { type: "disjunction" }).format(names);

/** A kind of address that can be pasted, and what happens with it. */
function Kind({ icons, name, what }: { icons: string[]; name: string; what: string }) {
  return (
    <li className="flex items-center gap-3.5 px-3.5 py-3">
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-semibold">{name}</span>
        <span className="mt-0.5 block text-sm leading-snug text-muted">{what}</span>
      </span>
      <span className="flex shrink-0 -space-x-1" aria-hidden>
        {icons.map((id) => (
          <CoinIcon
            key={id}
            id={id}
            size={24}
            className="rounded-full bg-surface ring-2 ring-surface"
          />
        ))}
      </span>
    </li>
  );
}
