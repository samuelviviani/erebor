import { router, type Href } from "expo-router";
import { ActivityIndicator, Alert, View } from "react-native";
import { CoinIcon } from "@/components/CoinIcon";
import { choose } from "@/components/Sheet";
import { Icon, Page, Pill, Row, Section, Segmented, Txt } from "@/components/ui";
import { pc, type CoinOption } from "@/lib/api";
import { hashrate, money, short } from "@/lib/format";
import { LOCALES, useLang, useT, type Key } from "@/lib/i18n";
import { useConfig, useDevice, usePoll, useStatus } from "@/lib/live";
import { Check, CircleMinus, CirclePlus, Hand, Pin, Sparkles, Wallet } from "lucide-react-native";

/** What stops a coin here. Missing hardware first: a wallet wouldn't help. */
const blockerOf = (o: CoinOption) => o.requirements.find((r) => r.status === "missing" && r.kind !== "payout")?.code ?? o.blocker;

/** Which coin a computer mines (or the automatic choice), what each would earn there. */
export default function Coin() {
  const t = useT();
  const lang = useLang();
  const locale = LOCALES[lang];
  const { id, d } = useDevice();
  const { cfg, save } = useConfig(id);
  const coins = usePoll(() => pc.coins(id), 15_000, id);
  const s = useStatus(id).data;
  if (!cfg || !coins.data || !d) return <Page title={t("nav.coin")}><ActivityIndicator /></Page>;

  const blockerText = (b: string) => {
    const k = `coin.blocker.${b}` as Key;
    return t(k) === k ? b : t(k);
  };
  const auto = cfg.coin === "AUTO";
  const excluded = new Set(cfg.autoExclude);
  const now = s?.coin.id;
  const best = s?.advice.coin?.id;
  const cur = cfg.energy.currency;
  const sorted = (device: "gpu" | "cpu") =>
    coins.data!
      .filter((o) => o.coin.device === device && !o.coin.asic)
      .sort((a, b) => (blockerOf(a) ? 1 : 0) - (blockerOf(b) ? 1 : 0) || (b.valuePerDay ?? -1) - (a.valuePerDay ?? -1));

  const pick = (o: CoinOption) =>
    save((c) => ({ ...c, coin: o.coin.id }), { title: t("confirm.coin", { c: o.coin.name }), body: t("confirm.coin_body"), ok: t("coin.switch") });
  const toAuto = () => save((c) => ({ ...c, coin: "AUTO" }), { title: t("confirm.auto"), body: t("confirm.auto_body"), ok: t("coin.switch") });

  const tap = async (o: CoinOption) => {
    const blocker = blockerOf(o);
    // An own wallet would fix a payout blocker: that is set on the computer itself.
    if (blocker) return Alert.alert(o.coin.name, blockerText(blocker));
    const out = excluded.has(o.coin.id);
    const items = [
      ...(auto ? [{ label: t(out ? "coin.include" : "coin.exclude"), icon: out ? CirclePlus : CircleMinus, destructive: !out }] : []),
      ...(auto || cfg.coin !== o.coin.id ? [{ label: t("coin.only", { c: o.coin.name }), icon: Pin }] : []),
    ];
    const i = await choose(o.coin.name, items, t("confirm.cancel"));
    if (i == null) return;
    if (auto && i === 0)
      return save((c) => ({ ...c, autoExclude: out ? c.autoExclude.filter((x) => x !== o.coin.id) : [...c.autoExclude, o.coin.id] }));
    return pick(o);
  };

  const list = (device: "gpu" | "cpu") => {
    const l = sorted(device);
    if (!l.length) return null;
    return (
      <Section title={t(`coins.${device}`)}>
        {l.map((o, i) => {
          const blocker = blockerOf(o);
          const on = auto ? o.coin.id === now : cfg.coin === o.coin.id;
          return (
            <Row
              key={o.coin.id}
              testID={`coin-${o.coin.id}`}
              onPress={() => tap(o)}
              left={<View style={{ opacity: blocker ? 0.4 : 1 }}><CoinIcon id={o.coin.id} size={32} /></View>}
              label={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Txt weight="500" tone={blocker ? "muted" : "fg"} numberOfLines={1}>{o.coin.name}</Txt>
                  {on ? <Pill text={t(auto ? "coin.now" : "coin.chosen")} tone="go" /> : best === o.coin.id && !blocker ? <Pill text={t("coin.best")} /> : null}
                  {auto && excluded.has(o.coin.id) ? <Pill text={t("coin.excluded")} tone="muted" /> : null}
                </View>
              }
              sub={blocker ? blockerText(blocker) : [o.coin.algo, o.hashrate != null ? hashrate(o.hashrate) : t("coin.not_measured")].join(" · ")}
              value={!blocker && o.valuePerDay != null ? <Txt weight="600" size={15}>{`${money(o.valuePerDay, cur, locale)}`}</Txt> : undefined}
              right={on && !auto ? <Icon icon={Check} size={16} tone="accent" /> : undefined}
              last={i === l.length - 1}
            />
          );
        })}
      </Section>
    );
  };

  return (
    <Page title={t("nav.coin")}>
      <Section footer={auto ? t("coin.auto_hint") : t("coin.manual_hint")}>
        <View style={{ padding: 12 }}>
          <Segmented
            testID="coin-mode"
            value={auto ? "auto" : "manual"}
            onChange={(v) => (v === "auto" ? toAuto() : now && pick(coins.data!.find((o) => o.coin.id === now)!))}
            options={[
              { value: "auto", label: t("coin.auto"), icon: Sparkles },
              { value: "manual", label: t("coin.manual"), icon: Hand },
            ]}
          />
        </View>
      </Section>

      {list("gpu")}
      {list("cpu")}
      <Txt tone="muted" size={13} style={{ marginHorizontal: 16 }}>{t("coin.per_day", { c: cur })}</Txt>

      <Section title={t("coin.payout")} footer={t("coin.payout_hint")}>
        <Row
          testID="coin-wallet"
          icon={{ icon: Wallet, color: "indigo" }}
          label={t("coin.wallet")}
          value={cfg.wallet ? short(cfg.wallet) : t("coin.wallet_none")}
          chevron
          last
          onPress={() => router.push(`/home/${encodeURIComponent(d.id)}/wallet` as Href)}
        />
      </Section>
    </Page>
  );
}
