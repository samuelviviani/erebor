// Reanimated needs its native runtime, absent under Jest, and its own mock fails to load
// there: the few pieces the app uses, with animations that end at once.
const { View } = require("react-native");
const { useRef } = require("react");

const layout = { delay: () => layout, duration: () => layout, easing: () => layout, springify: () => layout };
const same = (v) => v;

module.exports = {
  __esModule: true,
  default: { View },
  useSharedValue: (value) => useRef({ value }).current,
  useAnimatedStyle: () => ({}),
  withSpring: same,
  withTiming: same,
  withRepeat: same,
  Easing: { linear: same, quad: same, cubic: same, out: () => same },
  FadeIn: layout,
  FadeInDown: layout,
};
