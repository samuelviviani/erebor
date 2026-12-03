import { CameraView, useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { Button, Icon, Page, Section, Txt } from "@/components/ui";
import { pc } from "@/lib/api";
import { useT, type Key } from "@/lib/i18n";
import { useConfig, useDevice } from "@/lib/live";
import { mono, radius, space, useColors } from "@/lib/theme";
import { Camera, Check, ScanQrCode, ShieldCheck } from "lucide-react-native";

/** "bitcoin:bc1…?amount=1" or "monero:4…" from a wallet's QR: just the address. */
const fromQr = (s: string) => s.trim().replace(/^[a-z]+:/i, "").replace(/\?.*$/, "");

/** Where the computer's earnings go: typed, pasted or scanned, checked by that computer. */
export default function Wallet() {
  const t = useT();
  const c = useColors();
  const { id, d } = useDevice();
  const { cfg, save } = useConfig(id);
  const [text, setText] = useState<string | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [scan, setScan] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);
  const value = text ?? cfg?.wallet ?? "";
  const changed = cfg != null && value.trim() !== cfg.wallet;

  // Checked by the computer (wallet::validate), a moment after typing stops.
  useEffect(() => {
    const a = value.trim();
    if (!a) return setCheck(null);
    const timer = setTimeout(() => {
      pc.validateWallet(id, a).then(
        (r) => setCheck({ ok: true, text: t(`wallet.kind.${(r as { kind: string }).kind}` as Key) }),
        (e) => {
          const code = typeof e === "object" && e && "code" in e ? String((e as { code: string }).code) : String(e);
          const k = `wallet.err.${code}` as Key;
          setCheck({ ok: false, text: t(k) === k ? code : t(k) });
        },
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [value, id]);

  const submit = async () => {
    const ok = await save((x) => ({ ...x, wallet: value.trim() }), { title: t("confirm.wallet", { name: d?.name ?? "" }), body: t("confirm.wallet_body") });
    if (ok) router.back();
  };

  return (
    <Page title={t("coin.wallet")}>
      <Txt tone="muted" size={15} style={{ marginHorizontal: space.lg, lineHeight: 20 }}>{t("wallet.how")}</Txt>
      <Section footer={check ? <Txt size={13} tone={check.ok ? "go" : "danger"}>{check.text}</Txt> : undefined}>
        <TextInput
          testID="wallet-input"
          accessibilityLabel={t("coin.wallet")}
          value={value}
          onChangeText={setText}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          placeholder="krx… · bc1… · 4…"
          placeholderTextColor={c.faint}
          style={{ color: c.fg, fontFamily: mono, fontSize: 16, minHeight: 88, padding: space.lg, textAlignVertical: "top" }}
        />
      </Section>

      {scan ? (
        permission?.granted ? (
          <CameraView
            style={[styles.camera, { borderColor: c.border }]}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => {
              if (scanned.current) return;
              scanned.current = true;
              setScan(false);
              setText(fromQr(data));
            }}
          />
        ) : (
          <View style={[styles.camera, styles.center, { backgroundColor: c.surface, borderColor: c.border }]}>
            <Txt tone="muted" center>{t("wallet.camera")}</Txt>
            <Button kind="tinted" icon={Camera} title={t("pair.camera_allow")} onPress={requestPermission} />
          </View>
        )
      ) : (
        <Button
          kind="tinted"
          icon={ScanQrCode}
          title={t("wallet.scan")}
          onPress={() => {
            scanned.current = false;
            setScan(true);
          }}
        />
      )}

      <Button testID="wallet-save" icon={Check} title={t("wallet.save")} disabled={!changed || check?.ok !== true} onPress={submit} />
      <View style={{ flexDirection: "row", gap: space.sm, marginHorizontal: space.lg }}>
        <Icon icon={ShieldCheck} size={16} tone="go" />
        <Txt tone="muted" size={13} style={{ flex: 1 }}>{t("wallet.noncustodial")}</Txt>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  camera: { height: 260, borderRadius: radius.lg, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  center: { alignItems: "center", justifyContent: "center", gap: space.md, padding: space.xl },
});
