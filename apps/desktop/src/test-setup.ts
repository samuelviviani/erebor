import "@testing-library/jest-dom/vitest";

// jsdom has no layout: scrolling to a part of a page does nothing (tests spy on it).
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.scrollTo ??= function () {};
// Recharts (shadcn Chart) sizes itself with a ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
// Input OTP probes for password-manager badges; jsdom has no layout to hit-test.
document.elementFromPoint ??= () => null;
// Radix Select captures the pointer; jsdom has no pointer capture.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= function () {};

// NumberFlow is a custom element jsdom can't run: render the same formatted text.
vi.mock("@number-flow/react", () => ({
  default: ({
    value,
    locales,
    format,
    suffix = "",
  }: {
    value: number;
    locales?: string;
    format?: Intl.NumberFormatOptions;
    suffix?: string;
  }) => new Intl.NumberFormat(locales, format).format(value) + suffix,
}));
