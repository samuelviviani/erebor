// The desktop's coin logos (apps/desktop/public/coins, trademarks of their projects, used
// only to identify the coins), bundled from there: one set of files for both apps.
import { Cpu, Monitor } from "lucide-react-native";
import { Image, View } from "react-native";
import type { DeviceRow } from "@/lib/api";
import { useColors } from "@/lib/theme";
import { Dot, Icon, stateTone, Txt } from "./ui";

export const LOGOS: Record<string, number> = {
  ALPH: require("../../../desktop/public/coins/ALPH.png"),
  BCH: require("../../../desktop/public/coins/BCH.png"),
  BEAM: require("../../../desktop/public/coins/BEAM.png"),
  BSV: require("../../../desktop/public/coins/BSV.png"),
  BTC: require("../../../desktop/public/coins/BTC.png"),
  CFX: require("../../../desktop/public/coins/CFX.png"),
  DGB: require("../../../desktop/public/coins/DGB.png"),
  ERG: require("../../../desktop/public/coins/ERG.png"),
  ETC: require("../../../desktop/public/coins/ETC.png"),
  ETHW: require("../../../desktop/public/coins/ETHW.png"),
  FB: require("../../../desktop/public/coins/FB.png"),
  FIRO: require("../../../desktop/public/coins/FIRO.png"),
  IRON: require("../../../desktop/public/coins/IRON.png"),
  KAS: require("../../../desktop/public/coins/KAS.png"),
  KLS: require("../../../desktop/public/coins/KLS.png"),
  LTC: require("../../../desktop/public/coins/LTC.png"),
  NEXA: require("../../../desktop/public/coins/NEXA.png"),
  OCTA: require("../../../desktop/public/coins/OCTA.png"),
  PRL: require("../../../desktop/public/coins/PRL.png"),
  QTC: require("../../../desktop/public/coins/QTC.png"),
  QUAI: require("../../../desktop/public/coins/QUAI.png"),
  QUANTUS: require("../../../desktop/public/coins/QUANTUS.png"),
  RVN: require("../../../desktop/public/coins/RVN.png"),
  RXD: require("../../../desktop/public/coins/RXD.png"),
  XEC: require("../../../desktop/public/coins/XEC.png"),
  XEL: require("../../../desktop/public/coins/XEL.png"),
  XMR: require("../../../desktop/public/coins/XMR.png"),
  XNA: require("../../../desktop/public/coins/XNA.png"),
  XTM: require("../../../desktop/public/coins/XTM.png"),
  ZANO: require("../../../desktop/public/coins/ZANO.png"),
  ZEPH: require("../../../desktop/public/coins/ZEPH.png"),
};

/** A coin's round logo; a neutral badge with its initial for one without a logo. */
export function CoinIcon({ id, size = 28 }: { id: string; size?: number }) {
  const c = useColors();
  const ticker = id.split("-")[0]; // "XTM-C29" uses Tari's logo
  const logo = LOGOS[ticker];
  if (logo) return <Image source={logo} style={{ width: size, height: size, borderRadius: size / 2 }} accessibilityIgnoresInvertColors />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface3, alignItems: "center", justifyContent: "center" }}>
      <Txt size={size * 0.5} weight="700" tone="muted">{ticker.slice(0, 1)}</Txt>
    </View>
  );
}

/** A device in a list: the coin it mines (a computer when none), its state as a dot on the corner. */
export function DeviceAvatar({ d }: { d: DeviceRow }) {
  const c = useColors();
  return (
    <View>
      {d.coin ? (
        <CoinIcon id={d.coin} size={32} />
      ) : (
        <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: c.surface2 }}>
          <Icon icon={d.kind === "asic" ? Cpu : Monitor} size={18} />
        </View>
      )}
      <View style={{ position: "absolute", right: -3, bottom: -3, padding: 2, borderRadius: 7, backgroundColor: c.surface }}>
        <Dot tone={stateTone(d)} size={8} pulse={d.conn === "online" && d.mining === "mining"} />
      </View>
    </View>
  );
}
