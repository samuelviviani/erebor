import { ChevronLeft, ChevronRight, Cpu, Gpu, Monitor, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { CurrencyPicker } from "../components/Currency";
import { HoursSlider, useEstimate } from "../components/Estimate";
import { firstStart } from "../components/FirstStart";
import { moveWindow } from "../components/Layout";
import { Logo } from "../components/Logo";
import { EarnStage, PayoutStage } from "../components/OnboardingStage";
import {
  applyDestination,
  destinationOf,
  PayoutChoice,
  type Destination,
} from "../components/PayoutChoice";
import { NumberField } from "../components/rows";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/shadcn/collapsible";
import { Snowfall } from "../components/Snow";
import { cx } from "../components/ui";
import { api, type AppConfig, type HardwareInfo } from "../lib/api";
import { localCurrency } from "../lib/currency";
import { toastError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";

// One screen each: what this computer can earn (before anything is asked or installed),
// then where earnings go. How it mines is explained on Home, by the first Start.
const STEPS = ["earn", "account"] as const;
type Step = (typeof STEPS)[number];

export default function Onboarding() {
  const t = useT();
  const { config, saveConfig, setPage, setupLocal, setSetupLocal } = useAppPick(
    "config",
    "saveConfig",
    "setPage",
    "setupLocal",
    "setSetupLocal",
  );
  const [draft, setDraft] = useState<AppConfig>(() =>
    // Before a first price, the money used where this computer is.
    config!.energy.pricePerKwh == null && !config!.onboardingCompleted
      ? { ...config!, energy: { ...config!.energy, currency: localCurrency() } }
      : config!,
  );
  const [hours, setHours] = useState(24);
  const [step, setStep] = useState<Step>("earn");
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [payoutText, setPayoutText] = useState(() => destinationOf(config!));
  const [dest, setDest] = useState<Destination | null>(null);
  const walletOk = !!dest;
  const [saving, setSaving] = useState(false);
  const live = config!; // backend copy: the installed miner lands there directly
  // The processor's name, while the estimate is on its way.
  useEffect(() => {
    api
      .detectHardware()
      .then(setHw)
      .catch(() => {});
  }, []);

  const idx = STEPS.indexOf(step);
  const go = (d: 1 | -1) => setStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, idx + d))]);

  const busy = async (f: () => Promise<unknown>) => {
    setSaving(true);
    try {
      await f();
    } catch (e) {
      toastError(e);
    } finally {
      setSaving(false);
    }
  };
  // Miners are only installed for real mining (`erebor demo on` may have come first).
  const begin = () =>
    busy(async () => {
      if (live.demoMode) await saveConfig({ ...live, demoMode: false });
      go(1);
    });
  // Managing other computers needs no mining set up here.
  const openDevices = () =>
    busy(async () => {
      await saveConfig({ ...draft, defaultView: "devices", mineHere: false });
      setSetupLocal(false);
      setPage("dashboard");
    });
  // Home does the rest: the miners install themselves, the first Start explains itself.
  const finish = () =>
    busy(async () => {
      firstStart.begin();
      await saveConfig({
        ...(dest ? applyDestination(draft, dest) : draft),
        demoMode: false,
        onboardingCompleted: true,
        mineHere: true,
        defaultView: draft.defaultView || "mining",
      });
      setSetupLocal(false);
    });

  const { energy } = draft;
  const setEnergy = (p: Partial<typeof energy>) =>
    setDraft((d) => ({ ...d, energy: { ...d.energy, ...p } }));
  const found = useEstimate({
    pricePerKwh: energy.pricePerKwh,
    noPrice: energy.pricePerKwh == null,
    currency: energy.currency,
    hoursPerDay: hours,
    otherWatts: energy.otherWatts ?? 0,
  });
  const setWatts = (v: number | null) =>
    setEnergy({ otherWatts: Math.min(2000, Math.max(0, v ?? 0)) });
  // Nobody knows what it draws: without that a price changes nothing, so it is asked beside it.
  const noDraw = !!found?.coins.length && found.coins[0].draw == null;
  // Two of the same card are one line.
  const names = found?.cards.length
    ? found.cards
    : [{ name: hw?.cpuBrand ?? t("onb.pc.detect"), counted: true }];
  const parts = [...new Set(names.map((c) => c.name))].map((name) => ({
    name,
    n: names.filter((c) => c.name === name).length,
    counted: names.find((c) => c.name === name)!.counted || !found?.coins.length,
  }));
  return (
    <div className="flex h-full overflow-hidden">
      {/* What the step is about, drawn; it follows what is chosen beside. */}
      <div
        onMouseDown={moveWindow}
        className={cx(
          "canvas relative flex min-w-0 flex-1 justify-center px-12",
          // The estimate opens downwards: from a fixed top, so nothing above it moves.
          step === "earn" ? "items-start overflow-y-auto pt-[13vh] pb-10" : "items-center",
        )}
      >
        <Snowfall className="inset-0" />
        <div key={step} className="page-in relative flex w-full justify-center">
          {step === "earn" && <EarnStage d={found} />}
          {step === "account" && <PayoutStage dest={dest} />}
        </div>
      </div>

      <aside className="flex w-[440px] shrink-0 flex-col border-l border-line bg-surface">
        <header
          onMouseDown={moveWindow}
          className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-5"
        >
          <div>
            {idx > 0 ? (
              <button
                type="button"
                aria-label={t("onb.back")}
                onClick={() => go(-1)}
                className="press -ml-2.5 grid size-10 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
              >
                <ChevronLeft className="size-5" aria-hidden />
              </button>
            ) : (
              setupLocal && (
                // Came from device management: back there without setting up mining.
                <button
                  type="button"
                  aria-label={t("onb.use.backToDevices")}
                  title={t("onb.use.backToDevices")}
                  onClick={() => setSetupLocal(false)}
                  className="press -ml-2.5 grid size-10 place-items-center rounded-full text-muted transition-colors hover:bg-fill hover:text-fg"
                >
                  <ChevronLeft className="size-5" aria-hidden />
                </button>
              )
            )}
          </div>
          <div
            role="img"
            aria-label={t("onb.step", { n: idx + 1, t: STEPS.length })}
            className="flex gap-1.5"
          >
            {STEPS.map((s, i) => (
              <span
                key={s}
                className={cx(
                  "h-1.5 rounded-full transition-[width,background-color] duration-300 ease-[var(--ease)]",
                  i === idx ? "w-6 bg-accent-solid" : i < idx ? "w-1.5 bg-accent" : "w-1.5 bg-bar",
                )}
              />
            ))}
          </div>
        </header>

        <div key={step} className="page-in flex min-h-0 flex-1 flex-col">
          {step === "earn" && (
            <>
              <Body>
                <Logo className="mt-1 h-14 w-auto self-start" />
                <h1 className="font-display text-[30px] leading-[1.15] font-bold tracking-tight">
                  {t("est.title")}
                </h1>
                <p className="-mt-2 text-[15px] leading-relaxed text-muted">{t("est.sub")}</p>
                <div className="divide-y divide-line rounded-2xl bg-fill">
                  {parts.map(({ name, n, counted }) => (
                    <Row
                      key={name}
                      icon={found?.cards.length ? Gpu : Cpu}
                      label={n > 1 ? `${n} × ${name}` : name}
                      hint={counted ? undefined : t("est.notCounted")}
                    />
                  ))}
                  <Row icon={Zap} label={t("settings.price.short")} hint={t("est.price.hint")}>
                    <NumberField
                      live
                      label={t("settings.price")}
                      prefix={
                        <CurrencyPicker
                          value={energy.currency}
                          onChange={(currency) => setEnergy({ currency })}
                          className="-mx-1.5 rounded-lg px-1.5 py-1 text-sm font-normal text-muted [&_svg]:size-3!"
                        />
                      }
                      suffix="/kWh"
                      placeholder="0.25"
                      value={energy.pricePerKwh}
                      onCommit={(v) => setEnergy({ pricePerKwh: v != null && v >= 0 ? v : null })}
                    />
                  </Row>
                  {noDraw && (
                    <Row icon={Monitor} label={t("est.watts")} hint={t("est.watts.hint")}>
                      <NumberField
                        live
                        label={t("est.watts")}
                        suffix="W"
                        placeholder="—"
                        value={energy.otherWatts || null}
                        onCommit={setWatts}
                      />
                    </Row>
                  )}
                  <div className="px-3.5 py-3">
                    <HoursSlider value={hours} onChange={setHours} />
                  </div>
                </div>
                {!noDraw && !found?.wholeComputer && (
                  <Collapsible className="text-sm">
                    <CollapsibleTrigger className="group flex min-h-9 cursor-pointer items-center gap-1 text-muted hover:text-fg">
                      {t("est.precise")}
                      <ChevronRight
                        className="size-4 transition-transform group-data-[state=open]:rotate-90"
                        aria-hidden
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="page-in">
                      <div className="mt-2 rounded-2xl bg-fill">
                        <Row icon={Monitor} label={t("est.other")} hint={t("est.other.hint")}>
                          <NumberField
                            live
                            label={t("est.other")}
                            suffix="W"
                            placeholder="0"
                            value={energy.otherWatts || null}
                            onCommit={setWatts}
                          />
                        </Row>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </Body>
              <Actions>
                {!setupLocal && (
                  <Other onClick={openDevices} disabled={saving}>
                    {t("onb.welcome.devices")}
                  </Other>
                )}
                <Main onClick={begin} disabled={saving}>
                  {t("onb.welcome.start")}
                </Main>
              </Actions>
            </>
          )}

          {step === "account" && (
            <>
              <Body title={t("onb.account.title")}>
                <PayoutChoice value={payoutText} onChange={setPayoutText} onDestination={setDest} />
              </Body>
              <Actions>
                {!walletOk && (
                  <Other onClick={finish} disabled={saving}>
                    {t("onb.ownLater")}
                  </Other>
                )}
                <Main onClick={finish} disabled={!walletOk || saving}>
                  {t("onb.finish")}
                </Main>
              </Actions>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

/** The step's text and controls; its buttons stay in place under it. */
function Body({ title, sub, children }: { title?: string; sub?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-8 pt-3 pb-4">
      {title && (
        <div>
          <h1 className="font-display text-[28px] leading-tight font-bold tracking-tight">
            {title}
          </h1>
          {sub && <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{sub}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

const Actions = ({ children }: { children: ReactNode }) => (
  <div className="flex shrink-0 flex-col gap-2 px-8 pt-2 pb-7">{children}</div>
);

type Press = {
  onClick: () => void;
  disabled?: boolean;
  children: string;
};
/** The step's main action, as tall and round as Home's Start. */
const Main = ({ children, ...props }: Press) => (
  <button
    type="button"
    {...props}
    className="press run-start h-[52px] w-full rounded-2xl bg-accent-solid px-4 text-[15px] font-semibold text-accent-fg disabled:opacity-40"
  >
    {children}
  </button>
);
/** Always above the main one, which stays at the bottom with or without it. */
const Other = ({ children, ...props }: Press) => (
  <button
    type="button"
    {...props}
    className="press h-11 min-w-0 flex-1 basis-11 truncate rounded-2xl bg-fill px-3 text-sm font-semibold hover:bg-surface-3 disabled:opacity-40"
  >
    {children}
  </button>
);

/** A row like the rules': icon, name, control. */
function Row({
  icon: Icon,
  label,
  hint,
  children,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-[62px] items-center gap-3 pr-3 pl-3.5">
      <Icon className="size-5 shrink-0 text-muted" strokeWidth={1.8} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-5 font-semibold">{label}</p>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
