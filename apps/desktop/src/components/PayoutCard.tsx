import { Check, Copy, ExternalLink, Wallet as WalletIcon } from "lucide-react";
import { useState } from "react";
import { openExternal } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { CoinIcon } from "./CoinIcon";
import {
  applyDestination,
  destinationOf,
  PayoutChoice,
  payoutMode,
  type Destination,
  type PayoutMode,
} from "./PayoutChoice";
import { KRYPTEX_LOGIN } from "./shared";
import { Button, cx, Explain, Modal, Tip } from "./ui";

/** The currency the payout arrives in; null for Kryptex, which holds a balance. */
export const payoutCoin = (mode: PayoutMode, wallet: string, coin: string | null) =>
  coin ??
  { kryptex: null, bitcoin: "BTC", monero: "XMR", convert: wallet.split(":")[0].toUpperCase() }[
    mode
  ];

/** Its icon: a wallet for a balance. */
function PayoutIcon({
  mode,
  wallet,
  coin,
}: {
  mode: PayoutMode;
  wallet: string;
  coin: string | null;
}) {
  const id = payoutCoin(mode, wallet, coin);
  return id ? <CoinIcon id={id} size={28} /> : <WalletIcon className="size-5" />;
}

/** Where to see the balance for each payout type (opened in the browser). */
function balanceUrl(mode: PayoutMode, wallet: string): string | null {
  if (mode === "kryptex") return KRYPTEX_LOGIN;
  if (mode === "bitcoin")
    return `https://unmineable.com/coins/BTC/address/${encodeURIComponent(wallet)}`;
  if (mode === "convert") {
    const [coin, address] = wallet.split(":");
    return `https://unmineable.com/coins/${coin.toUpperCase()}/address/${encodeURIComponent(address)}`;
  }
  return null;
}

function short(a: string) {
  return a.length > 22 ? `${a.slice(0, 10)}…${a.slice(-8)}` : a;
}

/** The main payout: where every coin without its own wallet is paid. */
export function PayoutCard() {
  const t = useT();
  const { config, saveConfig, toast } = useAppPick("config", "saveConfig", "toast");
  const c = config!;
  const mode = payoutMode(c.wallet);
  // No main payout but a chosen coin with its own wallet: that is where earnings go.
  const shown = destinationOf(c);
  const ownCoin = !c.wallet && shown ? c.coin : null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shown);
  const [dest, setDest] = useState<Destination | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = c.wallet ? balanceUrl(mode, c.wallet) : null;

  const startEdit = () => {
    setDraft(shown);
    setDest(null);
    setEditing(true);
  };
  const save = async () => {
    if (!dest) return;
    setSaving(true);
    try {
      await saveConfig(applyDestination(c, dest));
      setEditing(false);
      toast("info", t("wallet.saved"));
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the address stays selectable */
    }
  };

  return (
    <section aria-labelledby="payout" className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
      <span
        aria-hidden
        className={cx("flex w-7 shrink-0 justify-center", shown ? "text-btc" : "text-warn")}
      >
        {shown ? (
          <PayoutIcon mode={mode} wallet={c.wallet} coin={ownCoin} />
        ) : (
          <WalletIcon className="size-5" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span id="payout" className="text-sm text-muted">
            {t("wallet.goesTo")}
          </span>
          <span className="text-sm font-semibold">
            {ownCoin
              ? t("payout.coin.short", { c: ownCoin })
              : c.wallet
                ? t(`payout.${mode}.short`)
                : t("wallet.none")}
          </span>
          {shown && (
            <Tip content={shown}>
              <button
                type="button"
                onClick={copy}

                aria-label={`${t("wallet.copy")} ${shown}`}
                className="flex min-w-0 items-center gap-1.5 rounded-full border border-line bg-bg/50 px-2.5 py-0.5 font-mono text-xs text-muted transition-colors hover:border-line-strong hover:text-fg"
              >
                <span className="truncate">{short(shown)}</span>
                {copied ? (
                  <Check className="size-3.5 shrink-0 text-go" />
                ) : (
                  <Copy className="size-3.5 shrink-0" />
                )}
              </button>
            </Tip>
          )}
          <Explain
            term={
              mode === "bitcoin" || mode === "convert"
                ? "btc"
                : mode === "kryptex"
                  ? "kryptex"
                  : "wallet"
            }
            align="left"
          />
        </div>
        <p className="mt-0.5 text-xs text-faint">
          {ownCoin
            ? t("wallet.oneLine.coin", { c: ownCoin })
            : c.wallet
              ? t(`wallet.oneLine.${mode}`)
              : t("coins.payout.missing")}
        </p>
      </div>
      <div className="flex w-full gap-1.5 pl-[42px]">
        {url && (
          <Button
            size="sm"
            variant="ghost"
            className="order-last"
            onClick={() => openExternal(url)}
          >
            <ExternalLink /> {t("wallet.balance")}
          </Button>
        )}
        <Button size="sm" variant={shown ? "outline" : "default"} onClick={startEdit}>
          {shown ? t("wallet.change") : t("wallet.set")}
        </Button>
      </div>

      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        closeLabel={t("confirm.cancel")}
        wide
        title={t("wallet.edit.title")}
        actions={
          <>
            <Button variant="ghost" onClick={() => setEditing(false)}>
              {t("confirm.cancel")}
            </Button>
            <Button
              variant="default"
              onClick={save}
              loading={saving}
              disabled={!dest || draft.trim() === shown}
            >
              {t("wallet.save")}
            </Button>
          </>
        }
      >
        <p className="mb-4">{t("confirm.wallet.body")}</p>
        <PayoutChoice value={draft} onChange={setDraft} onDestination={setDest} />
      </Modal>
    </section>
  );
}
