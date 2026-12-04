import { everyVisible } from "./visible";

const setVisibility = (v: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};

test("polling stops while the window is hidden and catches up at once when it is back", () => {
  vi.useFakeTimers();
  setVisibility("visible");
  const f = vi.fn();
  const stop = everyVisible(f, 2000);
  vi.advanceTimersByTime(6000);
  expect(f).toHaveBeenCalledTimes(3);
  setVisibility("hidden");
  vi.advanceTimersByTime(60_000);
  expect(f).toHaveBeenCalledTimes(3);
  // Back on screen: once now, then every 2 s again; never two timers at once.
  setVisibility("visible");
  expect(f).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(2000);
  expect(f).toHaveBeenCalledTimes(5);
  setVisibility("visible");
  vi.advanceTimersByTime(2000);
  expect(f).toHaveBeenCalledTimes(6);
  stop();
  vi.advanceTimersByTime(10_000);
  setVisibility("hidden");
  setVisibility("visible");
  expect(f).toHaveBeenCalledTimes(6);
  vi.useRealTimers();
});
