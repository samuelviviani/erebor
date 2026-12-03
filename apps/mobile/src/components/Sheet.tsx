// Pick one of a few actions from a dropdown menu that opens where the finger touched (like
// iOS's pull-down menus and the desktop's dropdowns): icon and label per item, destructive
// ones in red. `choose` resolves with the index, or null when dismissed by a tap outside.
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tick } from "@/lib/command";
import { radius, space, useColors, useScheme } from "@/lib/theme";
import { Icon, Txt } from "./ui";

export interface Choice {
  label: string;
  icon?: LucideIcon;
  destructive?: boolean;
}

interface Ask {
  title?: string;
  choices: Choice[];
  cancel: string;
  at: { x: number; y: number };
  done: (i: number | null) => void;
}

const WIDTH = 260;
const ITEM = 48;
const TITLE = 38;
const GAP = 10;

let show: ((a: Ask | null) => void) | null = null;
/** Where the last touch began: the menu opens there, with no ref to pass around. */
let touch = { x: 0, y: 0 };
/** iOS won't present a modal while the last one is still sliding away. */
let closedAt = 0;
const SETTLE_MS = 350;

export async function choose(title: string | undefined, choices: Choice[], cancel: string): Promise<number | null> {
  if (!choices.length) return null;
  const wait = SETTLE_MS - (Date.now() - closedAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  return new Promise((resolve) => (show ? show({ title, choices, cancel, at: touch, done: resolve }) : resolve(null)));
}

/** Wraps the app once: notes where touches start and draws the open menu. */
export function MenuRoot({ children }: { children: ReactNode }) {
  const c = useColors();
  const light = useScheme() === "light";
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [ask, setAsk] = useState<Ask | null>(null);
  const p = useSharedValue(0);
  useEffect(() => {
    show = (a) => {
      setAsk(a);
      if (a) {
        tick();
        p.value = 0;
        p.value = withSpring(1, { damping: 20, stiffness: 320, mass: 0.6 });
      }
    };
    return () => {
      show = null;
    };
  }, [p]);
  const close = (i: number | null) => {
    closedAt = Date.now();
    setAsk(null);
    ask?.done(i);
  };

  // Beside the finger, inside the screen: right-aligned on the right half, above it when
  // there is no room below.
  const height = (ask?.choices.length ?? 0) * ITEM + (ask?.title ? TITLE : 0);
  const right = (ask?.at.x ?? 0) > win.width / 2;
  const left = Math.min(Math.max(space.md, right ? (ask?.at.x ?? 0) - WIDTH + 24 : (ask?.at.x ?? 0) - 24), win.width - WIDTH - space.md);
  const below = (ask?.at.y ?? 0) + GAP + height < win.height - insets.bottom - space.md;
  const top = below ? (ask?.at.y ?? 0) + GAP : Math.max(insets.top + space.md, (ask?.at.y ?? 0) - GAP - height);
  const pop = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ scale: 0.85 + 0.15 * p.value }] }));

  return (
    <View style={{ flex: 1 }} onTouchStart={(e) => (touch = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}>
      {children}
      <Modal visible={ask != null} transparent animationType="fade" onRequestClose={() => close(null)} statusBarTranslucent>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: light ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.35)" }]} onPress={() => close(null)} accessibilityLabel={ask?.cancel} />
        {ask ? (
          <Animated.View
            accessibilityRole="menu"
            style={[
              styles.menu,
              { left, top, backgroundColor: light ? "#ffffff" : c.surface2, borderColor: c.border, transformOrigin: `${right ? "right" : "left"} ${below ? "top" : "bottom"}` },
              pop,
            ]}>
            {ask.title ? (
              <View style={[styles.title, { borderColor: c.border }]}>
                <Txt tone="muted" size={13} numberOfLines={1}>{ask.title}</Txt>
              </View>
            ) : null}
            {ask.choices.map((ch, i) => (
              <Pressable
                key={ch.label}
                accessibilityRole="menuitem"
                onPress={() => close(i)}
                style={({ pressed }) => [
                  styles.item,
                  { borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderColor: c.border, backgroundColor: pressed ? (light ? c.surface2 : c.surface3) : "transparent" },
                ]}>
                {ch.icon ? <Icon icon={ch.icon} size={18} tone={ch.destructive ? "danger" : "fg"} /> : null}
                <Txt size={16} tone={ch.destructive ? "danger" : "fg"} numberOfLines={1} style={{ flex: 1 }}>{ch.label}</Txt>
              </Pressable>
            ))}
          </Animated.View>
        ) : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    position: "absolute",
    width: WIDTH,
    borderRadius: radius.md + 2,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  title: { height: TITLE, justifyContent: "center", paddingHorizontal: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  item: { height: ITEM, flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg },
});
