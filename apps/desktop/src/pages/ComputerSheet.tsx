import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type RefObject,
} from "react";
import { KIND_ICON, watts } from "../components/fleet";
import { useShown } from "../components/Layout";
import { LiveConfig, useLiveConfig } from "../components/LiveConfig";
import { blurField, CloseButton, OverlayWindow, ROUND } from "../components/OverlayWindow";
import { Collapsible, CollapsibleContent } from "../components/shadcn/collapsible";
import { DialogTitle } from "../components/shadcn/dialog";
import { cx } from "../components/ui";
import { hashrate, mainChip, about } from "../lib/format";
import { useMoney } from "../lib/currency";
import { toastError, useT } from "../lib/i18n";
import { useApp, useAppPick, useOwnMines, type ComputerPage } from "../lib/store";
import Computer from "./Computer";
import ComputerSettings, { Advanced } from "./ComputerSettings";
import Energy from "./Energy";
import Payouts from "./Payouts";
import Schedule from "./Schedule";

/**
 * A computer, opened over the place it was opened from: everything about it in one window,
 * like the app's settings. `page`: the part to show first. What Home's panel sets (coin,
 * power, rules) is not repeated here. What is rarely touched is behind "Advanced", which
 * slides over the rest.
 */
export function ComputerSheet({ page }: { page: ComputerPage }) {
  const t = useT();
  const { setPage, place, info, target } = useAppPick("setPage", "place", "info", "target");
  // Settings and status of the computer just picked are still on their way.
  const ready = useApp((s) => !!s.status && !!s.config);
  const name = useShown()?.name ?? info?.hostname ?? t("section.oneComputer");
  const asking = useRef(() => false);
  // Which way the arrows went: the next computer comes in from that side.
  const [way, setWay] = useState<"next" | "prev" | null>(null);
  const [advanced, setAdvanced] = useState(page === "advanced");
  useEffect(() => setAdvanced(page === "advanced"), [page]);
  const settled = () => {
    // A field being typed in is saved first; if that asks something, stay for the answer.
    blurField();
    return !asking.current();
  };
  const close = () => settled() && setPage(place);
  const slide = way ? `sheet-${way}` : undefined;
  return (
    // Escape goes back one step; a click outside closes it all.
    <OverlayWindow
      onLeave={(all) => (advanced && !all ? settled() && setAdvanced(false) : close())}
    >
      <Header
        name={name}
        slide={slide}
        advanced={advanced}
        onAdvanced={() => settled() && setAdvanced(!advanced)}
        onStep={(by) => settled() && (setWay(by > 0 ? "next" : "prev"), true)}
        onClose={close}
      />
      {ready && (
        <LiveConfig key={target ?? "local"}>
          <Body page={page} advanced={advanced} slide={slide} asking={asking} />
        </LiveConfig>
      )}
    </OverlayWindow>
  );
}

function Body({
  page,
  advanced,
  slide,
  asking,
}: {
  page: ComputerPage;
  advanced: boolean;
  slide?: string;
  asking: RefObject<() => boolean>;
}) {
  const t = useT();
  const live = useLiveConfig();
  useEffect(() => {
    asking.current = live.asking;
    return () => void (asking.current = () => false);
  });
  // On the element itself: the window's content is mounted after this component's effects.
  const show = useCallback(
    (el: HTMLElement | null) => {
      if (page !== "overview" && page !== "advanced")
        el?.querySelector(`[data-part="${page}"]`)?.scrollIntoView?.({ block: "start" });
    },
    [page],
  );
  const part = (id: ComputerPage, Part: ComponentType) => (
    <div data-part={id} className="scroll-mt-1">
      <Part />
    </div>
  );
  return (
    <div className={cx("relative min-h-0 flex-1 overflow-hidden", slide)}>
      {/* Stays where it was scrolled while the advanced part covers it. */}
      <div
        ref={show}
        inert={advanced}
        className={cx(
          "h-full overflow-y-auto overscroll-contain px-6 pb-7 transition-[translate,opacity] duration-300 ease-[var(--ease)]",
          advanced && "-translate-x-10 opacity-0",
        )}
      >
        <div key={live.round} className="grid items-start gap-x-6 gap-y-7 md:grid-cols-2">
          <div className="min-w-0 space-y-7">
            {part("energy", Energy)}
            {part("payouts", Payouts)}
          </div>
          <div className="min-w-0 space-y-7">
            {part("schedule", Schedule)}
            {part("computer", Computer)}
            {part("computerSettings", ComputerSettings)}
          </div>
        </div>
      </div>
      <Collapsible open={advanced}>
        <CollapsibleContent
          data-part="advanced"
          className="push absolute inset-0 overflow-y-auto overscroll-contain px-6 pb-7"
        >
          <h3 className="sr-only">{t("section.advanced")}</h3>
          <Advanced />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function Header({
  name,
  slide,
  advanced,
  onAdvanced,
  onStep,
  onClose,
}: {
  name: string;
  slide?: string;
  advanced: boolean;
  onAdvanced: () => void;
  /** Whether it may leave this computer now. */
  onStep: (by: number) => boolean;
  onClose: () => void;
}) {
  const t = useT();
  const { signed } = useMoney();
  const { fleet, target, status, selectDevice } = useAppPick(
    "fleet",
    "target",
    "status",
    "selectDevice",
  );
  const ownMines = useOwnMines();
  const row = useShown();
  const Icon = KIND_ICON[row?.kind ?? "local_pc"];
  // The ones that answer: this one among them, in Home's order.
  const all = (fleet?.devices ?? []).filter((d) =>
    d.id === "local" ? ownMines : d.conn === "online",
  );
  const i = all.findIndex((d) => d.id === (target ?? "local"));
  const step = (by: number) => {
    if (!onStep(by)) return;
    const next = all[(i + by + all.length) % all.length];
    selectDevice(next.id === "local" ? null : next.id).catch(toastError);
  };
  const mining = status?.state === "running";
  const net = row?.netDay ?? row?.revenueDay;
  const figures: [string, string][] = [
    [mining ? hashrate(status.stats?.hashrate10s ?? row?.hashrate) : "—", t("fleet.hashrate")],
    [mining && row?.powerW != null ? watts(row.powerW) : "—", t("day.draw")],
    [mining && net != null ? about(signed(net, row!.currency)) : "—", t("computer.perDay")],
  ];
  return (
    <header className="flex shrink-0 items-center gap-3 py-4 pr-4 pl-6">
      <div key={target ?? "local"} className={cx("flex min-w-0 flex-1 items-center gap-3", slide)}>
        <Icon className="size-6 shrink-0 text-accent" strokeWidth={1.7} aria-hidden />
        <div className="min-w-0 flex-1">
          <DialogTitle className="truncate font-display text-2xl leading-tight font-semibold">
            {name}
          </DialogTitle>
          {row?.hardware && <p className="truncate text-sm text-muted">{mainChip(row.hardware)}</p>}
        </div>
        <dl className="flex shrink-0 gap-7 pr-3">
          {figures.map(([v, k]) => (
            <div key={k} className="flex flex-col-reverse">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="num text-lg leading-tight font-semibold whitespace-nowrap">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <button
        type="button"
        aria-expanded={advanced}
        aria-label={t(advanced ? "section.advanced.back" : "section.advanced")}
        onClick={onAdvanced}
        className={cx(
          "press flex h-11 shrink-0 items-center gap-2 rounded-full pr-4 pl-3 text-sm font-medium transition-colors hover:bg-fill hover:text-fg",
          advanced ? "bg-fill text-fg" : "text-muted",
        )}
      >
        {/* The two icons turn into each other, in the same place. */}
        <span aria-hidden className="grid size-5 place-items-center [&>svg]:[grid-area:1/1]">
          <SlidersHorizontal
            className={cx(
              "size-[18px] transition-[rotate,scale,opacity] duration-300 ease-[var(--ease)]",
              advanced && "-rotate-90 scale-50 opacity-0",
            )}
            strokeWidth={1.8}
          />
          <ChevronLeft
            className={cx(
              "size-5 transition-[rotate,scale,opacity] duration-300 ease-[var(--ease)]",
              !advanced && "rotate-90 scale-50 opacity-0",
            )}
          />
        </span>
        {/* Both labels take the room, so the figures beside never move. */}
        <span aria-hidden className="grid text-left [&>span]:[grid-area:1/1]">
          <span className={cx("transition-opacity duration-200", advanced && "opacity-0")}>
            {t("section.advanced")}
          </span>
          <span className={cx("transition-opacity duration-200", !advanced && "opacity-0")}>
            {t("section.advanced.back")}
          </span>
        </span>
      </button>
      {all.length > 1 && i >= 0 && (
        <div className="flex">
          <button
            type="button"
            aria-label={t("computer.prev")}
            onClick={() => step(-1)}
            className={ROUND}
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={t("computer.next")}
            onClick={() => step(1)}
            className={ROUND}
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
      )}
      <CloseButton onClose={onClose} />
    </header>
  );
}
